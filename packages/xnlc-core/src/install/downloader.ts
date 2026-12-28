// Robust task-oriented downloader
// Author: MAINER4IK
import * as fs from "fs";
import * as path from "path";
import * as fsSync from "fs";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { rewriteMinecraftUrl } from "@xnlc/urls/minecraft";
import { readArchiveEntry } from "@xnlc/archives";
import { sha1Hash, ensureDirSync } from "../utils/index.js";
import { DownloadProgressCallback } from "../types/index.js";

export interface DownloadOptions {
  url: string;
  fallbackUrls?: string[];
  dest: string;
  sha1?: string;
  size?: number;
  onProgress?: DownloadProgressCallback;
  retries?: number;
  skipIfExists?: boolean;
  /** Имя файла внутри скачанного архива-установщика, который кладётся вместо архива. */
  extractEntry?: string;
}

export interface TaskStatus {
  fileName: string;
  downloaded: number;
  total: number;
  percent: number;
  status: "pending" | "downloading" | "completed" | "failed";
  error?: string;
}

/**
 * A single download task.
 */
export class DownloadTask {
  public status: TaskStatus;
  private currentAttempt = 0;

  constructor(public options: DownloadOptions) {
    this.status = {
      fileName: options.dest ? (fsSync.existsSync(options.dest) ? options.dest : "unknown") : "unknown",
      downloaded: 0,
      total: options.size ?? 0,
      percent: 0,
      status: "pending",
    };
    if (options.dest) {
      this.status.fileName = options.dest.split(/[\\/]/).pop() || "unknown";
    }
  }

  async execute(): Promise<void> {
    try {
      await this.executeAttempt();
    } catch (error) {
      this.status.status = "failed";
      this.status.error = error instanceof Error ? error.message : String(error);
      throw error;
    }
  }

  private async executeAttempt(): Promise<void> {
    const { url, fallbackUrls = [], dest, sha1: expectedSha1, size: expectedSize, onProgress, retries = 3, skipIfExists = true } = this.options;
    
    if (!url) {
      this.status.status = "completed";
      return;
    }

    const candidateUrls = Array.from(new Set([url, ...fallbackUrls].filter(Boolean)));

    // Check if file already exists and is valid
    if (skipIfExists && fsSync.existsSync(dest)) {
      const stats = fsSync.statSync(dest);
      
      if (stats.isDirectory()) {
        throw new Error(`Download destination is a directory: ${dest}`);
      } else {
        let isValid = stats.size > 0;

        if (typeof expectedSize === "number" && expectedSize > 0 && stats.size !== expectedSize) {
          isValid = false;
        }
        // Совпадение размера не доказывает целостность JAR или ресурса.
        if (isValid && expectedSha1) {
          isValid = sha1Hash(fsSync.readFileSync(dest)) === expectedSha1;
        }

        if (isValid) {
          this.status.status = "completed";
          this.status.downloaded = stats.size;
          this.status.total = stats.size;
          this.status.percent = 100;
          return;
        }
      }
    }

    ensureDirSync(path.dirname(dest));

    this.status.status = "downloading";
    let lastError: Error | null = null;

    for (const candidateUrl of candidateUrls) {
      for (let attempt = 1; attempt <= retries; attempt++) {
        this.currentAttempt = attempt;
        try {
          await this.downloadOnce(candidateUrl, dest, expectedSha1, onProgress);
          this.status.status = "completed";
          this.status.percent = 100;
          return;
        } catch (err) {
          lastError = err instanceof Error ? err : new Error(String(err));
          if (attempt < retries) {
            await new Promise((r) => setTimeout(r, 1000 * attempt));
          }
        }
      }
    }

    this.status.status = "failed";
    this.status.error = lastError?.message;
    throw lastError ?? new Error(`Failed to download ${url} after ${retries} attempts`);
  }

  private async downloadOnce(
    url: string,
    dest: string,
    expectedSha1: string | undefined,
    onProgress: DownloadProgressCallback | undefined,
  ): Promise<void> {
    url = rewriteMinecraftUrl(url);
    // Каждая попытка владеет своим файлом, в том числе в разных процессах.
    const tempPath = `${dest}.${randomUUID()}.tmp`;
    const publish = () => {
      const actualSize = fsSync.statSync(tempPath).size;
      // В метаданных старых загрузчиков 0 означает неизвестный размер.
      if (typeof this.options.size === "number" && this.options.size > 0 && actualSize !== this.options.size) {
        throw new Error(`Size mismatch: expected ${this.options.size}, got ${actualSize}`);
      }
      if (expectedSha1) {
        const actualSha1 = sha1Hash(fsSync.readFileSync(tempPath));
        if (actualSha1 !== expectedSha1) {
          throw new Error(`SHA1 mismatch: expected ${expectedSha1}, got ${actualSha1}`);
        }
      }
      // Не удаляем старый файл до замены: при ошибке он остаётся доступным.
      try {
        fsSync.renameSync(tempPath, dest);
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        // На Windows параллельная попытка может опубликовать этот же dest
        // между renameSync вызовами. Принимаем её результат только после
        // повторной проверки размера и контрольной суммы.
        if (code !== "EPERM" && code !== "EEXIST" && code !== "EACCES") throw error;
        let existingIsValid = false;
        try {
          const existing = fsSync.statSync(dest);
          existingIsValid = !existing.isDirectory()
            && existing.size > 0
            && (!(typeof this.options.size === "number" && this.options.size > 0) || existing.size === this.options.size)
            && (!expectedSha1 || sha1Hash(fsSync.readFileSync(dest)) === expectedSha1);
        } catch {
          // Назначение исчезло, заблокировано или всё ещё повреждено — сохраняем ошибку rename.
        }
        if (!existingIsValid) throw error;
        fsSync.rmSync(tempPath, { force: true });
      }
      this.status.downloaded = actualSize;
      this.status.total = actualSize;
    };
    if (url.startsWith("file://")) {
      const sourcePath = fileURLToPath(url);
      if (!fsSync.existsSync(sourcePath)) throw new Error(`File not found: ${sourcePath}`);
      ensureDirSync(path.dirname(dest));
      try {
        fsSync.copyFileSync(sourcePath, tempPath, fsSync.constants.COPYFILE_EXCL);
        publish();
      } finally {
        fsSync.rmSync(tempPath, { force: true });
      }
      return;
    }

    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);

