import fs from "node:fs"
import { setScanWorkerEntry } from "@xnlc/parser"
import { bundledWorker } from "../platform/resources"

/**
 * Сканирование всегда идёт через @xnlc/parser: он сам решает, когда список
 * достаточно велик для worker (порог живёт в пакете), а мелкие задачи
 * выполняет inline тем же кодом @xnlc/archives. Лаунчер только сообщает путь
 * к упакованному entry; пользовательских переключателей архитектуры нет.
 */
export type LauncherScanMode = "bundled" | "module"

export function configureLauncherScan(): LauncherScanMode {
  const entry = bundledWorker("scan-worker")
  if (fs.existsSync(entry)) {
    setScanWorkerEntry(entry)
    return "bundled"
  }
  // В dev/test worker лежит рядом с исходником пакета: parser сам выберет
  // scan-worker.ts или scan-worker.js по import.meta.url.
  setScanWorkerEntry()
  return "module"
}
