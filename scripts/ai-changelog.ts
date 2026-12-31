import { spawnSync } from "node:child_process"
import { readFile, readdir } from "node:fs/promises"

/**
 * Генерация changelog для релиза через OpenAI-совместимый API.
 *
 * Модуль не знает про GitHub Actions: адрес, модель и ключ приходят из env,
 * а сетевой вызов можно подменить в тестах. Ключ никогда не попадает в текст
 * запроса, в лог или в сообщение об ошибке.
 */

export type ChangelogChannel = "stable" | "canary"

export interface ReleaseCommit {
  hash: string
  subject: string
  body: string
  /** Верхние сегменты изменённых путей: помогают понять подсистему, когда тело коммита пустое. */
  paths: string[]
}

export interface ChangelogContext {
  version: string
  channel: ChangelogChannel
  /** Тег предыдущего релиза без `v`, если он найден. */
  previousVersion: string | null
  /** Диапазон git log, который описывает релиз. */
  range: string
  commits: ReleaseCommit[]
  diffStat: string
  /** Незакоммиченные правки: они тоже входят в собираемый релиз. */
  worktree: WorktreeChange | null
  /** Предыдущий changelog: образец стиля и фактов о прошлых версиях. */
  previousChangelog: string
}

export interface WorktreeChange {
  /** `git status --porcelain` без служебных файлов. */
  summary: string
  files: string[]
  diffStat: string
}

export interface AiChangelogConfig {
  apiKey: string
  baseUrl: string
  model: string
  timeoutMs: number
  retries: number
  temperature: number
  maxTokens: number
}

/** Разделы в том же порядке и с теми же emoji, что в CHANGELOG-<version>.md. */
export const CHANGELOG_SECTIONS = [
  "## ✨ Что нового",
  "## 🐛 Исправления",
  "## ⚙️ Улучшения",
  "## ⚡ Производительность",
  "## 🎨 Интерфейс",
  "## 🗑️ Удалено или заменено",
] as const

/** Тип conventional commit → раздел changelog. */
const SECTION_BY_TYPE: Record<string, (typeof CHANGELOG_SECTIONS)[number]> = {
  feat: CHANGELOG_SECTIONS[0],
  fix: CHANGELOG_SECTIONS[1],
  refactor: CHANGELOG_SECTIONS[2],
  perf: CHANGELOG_SECTIONS[3],
  style: CHANGELOG_SECTIONS[4],
  revert: CHANGELOG_SECTIONS[5],
}

/** Служебные типы: в пользовательский changelog не попадают. */
const SERVICE_TYPES = new Set(["docs", "test", "tests", "chore", "build", "ci"])

function bulletText(subject: string): string {
  const text = subject
    .replace(/^[a-z]+(?:\([^)]*\))?!?:\s*/i, "")
    .replace(/\s*\((?:GREEN|RED)\)$/, "")
    .trim()
  return text ? text[0].toUpperCase() + text.slice(1) : ""
}

/**
 * Changelog без модели: бесплатный встроенный генератор, который раскладывает
 * conventional commits по тем же разделам, что и AI. Нужен, когда ключа нет
 * или API недоступен, — файл `CHANGELOG-<version>.md` создаётся всегда.
 */
export function deterministicChangelog(subjects: string[]): string {
  const blocks = new Map<string, string[]>()
  const seen = new Set<string>()
  const add = (header: string, text: string) => {
    if (!text || seen.has(text)) return
    seen.add(text)
    const list = blocks.get(header) ?? []
    list.push(`- ${text}`)
    blocks.set(header, list)
  }

  for (const subject of subjects) {
    const type = /^([a-z]+)(?:\([^)]*\))?!?:/i.exec(subject)?.[1]?.toLowerCase() ?? ""
    if (SERVICE_TYPES.has(type)) continue
    add(SECTION_BY_TYPE[type] ?? CHANGELOG_SECTIONS[2], bulletText(subject))
  }

  // Если после фильтра не осталось пунктов, лучше показать все коммиты, чем пустой файл.
  if (!blocks.size) for (const subject of subjects) add(CHANGELOG_SECTIONS[2], bulletText(subject))

  const sections = CHANGELOG_SECTIONS
    .filter(header => blocks.has(header))
    .map(header => `${header}\n\n${blocks.get(header)!.join("\n")}`)
  return `${sections.length ? sections.join("\n\n") : `${CHANGELOG_SECTIONS[2]}\n\n- Нет изменений в этой категории.`}\n`
}

