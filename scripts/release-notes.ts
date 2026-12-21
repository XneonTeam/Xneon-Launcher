import assert from "node:assert/strict"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { dirname } from "node:path"
import packageJson from "../package.json"
import {
  aiChangelogConfig,
  collectChangelogContext,
  deterministicChangelog,
  generateChangelog,
  redactSecrets,
} from "./ai-changelog"
import { publicationNames } from "./ci-pipeline"
import { resolveRepositoryIdentity } from "./repository-identity"
// Simple Icons больше не отдаёт логотип Windows по имени; встраиваем SVG в Shields.
const windowsLogo = encodeURIComponent('data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="white" d="M1 1h10v10H1zm12 0h10v10H13zM1 13h10v10H1zm12 0h10v10H13z"/></svg>').toString('base64'))

interface PublicationLayout {
  /** Блок `## Downloads` без самого заголовка. */
  downloads: string
  /** Служебные файлы, которые прячутся в `<details>` в конце тела релиза. */
  technical: string[]
}

/** Ссылки только на allowlist текущего канала, а не на предполагаемые имена файлов. */
function publicationLayout(version: string, repository: string): PublicationLayout {
  const names = publicationNames(version)
  const base = `https://github.com/${repository}/releases/download/v${version}/`
  const groups: Record<string, string[]> = { Windows: [], macOS: [], Linux: [], Android: [] }
  const technical: string[] = []
  const ordered = [...names].sort((a, b) => Number(!a.endsWith('.exe')) - Number(!b.endsWith('.exe')) || a.localeCompare(b))
  for (const file of ordered) {
    if ((file.endsWith('-setup.zip') || file.endsWith('-setup.tar.gz')) && !version.includes('-')) {
      technical.push(file)
      continue
    }
    let platform: string, label: string, logo: string
    if (file.endsWith("-win-x64.exe")) [platform, label, logo] = ["Windows", "Setup-x64", windowsLogo]
    else if (file.endsWith("-portable.zip")) [platform, label, logo] = ["Windows", "Portable-x64", windowsLogo]
    else if (file.includes("win-x64") && file.endsWith(".zip")) [platform, label, logo] = ["Windows", "SDK_Setup-x64", windowsLogo]
    else if (file.endsWith(".dmg")) [platform, label, logo] = ["macOS", `DMG-${file.includes("arm64") ? "Apple_Silicon" : "Intel_x64"}`, "apple"]
    else if (/\.(?:deb|rpm|pacman|AppImage|xz)$/.test(file)) [platform, label, logo] = ["Linux", `${file.endsWith('.tar.xz') ? 'tar.xz' : file.split('.').pop()}-x64`, "linux"]
    else if (file.endsWith("-setup.tar.gz")) [platform, label, logo] = ["Linux", "SDK_Setup-x64", "linux"]
    else if (file.endsWith("-android-arm64.apk")) [platform, label, logo] = ["Android", "APK-arm64", "android"]
    else if (file.endsWith("-android-arm64-sources.zip")) { technical.push(file); continue }
    else { technical.push(file); continue }
    groups[platform].push(`[![${label}](https://img.shields.io/badge/${label}-2d7d9a?logo=${logo})](${base}${file})`)
  }
  const downloads = Object.entries(groups)
    .filter(([, badges]) => badges.length)
    .map(([name, badges]) => `### ${name}\n${badges.join(" ")}`)
    .join("\n\n")
  return { downloads, technical }
}

function technicalDetails(version: string, repository: string, technical: string[]): string {
  const base = `https://github.com/${repository}/releases/download/v${version}/`
  return `<details>\n<summary>Служебные файлы и дополнительные SDK-установщики</summary>\n\n${[...technical, 'SHA256SUMS.txt'].map(file => `- [${file}](${base}${file})`).join('\n')}\n\n</details>`
}

/** Детерминированное тело релиза: загрузки всех платформ плюс changelog по conventional commits. */
export function releaseNotes(version: string, subjects: string[], repository = resolveRepositoryIdentity()): string {
  return releaseNotesWithChangelog(version, deterministicChangelog(subjects), repository)
}

/** Тело релиза с разделами от модели: загрузки и служебные файлы остаются детерминированными. */
export function releaseNotesWithChangelog(version: string, changelog: string, repository = resolveRepositoryIdentity()): string {
  const { downloads, technical } = publicationLayout(version, repository)
  return `## Downloads\n\n${downloads}\n\n${changelog.trim()}\n\n${technicalDetails(version, repository, technical)}\n`
}

function argument(name: string): string | undefined {
  const index = Bun.argv.indexOf(name)
  if (index < 0) return undefined
  const value = Bun.argv[index + 1]
  return value && !value.startsWith("--") ? value : undefined
}

