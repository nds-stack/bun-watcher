import { watch as bunWatch } from "../src/index.ts"
import { mkdtempSync, rmSync, writeFileSync, unlinkSync } from "node:fs"
import { join } from "node:path"

const iterations = 100

function setupDir(): string {
  const dir = mkdtempSync("bun-watcher-bench-")
  for (let i = 0; i < iterations; i++) {
    writeFileSync(join(dir, `file-${i}.txt`), `content-${i}`)
  }
  return dir
}

function format(n: number): string {
  if (n > 1_000_000) return `${(n / 1_000_000).toFixed(1)}M ops/s`
  if (n > 1_000) return `${(n / 1_000).toFixed(0)}K ops/s`
  return `${n} ops/s`
}

type BenchResult = { name: string; ops: number }

async function runBench(label: string, fn: () => Promise<void>): Promise<number> {
  await fn()
  const start = performance.now()
  await fn()
  const elapsed = performance.now() - start
  return Math.round(iterations / (elapsed / 1000))
}

const results: BenchResult[] = []

// --- Initial scan (existing files) ---
async function benchInitialScan() {
  const dir = setupDir()
  const w = bunWatch(dir, { ignoreInitial: false, delay: 100 })
  await new Promise<void>((resolve) => w.on("ready", () => resolve()))
  w.close()
  rmSync(dir, { recursive: true, force: true })
}
results.push({
  name: "bun-watcher initial scan (100 files)",
  ops: await runBench("initial scan", benchInitialScan),
})

// --- Add file latency ---
async function benchAddLatency() {
  const dir = mkdtempSync("bun-watcher-bl-")
  const w = bunWatch(dir, { ignoreInitial: true, delay: 50 })
  await new Promise<void>((resolve) => w.on("ready", () => resolve()))
  const start = performance.now()
  writeFileSync(join(dir, "bench.txt"), "hello")
  await new Promise<void>((resolve) => w.on("add", () => resolve()))
  const elapsed = performance.now() - start
  w.close()
  rmSync(dir, { recursive: true, force: true })
  return elapsed
}
// Single test for add latency
;(async () => {
  const elapsed = await benchAddLatency()
  console.log(`  ${"bun-watcher add latency".padEnd(55)} ${elapsed.toFixed(1).padStart(10)} ms`)
})()

// --- Change file latency ---
async function benchChangeLatency() {
  const dir = mkdtempSync("bun-watcher-bl-")
  const f = join(dir, "bench.txt")
  writeFileSync(f, "initial")
  const w = bunWatch(dir, { ignoreInitial: true, delay: 50 })
  await new Promise<void>((resolve) => w.on("ready", () => resolve()))
  await new Promise((r) => setTimeout(r, 100))
  const start = performance.now()
  writeFileSync(f, "modified")
  await new Promise<void>((resolve) => w.on("change", () => resolve()))
  const elapsed = performance.now() - start
  w.close()
  rmSync(dir, { recursive: true, force: true })
  return elapsed
}
;(async () => {
  const elapsed = await benchChangeLatency()
  console.log(`  ${"bun-watcher change latency".padEnd(55)} ${elapsed.toFixed(1).padStart(10)} ms`)
})()

// --- Print results ---
const pad = (s: string, n: number) => s.padEnd(n)
const opPad = results.reduce((m, r) => Math.max(m, r.name.length), 0)

console.log("\n--- bun-watcher Benchmark ---")
console.log(`Bun ${Bun.version}, ${iterations} files`)
console.log("")
console.log(`${pad("Operation", opPad + 2)} | ${pad("Throughput", 14)}`)
console.log(`${"-".repeat(opPad + 2)}-|-${"-".repeat(14)}`)
for (const r of results) {
  console.log(`${pad(r.name, opPad + 2)} | ${pad(format(r.ops), 14)}`)
}
console.log("")