const DEFAULT_BASE_URL = "https://relay.fast/v1"
const DEFAULT_MODEL = "deepseek-v4.1-flash-1017"
const DEFAULT_TIMEOUT_MS = 180_000
// Модель — reasoning-модель: токены уходят и на рассуждение, и на ответ.
// На большом диапазоне релиза reasoning занимает ~19k токенов, поэтому
// дефолт с запасом: иначе ответ обрезается до пустого content и срабатывает fallback.
const DEFAULT_MAX_TOKENS = 32_000
const MAX_COMMITS = 500
const MAX_SUBJECT = 300
const MAX_BODY = 900
const MAX_DIFF_STAT = 6_000
const MAX_REFERENCE = 14_000

export function aiChangelogConfig(env: NodeJS.ProcessEnv = process.env): AiChangelogConfig | null {
  const apiKey = env.XNLC_AI_CHANGELOG_API_KEY?.trim()
  if (!apiKey) return null
  if (env.XNLC_AI_CHANGELOG_DISABLE === "1") return null
  const baseUrl = resolveBaseUrl(env.XNLC_AI_CHANGELOG_BASE_URL?.trim() || DEFAULT_BASE_URL)
  const timeout = Number(env.XNLC_AI_CHANGELOG_TIMEOUT_MS)
  const retries = Number(env.XNLC_AI_CHANGELOG_RETRIES)
  const temperature = Number(env.XNLC_AI_CHANGELOG_TEMPERATURE)
  const maxTokens = Number(env.XNLC_AI_CHANGELOG_MAX_TOKENS)
  return {
    apiKey,
    baseUrl,
    model: env.XNLC_AI_CHANGELOG_MODEL?.trim() || DEFAULT_MODEL,
    timeoutMs: Number.isFinite(timeout) && timeout > 0 ? timeout : DEFAULT_TIMEOUT_MS,
    retries: Number.isInteger(retries) && retries >= 0 ? retries : 2,
    temperature: Number.isFinite(temperature) && temperature >= 0 && temperature <= 2 ? temperature : 0.3,
    maxTokens: Number.isInteger(maxTokens) && maxTokens > 0 ? maxTokens : DEFAULT_MAX_TOKENS,
  }
}

/** HTTPS обязателен: ключ уходит только на доверенный origin. HTTP допустим лишь для локальной заглушки. */
export function resolveBaseUrl(value: string): string {
  const url = new URL(value)
  const loopback = ["localhost", "127.0.0.1", "::1", "[::1]"].includes(url.hostname)
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) {
    throw new Error(`XNLC_AI_CHANGELOG_BASE_URL должен быть HTTPS (HTTP допустим только для localhost): ${url.origin}`)
  }
  if (url.search || url.hash) throw new Error("XNLC_AI_CHANGELOG_BASE_URL не должен содержать query или hash")
  return url.toString().replace(/\/+$/, "")
}

/** `/chat/completions` добавляется к origin один раз, даже если базу указали с этим путём. */
export function chatCompletionsUrl(baseUrl: string): string {
  return baseUrl.endsWith("/chat/completions") ? baseUrl : `${baseUrl}/chat/completions`
}

export function redactSecrets(text: string, apiKey?: string): string {
  let redacted = text
  if (apiKey) redacted = redacted.split(apiKey).join("[redacted]")
  return redacted.replace(/\bsk-[A-Za-z0-9_-]{8,}/g, "[redacted]")
}

export interface GitRunner {
  (args: string[]): string
}

export function gitRunner(cwd: string): GitRunner {
  return (args) => {
    const result = spawnSync("git", args, { cwd, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 })
    if (result.status !== 0) throw new Error(`git ${args.join(" ")} завершился с ошибкой: ${result.stderr || result.status}`)
    return result.stdout
  }
}

/**
 * Предыдущий релизный тег, чтобы диапазон описывал именно этот релиз.
 * Стабильный релиз сравнивается с прошлым стабильным, а не с последним
 * `-preN`: иначе в changelog попали бы только коммиты после беты.
 */
