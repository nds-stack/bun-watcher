export interface AwaitWriteFinishOptions {
  stabilityThreshold?: number
  pollInterval?: number
}

export interface FileStat {
  size: number
  mtime: number
}

export interface WatcherOptions {
  ignored?: (string | RegExp)[]
  ignoreInitial?: boolean
  recursive?: boolean
  delay?: number
  maxDepth?: number
  ignoreBinary?: boolean
  followSymlinks?: boolean
  alwaysStat?: boolean
  awaitWriteFinish?: boolean | AwaitWriteFinishOptions
}

export type WatcherEvent = "add" | "change" | "unlink" | "ready" | "error" | "all" | "close"
