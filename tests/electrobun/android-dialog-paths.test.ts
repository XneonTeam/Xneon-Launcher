import { expect, test } from "bun:test"
import { stageAndroidDialogPaths } from "../../electrobun/platform/android-dialog-paths"

test("уже скопированный SDK файл не передаётся обработчику URI", async () => {
  const paths = ["/data/user/0/app/cache/electrobun-picked/pack.mrpack"]
  expect(await stageAndroidDialogPaths(paths, false, async () => { throw new Error("unexpected") })).toEqual(paths)
})

test("content URI и готовые пути сохраняют порядок", async () => {
  const paths = ["content://documents/1", "/cache/already.zip", "content://documents/2"]
  expect(await stageAndroidDialogPaths(paths, false, async (uris, directory) => {
    expect(uris).toEqual(["content://documents/1", "content://documents/2"])
    expect(directory).toBe(false)
    return ["/cache/one", "/cache/two"]
  })).toEqual(["/cache/one", "/cache/already.zip", "/cache/two"])
})

test("несоответствие числа обработанных документов считается ошибкой", async () => {
  expect(stageAndroidDialogPaths(["content://documents/1"], true, async () => [])).rejects.toThrow()
})
