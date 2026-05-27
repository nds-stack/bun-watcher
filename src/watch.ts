import { watch as fsWatch, statSync } from "fs"
import type { FSWatcher } from "fs"
import type { WatcherOptions, FileStat, AwaitWriteFinishOptions } from "./types.js"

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
  if (p === "") throw new Error("Watch path cannot be empty")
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
  readonly #listeners = new Map<string, Set<(...args: unknown[]) => void>>()
  readonly #debounceTimers = new Map<string, Timer>()
  readonly #awaitTimers = new Map<string, Timer>()
  readonly #awaitSnapshots = new Map<string, { size: number; mtime: number }>()
  readonly #fsWatchers: FSWatcher[] = []
  readonly #knownFiles = new Map<string, FileStat>()
  #closed = false

  constructor(paths: string | string[], options: WatcherOptions = {}) {
    this.#paths = (Array.isArray(paths) ? paths : [paths]).map(resolveWatchPath)
    const awf = options.awaitWriteFinish
    this.#opts = {
      ignored: options.ignored ?? [],
      ignoreInitial: options.ignoreInitial ?? false,
      recursive: options.recursive ?? true,
      delay: Math.max(0, options.delay ?? 100),
      maxDepth: options.maxDepth ?? Infinity,
      ignoreBinary: options.ignoreBinary ?? true,
      followSymlinks: options.followSymlinks ?? false,
      alwaysStat: options.alwaysStat ?? false,
      awaitWriteFinish: awf === true ? { stabilityThreshold: 500, pollInterval: 100 } : awf ?? false,
    }
  }

  on(event: "all", handler: (event: "add" | "change" | "unlink", path: string, stat?: FileStat) => void): this
  on(event: "add", handler: (path: string, stat?: FileStat) => void): this
  on(event: "change", handler: (path: string, stat?: FileStat) => void): this
  on(event: "unlink", handler: (path: string) => void): this
  on(event: "ready", handler: () => void): this
  on(event: "close", handler: () => void): this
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

    let initialAdditions: Array<{ path: string; stat: FileStat }> = []
    try {
      for (const watchPath of this.#paths) {
        const pattern = this.#opts.recursive ? "**/*" : "*"
        const cwd = watchPath
        const glob = new Bun.Glob(pattern)
        for (const entry of glob.scanSync({ cwd })) {
          const fullPath = `${cwd}/${entry}`
          if (shouldIgnore(fullPath, this.#opts)) continue
          if (!this.#isWithinDepth(entry, this.#opts.maxDepth)) continue

          let stat: import("fs").Stats | null = null
          try {
            stat = statSync(fullPath)
            if (!this.#opts.followSymlinks && stat.isSymbolicLink()) continue
          } catch {
            continue
          }

          this.#knownFiles.set(fullPath, { size: stat.size, mtime: stat.mtimeMs })
          if (!this.#opts.ignoreInitial) {
            initialAdditions.push({ path: fullPath, stat: { size: stat.size, mtime: stat.mtimeMs } })
          }
        }
      }
    } catch (err) {
      this.#emit("error", [err instanceof Error ? err : new Error(String(err))])
    }

    try {
      for (const watchPath of this.#paths) {
        const w = fsWatch(watchPath, { recursive: this.#opts.recursive }, (event, filename) => {
          if (this.#closed) return
          if (!filename) return

          const fullPath = `${watchPath.replace(/\/$/, "")}/${filename.replace(/\\/g, "/")}`
          if (shouldIgnore(fullPath, this.#opts)) return
          if (!this.#isWithinDepth(filename.replace(/\\/g, "/"), this.#opts.maxDepth)) return

          if (event === "rename") {
            this.#handleRename(fullPath)
          } else if (event === "change") {
            this.#handleChange(fullPath)
          }
        })
        this.#fsWatchers.push(w)
      }
    } catch (err) {
      this.#emit("error", [err instanceof Error ? err : new Error(String(err))])
    }

    queueMicrotask(() => {
      for (const { path: f, stat } of initialAdditions) {
        if (this.#opts.alwaysStat) {
          this.#emit("add", [f, stat])
          this.#emit("all", ["add", f, stat])
        } else {
          this.#emit("add", [f])
          this.#emit("all", ["add", f])
        }
      }
      this.#emit("ready", [])
    })
  }

  #handleRename(fullPath: string): void {
    const isKnown = this.#knownFiles.has(fullPath)

    if (isKnown) {
      this.#knownFiles.delete(fullPath)
      this.#emit("unlink", [fullPath])
      this.#emit("all", ["unlink", fullPath])
    } else {
      const stat = this.#statFile(fullPath)
      if (stat) {
        this.#knownFiles.set(fullPath, stat)
        if (this.#opts.alwaysStat) {
          this.#emit("add", [fullPath, stat])
          this.#emit("all", ["add", fullPath, stat])
        } else {
          this.#emit("add", [fullPath])
          this.#emit("all", ["add", fullPath])
        }
      }
    }
  }

  #handleChange(fullPath: string): void {
    if (!this.#knownFiles.has(fullPath)) {
      const stat = this.#statFile(fullPath)
      if (stat) {
        this.#knownFiles.set(fullPath, stat)
        if (this.#opts.alwaysStat) {
          this.#emit("add", [fullPath, stat])
          this.#emit("all", ["add", fullPath, stat])
        } else {
          this.#emit("add", [fullPath])
          this.#emit("all", ["add", fullPath])
        }
      }
      return
    }

    if (this.#opts.awaitWriteFinish) {
      this.#awaitStability(fullPath)
    } else {
      this.#debounce(fullPath)
    }
  }

  #awaitStability(fullPath: string): void {
    const awf = this.#opts.awaitWriteFinish as AwaitWriteFinishOptions
    const stabilityThreshold = awf.stabilityThreshold ?? 500
    const pollInterval = awf.pollInterval ?? 100

    const existing = this.#awaitTimers.get(fullPath)
    if (existing) clearTimeout(existing)

    const check = () => {
      if (this.#closed) return
      const current = this.#statFile(fullPath)
      if (current === null) {
        this.#awaitTimers.delete(fullPath)
        this.#awaitSnapshots.delete(fullPath)
        return
      }
      const previous = this.#awaitSnapshots.get(fullPath)

      if (previous && current && current.size === previous.size && current.mtime === previous.mtime) {
        this.#awaitTimers.delete(fullPath)
        this.#awaitSnapshots.delete(fullPath)
        this.#knownFiles.set(fullPath, current)
        if (this.#opts.alwaysStat) {
          this.#emit("change", [fullPath, current])
          this.#emit("all", ["change", fullPath, current])
        } else {
          this.#emit("change", [fullPath])
          this.#emit("all", ["change", fullPath])
        }
      } else {
        this.#awaitSnapshots.set(fullPath, current ?? previous ?? { size: 0, mtime: 0 })
        const timer = setTimeout(check, pollInterval)
        this.#awaitTimers.set(fullPath, timer)
      }
    }

    this.#awaitSnapshots.set(fullPath, this.#statFile(fullPath) ?? { size: 0, mtime: 0 })
    const timer = setTimeout(check, stabilityThreshold)
    this.#awaitTimers.set(fullPath, timer)
  }

  #statFile(fullPath: string): FileStat | null {
    try {
      const stat = statSync(fullPath)
      return { size: stat.size, mtime: stat.mtimeMs }
    } catch {
      return null
    }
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
      if (this.#closed) return
      this.#debounceTimers.delete(path)
      const stat = this.#opts.alwaysStat ? this.#statFile(path) : null
      if (stat) this.#knownFiles.set(path, stat)
      if (this.#opts.alwaysStat && stat) {
        this.#emit("change", [path, stat])
        this.#emit("all", ["change", path, stat])
      } else {
        this.#emit("change", [path])
        this.#emit("all", ["change", path])
      }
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
    if (this.#closed) return
    this.#closed = true

    // Emit close directly (bypass #emit's closed check)
    const closeHandlers = this.#listeners.get("close")
    if (closeHandlers) {
      for (const h of closeHandlers) {
        try { h() } catch { /* ignore */ }
      }
      this.#listeners.delete("close")
    }
    for (const w of this.#fsWatchers) {
      try { w.close() } catch { /* ignore */ }
    }
    this.#fsWatchers.length = 0
    for (const timer of this.#debounceTimers.values()) clearTimeout(timer)
    for (const timer of this.#awaitTimers.values()) clearTimeout(timer)
    this.#debounceTimers.clear()
    this.#awaitTimers.clear()
    this.#awaitSnapshots.clear()
    this.#listeners.clear()
    this.#knownFiles.clear()
  }
}

export function watch(paths: string | string[], options?: WatcherOptions): Watcher {
  const w = new Watcher(paths, options)
  w.start().catch(() => {
    // start() catches all errors internally and emits them as "error" events.
  })
  return w
}
