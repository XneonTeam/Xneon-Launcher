// ============================================================
// XNLC — Android safeStorage
//
// На Android нет DPAPI/Keychain/Secret Service. Ключ шифрования хранится
// отдельным файлом в приватном каталоге приложения (`filesDir`): другие
// приложения не читают его, но это защита уровня каталога, а не аппаратный
// keystore. Формат совместим по интерфейсу с windows-native.safeStorage,
// поэтому аккаунты, Share и ключи ИИ работают без изменений на десктопе.
// Author: MAINER4IK
// ============================================================

import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { androidLauncherDataRoot } from "./android"

const PREFIX = "v1"
const KEY_FILE = "safeStorage/master.key"

let cachedKey: Buffer | undefined

function keyPath(env: Record<string, string | undefined> = process.env): string {
  return path.join(androidLauncherDataRoot(env), ...KEY_FILE.split("/"))
}

function readKeyFile(file: string): Buffer {
  const value = fs.readFileSync(file)
  if (value.length !== 32) throw new Error("Invalid Android safeStorage master key")
  return value
}

/** Ключ создаётся ровно один раз (`wx`) и читается обратно тем же кодом. */
export function loadOrCreateAndroidMasterKey(env: Record<string, string | undefined> = process.env): Buffer {
  if (cachedKey) return cachedKey
  const file = keyPath(env)
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  try {
    fs.writeFileSync(file, randomBytes(32), { flag: "wx", mode: 0o600 })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error
  }
  cachedKey = readKeyFile(file)
  return cachedKey
}

/** Сброс кэша ключа: нужен тестам и смене профиля данных. */
export function resetAndroidMasterKeyCache(): void {
  cachedKey = undefined
}

export const androidSafeStorage = {
  isEncryptionAvailable: (): boolean => true,
  encryptString(value: string): Buffer {
    const key = loadOrCreateAndroidMasterKey()
    const iv = randomBytes(12)
    const cipher = createCipheriv("aes-256-gcm", key, iv)
    const data = Buffer.concat([cipher.update(value, "utf8"), cipher.final()])
    const tag = cipher.getAuthTag()
    return Buffer.from([PREFIX, iv.toString("base64"), tag.toString("base64"), data.toString("base64")].join("."))
  },
  decryptString(value: Buffer): string {
    const [prefix, iv, tag, data] = value.toString("utf8").split(".")
    if (prefix !== PREFIX || !iv || !tag || !data) {
      throw new Error("Unsupported Android safeStorage blob")
    }
    const decipher = createDecipheriv("aes-256-gcm", loadOrCreateAndroidMasterKey(), Buffer.from(iv, "base64"))
    decipher.setAuthTag(Buffer.from(tag, "base64"))
    try {
      return Buffer.concat([decipher.update(Buffer.from(data, "base64")), decipher.final()]).toString("utf8")
    } catch {
      throw new Error("safeStorage authentication failed: corrupted data or wrong master key")
    }
  },
  async encryptStringAsync(value: string) {
    return this.encryptString(value)
  },
  async decryptStringAsync(value: Buffer) {
    return { result: this.decryptString(value) }
  },
}
