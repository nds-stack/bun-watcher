import type { WatcherOptions } from "./types.js"

const BINARY_EXTS = new Set([
  ".png", ".jpg", ".jpeg", ".gif", ".ico", ".bmp", ".webp", ".avif",
  ".mp4", ".avi", ".mov", ".mkv", ".wmv",
  ".mp3", ".wav", ".ogg", ".flac", ".aac", ".wma",
  ".zip", ".tar", ".gz", ".bz2", ".xz", ".7z", ".rar",
  ".pdf", ".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx",
  ".exe", ".dll", ".so", ".dylib", ".wasm",
  ".ttf", ".otf", ".woff", ".woff2", ".eot",
  ".bin", ".dat", ".db", ".sqlite",
  ".o", ".a", ".lib", ".obj", ".pyc", ".class",
  ".jar", ".war",
])

function isBinary(filePath: string): boolean {
  const dot = filePath.lastIndexOf(".")
  if (dot === -1) return false
  return BINARY_EXTS.has(filePath.slice(dot).toLowerCase())
}

function resolveDelay(delay: number): number {
  return delay < 50 ? 50 : delay
}

function resolveWatchPath(p: string): string {
  const normalized = p.replace(/\\/g, "/")
  if (normalized.startsWith("/") || /^[A-Z]:/i.test(normalized)) {
    return normalized.replace(/\/$/, "")
  }
  const cwd = process.cwd().replace(/\\/g, "/").replace(/\/$/, "")
  const clean = normalized.replace(/^\.\//, "").replace(/\/$/, "")
  return `${cwd}/${clean}`
}

function isWithinDepth(relativePath: string, maxDepth: number): boolean {
  if (maxDepth === Infinity) return true
  const parts = relativePath.replace(/\\/g, "/").split("/").filter(Boolean)
  return parts.length - 1 <= maxDepth
}

interface FileInfo {
  mtime: number
  size: number
}

export class Watcher {
  readonly #paths: string[]
  readonly #opts: Required<WatcherOptions>
  readonly #files = new Map<string, FileInfo>()
  readonly #listeners = new Map<string, Set<(...args: any[]) => void>>()
  readonly #debounceTimers = new Map<string, Timer>()
  #pollTimer: Timer | null = null
  #started = false
  #initialScanDone = false
  #closed = false

  constructor(paths: string | string[], options: WatcherOptions = {}) {
    this.#paths = (Array.isArray(paths) ? paths : [paths]).map(resolveWatchPath)
    this.#opts = {
      ignored: options.ignored ?? [],
      ignoreInitial: options.ignoreInitial ?? false,
      recursive: options.recursive ?? true,
      delay: resolveDelay(options.delay ?? 100),
      maxDepth: options.maxDepth ?? Infinity,
      ignoreBinary: options.ignoreBinary ?? true,
    }
  }

  on(event: "all", handler: (event: "add" | "change" | "unlink", path: string) => void): this
  on(event: "add", handler: (path: string) => void): this
  on(event: "change", handler: (path: string) => void): this
  on(event: "unlink", handler: (path: string) => void): this
  on(event: "ready", handler: () => void): this
  on(event: "error", handler: (err: Error) => void): this
  on(event: string, handler: (...args: any[]) => void): this
  on(event: string, handler: (...args: any[]) => void): this {
    if (!this.#listeners.has(event)) {
      this.#listeners.set(event, new Set())
    }
    this.#listeners.get(event)!.add(handler)
    return this
  }

  off(event: string, handler: (...args: any[]) => void): this {
    this.#listeners.get(event)?.delete(handler)
    return this
  }

  async start(): Promise<void> {
    if (this.#started) return
    this.#started = true
    try {
      await this.#poll()
      this.#initialScanDone = true
      this.#emit("ready", [])
      const poll = async () => {
        try {
          await this.#poll()
        } catch (err) {
          this.#emit("error", [err instanceof Error ? err : new Error(String(err))])
        }
        if (!this.#closed) {
          this.#pollTimer = setTimeout(poll, this.#opts.delay)
        }
      }
      this.#pollTimer = setTimeout(poll, this.#opts.delay)
    } catch (err) {
      this.#emit("error", [err instanceof Error ? err : new Error(String(err))])
    }
  }

  async #poll(): Promise<void> {
    const current = new Map<string, FileInfo>()

    for (const watchPath of this.#paths) {
      const pattern = this.#opts.recursive ? "**/*" : "*"
      const cwd = watchPath.replace(/\\/g, "/")

      try {
        const glob = new Bun.Glob(pattern)
        for await (const entry of glob.scan({ cwd, absolute: true })) {
          if (!this.#opts.recursive) {
            const rel = entry.slice(cwd.length + 1)
            if (rel.includes("/") || rel.includes("\\")) continue
          }
          if (this.#shouldIgnore(entry)) continue
          if (!isWithinDepth(entry.slice(cwd.length + 1), this.#opts.maxDepth)) continue

          try {
            const file = Bun.file(entry)
            const exists = await file.exists()
            if (!exists) continue
            const stat = await file.stat()
            if (stat.size === undefined) continue

            current.set(entry, { mtime: stat.mtimeMs ?? 0, size: stat.size })
          } catch {
            continue
          }
        }
      } catch (err) {
        this.#emit("error", [err instanceof Error ? err : new Error(String(err))])
        continue
      }
    }

    for (const [path, info] of current) {
      if (!this.#files.has(path)) {
        this.#files.set(path, info)
        if (!this.#opts.ignoreInitial || this.#initialScanDone) {
          this.#emit("add", [path])
          this.#emit("all", ["add", path])
        }
      }
    }

    for (const [path, info] of current) {
      const old = this.#files.get(path)
      if (old !== undefined && (info.mtime !== old.mtime || info.size !== old.size)) {
        this.#files.set(path, info)
        this.#debounce(path)
      }
    }

    for (const [path] of this.#files) {
      if (!current.has(path)) {
        this.#files.delete(path)
        this.#emit("unlink", [path])
        this.#emit("all", ["unlink", path])
      }
    }
  }

  #shouldIgnore(filePath: string): boolean {
    for (const pattern of this.#opts.ignored) {
      if (pattern instanceof RegExp) {
        if (pattern.test(filePath)) return true
      } else if (filePath.includes(pattern)) {
        return true
      }
    }
    if (this.#opts.ignoreBinary && isBinary(filePath)) return true
    return false
  }

  #debounce(path: string): void {
    const existing = this.#debounceTimers.get(path)
    if (existing) clearTimeout(existing)

    const timer = setTimeout(() => {
      this.#debounceTimers.delete(path)
      this.#emit("change", [path])
      this.#emit("all", ["change", path])
    }, this.#opts.delay)

    this.#debounceTimers.set(path, timer)
  }

  #emit(event: string, args: unknown[]): void {
    if (this.#closed) return
    const handlers = this.#listeners.get(event)
    if (handlers) {
      for (const handler of handlers) {
        try {
          handler(...args)
        } catch {
          // handler error shouldn't crash the watcher
        }
      }
    }
  }

  close(): void {
    this.#closed = true
    if (this.#pollTimer) {
      clearTimeout(this.#pollTimer)
      this.#pollTimer = null
    }
    for (const timer of this.#debounceTimers.values()) {
      clearTimeout(timer)
    }
    this.#debounceTimers.clear()
    this.#files.clear()
    this.#listeners.clear()
  }
}

export function watch(paths: string | string[], options?: WatcherOptions): Watcher {
  const w = new Watcher(paths, options)
  w.start()
  return w
}