export function previousReleaseTag(git: GitRunner, channel: ChangelogChannel = "stable"): string | null {
  const args = ["describe", "--tags", "--abbrev=0", "--match", "v*"]
  if (channel === "stable") args.push("--exclude", "v*-pre*", "--exclude", "v*-beta*")
  args.push("HEAD^")
  try {
    return git(args).trim() || null
  } catch {
    // После очистки тегов первый релиз использует всю достижимую историю.
    return null
  }
}

export function parseLog(stdout: string): ReleaseCommit[] {
  return stdout
    .split("\x1e")
    .map((record) => record.trim())
    .filter(Boolean)
    .map((record) => {
      const [hash = "", subject = "", body = ""] = record.split("\x1f")
      return {
        hash: hash.trim(),
        subject: subject.trim().slice(0, MAX_SUBJECT),
        body: body.trim().slice(0, MAX_BODY),
        paths: [] as string[],
      }
    })
    .filter((commit) => commit.subject.length > 0)
}

const MAX_PATHS = 6

/** `components/launcher/share/x.tsx` → `components/launcher/share`, чтобы подсказка была короткой. */
export function pathHint(file: string): string {
  const parts = file.replaceAll("\\", "/").split("/")
  if (parts.length === 1) return parts[0]
  return parts.slice(0, 2).join("/")
}

/** Карта hash → подсказки путей; нужна, когда тело коммита пустое или слишком общее. */
export function parseNameOnly(stdout: string): Map<string, string[]> {
  const result = new Map<string, string[]>()
  for (const chunk of stdout.split("\x00").map((item) => item.trim()).filter(Boolean)) {
    const [hash, ...files] = chunk.split("\n").map((line) => line.trim()).filter(Boolean)
    if (!hash || !files.length) continue
    const hints = [...new Set(files.map(pathHint))]
    result.set(hash, hints.slice(0, MAX_PATHS))
  }
  return result
}

/** Тело коммита полезно (объясняет «зачем»), но пересказ diff в промпт не идёт. */
export function collectCommits(git: GitRunner, range: string): ReleaseCommit[] {
  const commits = parseLog(git(["log", "--no-merges", "--format=%h%x1f%s%x1f%b%x1e", range])).slice(0, MAX_COMMITS)
  if (!commits.length) return commits
  const names = parseNameOnly(git(["log", "--no-merges", "--name-only", "--format=%x00%h", range]))
  return commits.map((commit) => ({ ...commit, paths: names.get(commit.hash) ?? [] }))
}

export function collectDiffStat(git: GitRunner, range: string): string {
  const stat = git(["diff", "--stat=120", "--find-renames", range])
  return stat.slice(-MAX_DIFF_STAT).trim()
}

export async function readPreviousChangelog(directory: string, previousVersion: string | null): Promise<string> {
  const candidates: string[] = []
  if (previousVersion) candidates.push(`CHANGELOG-${previousVersion}.md`)
  try {
    const entries = await readdir(directory)
    candidates.push(...entries.filter((name) => /^CHANGELOG-\d+\.\d+\.\d+.*\.md$/.test(name)).sort().reverse())
  } catch {
    return ""
  }
  for (const name of [...new Set(candidates)]) {
    try {
      const text = await readFile(`${directory}/${name}`, "utf8")
      return text.slice(0, MAX_REFERENCE)
    } catch {
      continue
    }
  }
  return ""
}

export interface CollectOptions {
  version: string
  cwd: string
  git?: GitRunner
  /** Включить незакоммиченные правки — для предпросмотра будущего релиза. */
  includeWorktree?: boolean
}

export const MAX_WORKTREE_LINES = 400

/** Изменения, ещё не попавшие в коммиты: релиз собирается из текущего дерева. */
export function collectWorktree(git: GitRunner): WorktreeChange | null {
  const status = git(["status", "--porcelain=v1", "--untracked-files=all"])
  const lines = status.split("\n").map((line) => line.trimEnd()).filter(Boolean)
  if (!lines.length) return null
  const files = lines
    .map((line) => line.slice(3).trim())
    .filter(Boolean)
    .slice(0, MAX_WORKTREE_LINES)
  const diffStat = [git(["diff", "--stat=120"]), git(["diff", "--cached", "--stat=120"])]
    .join("\n")
    .trim()
    .slice(-MAX_DIFF_STAT)
  return {
    summary: lines.slice(0, MAX_WORKTREE_LINES).join("\n"),
    files,
    diffStat,
  }
}

