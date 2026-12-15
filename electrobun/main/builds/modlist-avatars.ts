const AVATAR_ENDPOINT = "https://api.modrinth.com/v2/users"
const AVATAR_TIMEOUT_MS = 4000
const AVATAR_BATCH = 100

/** Аватары, уже полученные в этой сессии: имя в нижнем регистре → URL. */
const avatarCache = new Map<string, string>()

/**
 * Аватары авторов из Modrinth одним запросом на пачку имён. CurseForge не отдаёт
 * аватары авторов, поэтому для них страница рисует инициалы. Любая ошибка сети —
 * не повод ломать экспорт: просто возвращаем то, что уже знаем.
 */
export async function resolveModrinthAvatars(usernames: string[]): Promise<Map<string, string>> {
  const unique = [...new Set(usernames.map(name => name.trim()).filter(Boolean))]
  const missing = unique.filter(name => !avatarCache.has(name.toLowerCase()))
  const chunks: string[][] = []
  for (let i = 0; i < missing.length; i += AVATAR_BATCH) chunks.push(missing.slice(i, i + AVATAR_BATCH))

  await Promise.all(chunks.map(async chunk => {
    try {
      const response = await fetch(`${AVATAR_ENDPOINT}?ids=${encodeURIComponent(JSON.stringify(chunk))}`, {
        headers: { "User-Agent": "Xneon-Launcher" },
        signal: AbortSignal.timeout(AVATAR_TIMEOUT_MS),
      })
      if (!response.ok) return
      const users = await response.json() as Array<{ username?: unknown; avatar_url?: unknown }>
      if (!Array.isArray(users)) return
      for (const user of users) {
        if (typeof user.username !== "string" || typeof user.avatar_url !== "string") continue
        const url = user.avatar_url.trim()
        if (!/^https:\/\//i.test(url)) continue
        avatarCache.set(user.username.toLowerCase(), url)
      }
    } catch {
      // Нет сети или Modrinth недоступен — останутся инициалы.
    }
  }))

  const resolved = new Map<string, string>()
  for (const name of unique) {
    const url = avatarCache.get(name.toLowerCase())
    if (url) resolved.set(name.toLowerCase(), url)
  }
  return resolved
}
