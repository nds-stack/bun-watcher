export interface WatcherOptions {
  ignored?: (string | RegExp)[]
  ignoreInitial?: boolean
  recursive?: boolean
  delay?: number
  maxDepth?: number
  ignoreBinary?: boolean
}

export type WatcherEvent = "add" | "change" | "unlink" | "ready" | "error" | "all"