export async function collectChangelogContext({ version, cwd, git = gitRunner(cwd), includeWorktree = false }: CollectOptions): Promise<ChangelogContext> {
  const channel: ChangelogChannel = version.includes("-") ? "canary" : "stable"
  const tag = previousReleaseTag(git, channel)
  const range = tag ? `${tag}..HEAD` : "HEAD"
  return {
    version,
    channel,
    previousVersion: tag ? tag.replace(/^v/, "") : null,
    range,
    commits: collectCommits(git, range),
    diffStat: collectDiffStat(git, range),
    worktree: includeWorktree ? collectWorktree(git) : null,
    previousChangelog: await readPreviousChangelog(cwd, tag ? tag.replace(/^v/, "") : null),
  }
}

export function buildPrompt(context: ChangelogContext): { system: string; user: string } {
  const system = [
    "Ты — технический писатель Xneon Launcher, лаунчера Minecraft на Electrobun + React.",
    "Ты пишешь раздел «Что нового» для GitHub Release на русском языке.",
    "",
    "Жёсткие правила:",
    "1. Используй только факты из списка коммитов, статистики изменений и предыдущего changelog. Не придумывай функции, цифры, ссылки и благодарности.",
    "2. Заголовки — ровно эти, в этом порядке, и только те, где есть содержимое:",
    ...CHANGELOG_SECTIONS.map((section) => `   ${section}`),
    "3. Пункт начинается с дефиса, затем эмодзи, затем **Тема** — описание с заглавной буквы и точкой в конце.",
    "   Пример: - 🧩 **MCP-серверы** — подключение внешних MCP-серверов и их инструментов к AI-агенту.",
    "4. Пиши для игрока, а не для разработчика: что он теперь может сделать и что перестало ломаться. Технические детали — только если они объясняют пользу.",
    "5. Объединяй связанные коммиты в один пункт. Один коммит не обязан давать один пункт.",
    "6. Не упоминай хеши, теги, CI, workflow, тесты, линтеры, рефакторинг, переименования файлов и обновления зависимостей без видимого эффекта. Правки в scripts/, .github/, docs/ и tests/ игроку не видны — в changelog они не попадают.",
    "7. «Исправления» — только то, что было сломано в предыдущей версии. Новые возможности туда не попадают.",
    "8. Не используй заголовок первого уровня, вступление, заключение, маркеры ``` и HTML.",
    "9. Объём: 15–40 пунктов на весь ответ. Лучше меньше и точнее.",
    "10. Русский язык, официальный стиль без обращений на «ты» и без воды.",
    "11. Один пункт — одна тема. Если коммит перечисляет несколько разных функций, разбей его на отдельные пункты и не склеивай разные подсистемы в одну фразу.",
    "12. Не пересказывай заголовок коммита дословно: сформулируй, что изменилось для игрока, и назови конкретный раздел, окно или кнопку.",
    "13. Не пиши общих оценок («повышена стабильность», «стало удобнее») без конкретики: если из коммита непонятно, что увидит игрок, пропусти его.",
    "14. Миграции, смена внутренних библиотек, инструментов разработки и CI идут в «Удалено или заменено», а не в «Что нового».",
    "15. Одна правка — один пункт, даже если она затронула несколько разделов: опиши её там, где эффект заметнее, а заменённое правило — один раз в «Удалено или заменено».",
    "    Новый компонент вместе с его вариантами, размерами, состояниями и подписями — это один пункт. Пример: «кнопка удаления» с общим видом, размерами xs/sm/md, акцентным и сплошным вариантами и спиннером пишется одной строкой, а не четырьмя.",
    "16. Если тело коммита пустое, а заголовок общий, определи подсистему по списку изменённых файлов и пиши только то, что эти файлы подтверждают; иначе пропусти коммит.",
    "17. Отдельный блок «Незакоммиченные изменения» — часть этого же релиза: опиши самые заметные для игрока правки оттуда, не выдумывая деталей.",
    "18. Названия кнопок, разделов и режимов — по-русски, как в интерфейсе лаунчера: «очистка хранилища», «акцентный и сплошной варианты», «хранилище», а не storage, accent, solid. Латиница допустима только в названиях продуктов и технологий: Forge, NeoForge, Fabric, LWJGL, Prism, Mojang, Windows, Share, MCP.",
    "19. Технические значения (таймауты, лимиты, размеры) ставь в «Улучшения» или «Производительность»; в «Что нового» и «Исправления» пиши, что получает игрок.",
    "20. Перед первым разделом добавь 2–3 предложения вступления без заголовка: что появилось в этом обновлении и чем оно полезно игроку. Не начинай со слов «Вот», «Ниже», «Конечно» и не перечисляй разделы.",
    "Отвечай только markdown: вступление, затем разделы, без пояснений.",
  ].join("\n")

  const commits = context.commits
    .map((commit) => {
      const details: string[] = []
      if (commit.body) details.push(commit.body)
      if (commit.paths?.length) details.push(`изменённые файлы: ${commit.paths.join(", ")}`)
      const body = details.length ? `\n   ${details.join("\n   ").replace(/\n/g, "\n   ")}` : ""
      return `- ${commit.subject}${body}`
    })
    .join("\n")

  const reference = context.previousChangelog
    ? `Предыдущий changelog (образец стиля и структуры, факты из него не переноси):\n\n${context.previousChangelog}`
    : "Предыдущего changelog нет: ориентируйся на правила выше."

  const worktree = context.worktree
    ? [
        "Незакоммиченные изменения (часть этого же релиза):",
        context.worktree.summary,
        context.worktree.diffStat ? `Изменённые строки:\n${context.worktree.diffStat}` : "",
      ].filter(Boolean).join("\n")
    : ""

  const parts = [
    `Версия: ${context.version} (${context.channel === "stable" ? "stable" : "beta/pre-release"}).`,
    context.previousVersion ? `Предыдущая версия: ${context.previousVersion}.` : "Предыдущей версии нет.",
    `Диапазон изменений: ${context.range}. Коммитов: ${context.commits.length}.`,
    "",
    reference,
    "",
    "Коммиты релиза:",
    commits || "- (коммитов не найдено)",
  ]
  if (worktree) parts.push("", worktree)
  parts.push(
    "",
    "Статистика изменённых файлов (для понимания масштаба, не для пересказа):",
    context.diffStat || "(нет данных)",
    "",
    "Сгенерируй разделы changelog.",
  )
  return { system, user: parts.join("\n") }
}

