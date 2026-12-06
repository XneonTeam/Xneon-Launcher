import type { ServerHistoryChange, ServerHistoryCommit, ServerHistoryFile, ServerHistoryRepository, ServerHistorySnapshot } from "@xnlc/types"
import { commonAncestor, diffGroups, mergeGroups } from "./snapshot.js"

export type {
  ServerHistoryFile,
  ServerHistorySnapshot,
  ServerHistoryActor,
  ServerHistoryCommit,
  ServerHistoryPullRequest,
  ServerHistoryRepository,
  ServerHistoryChange,
  ServerHistoryView,
  ServerHistoryCommand,
  ServerHistoryResponse,
} from "@xnlc/types"

export const emptyServerSnapshot = (): ServerHistorySnapshot => ({ files: Object.create(null), settings: Object.create(null) })

export function serverHistoryDiff(before: ServerHistorySnapshot, after: ServerHistorySnapshot): ServerHistoryChange[] {
  const files: ServerHistoryChange[] = diffGroups([{
    name: "files",
    before: before.files,
    after: after.files,
    // Файл считается тем же, пока совпадает хеш; размер/имя не важны.
    equals: (a, b) => (a as ServerHistoryFile | undefined)?.sha256 === (b as ServerHistoryFile | undefined)?.sha256,
  }]).map(change => ({ path: change.key, type: change.type, before: change.before as ServerHistoryFile | undefined, after: change.after as ServerHistoryFile | undefined }))
  const settings: ServerHistoryChange[] = diffGroups([{ name: "settings", before: before.settings, after: after.settings }])
    .map(change => ({ path: `@settings/${change.key}`, type: "modified", beforeValue: change.before, afterValue: change.after }))
  return [...files, ...settings].sort((a, b) => a.path.localeCompare(b.path))
}

export function serverBranchHistory(repo: ServerHistoryRepository, branch: string): ServerHistoryCommit[] {
  const pending = [repo.branches[branch]], seen = new Set<string>(), result: ServerHistoryCommit[] = []
  while (pending.length) {
    const id = pending.shift()!
    if (!id || seen.has(id)) continue
    seen.add(id)
    const commit = repo.commits[id]
    if (commit) { result.push(commit); pending.push(...commit.parents) }
  }
  return result
}

export function serverMergeBase(repo: ServerHistoryRepository, current: string, incoming: string): string | undefined {
  return commonAncestor(repo.commits, current, incoming)
}

export function mergeServerSnapshots(base: ServerHistorySnapshot, current: ServerHistorySnapshot, incoming: ServerHistorySnapshot, resolutions: Record<string, "current" | "incoming"> = {}) {
  const files = mergeGroups([{ base: base.files, current: current.files, incoming: incoming.files }], resolutions)
  const settings = mergeGroups([{ base: base.settings, current: current.settings, incoming: incoming.settings, resolveKey: key => `@settings/${key}` }], resolutions)
  return { snapshot: { files: files.merged[0], settings: settings.merged[0] }, conflicts: [...files.conflicts, ...settings.conflicts] }
}