    const totalSize = parseInt(res.headers.get("content-length") ?? "0", 10);
    this.status.total = totalSize > 0 ? totalSize : this.status.total;
    
    const reader = res.body?.getReader();
    if (!reader) throw new Error("No reader for response body");
    const writeStream = fsSync.createWriteStream(tempPath, { flags: "wx" });

    let downloaded = 0;
    let rejectStream: ((err: Error) => void) | undefined;
    const streamError = new Promise<void>((_, reject) => {
      rejectStream = reject;
    });
    writeStream.on("error", rejectStream!);

    try {
      while (true) {
        const { done, value } = await Promise.race([reader.read(), streamError]) as any;
        if (done) break;

        downloaded += value.length;
        this.status.downloaded = downloaded;
        if (this.status.total > 0) {
          this.status.percent = Math.round((downloaded / this.status.total) * 100);
        }

        if (onProgress) {
          onProgress({
            fileName: this.status.fileName,
            file: dest,
            downloaded,
            total: this.status.total,
            percent: this.status.percent,
          });
        }

        await new Promise<void>((resolve, reject) => {
          writeStream.write(Buffer.from(value), (err) => {
            if (err) reject(err);
            else resolve();
          });
        });
      }

      // finish означает, что данные записаны, но дескриптор ещё может быть открыт.
      // На Windows rename такого файла заканчивается EPERM — ждём именно close.
      await new Promise<void>((resolve, reject) => {
        writeStream.once("close", resolve);
        writeStream.once("error", reject);
        writeStream.end();
      });

      if (this.options.extractEntry) {
        const extracted = await readArchiveEntry(tempPath, this.options.extractEntry);
        if (!extracted) throw new Error(`Archive entry not found: ${this.options.extractEntry}`);
        fsSync.writeFileSync(tempPath, extracted);
      }

      publish();
    } finally {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
      if (!writeStream.closed) {
        await new Promise<void>((resolve) => {
          writeStream.once("close", resolve);
          writeStream.destroy();
        });
      }
      if (fsSync.existsSync(tempPath)) {
        try {
          fsSync.rmSync(tempPath);
        } catch {}
      }
      writeStream.removeListener("error", rejectStream!);
    }
  }
}

/**
 * A job containing multiple tasks, executing them in parallel with a concurrency limit.
 */
export class DownloadJob {
  private tasks: DownloadTask[] = [];
  private concurrency: number;

  constructor(public name: string, concurrency = 5) {
    this.concurrency = concurrency;
  }

  addTask(options: DownloadOptions): DownloadTask {
    const task = new DownloadTask(options);
    this.tasks.push(task);
    return task;
  }

  async execute(): Promise<void> {
    const queue = [...this.tasks];
    const workers: Promise<void>[] = [];

    const worker = async (): Promise<void> => {
      while (queue.length > 0) {
        const task = queue.shift();
        if (task) {
          try {
            await task.execute();
          } catch (e) {
            console.error(`[DownloadJob:${this.name}] Task failed: ${task.options.url}`, e);
          }
        }
      }
    };

    for (let i = 0; i < Math.min(this.concurrency, this.tasks.length); i++) {
      workers.push(worker());
    }

    await Promise.all(workers);

    const failed = this.tasks.filter(t => t.status.status === "failed");
    if (failed.length > 0) {
      throw new Error(`Job "${this.name}" failed with ${failed.length} errors. First error: ${failed[0].status.error}`);
    }
  }

  get stats() {
    const total = this.tasks.length;
    const completed = this.tasks.filter(t => t.status.status === "completed").length;
    const failed = this.tasks.filter(t => t.status.status === "failed").length;
    const downloading = this.tasks.filter(t => t.status.status === "downloading").length;
    
    return { total, completed, failed, downloading };
  }
}

/**
 * Legacy Downloader class for backward compatibility.
 */
export class Downloader {
  async download(options: DownloadOptions): Promise<void> {
    const task = new DownloadTask(options);
    await task.execute();
  }

  async downloadMultiple(items: DownloadOptions[], concurrency = 5): Promise<void> {
    const job = new DownloadJob("LegacyMulti", concurrency);
    for (const item of items) {
      job.addTask(item);
    }
    await job.execute();
  }
}
