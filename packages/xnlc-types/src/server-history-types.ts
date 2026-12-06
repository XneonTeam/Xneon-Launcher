// ============================================================
// @xnlc/types — Remote server history contracts
// Pure declarations used by `@xnlc/share` history helpers and
// by the `mc-server:history` IPC channel.
// ============================================================

import type { PullRequestMerge } from "./share-domain.js"

export interface ServerHistoryFile { sha256: string; size: number }
export interface ServerHistorySnapshot { files: Record<string, ServerHistoryFile>; settings: Record<string, string | number | boolean | null> }
export interface ServerHistoryActor { id: string; name: string }
export interface ServerHistoryCommit { id: string; parents: string[]; message: string; author: ServerHistoryActor; createdAt: string; snapshot: ServerHistorySnapshot }
export interface ServerHistoryPullRequest { id: string; title: string; description?: string; source: string; target: string; author: ServerHistoryActor; createdAt: string; state: "open" | "closed" | "merged"; comments?: { author: ServerHistoryActor; text: string; at: string }[]; merge?: PullRequestMerge }
export interface ServerHistoryRepository { version: 1; currentBranch: string; branches: Record<string, string>; commits: Record<string, ServerHistoryCommit>; pullRequests: ServerHistoryPullRequest[] }
export interface ServerHistoryChange { path: string; type: "added" | "modified" | "removed"; before?: ServerHistoryFile; after?: ServerHistoryFile; beforeValue?: unknown; afterValue?: unknown }
export interface ServerHistoryView {
  currentBranch: string
  selectedBranch: string
  branches: Record<string, string>
  head: string
  commits: (Omit<ServerHistoryCommit, "snapshot"> & { changes: number })[]
  pullRequests: ServerHistoryPullRequest[]
}
export type ServerHistoryCommand =
  | { action: "get"; branch?: string }
  | { action: "details"; commit: string }
  | { action: "file"; commit: string; path: string }
  | { action: "scan" }
  | { action: "commit"; message: string; fingerprint: string }
  | { action: "branch"; name: string; source: string; independent?: boolean }
  | { action: "deleteBranch"; branch: string }
  | { action: "preview"; branch?: string; commit?: string; pullRequest?: string; expected?: string; sourceHead?: string; resolutions?: Record<string, "current" | "incoming"> }
  | { action: "apply"; previewId: string }
  | { action: "pullRequest"; title: string; description?: string; source: string; target: string }
  | { action: "closePullRequest"; id: string; reopen?: boolean }
  | { action: "commentPullRequest"; id: string; text: string }
  | { action: "review"; id: string; resolutions?: Record<string, "current" | "incoming"> }
export interface ServerHistoryResponse {
  presentation?: Record<string, { name: string; version?: string; author?: string; iconUrl?: string; source?: "local" | "modrinth" | "curseforge"; projectId?: string }>
  view?: ServerHistoryView
  changes?: ServerHistoryChange[]
  fingerprint?: string
  skipped?: string[]
  previewId?: string
  conflicts?: string[]
  beforeText?: string
  afterText?: string
  binary?: boolean
  current?: string
  incoming?: string
}
