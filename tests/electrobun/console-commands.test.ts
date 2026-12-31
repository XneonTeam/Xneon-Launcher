import { expect, test } from "bun:test"
import { browseHistory, commandSuggestions } from "../../components/launcher/server/console-commands"

test("подсказки команд, аргументов и плагинов", () => {
  expect(commandSuggestions("/gam", [])).toEqual(["/gamemode", "/gamerule"])
  expect(commandSuggestions("time set n", [])).toEqual(["time set night", "time set noon"])
  expect(commandSuggestions("gamemode cr", [])).toEqual(["gamemode creative"])
  expect(commandSuggestions("plu", ["plugin private", "plugin argument"])).toEqual(["plugin"])
  expect(commandSuggestions("constructor ", [])).toEqual([])
})

test("стрелки сохраняют черновик и останавливаются на границах", () => {
  const history = ["list", "time set day"]
  let state = { cursor: 2, draft: "", value: "say hi" }
  const go = (step: number) => {
    state = browseHistory(history, state.cursor, state.draft, state.value, step)
    return state.value
  }
  expect([-1, -1, -1, 1, 1, 1].map(go)).toEqual(["time set day", "list", "list", "time set day", "say hi", "say hi"])
})
import { pluginPaths } from "../../electrobun/main/server-command-paths"

test("команды и алиасы плагина доступны до первого ввода", () => {
  const paths = pluginPaths("commands:\n  example:\n    aliases: [ex]\n    usage: /<command> <add|remove> <player>")
  expect(commandSuggestions("/exa", paths)).toEqual(["/example"])
  expect(commandSuggestions("ex r", paths)).toEqual(["ex remove"])
  expect(commandSuggestions("example add ", paths)).toEqual([])
})

test("вложенные подсказки для структур и правил", () => {
  expect(commandSuggestions("/locate structure village_sav", [])).toEqual(["/locate structure minecraft:village_savanna"])
  expect(commandSuggestions("locate structure minecraft:village_s", [])).toHaveLength(2)
  expect(commandSuggestions("gamerule keepInventory t", [])).toEqual(["gamerule keepInventory true"])
})

import { collectHelpLine, forgetHelp, livePluginCommands } from "../../electrobun/main/server-command-paths"

test("динамические команды Bukkit, изоляция серверов и один запрос за сеанс", async () => {
  let calls = 0
  const send = async (command: string) => {
    calls++
    expect(command).toBe("bukkit:help")
    collectHelpLine("other", "/private: description")
    collectHelpLine("test", "[12:30:01 INFO]: §6//wand: §fTool\n[Server thread/INFO]: /skills: Open skills")
    collectHelpLine("test", "[12:30:01 INFO]: <Player> /fake: text")
  }
  const roots = await livePluginCommands("test", send)
  expect(roots).toEqual(["/wand", "skills"])
  expect(commandSuggestions("//wa", roots)).toEqual(["//wand"])
  expect(await livePluginCommands("test", send)).toEqual(roots)
  expect(calls).toBe(1)
  forgetHelp("test")
})
