const commands = `advancement attribute ban ban-ip banlist bossbar clear clone damage data datapack
debug defaultgamemode deop difficulty effect enchant execute experience fill fillbiome
forceload function gamemode gamerule give help item kick kill list locate loot me msg
op pardon pardon-ip particle perf place playsound random recipe reload return ride
save-all save-off save-on say schedule scoreboard seed setblock setidletimeout
setworldspawn spawnpoint spectate spreadplayers stop stopsound summon tag team
teammsg teleport tell tellraw tick time title tm tp trigger weather whitelist
worldborder xp`.split(/\s+/)

const modes = "survival creative adventure spectator"
const args: Record<string, string> = {
  gamemode: modes, defaultgamemode: modes, difficulty: "peaceful easy normal hard",
  time: "set add query", "time set": "day noon night midnight",
  "time query": "day daytime gametime", weather: "clear rain thunder",
  whitelist: "add remove list on off reload", "save-all": "flush",
  datapack: "enable disable list", effect: "give clear", locate: "biome structure poi",
  "locate structure": "ancient_city bastion_remnant buried_treasure desert_pyramid end_city fortress igloo jungle_pyramid mansion mineshaft mineshaft_mesa monument nether_fossil ocean_ruin_cold ocean_ruin_warm pillager_outpost ruined_portal ruined_portal_desert ruined_portal_jungle ruined_portal_mountain ruined_portal_nether ruined_portal_ocean ruined_portal_swamp shipwreck shipwreck_beached stronghold swamp_hut trail_ruins trial_chambers village_desert village_plains village_savanna village_snowy village_taiga",
  "locate biome": "plains forest cherry_grove desert savanna savanna_plateau taiga ocean deep_dark jungle swamp mangrove_swamp snowy_plains badlands meadow mushroom_fields nether_wastes the_end",
  "locate poi": "home meeting armorer butcher cartographer cleric farmer fisherman fletcher leatherworker librarian mason shepherd toolsmith weaponsmith nether_portal",
  "execute in": "overworld the_nether the_end",
  "whitelist add": "@a @p @r",
  "effect give": "@a @p @r @s @e",
  gamerule: "keepInventory doDaylightCycle doWeatherCycle doMobSpawning mobGriefing randomTickSpeed",
  tick: "query rate freeze unfreeze step sprint"
}

export function commandSuggestions(input: string, pluginPaths: readonly string[]) {
  const match = /^(.*\s|\s*\/?)(\S*)$/.exec(input)
  if (!match) return []
  const [, prefix, token] = match
  const path = prefix.trim().replace(/^\//, "").replace(/\s+/g, " ").toLowerCase()
  const choices = !path ? [...commands] : Object.hasOwn(args, path) ? args[path].split(" ") : []
  const base = path ? path + " " : ""
  for (const line of pluginPaths) {
    if (line.toLowerCase().startsWith(base)) choices.push(line.slice(base.length).split(" ")[0])
  }
  if (/^gamemode (survival|creative|adventure|spectator)$/.test(path)) choices.push("@a", "@p", "@r", "@s")
  if (/^gamerule (keepinventory|dodaylightcycle|doweathercycle|domobspawning|mobgriefing)$/.test(path)) choices.push("true", "false")
  const namespaced = path.startsWith("locate ") || path === "execute in"
  const query = token.toLowerCase()
  return [...new Set(choices)].filter(Boolean).map(word => namespaced && !word.includes(":") ? "minecraft:" + word : word)
    .filter(word => word.toLowerCase().startsWith(query) || (namespaced && word.split(":")[1]?.startsWith(query)))
    .sort().map(word => prefix + word)
}

export function browseHistory(history: readonly string[], cursor: number, draft: string, input: string, step: number) {
  if (cursor === history.length) draft = input
  cursor = Math.max(0, Math.min(history.length, cursor + step))
  return { cursor, draft, value: history[cursor] ?? draft }
}
