import type { ArchiveInput } from "../zip.js"
import { inspectModSide } from "./mod-side.mjs"

export type ModSide = "CLIENT_ONLY" | "CLIENT_SAFE" | "SERVER_ONLY" | "BOTH" | "UNCERTAIN" | "PLUGIN" | "NOT_MOD" | "ERROR"

/** Статический анализ метаданных и байткода без загрузки классов в JVM. */
export async function detectModSide(input: ArchiveInput): Promise<{
  verdict: ModSide
  confidence: string
  reasons: string[]
  warnings: string[]
}> {
  try {
    const { verdict, confidence, reasons, warnings } = await inspectModSide(input)
    return { verdict: verdict as ModSide, confidence, reasons, warnings }
  } catch (error) {
    return { verdict: "ERROR", confidence: "high", reasons: [String(error)], warnings: [] }
  }
}
