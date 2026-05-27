import { watch } from "../src/index.ts"

const watcher = watch("./src", {
  ignoreInitial: true,
  delay: 100,
  ignored: ["node_modules", ".git"],
  ignoreBinary: true,
  recursive: true,
})

watcher.on("ready", () => {
  console.log("Watcher ready — watching ./src for changes...")
})

watcher.on("add", (path: string) => {
  console.log(`[add] ${path}`)
})

watcher.on("change", (path: string) => {
  console.log(`[change] ${path}`)
})

watcher.on("unlink", (path: string) => {
  console.log(`[unlink] ${path}`)
})

watcher.on("all", (event: string, path: string) => {
  console.log(`[all] ${event}: ${path}`)
})

watcher.on("error", (err: Error) => {
  console.error(`[error] ${err.message}`)
})

// Close after 30 seconds
setTimeout(() => {
  watcher.close()
  console.log("Watcher closed")
}, 30_000)
