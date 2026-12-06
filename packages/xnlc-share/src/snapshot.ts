// ============================================================
// @xnlc/share — обобщённые операции над снапшотами
// Трёхсторонний выбор значения, поиск общего предка и слияние
// групп записей. Используются и манифестами репозитория
// (`versioning.ts`), и историей серверов (`server-history.ts`),
// чтобы правила разрешения конфликтов не расходились.
// ============================================================

export type SnapshotResolution = "current" | "incoming"
export type Equality = (a: unknown, b: unknown) => boolean

/** Сравнение по умолчанию: значения считаются равными при одинаковом JSON. */
export const jsonEqual: Equality = (a, b) => JSON.stringify(a) === JSON.stringify(b)

export interface ChooseResult<T> {
  value: T | undefined
  /** Обе стороны изменили значение по-разному, разрешения нет. */
  conflict: boolean
}

/**
 * Трёхсторонний выбор: база, локальная и входящая версии.
 * Совпавшие стороны выигрывают без конфликта, явное разрешение
 * снимает конфликт, иначе остаётся локальное значение.
 */
export function chooseValue<T>(
  base: T | undefined,
  current: T | undefined,
  incoming: T | undefined,
  resolution?: SnapshotResolution,
  equals: Equality = jsonEqual,
): ChooseResult<T> {
  if (equals(current, incoming) || equals(base, incoming)) return { value: current, conflict: false }
  if (equals(base, current)) return { value: incoming, conflict: false }
  if (resolution === "current") return { value: current, conflict: false }
  if (resolution === "incoming") return { value: incoming, conflict: false }
  return { value: current, conflict: true }
}

export interface GraphNode {
  parents: string[]
}

/** Множество узлов, достижимых от указанной вершины. */
export function reachableNodes<T extends GraphNode>(nodes: Record<string, T>, head: string): Set<string> {
  const pending = [head], seen = new Set<string>()
  while (pending.length) {
    const id = pending.shift()!
    if (seen.has(id)) continue
    seen.add(id)
    pending.push(...(nodes[id]?.parents ?? []))
  }
  return seen
}

/** Ближайший общий предок двух вершин; undefined — истории не связаны. */
export function commonAncestor<T extends GraphNode>(nodes: Record<string, T>, a: string, b: string): string | undefined {
  const other = reachableNodes(nodes, b)
  return [...reachableNodes(nodes, a)].find(id => other.has(id))
}

export interface MergeGroup<T> {
  base: Record<string, T>
  current: Record<string, T>
  incoming: Record<string, T>
  /** Ключ, под которым группа ищет разрешение конфликта. */
  resolveKey?: (key: string) => string
  /** Путь конфликта в отчёте; по умолчанию совпадает с resolveKey. */
  reportPath?: (key: string) => string
}

export interface MergeGroupsResult<T> {
  merged: Record<string, T>[]
  conflicts: string[]
}

/**
 * Сливает произвольное число групп записей по одним правилам.
 * Возвращает объединённые группы в исходном порядке и пути конфликтов.
 */
export function mergeGroups<T>(
  groups: MergeGroup<T>[],
  resolutions: Record<string, SnapshotResolution> = {},
  equals: Equality = jsonEqual,
): MergeGroupsResult<T> {
  const merged: Record<string, T>[] = []
  const conflicts: string[] = []
  for (const group of groups) {
    const resolveKey = group.resolveKey ?? ((key: string) => key)
    const reportPath = group.reportPath ?? resolveKey
    const out: Record<string, T> = Object.create(null)
    for (const key of new Set([...Object.keys(group.base), ...Object.keys(group.current), ...Object.keys(group.incoming)])) {
      const b = Object.hasOwn(group.base, key) ? group.base[key] : undefined
      const c = Object.hasOwn(group.current, key) ? group.current[key] : undefined
      const i = Object.hasOwn(group.incoming, key) ? group.incoming[key] : undefined
      const result = chooseValue(b, c, i, resolutions[resolveKey(key)], equals)
      if (result.conflict) conflicts.push(reportPath(key))
      if (result.value !== undefined) out[key] = result.value
    }
    merged.push(out)
  }
  return { merged, conflicts }
}

export interface RecordDiff<T> {
  group: string
  key: string
  type: "added" | "removed" | "modified"
  before?: T
  after?: T
}

export interface DiffGroup<T> {
  name: string
  before: Record<string, T>
  after: Record<string, T>
  equals?: Equality
}

/** Построчная разница групп записей: добавлено, удалено или изменено. */
export function diffGroups<T>(groups: DiffGroup<T>[]): RecordDiff<T>[] {
  const result: RecordDiff<T>[] = []
  for (const group of groups) {
    const equals = group.equals ?? jsonEqual
    for (const key of new Set([...Object.keys(group.before), ...Object.keys(group.after)])) {
      const a = Object.hasOwn(group.before, key) ? group.before[key] : undefined
      const b = Object.hasOwn(group.after, key) ? group.after[key] : undefined
      if (equals(a, b)) continue
      result.push({ group: group.name, key, type: a === undefined ? "added" : b === undefined ? "removed" : "modified", before: a, after: b })
    }
  }
  return result
}
