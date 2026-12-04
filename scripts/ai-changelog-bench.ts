import { mkdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import packageJson from "../package.json"
import {
  aiChangelogConfig,
  buildPrompt,
  collectChangelogContext,
  collectCommits,
  collectDiffStat,
  collectWorktree,
  generateChangelog,
  gitRunner,
  readPreviousChangelog,
  redactSecrets,
  sanitizeChangelog,
  type ChangelogContext,
} from "./ai-changelog"

/**
 * Локальный прогон AI-changelog без GitHub Actions.
 *
 * `bun scripts/ai-changelog-bench.ts 20` — столько раз сгенерировать changelog
 * для текущего диапазона и сложить варианты в .local-research/ai-changelog.
 * Ключ берётся из .env (Bun подхватывает его сам) и в вывод не попадает.
 */

const outRoot = ".local-research/ai-changelog"

function argument(name: string): string | undefined {
  const index = Bun.argv.indexOf(name)
  return index > 0 ? Bun.argv[index + 1] : undefined
}

const runsArgument = Number(Bun.argv[2])
const runs = Number.isInteger(runsArgument) && runsArgument > 0 ? Math.min(runsArgument, 100) : 5
const version = argument("--version") ?? packageJson.version
const rangeOverride = argument("--range")
const referenceFile = argument("--reference")
const temperatureOverride = Number(argument("--temperature"))
const includeWorktree = Bun.argv.includes("--worktree")
const outDir = path.resolve(outRoot, `${version}-${new Date().toISOString().replace(/[:.]/g, "-")}`)

function significantWords(line: string): string[] {
  return line
    .toLowerCase()
    .replace(/[`*_\[\]()«»"'—–:,.!?]/g, " ")
    .split(/\s+/)
    .filter((word) => word.length >= 5)
}

/** Грубая проверка полноты: какие темы из эталонного changelog вообще не попали в вариант. */
function coverage(reference: string, generated: string): { total: number; covered: number; missing: string[] } {
  const generatedWords = new Set(significantWords(generated))
  const topics = [...reference.matchAll(/^\s*-\s*(?:[^\p{L}\p{N}]*)\*\*(.+?)\*\*/gmu)].map((match) => match[1].trim())
  const missing: string[] = []
  let covered = 0
  for (const topic of topics) {
    const words = significantWords(topic)
    if (!words.length) continue
    const hits = words.filter((word) => generatedWords.has(word)).length
    if (hits / words.length >= 0.5) covered += 1
    else missing.push(topic)
  }
  return { total: topics.length, covered, missing }
}

function bullets(markdown: string): number {
  return markdown.split("\n").filter((line) => /^\s*-\s/.test(line)).length
}

function sections(markdown: string): string[] {
  return markdown.split("\n").filter((line) => line.startsWith("## ")).map((line) => line.slice(3))
}

function duplicates(markdown: string): number {
  const lines = markdown.split("\n").filter((line) => /^\s*-\s/.test(line)).map((line) => line.trim())
  return lines.length - new Set(lines).size
}

async function collectContext(): Promise<ChangelogContext> {
  if (!rangeOverride) return collectChangelogContext({ version, cwd: process.cwd(), includeWorktree })
  const git = gitRunner(process.cwd())
  const previous = rangeOverride.split("..")[0].replace(/^v/, "")
  return {
    version,
    channel: version.includes("-") ? "canary" : "stable",
    previousVersion: previous || null,
    range: rangeOverride,
    commits: collectCommits(git, rangeOverride),
    diffStat: collectDiffStat(git, rangeOverride),
    worktree: includeWorktree ? collectWorktree(git) : null,
    // Образец стиля — changelog прошлой версии, а не тот, который оцениваем.
    previousChangelog: await readPreviousChangelog(process.cwd(), previous || null),
  }
}

const config = aiChangelogConfig()
if (!config) {
  console.error("XNLC_AI_CHANGELOG_API_KEY не задан. Добавьте ключ в .env и повторите.")
  process.exit(2)
}
if (Number.isFinite(temperatureOverride) && temperatureOverride >= 0 && temperatureOverride <= 2) {
  config.temperature = temperatureOverride
}

const context = await collectContext()
if (!context.commits.length) {
  console.error(`В диапазоне ${context.range} нет коммитов.`)
  process.exit(2)
}

// Эталон задаётся только явно: иначе покрытие сравнивалось бы с чужим релизом.
const reference = referenceFile ? await readFile(referenceFile, "utf8") : ""

await mkdir(outDir, { recursive: true })
const prompt = buildPrompt(context)
await writeFile(path.join(outDir, "prompt.txt"), `SYSTEM\n${prompt.system}\n\nUSER\n${prompt.user}`)
await writeFile(path.join(outDir, "commits.md"), context.commits.map((commit) => `- ${commit.subject}`).join("\n"))

console.log(`Модель: ${config.model}`)
console.log(`Диапазон: ${context.range}, коммитов: ${context.commits.length}, версия: ${version}`)
console.log(`Рабочее дерево: ${context.worktree ? `${context.worktree.files.length} файлов` : "не включено"}`)
console.log(`Варианты: ${outDir}`)
console.log("")
console.log(`${"№".padStart(3)} ${"симв".padStart(6)} ${"пунк".padStart(5)} ${"раз".padStart(4)} ${"дубл".padStart(5)} ${"покр".padStart(6)} ${"ток".padStart(9)} ${"мс".padStart(7)}  разделы`)

const started = Date.now()
const rows: Array<Record<string, unknown>> = []
const maxAttempts = Math.max(runs, Number(argument("--max-attempts")) || runs * 3)
let produced = 0
let attempts = 0
while (produced < runs && attempts < maxAttempts) {
  attempts += 1
  const at = Date.now()
  try {
    const result = await generateChangelog(context, config)
    // Повторная проверка: даже если API вернул мусор, файл пишется только после sanitize.
    const markdown = sanitizeChangelog(result.markdown)
    produced += 1
    const file = path.join(outDir, `run-${String(produced).padStart(2, "0")}.md`)
    await writeFile(file, markdown)
    // Вступление в тело релиза не попадает, но нужно для файла CHANGELOG-<version>.md.
    if (result.intro) await writeFile(path.join(outDir, `run-${String(produced).padStart(2, "0")}.intro.md`), result.intro)
    const cover = reference ? coverage(reference, markdown) : null
    const tokens = (result.usage?.prompt_tokens ?? 0) + (result.usage?.completion_tokens ?? 0)
    const row = {
      run: produced,
      attempt: attempts,
      file,
      chars: markdown.length,
      bullets: bullets(markdown),
      sections: sections(markdown),
      duplicates: duplicates(markdown),
      coverage: cover,
      intro: result.intro,
      tokens,
      ms: result.ms,
      attempts: result.attempts,
    }
    rows.push(row)
    const coverText = cover ? `${cover.covered}/${cover.total}` : "—"
    console.log(
      `${String(produced).padStart(3)} ${String(markdown.length).padStart(6)} ${String(row.bullets).padStart(5)} ${String(row.sections.length).padStart(4)} ` +
      `${String(row.duplicates).padStart(5)} ${coverText.padStart(6)} ${String(tokens || "?").padStart(9)} ${String(result.ms).padStart(7)}  ${row.sections.join(" / ")}`,
    )
    // Релей ограничивает частоту запросов: между вариантами полезно выдержать паузу.
    const delay = Number(argument("--delay"))
    if (produced < runs && Number.isFinite(delay) && delay > 0) await Bun.sleep(delay)
  } catch (error) {
    const message = redactSecrets(error instanceof Error ? error.message : String(error), config.apiKey)
    rows.push({ attempt: attempts, error: message, ms: Date.now() - at })
    console.error(`${String(attempts).padStart(3)}  ошибка: ${message}`)
    // Сетевой сбой релея не должен обрывать серию: ждём и пробуем снова до лимита попыток.
    if (attempts < maxAttempts) await Bun.sleep(15_000)
  }
}

const failures = rows.filter((row) => "error" in row).length
const bulletCounts = rows.flatMap((row) => (typeof row.bullets === "number" ? [row.bullets] : []))
const coverages = rows.flatMap((row) => (row.coverage ? [row.coverage as { covered: number; total: number }] : []))
const summary = {
  model: config.model,
  range: context.range,
  version,
  runs,
  produced,
  attempts,
  failures,
  worktreeFiles: context.worktree?.files.length ?? 0,
  seconds: Math.round((Date.now() - started) / 1000),
  bullets: bulletCounts.length ? { min: Math.min(...bulletCounts), max: Math.max(...bulletCounts) } : null,
  intros: rows.filter((row) => typeof row.intro === "string" && row.intro).length,
  coverage: coverages.length
    ? { min: Math.min(...coverages.map((item) => item.covered)), max: Math.max(...coverages.map((item) => item.covered)), total: coverages[0].total }
    : null,
  rows,
}
await writeFile(path.join(outDir, "summary.json"), JSON.stringify(summary, null, 2))

console.log("")
console.log(`Готово: ${produced}/${runs} вариантов за ${summary.seconds} с, попыток: ${attempts}, сбоев: ${failures}. Сводка: ${path.join(outDir, "summary.json")}`)
if (produced < runs) process.exitCode = 1
