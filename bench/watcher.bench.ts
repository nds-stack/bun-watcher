import { watch as bunWatch } from "../src/index.ts"

const fileCount = 50

function tempDir(i: number): string {
  const base = `${import.meta.dir}/../test/fixtures/bw-${Date.now()}-${i}`
  Bun.spawnSync(["mkdir", "-p", base])
  for (let j = 0; j < fileCount; j++) Bun.write(`${base}/f${j}.txt`, `${j}`)
  return base
}

function format(n: number): string {
  if (n > 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  if (n > 1_000) return `${(n / 1_000).toFixed(0)}K`
  return `${n}`
}

async function main() {
  const dirs = [tempDir(0), tempDir(1), tempDir(2), tempDir(3)]
  const [d1, d2, d3, d4] = dirs
  const results: Record<string, number> = {}

  // bun-watcher (now native via fs.watch!)
  const r1 = await (async () => {
    const start = performance.now()
    const w = bunWatch(d1, { ignoreInitial: false, delay: 30 })
    await new Promise<void>(r => w.on("ready", () => r()))
    w.close()
    return Math.round(fileCount / ((performance.now() - start) / 1000))
  })()

  // chokidar
  const r2 = await (async () => {
    const { watch: cw } = await import("chokidar")
    const start = performance.now()
    const w = cw(d2, { ignoreInitial: false })
    await new Promise<void>(r => w.on("ready", () => r()))
    w.close()
    return Math.round(fileCount / ((performance.now() - start) / 1000))
  })()

  // @rabbx/watcher
  const r3 = await (async () => {
    const m = await import("@rabbx/watcher") as { watch: (p: string, o?: Record<string, unknown>) => { on: (e: string, cb: () => void) => void; close: () => void } }
    const start = performance.now()
    const w = m.watch(d3, { ignoreInitial: false, recursive: true })
    await new Promise<void>(r => w.on("ready", () => r()))
    w.close()
    return Math.round(fileCount / ((performance.now() - start) / 1000))
  })()

  // Native Bun.Glob (baseline)
  const r4 = (() => {
    const glob = new Bun.Glob("*")
    let n = 0
    const start = performance.now()
    for (const _ of glob.scanSync({ cwd: d4 })) n++
    return Math.round(n / ((performance.now() - start) / 1000))
  })()

  for (const d of dirs) Bun.spawnSync(["rm", "-rf", d])

  const ops: Record<string, number> = {
    "`bun-watcher`": r1,
    "`chokidar`": r2,
    "`@rabbx/watcher`": r3,
    "Native `Bun.Glob`": r4,
  }
  const labels = Object.keys(ops)
  const best = Math.max(...Object.values(ops))

  console.log(`\nBenchmark: bun-watcher (Bun ${Bun.version}, ${fileCount} files, native fs.watch)`)
  console.log("")
  console.log(`| Operation | ${labels.join(" | ")} |`)
  console.log(`|-----------|${labels.map(() => ":------:|").join("")}`)
  console.log(`| Initial scan | ${labels.map(l => ops[l] === best ? `**${format(ops[l])}** 🥇` : format(ops[l])).join(" | ")} |`)
  console.log("")
  console.log("*Higher is better. Run `bun run bench` on your hardware.*")
}

await main()
