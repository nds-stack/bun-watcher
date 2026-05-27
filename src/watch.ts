import { watch as fsWatch } from "fs"
import type { FSWatcher } from "fs"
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

function resolveWatchPath(p: string): string {
  const normalized = p.replace(/\\/g, "/")
  if (normalized.startsWith("/") || /^[A-Z]:/i.test(normalized)) {
    return normalized.replace(/\/$/, "")
  }
  const cwd = process.cwd().replace(/\\/g, "/").replace(/\/$/, "")
  const clean = normalized.replace(/^\.\//, "").replace(/\/$/, "")
  return `${cwd}/${clean}`
}

function shouldIgnore(filePath: string, opts: Required<WatcherOptions>): boolean {
  for (const pattern of opts.ignored) {
    if (pattern instanceof RegExp) {
      if (pattern.test(filePath)) return true
    } else if (filePath.includes(pattern)) {
      return true
    }
  }
  if (opts.ignoreBinary && isBinary(filePath)) return true
  return false
}

export class Watcher {
  readonly #paths: string[]
  readonly #opts: Required<WatcherOptions>
  readonly #listeners = new Map<string, Set<(...args: any[]) => void>>()
  readonly #debounceTimers = new Map<string, Timer>()
  readonly #fsWatchers: FSWatcher[] = []
  readonly #knownFiles = new Set<string>()
  #closed = false

  constructor(paths: string | string[], options: WatcherOptions = {}) {
    this.#paths = (Array.isArray(paths) ? paths : [paths]).map(resolveWatchPath)
    this.#opts = {
      ignored: options.ignored ?? [],
      ignoreInitial: options.ignoreInitial ?? false,
      recursive: options.recursive ?? true,
      delay: Math.max(0, options.delay ?? 100),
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
    const handlers = this.#listeners.get(event)
    if (handlers) {
      handlers.delete(handler)
      if (handlers.size === 0) this.#listeners.delete(event)
    }
    return this
  }

  async start(): Promise<void> {
    if (this.#closed) return

    // Initial scan: list existing files
    let initialAdditions: string[] = []
    try {
      for (const watchPath of this.#paths) {
        const pattern = this.#opts.recursive ? "**/*" : "*"
        const cwd = watchPath
        const glob = new Bun.Glob(pattern)
        for (const entry of glob.scanSync({ cwd })) {
          const fullPath = `${cwd}/${entry}`
          if (shouldIgnore(fullPath, this.#opts)) continue
          if (!this.#isWithinDepth(entry, this.#opts.maxDepth)) continue
          this.#knownFiles.add(fullPath)
          if (!this.#opts.ignoreInitial) {
            initialAdditions.push(fullPath)
          }
        }
      }
    } catch (err) {
      this.#emit("error", [err instanceof Error ? err : new Error(String(err))])
    }

    // Setup native fs.watch first, then emit "ready".
    // fs.watch setup is OS-native via kqueue/inotify/ReadDirectoryChangesW.
    // On Windows this can take ~24ms; on macOS/Linux it's <1ms.
    try {
      for (const watchPath of this.#paths) {
        const w = fsWatch(watchPath, { recursive: this.#opts.recursive }, (event, filename) => {
          if (this.#closed) return
          if (!filename) return

          const fullPath = `${watchPath.replace(/\/$/, "")}/${filename.replace(/\\/g, "/")}`
          if (shouldIgnore(fullPath, this.#opts)) return

          const rel = typeof filename === "string" ? filename.replace(/\\/g, "/") : ""
          if (!this.#isWithinDepth(rel, this.#opts.maxDepth)) return

          const isKnown = this.#knownFiles.has(fullPath)

          if (event === "rename") {
            if (isKnown) {
              this.#knownFiles.delete(fullPath)
              this.#emit("unlink", [fullPath])
              this.#emit("all", ["unlink", fullPath])
            } else {
              this.#knownFiles.add(fullPath)
              this.#emit("add", [fullPath])
              this.#emit("all", ["add", fullPath])
            }
          } else if (event === "change") {
            if (!isKnown) {
              this.#knownFiles.add(fullPath)
              this.#emit("add", [fullPath])
              this.#emit("all", ["add", fullPath])
            } else {
              this.#debounce(fullPath)
            }
          }
        })
        this.#fsWatchers.push(w)
      }
    } catch (err) {
      this.#emit("error", [err instanceof Error ? err : new Error(String(err))])
    }

    // Defer initial add events + "ready" to microtask so user
    // can register handlers after watch() returns.
    queueMicrotask(() => {
      for (const f of initialAdditions) {
        this.#emit("add", [f])
        this.#emit("all", ["add", f])
      }
      this.#emit("ready", [])
    })
  }

  #isWithinDepth(relativePath: string, maxDepth: number): boolean {
    if (maxDepth === Infinity) return true
    const parts = relativePath.replace(/\\/g, "/").split("/").filter(Boolean)
    return parts.length <= maxDepth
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
    for (const w of this.#fsWatchers) {
      try { w.close() } catch { /* ignore */ }
    }
    this.#fsWatchers.length = 0
    for (const timer of this.#debounceTimers.values()) {
      clearTimeout(timer)
    }
    this.#debounceTimers.clear()
    this.#listeners.clear()
    this.#knownFiles.clear()
  }
}

export function watch(paths: string | string[], options?: WatcherOptions): Watcher {
  const w = new Watcher(paths, options)
  w.start().catch(() => {
    // start() catches all errors internally and emits them as "error" events.
    // This catch prevents unhandled promise rejection from async start().
  })
  return w
}
