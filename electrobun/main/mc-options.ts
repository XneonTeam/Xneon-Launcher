// ============================================================
// XNLC — Правка options.txt
//
// options.txt — построчный файл `ключ:значение`. Лаунчер меняет в нём
// отдельные ключи, не трогая остальные строки: то, что игрок настроил сам,
// должно остаться как есть. Функция не имеет зависимостей и легко проверяется.
// ============================================================

/**
 * Ставит `key:value` в текст options.txt. Существующая строка заменяется,
 * иначе значение дописывается в конец с тем же переводом строки, что и файл.
 */
export function withGameOption(content: string, key: string, value: string): string {
  const line = `${key}:${value}`
  const escape = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  const existing = new RegExp(`^${escape}:[^\\r\\n]*$`, "m")
  if (existing.test(content)) return content.replace(existing, line)
  if (content === "") return `${line}\n`
  const eol = content.includes("\r\n") ? "\r\n" : "\n"
  const body = content.replace(/\r?\n$/, "")
  return `${body}${eol}${line}${eol}`
}
