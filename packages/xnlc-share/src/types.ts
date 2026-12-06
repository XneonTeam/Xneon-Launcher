// Доменные типы Share живут в `@xnlc/types`, чтобы контрактный пакет
// оставался листовым. Здесь — только реэкспорт и runtime-ошибка домена.
export type {
  SharedLaunchSettings,
  InstanceMetadata,
  SourceReference,
  ContentEntry,
  Manifest,
  Snapshot,
  Commit,
  Role,
  Branch,
  PullRequestMerge,
  PullRequest,
  Repository,
  FileInfo,
  Hashes,
  Worktree,
  HashPort,
  ResolvedFile,
  ContentSourceAdapter,
  SharePorts,
  ShareTransport,
  RepositoryCommand,
  DiffEntry,
  MergeConflict,
  MergeResult,
  ScanResult,
  UpdatePreview,
} from "@xnlc/types"

export class ShareError extends Error {
  constructor(public code: string, message: string, public filePath?: string) { super(message); this.name = "ShareError" }
}
