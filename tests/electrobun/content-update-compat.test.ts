import { expect, test } from "bun:test"

test("обновления контента: смена версии Minecraft предлагает совместимую версию мода, в том числе откат и CurseForge вне latestFiles", () => {
  const code = `
    import { mock } from 'bun:test'
    import assert from 'node:assert/strict'
    const state = {
      build: { id: 'build', name: 'Build', version: '1.19.4', modLoader: 'fabric', source: 'local' },
      content: { mods: [], resourcepacks: [], shaders: [], installedMods: {} },
      cache: null,
      mrBatch: {},
      mrVersions: {},
      cfBatch: {},
      cfDetails: {},
      cfDetailsCalls: 0,
    }
    const db = {
      loadBuildsLight: async () => [state.build],
      loadBuildContent: async () => state.content,
      getResources: async () => [],
      getSetting: async () => state.cache,
      setSetting: async (_key, value) => { state.cache = value },
    }
    mock.module('./electrobun/db', () => ({ dbHelpers: db }))
    mock.module('./electrobun/main/builds/helpers', () => ({
      loadModsModule: async () => ({
        modrinthGetFilesByHash: async () => ({}),
        modrinthCheckUpdates: async () => state.mrBatch,
        modrinthGetVersions: async id => state.mrVersions[id] ?? [],
        curseforgeGetLatestVersionsByIds: async () => state.cfBatch,
        curseforgeGetDetails: async id => { state.cfDetailsCalls++; return { versions: state.cfDetails[id] ?? [] } },
      }),
    }))
    const { checkContentUpdates, invalidateBuildUpdatesCache } = await import('./electrobun/main/builds/update-checker.ts')

    const hashOld = 'a'.repeat(40)
    const hashNew = 'b'.repeat(40)
    const hashNewest = 'c'.repeat(40)
    const modrinthVersion = (o) => ({
      id: o.id,
      name: o.versionNumber,
      versionNumber: o.versionNumber,
      gameVersion: o.gameVersion,
      loaders: o.loaders,
      versionType: o.versionType ?? 'release',
      datePublished: o.datePublished,
      fileName: o.id + '.jar',
      files: [{ filename: o.id + '.jar', url: 'https://example.invalid/' + o.id, hashes: o.hash ? { sha1: o.hash } : {} }],
    })

    const v2 = modrinthVersion({ id: 'v2', versionNumber: '2.0.0', gameVersion: '1.20.1', loaders: ['fabric'], datePublished: '2025-01-01T00:00:00Z', hash: hashOld })
    const v1 = modrinthVersion({ id: 'v1', versionNumber: '1.5.0', gameVersion: '1.19.4', loaders: ['fabric'], datePublished: '2024-01-01T00:00:00Z', hash: hashNew })
    const v3 = modrinthVersion({ id: 'v3', versionNumber: '2.1.0', gameVersion: '1.20.1', loaders: ['fabric'], datePublished: '2025-02-01T00:00:00Z', hash: hashNewest })
    const installed = { id: hashOld, slug: 'v2.jar', name: 'Mod', version: '2.0.0', source: 'modrinth', projectId: 'p', versionId: 'v2' }

    // A. Перешли на 1.19.4: версия под неё старее установленной, но должна быть предложена.
    state.build.version = '1.19.4'
    state.build.modLoader = 'fabric'
    state.content = { mods: [installed], resourcepacks: [], shaders: [], installedMods: {} }
    state.mrVersions = { p: [v2, v1] }
    state.mrBatch = {}
    let result = await checkContentUpdates('build')
    assert.equal(result.updates.length, 1)
    assert.equal(result.updates[0].latestVersion.id, 'v1')

    // Тот же сценарий, когда batch уже вернул совместимую старую версию.
    state.mrBatch = { [hashOld]: v1 }
    result = await checkContentUpdates('build')
    assert.equal(result.updates.length, 1)
    assert.equal(result.updates[0].latestVersion.id, 'v1')

    // B. Та же версия игры: обычное обновление на более новую версию.
    state.build.version = '1.20.1'
    state.mrBatch = {}
    state.mrVersions = { p: [v2, v3] }
    let installedSameGame = { ...installed, id: 'v2', slug: 'v2.jar' }
    state.content = { mods: [installedSameGame], resourcepacks: [], shaders: [], installedMods: {} }
    result = await checkContentUpdates('build')
    assert.equal(result.updates.length, 1)
    assert.equal(result.updates[0].latestVersion.id, 'v3')

    // Установленная версия уже совместима и новее старой: откат не предлагаем.
    state.mrVersions = { p: [v2, v1] }
    state.content = { mods: [{ ...installed, id: hashOld, versionId: 'v2' }], resourcepacks: [], shaders: [], installedMods: {} }
    // installedSameGame использует id 'v2' — вернём реальный хеш, чтобы match сработал по versionId.
    state.content.mods = [{ ...installed, versionId: 'v2' }]
    result = await checkContentUpdates('build')
    assert.equal(result.updates.length, 0)

    // C. CurseForge: batch latestFiles не содержит версию под 1.19.4, полный список содержит.
    state.build.version = '1.19.4'
    state.build.modLoader = 'forge'
    const cfNew = { id: '200', name: '2.0.0', versionNumber: '2.0.0', gameVersion: '1.20.1', loaders: ['forge'], versionType: 'release', datePublished: '2025-01-01T00:00:00Z', fileName: 'cf-new.jar', files: [] }
    const cfOld = { id: '100', name: '1.5.0', versionNumber: '1.5.0', gameVersion: '1.19.4', loaders: ['forge'], versionType: 'release', datePublished: '2024-01-01T00:00:00Z', fileName: 'cf-old.jar', files: [] }
    state.content = { mods: [{ id: 'cf-file-200', slug: 'cf-new.jar', name: 'CF Mod', version: '2.0.0', source: 'curseforge', modId: 123, fileId: 200 }], resourcepacks: [], shaders: [], installedMods: {} }
    state.cfBatch = { 123: [cfNew] }
    state.cfDetails = { 123: [cfNew, cfOld] }
    state.cfDetailsCalls = 0
    result = await checkContentUpdates('build')
    assert.equal(state.cfDetailsCalls > 0, true, 'CurseForge must load full file list')
    assert.equal(result.updates.length, 1)
    assert.equal(result.updates[0].latestVersion.id, '100')

    // D. Сброс кэша после смены версии сборки.
    state.cache = JSON.stringify({ build: { buildId: 'build', channel: 'release', checkedAt: 1, updates: [] } })
    await invalidateBuildUpdatesCache('build')
    assert.equal('build' in JSON.parse(state.cache), false)
  `
  const result = Bun.spawnSync([process.execPath, "--no-env-file", "-e", code], { stdout: "pipe", stderr: "pipe" })
  expect(result.exitCode, result.stderr.toString() + result.stdout.toString()).toBe(0)
})
