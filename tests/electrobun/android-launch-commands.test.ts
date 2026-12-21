import { expect, test } from "bun:test"
import { buildLaunchVars, runLaunchCommand, sanitizeAndroidEnv, substituteLaunchVars, type LaunchVarContext } from "../../electrobun/main/launch-commands"

const vars: LaunchVarContext = {
  instName: "Сборка", instId: "id-1", gameDir: "/game", javaPath: "/jre/bin/java",
  mcVersion: "1.21", loaderType: "fabric", loaderVersion: "0.16", javaArgs: "-Xint",
  accountName: "Player", accountUuid: "uuid", accountAccessToken: "token",
}

test("Команды запуска подставляют переменные и не трогают пустые", async () => {
  expect(substituteLaunchVars("echo $INST_NAME ${MC_VERSION} $AUTH_PLAYER_NAME $UNKNOWN", vars))
    .toBe("echo Сборка 1.21 Player $UNKNOWN")
  expect(buildLaunchVars(vars)).toMatchObject({ INST_ID: "id-1", INST_JAVA: "/jre/bin/java", AUTH_UUID: "uuid", NO_COLOR: "1" })
  expect((await runLaunchCommand("echo hello-$INST_ID", vars, { ...process.env } as Record<string, string>, process.cwd())).code).toBe(0)
})

test("Окружение Android отбрасывает служебные и некорректные переменные", () => {
  expect(sanitizeAndroidEnv({
    CUSTOM: "1", PATH: "/bad", LD_LIBRARY_PATH: "/bad", POJAV_RENDERER: "x", ANDROID_ROOT: "x",
    "bad-key": "1", EMPTY: 2, NUL: "a\0b", TOO_LONG: "x".repeat(4097), INST_NAME: "Сборка",
  })).toEqual({ CUSTOM: "1", INST_NAME: "Сборка" })
  expect(sanitizeAndroidEnv(null)).toEqual({})
})
