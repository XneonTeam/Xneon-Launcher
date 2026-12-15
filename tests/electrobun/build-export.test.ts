import { describe, expect, test } from "bun:test"
import {
  createCurseForgeManifest,
  createExportFilter,
  createModrinthIndex,
  createSelectionFilter,
  curseForgeLoaderId,
  isExcludedExportName,
  isHiddenExportPath,
  modrinthDependencies,
  modrinthVersionId,
  normalizeBlockedPaths,
  packVersion,
  renderModlistHtml,
  type ModrinthIndexFile,
} from "../../electrobun/main/builds/export-manifest"

describe("build export manifests", () => {
  test("зависимости mrpack соответствуют загрузчику и версии игры", () => {
    expect(modrinthDependencies({ version: "1.21.1", modLoader: "fabric", loaderVersion: "0.16.9" }))
      .toEqual({ minecraft: "1.21.1", "fabric-loader": "0.16.9" })
    expect(modrinthDependencies({ version: "1.20.1", modLoader: "forge", loaderVersion: "47.2.0" }))
      .toEqual({ minecraft: "1.20.1", forge: "47.2.0" })
    expect(modrinthDependencies({ version: "1.21", modLoader: "neoforge", loaderVersion: "21.1.80" }))
      .toEqual({ minecraft: "1.21", neoforge: "21.1.80" })
    expect(modrinthDependencies({ version: "1.20.4", modLoader: "quilt", loaderVersion: "0.23.1" }))
      .toEqual({ minecraft: "1.20.4", "quilt-loader": "0.23.1" })
    // Без версии загрузчика остаётся только Minecraft, без пустых ключей.
    expect(modrinthDependencies({ version: "1.21", modLoader: "fabric" })).toEqual({ minecraft: "1.21" })
    expect(modrinthDependencies({ version: "1.21", modLoader: "vanilla" })).toEqual({ minecraft: "1.21" })
    expect(modrinthDependencies(null)).toEqual({})
  })

  test("id загрузчика CurseForge учитывает двойной префикс NeoForge на 1.20.1", () => {
    expect(curseForgeLoaderId({ modLoader: "fabric", loaderVersion: "0.16.9" })).toBe("fabric-0.16.9")
    expect(curseForgeLoaderId({ modLoader: "forge", loaderVersion: "47.2.0" })).toBe("forge-47.2.0")
    expect(curseForgeLoaderId({ version: "1.21", modLoader: "neoforge", loaderVersion: "21.1.80" })).toBe("neoforge-21.1.80")
    expect(curseForgeLoaderId({ version: "1.20.1", modLoader: "neoforge", loaderVersion: "20.1.100" })).toBe("neoforge-1.20.1-20.1.100")
    expect(curseForgeLoaderId({ version: "1.21", modLoader: "vanilla", loaderVersion: "1.0" })).toBeNull()
    expect(curseForgeLoaderId({ modLoader: "fabric" })).toBeNull()
  })

  test("версия модпака берётся из id, затем версии, затем 1.0.0", () => {
    expect(packVersion({ modpackVersion: "2.4.0" })).toBe("2.4.0")
    expect(packVersion({ modpackVersion: "   " })).toBe("1.0.0")
    expect(packVersion(null)).toBe("1.0.0")
    expect(modrinthVersionId({ modpackVersionId: "abc123", modpackVersion: "2.4.0" })).toBe("abc123")
    expect(modrinthVersionId({ modpackVersion: "2.4.0" })).toBe("2.4.0")
    expect(modrinthVersionId({})).toBe("1.0.0")
  })

  test("фильтр выбора берёт реальные папки, включая созданные модами, и не берёт служебные", () => {
    const include = createSelectionFilter(["mods", "coremods", "saves"])
    expect(include("mods/example.jar")).toBe(true)
    expect(include("coremods")).toBe(true)
    expect(include("coremods/asm/foo.class")).toBe(true)
    expect(include("saves/World/level.dat")).toBe(true)
    // Не выбрано пользователем.
    expect(include("resourcepacks/pack.zip")).toBe(false)
    // Служебные каталоги и кэши не попадают, даже если попали в выбор.
    const withService = createSelectionFilter(["mods", "logs", "versions", ".fabric"])
    expect(withService("logs/latest.log")).toBe(false)
    expect(withService("versions/1.21/client.jar")).toBe(false)
    expect(withService(".fabric/launch")).toBe(false)
    expect(withService("mods/example.jar")).toBe(true)
  })

  test("служебные имена распознаются без учёта регистра", () => {
    for (const name of ["logs", "crash-reports", ".cache", ".fabric", ".quilt", "versions", "libraries", "assets", ".xnlc-modpack", ".DS_Store", "Thumbs.db"]) {
      expect(isExcludedExportName(name)).toBe(true)
    }
    for (const name of ["mods", "coremods", "saves", "screenshots", "shaderpacks"]) {
      expect(isExcludedExportName(name)).toBe(false)
    }
  })

  test("дерево выбора прячет то же, что Prism Launcher", () => {
    // Служебные каталоги — только в корне сборки.
    for (const path of ["logs", "logs/latest.log", "crash-reports", ".cache", ".fabric", ".quilt", "config/.cache"]) {
      expect(isHiddenExportPath(path)).toBe(path !== "config/.cache")
    }
    // Мусор ОС — по имени на любой глубине.
    expect(isHiddenExportPath("mods/.DS_Store")).toBe(true)
    expect(isHiddenExportPath("saves/World/thumbs.db")).toBe(true)
    expect(isHiddenExportPath("mods/example.jar")).toBe(false)
    expect(isHiddenExportPath("coremods/asm/foo.class")).toBe(false)
  })

  test("исключения .packignore отсекают папки и файлы на любой глубине", () => {
    const blocked = normalizeBlockedPaths([" mods\\broken.jar ", "./config/bad", "config/bad", ""])
    expect(blocked).toEqual(["mods/broken.jar", "config/bad"])
    const include = createExportFilter({ blocked })
    expect(include("mods/example.jar")).toBe(true)
    expect(include("mods/broken.jar")).toBe(false)
    expect(include("mods/sub/broken.jar")).toBe(true)
    expect(include("config/bad")).toBe(false)
    expect(include("config/bad/options.txt")).toBe(false)
    expect(include("config/good/options.txt")).toBe(true)
    // Служебное не попадает никогда, даже если не исключено вручную.
    expect(include("logs/latest.log")).toBe(false)
    expect(include(".packignore")).toBe(false)

    // Категории ограничивают верхний уровень, исключения продолжают работать.
    const both = createExportFilter({ selection: ["mods", "config"], blocked: ["config/bad"] })
    expect(both("mods/example.jar")).toBe(true)
    expect(both("saves/World/level.dat")).toBe(false)
    expect(both("config/bad/options.txt")).toBe(false)
    expect(both("config/good/options.txt")).toBe(true)
  })

  test("mrpack-манифест собирается из файлов, метаданных и зависимостей", () => {
    const files: ModrinthIndexFile[] = [{
      path: "mods/example.jar",
      hashes: { sha1: "a".repeat(40), sha512: "b".repeat(128) },
      downloads: ["https://cdn.example.test/example.jar"],
      fileSize: 42,
      env: { client: "required", server: "required" },
    }]
    const index = createModrinthIndex({
      name: "Test Pack",
      meta: {
        description: "Описание",
        version: "1.21.1",
        modLoader: "fabric",
        loaderVersion: "0.16.9",
        modpackVersion: "1.2.0",
        modpackVersionId: "version-1.2.0",
      },
      files,
    })
    expect(index).toEqual({
      formatVersion: 1,
      game: "minecraft",
      name: "Test Pack",
      versionId: "version-1.2.0",
      summary: "Описание",
      files,
      dependencies: { minecraft: "1.21.1", "fabric-loader": "0.16.9" },
    })
  })

  test("манифест CurseForge содержит загрузчик, overrides и список файлов", () => {
    const files = [{ projectID: 123, fileID: 456, required: true }]
    const manifest = createCurseForgeManifest({
      name: "Test Pack",
      meta: { version: "1.20.1", modLoader: "neoforge", loaderVersion: "20.1.100", modpackVersion: "2.0.0" },
      files,
    })
    expect(manifest).toEqual({
      manifestType: "minecraftModpack",
      manifestVersion: 1,
      name: "Test Pack",
      version: "2.0.0",
      author: "Xneon Launcher",
      overrides: "overrides",
      minecraft: { version: "1.20.1", modLoaders: [{ id: "neoforge-1.20.1-20.1.100", primary: true }] },
      files,
    })
  })

  test("modlist.html экранирует названия и ссылается на проекты CurseForge", () => {
    const html = renderModlistHtml("Pack <1>", [
      { title: "Example Mod", projectId: 238222 },
      { title: "A&B" },
    ])
    expect(html).toContain("Pack &lt;1&gt;")
    expect(html).toContain('href="https://www.curseforge.com/projects/238222"')
    expect(html).toContain("Example Mod")
    // Без известного проекта название остаётся текстом без рискованной ссылки.
    expect(html).toContain("<li>A&amp;B</li>")
  })
})
