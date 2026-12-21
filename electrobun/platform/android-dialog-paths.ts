/**
 * SDK может вернуть как content:// URI, так и уже скопированный в кэш путь.
 * Нативный импорт принимает только URI; порядок выбранных файлов сохраняем.
 */
export async function stageAndroidDialogPaths(
  paths: string[],
  directory: boolean,
  stage: (uris: string[], directory: boolean) => Promise<string[]>,
): Promise<string[]> {
  const uris = paths.filter(value => value.startsWith("content://"))
  if (!uris.length) return paths
  const staged = await stage(uris, directory)
  if (staged.length !== uris.length) throw new Error("Document import returned an unexpected number of paths")
  let index = 0
  return paths.map(value => value.startsWith("content://") ? staged[index++] : value)
}
