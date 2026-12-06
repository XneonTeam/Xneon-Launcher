import { registerShutdownTask, SHUTDOWN_PRIORITY } from "../platform/shutdown"
import { app } from "../platform/desktop"
import { initDatabaseCore, flushDatabase, flushDatabaseSync, closeDatabase, isDbFallbackMode, getLauncherDirectory } from "./core"
import { initializeSchema, SCHEMA_VERSION } from "./migrations"
import { loadAccounts, saveAccount, removeAccount, reorderAccounts, type DbAccount } from "./accounts"
import { loadBuilds, loadBuildsLight, loadBuildContent, saveAllBuilds, insertBuild, updateBuildPlaytime, updateBuildFields, deleteBuild, findBuildByName, findBuildById, type BuildJson, type BuildLightJson } from "./builds"
import { clearSettingsCache, getSetting, setSetting } from "./settings"
import { getCloudConfig, setCloudConfig, removeCloudConfig } from "./cloud"
import { getResources, getResourcesForSources, resourceSourceKey, upsertResource, upsertResources, updateResourceIcons, setResourceCurseforge, setResourcesCurseforge, setResourcesCurseforgeFingerprints, markResourcesCurseforgeChecked, type ResourceRow } from "./resources"
import { getFileSnapshots, upsertFileSnapshot, upsertFileSnapshots, type FileSnapshotRow } from "./snapshots"
import { loadSkinLibrary, saveSkinToLibrary, deleteSkinFromLibrary, updateSkinVariant, updateSkinCapeId, updateSkinName, findLibrarySkinBySource, findLibrarySkinById, type SkinLibraryRow } from "./skins"
import { listMcServers, listTrashedMcServers, getMcServer, createMcServer, updateMcServer, softDeleteMcServer, restoreMcServer, purgeTrashedMcServers, deleteMcServer, type McServerRow } from "./mc-servers"
import { addGameSession, listGameSessions, listGameSessionsInRange, deleteGameSessionsForDeletedBuild, deleteOrphanGameSessions, addServerSession, listServerSessions, listServerSessionsInRange, deleteServerSessionsForDeletedServer, deleteOrphanServerSessions, type GameSessionRow, type ServerSessionRow } from "./stats"
import { loadAuthServers, getAuthServer, saveAuthServer, deleteAuthServer, findAccountsByServer, authServerToSummary } from "./auth-servers"

export { loadAuthServers, getAuthServer, saveAuthServer, deleteAuthServer, findAccountsByServer, authServerToSummary }

export type { DbAccount, BuildJson, BuildLightJson, ResourceRow, FileSnapshotRow, SkinLibraryRow, McServerRow, GameSessionRow, ServerSessionRow }

export function isUsingFallbackStorage(): boolean {
  return isDbFallbackMode()
}

export async function initDatabase(): Promise<void> {
  await initDatabaseCore(SCHEMA_VERSION)
  try {
    initializeSchema()
    clearSettingsCache()
  } catch (error) {
    closeDatabase()
    throw error
  }
  // Уборка осиротевшей статистики сборок живёт в main (`cleanupOrphanGameSessions`):
  // ей нужен каталог инстансов и снапшоты корзины, а настройка `instancesPath`
  // читается из уже инициализированной БД.
  // То же для серверов: у `server_sessions` нет FK с каскадом, поэтому удаления
  // до появления очистки оставили сирот.
  try {
    const removedServerSessions = await deleteOrphanServerSessions()
    if (removedServerSessions > 0) console.log(`[DB] Очищено записей статистики удалённых серверов: ${removedServerSessions}`)
  } catch (error) {
    console.error("[DB] Не удалось очистить статистику удалённых серверов:", error)
  }
}

export const dbHelpers = {
  loadAccounts,
  saveAccount,
  removeAccount,
  reorderAccounts,
  loadBuilds,
  loadBuildsLight,
  loadBuildContent,
  findBuildByName,
  findBuildById,
  saveAllBuilds,
  insertBuild,
  updateBuildPlaytime,
  updateBuildFields,
  deleteBuild,
  getLauncherDirectory,
  getSetting,
  setSetting,
  getCloudConfig,
  setCloudConfig,
  removeCloudConfig,
  getResources,
  getResourcesForSources,
  resourceSourceKey,
  upsertResource,
  upsertResources,
  updateResourceIcons,
  setResourceCurseforge,
  setResourcesCurseforge,
  setResourcesCurseforgeFingerprints,
  markResourcesCurseforgeChecked,
  getFileSnapshots,
  upsertFileSnapshot,
  upsertFileSnapshots,
  loadSkinLibrary,
  saveSkinToLibrary,
  deleteSkinFromLibrary,
  updateSkinVariant,
  updateSkinCapeId,
  updateSkinName,
  findLibrarySkinBySource,
  findLibrarySkinById,
  listMcServers,
  listTrashedMcServers,
  getMcServer,
  createMcServer,
  updateMcServer,
  softDeleteMcServer,
  restoreMcServer,
  purgeTrashedMcServers,
  deleteMcServer,
  addGameSession,
  listGameSessions,
  listGameSessionsInRange,
  deleteGameSessionsForDeletedBuild,
  deleteOrphanGameSessions,
  deleteServerSessionsForDeletedServer,
  deleteOrphanServerSessions,
  addServerSession,
  listServerSessions,
  listServerSessionsInRange,
  // Authlib-Injector: authorization servers
  loadAuthServers,
  getAuthServer,
  saveAuthServer,
  deleteAuthServer,
  findAccountsByServer,
  authServerToSummary,
}

process.once("beforeExit", flushDatabase)
process.once("exit", flushDatabaseSync)
registerShutdownTask("sqlite", reason => {
  // Update использует строгий checkpoint/close с возможностью reopen при отказе SDK.
  if (reason === "update") return
  // Чекпойнт WAL в основной файл и закрытие соединения — данные на диске
  // в согласованном виде даже без graceful shutdown.
  flushDatabaseSync()
  closeDatabase()
}, { priority: SHUTDOWN_PRIORITY.database })

// Последняя синхронная страховка при истечении общего deadline: не запускает
// второй shutdown и не предотвращает выход, закрытие соединения идемпотентно.
app.on("will-quit", closeDatabase)