/** Полноценный `CHANGELOG-<version>.md`: шапка, вступление и те же разделы, что в теле релиза. */
export function changelogDocument(
  version: string,
  previousVersion: string | null,
  changelog: string,
  repository = resolveRepositoryIdentity(),
  intro: string | null = null,
): string {
  const parts = [`# Xneon Launcher ${version}`, ""]
  if (intro) parts.push(intro, "")
  if (previousVersion) parts.push(`Изменения перечислены относительно версии **${previousVersion}**.`, "")
  if (version.includes("-")) {
    parts.push("Это предварительная сборка: она публикуется в канале beta и переходит в stable после проверки.", "")
  }
  parts.push(
    `**Скачать:** [GitHub Releases](https://github.com/${repository}/releases/tag/v${version}) · **Официальный сайт:** [https://launcher.xneon.org/](https://launcher.xneon.org/)`,
    "",
    "---",
    "",
    changelog.trim(),
    "",
  )
  return parts.join("\n")
}

/** Индекс `CHANGELOG.md`: новая запись сверху, текущая версия — только для стабильного релиза. */
export function updateChangelogIndex(index: string, version: string): string {
  const canary = version.includes("-")
  const link = `- [${version}](CHANGELOG-${version}.md)${canary ? " — pre-release" : ""}`
  let next = index.replace(/\r\n/g, "\n")

  if (!canary) {
    next = next.replace(/(Текущая версия лаунчера — \*\*)[^*]+(\*\*)/, `$1${version}$2`)
  }

  // Повторный прогон не должен дублировать строку.
  const escaped = version.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  const existing = new RegExp(`^- \\[${escaped}\\]\\(CHANGELOG-${escaped}\\.md\\).*$`, "m")
  if (existing.test(next)) return next.replace(existing, link)
  const firstEntry = next.search(/^-\s/m)
  if (firstEntry < 0) return `${next.trimEnd()}\n\n${link}\n`
  next = `${next.slice(0, firstEntry)}${link}\n${next.slice(firstEntry)}`
  return next.endsWith("\n") ? next : `${next}\n`
}

if (import.meta.main) {
  const output = Bun.argv[2]
  assert.ok(output, "Usage: release-notes.ts <output.md>")
  await mkdir(dirname(output), { recursive: true })
  const version = packageJson.version
  const context = await collectChangelogContext({
    version,
    cwd: process.cwd(),
    // `--worktree` включает ещё не закоммиченные правки: удобно для предпросмотра.
    includeWorktree: Bun.argv.includes("--worktree"),
  })
  const config = aiChangelogConfig()
  const documentPath = argument("--document")
  const indexPath = argument("--index")

  /** Тело релиза и файл версии получают один и тот же changelog; файл и индекс пишутся всегда. */
  const publish = async (changelog: string, intro: string | null) => {
    await writeFile(output, releaseNotesWithChangelog(version, changelog))
    if (!documentPath) return
    await writeFile(documentPath, changelogDocument(version, context.previousVersion, changelog, undefined, intro))
    console.log(`[release-notes] файл changelog: ${documentPath}${intro ? "" : " (без вступления)"}`)
    if (!indexPath) return
    const index = await readFile(indexPath, "utf8").catch(() => "# Changelog\n")
    await writeFile(indexPath, updateChangelogIndex(index, version))
    console.log(`[release-notes] индекс обновлён: ${indexPath}`)
  }

  const fallback = () => deterministicChangelog(context.commits.map((commit) => commit.subject))

  if (!config) {
    console.warn("[release-notes] XNLC_AI_CHANGELOG_API_KEY не задан — changelog собирает встроенный генератор по conventional commits.")
    await publish(fallback(), null)
  } else {
    try {
      const result = await generateChangelog(context, config)
      const usage = result.usage ? `, токены: ${result.usage.prompt_tokens ?? "?"}+${result.usage.completion_tokens ?? "?"}` : ""
      console.log(`[release-notes] changelog от ${result.model} за ${result.ms} мс, попыток: ${result.attempts}${usage}`)
      await publish(result.markdown, result.intro)
    } catch (error) {
      const message = redactSecrets(error instanceof Error ? error.message : String(error), config.apiKey)
      if (process.env.XNLC_AI_CHANGELOG_REQUIRED === "1") throw new Error(message)
      // Сбой модели не должен блокировать подписанный релиз: публикуем детерминированный changelog.
      console.warn(`[release-notes] AI changelog недоступен, используется встроенный генератор: ${message}`)
      await publish(fallback(), null)
    }
  }
}
