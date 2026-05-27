import { watch as bunWatch } from "../src/index.ts"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"

const iterations = 500

function setupDir(): string {
  const dir = mkdtempSync("bun-watcher-bench-")
  for (let i = 0; i < iterations; i++) {
    writeFileSync(join(dir, `file-${i}.txt`), `content-${i}`)
  }
  return dir
}

function format(n: number): string {
  if (n > 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  if (n > 1_000) return `${(n / 1_000).toFixed(0)}K`
  return `${n}`
}

type BenchResult = { name: string; ops: number }

async function runBench(fn: () => Promise<void>): Promise<number> {
  await fn()
  const start = performance.now()
  await fn()
  const elapsed = performance.now() - start
  return Math.round(iterations / (elapsed / 1000))
}

const results: BenchResult[] = []

// --- Initial scan benchmarks ---

async function benchBunWatcher(): Promise<void> {
  const dir = setupDir()
  const w = bunWatch(dir, { ignoreInitial: false, delay: 100 })
  await new Promise<void>((resolve) => w.on("ready", () => resolve()))
  w.close()
  rmSync(dir, { recursive: true, force: true })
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
  rmSync(dir, { recursive: true, force: true })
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
  rmSync(dir, { recursive: true, force: true })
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
  name: "Bun.Glob native scan",
  ops: await runBench(benchNative),
})

// --- Print results table ---
const pad = (s: string, n: number) => s.padEnd(n)
const opPad = Math.max(...results.map((r) => r.name.length))

console.log("\n--- bun-watcher Benchmark ---")
console.log(`Bun ${Bun.version}, ${iterations} files`)
console.log("")
console.log(`${pad("Operation", opPad + 2)} | ${pad("Throughput", 12)}`)
console.log(`${"-".repeat(opPad + 2)}-|-${"-".repeat(12)}`)
for (const r of results) {
  console.log(`${pad(r.name, opPad + 2)} | ${pad(format(r.ops), 12)} ops/s`)
}
