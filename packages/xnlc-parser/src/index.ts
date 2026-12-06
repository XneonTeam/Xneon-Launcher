// Публичный API @xnlc/parser сохранён, но анализ архивов и метаданных теперь
// реализован в @xnlc/archives. Здесь остаются только координация сканирования
// и worker-обвязка.
export * from "@xnlc/archives"
export { ParserWorker } from "./worker.js"
export { runScanWorker, pauseScanFiles, setScanWorkerEntry, SCAN_WORKER_MIN_FILES } from "./scan-worker-client.js"
export type { ScanFile, ScanRequest, ScanResult } from "./scan-worker-protocol.js"
