import { watch as bunWatch } from "../src/index.ts"

const iterations = 500

function setupDir(): string {
  const dir = `${import.meta.dir}/../test/fixtures/bun-watcher-bench-${Date.now()}`
  Bun.spawnSync(["mkdir", "-p", dir])
  for (let i = 0; i < iterations; i++) {
    Bun.write(`${dir}/file-${i}.txt`, `content-${i}`)
  }
  return dir
}

function cleanupDir(dir: string) {
  Bun.spawnSync(["rm", "-rf", dir])
}

function format(n: number): string {
  if (n > 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  if (n > 1_000) return `${(n / 1_000).toFixed(0)}K`
  return `${n}`
}

type BenchResult = { name: string; ops: number }

async function runBench(fn: () => Promise<void>): Promise<number> {
  await fn()
  Bun.gc(true)
  const start = performance.now()
  await fn()
  const elapsed = performance.now() - start
  return Math.round(iterations / (elapsed / 1000))
}

const results: BenchResult[] = []

async function benchBunWatcher(): Promise<void> {
  const dir = setupDir()
  const w = bunWatch(dir, { ignoreInitial: false, delay: 100 })
  await new Promise<void>((resolve) => w.on("ready", () => resolve()))
  w.close()
  cleanupDir(dir)
}

async function benchChokidar(): Promise<void> {
  const { watch: chokidarWatch } = await import("chokidar")
  const dir = setupDir()
  await new Promise<void>((resolve, reject) => {
    const w = chokidarWatch(dir, { ignoreInitial: false })
    w.on("ready", () => {
      w.close()
      resolve()
    })
    w.on("error", (err) => reject(err))
  })
  cleanupDir(dir)
}

async function benchRabbitWatcher(): Promise<void> {
  // @ts-expect-error — @rabbx/watcher has broken .d.ts, runtime import works fine
  const mod = await import("@rabbx/watcher")
  const rabbitWatch = mod.watch as (path: string, opts?: Record<string, unknown>) => { on: (ev: string, cb: () => void) => void; close: () => void }
  const dir = setupDir()
  await new Promise<void>((resolve) => {
    const w = rabbitWatch(dir, { ignoreInitial: false, recursive: true })
    w.on("ready", () => {
      w.close()
      resolve()
    })
  })
  cleanupDir(dir)
}

async function benchNative(): Promise<void> {
  const dir = setupDir()
  const glob = new Bun.Glob("**/*")
  for await (const entry of glob.scan({ cwd: dir, absolute: true })) {
    const file = Bun.file(entry)
    const exists = await file.exists()
    if (!exists) continue
    await file.stat()
  }
  cleanupDir(dir)
}

results.push({
  name: "bun-watcher initial scan",
  ops: await runBench(benchBunWatcher),
})
results.push({
  name: "chokidar initial scan",
  ops: await runBench(benchChokidar),
})
results.push({
  name: "@rabbx/watcher initial scan",
  ops: await runBench(benchRabbitWatcher),
})
results.push({
  name: "Bun.Glob native scan",
  ops: await runBench(benchNative),
})

const pad = (s: string, n: number) => s.padEnd(n)
const opPad = Math.max(...results.map((r) => r.name.length))

console.log(`\nBenchmark: bun-watcher (Bun ${Bun.version}, ${iterations} files)`)
console.log("=".repeat(72))
console.log(`${pad("Operation", opPad + 2)} | Throughput`)
console.log(`${"-".repeat(opPad + 2)}-|-${"-".repeat(12)}`)
for (const r of results) {
  console.log(`${pad(r.name, opPad + 2)} | ${format(r.ops).padStart(8)} ops/s`)
}

const baseline = results.find(r => r.name === "chokidar initial scan")?.ops ?? 1
console.log(`\n${"Library".padEnd(opPad + 2)} | vs chokidar`)
console.log("-".repeat(opPad + 15))
for (const r of results) {
  const ratio = ((r.ops / baseline - 1) * 100).toFixed(1)
  const sign = Number(ratio) > 0 ? "+" : ""
  console.log(`${pad(r.name, opPad + 2)} | ${sign}${ratio}%`)
}
console.log("=".repeat(72))