/** Модель иногда оборачивает ответ в ``` или добавляет вступление до первого раздела. */
export function sanitizeChangelog(raw: string): string {
  let text = raw.replace(/\r\n/g, "\n").trim()
  text = text.replace(/^```[a-zA-Z]*\n?/, "").replace(/\n?```$/, "").trim()

  const allowed = new Set<string>(CHANGELOG_SECTIONS)
  const blocks = new Map<string, string[]>()
  let current: string[] | null = null
  // Незнакомый раздел модели отбрасывается целиком вместе с содержимым, а не приклеивается к предыдущему.
  let skip = false
  for (const line of text.split("\n")) {
    const heading = /^##\s+(.+?)\s*$/.exec(line)
    if (heading) {
      const normalized = `## ${heading[1]}`
      if (!allowed.has(normalized)) {
        skip = true
        current = null
        continue
      }
      skip = false
      if (!blocks.has(normalized)) blocks.set(normalized, [])
      current = blocks.get(normalized)!
      continue
    }
    if (skip || !current) continue
    // Модель иногда добавляет подзаголовки внутри разделов — они ломают структуру релиза.
    if (/^###\s/.test(line)) continue
    current.push(line.replace(/\s+$/, ""))
  }

  // Порядок разделов задаёт код, а не модель; пустые и без пунктов отбрасываются.
  const sections = CHANGELOG_SECTIONS
    .map((header) => ({ header, body: (blocks.get(header) ?? []).join("\n").trim() }))
    .filter((section) => /^\s*-\s/m.test(section.body))
    .map((section) => `${section.header}\n\n${section.body}`)

  if (!sections.length) throw new Error("Модель вернула пустой changelog без пунктов")
  return sections.join("\n\n") + "\n"
}

const INTRO_MIN = 80
const INTRO_MAX = 900

/**
 * Вступление для файла CHANGELOG-<version>.md: модель пишет его перед первым
 * разделом. Тело релиза его не содержит — sanitizeChangelog отбрасывает всё
 * до первого заголовка, поэтому вступление вынимаем отдельно и с проверкой.
 */
export function splitIntro(raw: string): string | null {
  const text = raw.replace(/\r\n/g, "\n").replace(/^```[a-zA-Z]*\n?/, "").trim()
  const firstSection = text.search(/^##\s/m)
  if (firstSection <= 0) return null
  const block = text.slice(0, firstSection)
  const lines = block
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("```") && !line.startsWith("#"))
  const intro = lines.join(" ").replace(/[ \t]+/g, " ").trim()
  // Служебные фразы модели вступлением не считаются.
  if (intro.length < INTRO_MIN || intro.length > INTRO_MAX) return null
  if (/^(вот|ниже|конечно|разумеется|changelog|изменения\b|обновление\b)/i.test(intro)) return null
  if (intro.split(/(?<=[.!?])\s+/).filter(Boolean).length > 4) return null
  return intro
}

export interface GenerateOptions {
  fetchImpl?: typeof fetch
  env?: NodeJS.ProcessEnv
  /** Для тестов: вместо ожидания используется реальный таймер, но с коротким значением. */
  sleep?: (ms: number) => Promise<void>
}

export interface GenerateResult {
  markdown: string
  /** Вступление для файла CHANGELOG-<version>.md, если модель его дала. */
  intro: string | null
  model: string
  usage: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } | null
  attempts: number
  ms: number
}

function retryable(status: number): boolean {
  return status === 408 || status === 409 || status === 425 || status === 429 || status >= 500
}

export async function generateChangelog(
  context: ChangelogContext,
  config: AiChangelogConfig,
  { fetchImpl = fetch, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }: GenerateOptions = {},
): Promise<GenerateResult> {
  const { system, user } = buildPrompt(context)
  const body = JSON.stringify({
    model: config.model,
    messages: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
    temperature: config.temperature,
    max_tokens: config.maxTokens,
    stream: false,
  })

  const started = Date.now()
  let lastError: Error | null = null
  for (let attempt = 0; attempt <= config.retries; attempt += 1) {
    // Релей рвёт соединение при частых запросах: пауза растёт, но остаётся в разумных пределах.
    if (attempt > 0) await sleep(Math.min(30_000, 2_000 * 2 ** (attempt - 1)))
    try {
      const response = await fetchImpl(chatCompletionsUrl(config.baseUrl), {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${config.apiKey}`,
          accept: "application/json",
        },
        body,
        signal: AbortSignal.timeout(config.timeoutMs),
      })
      const text = await response.text()
      if (!response.ok) {
        const error = new Error(`AI changelog API ответил ${response.status}: ${text.slice(0, 500)}`)
        if (retryable(response.status) && attempt < config.retries) {
          lastError = error
          continue
        }
        throw error
      }
      let payload: unknown
      try {
        payload = JSON.parse(text)
      } catch {
        throw new Error(`AI changelog API вернул не JSON: ${text.slice(0, 200)}`)
      }
      const content = (payload as { choices?: Array<{ message?: { content?: unknown } }> }).choices?.[0]?.message?.content
      if (typeof content !== "string" || !content.trim()) throw new Error("AI changelog API вернул пустой ответ")
      const usage = (payload as { usage?: GenerateResult["usage"] }).usage ?? null
      return {
        markdown: sanitizeChangelog(content),
        intro: splitIntro(content),
        model: (payload as { model?: string }).model ?? config.model,
        usage,
        attempts: attempt + 1,
        ms: Date.now() - started,
      }
    } catch (error) {
      const wrapped = error instanceof Error ? error : new Error(String(error))
      lastError = wrapped
      // Сетевые сбои и таймауты повторяем, ошибки формата — нет.
      const transient = /fetch|network|timeout|aborted|ECONN|ETIMEDOUT|socket/i.test(wrapped.message)
      if (!transient || attempt >= config.retries) break
    }
  }
  throw lastError ?? new Error("AI changelog: неизвестная ошибка")
}
