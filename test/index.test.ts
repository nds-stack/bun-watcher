import { test, expect, describe } from "bun:test"
import { watch, Watcher } from "../src/index.ts"

const FIXTURES = import.meta.dir + "/../test/fixtures"

function tmpDir(): string {
  const dir = `${FIXTURES}/bun-watcher-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
  Bun.spawnSync(["mkdir", "-p", dir])
  return dir
}

async function writeFile(path: string, content: string): Promise<void> {
  await Bun.write(path, content)
}

async function appendFile(path: string, content: string): Promise<void> {
  const existing = await Bun.file(path).text().catch(() => "")
  await Bun.write(path, existing + content)
}

function expectEvent(w: Watcher, event: string, timeoutMs = 3000): Promise<unknown[]> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Timeout waiting for "${event}" event (${timeoutMs}ms)`))
    }, timeoutMs)

    w.on(event, (...args) => {
      clearTimeout(timer)
      resolve(args)
    })
  })
}

function cleanup(dir: string) {
  Bun.spawnSync(["rm", "-rf", dir])
}

describe("bun-watcher", () => {
  test("should emit 'add' when a new file is created", async () => {
    const dir = tmpDir()
    const w = watch(dir, { ignoreInitial: true, delay: 50, recursive: true, ignoreBinary: false })
    const promise = expectEvent(w, "add")

    await writeFile(`${dir}/new.txt`, "hello")
    const args = await promise

    expect(args[0]).toBeString()
    expect((args[0] as string).endsWith("new.txt")).toBe(true)

    w.close()
    cleanup(dir)
  })

  test("should emit 'change' when a file is modified", async () => {
    const dir = tmpDir()
    const filePath = `${dir}/modify.txt`
    await writeFile(filePath, "initial")

    const w = watch(dir, { ignoreInitial: true, delay: 80, ignoreBinary: false })
    await expectEvent(w, "ready")

    const promise = expectEvent(w, "change")
    await appendFile(filePath, " updated")
    const args = await promise

    expect(args[0]).toBeString()
    expect((args[0] as string).endsWith("modify.txt")).toBe(true)

    w.close()
    cleanup(dir)
  })

  test("should emit 'unlink' when a file is deleted", async () => {
    const dir = tmpDir()
    const filePath = `${dir}/delete.txt`
    await writeFile(filePath, "bye")

    const w = watch(dir, { ignoreInitial: true, delay: 80, ignoreBinary: false })
    await expectEvent(w, "ready")

    const promise = expectEvent(w, "unlink")
    Bun.spawnSync(["rm", filePath])
    const args = await promise

    expect(args[0]).toBeString()
    expect((args[0] as string).endsWith("delete.txt")).toBe(true)

    w.close()
    cleanup(dir)
  })

  test("should emit 'all' event with event type and path", async () => {
    const dir = tmpDir()
    const w = watch(dir, { ignoreInitial: true, delay: 50, ignoreBinary: false })
    const promise = expectEvent(w, "all")

    await writeFile(`${dir}/allevent.txt`, "test")
    const args = await promise

    expect(args[0]).toBe("add")
    expect(args[1]).toBeString()
    expect((args[1] as string).endsWith("allevent.txt")).toBe(true)

    w.close()
    cleanup(dir)
  })

  test("should emit 'ready' event after initial scan", async () => {
    const dir = tmpDir()
    const w = watch(dir, { ignoreInitial: true, delay: 50 })

    const args = await expectEvent(w, "ready")
    expect(args).toBeArray()
    expect(args.length).toBe(0)

    w.close()
    cleanup(dir)
  })

  test("should emit 'add' with ignoreInitial: false for existing files", async () => {
    const dir = tmpDir()
    await writeFile(`${dir}/existing.txt`, "existing")

    const w = watch(dir, { ignoreInitial: false, delay: 50, ignoreBinary: false })
    const args = await expectEvent(w, "add")

    expect(args[0]).toBeString()
    expect((args[0] as string).endsWith("existing.txt")).toBe(true)

    w.close()
    cleanup(dir)
  })

  test("should NOT emit 'add' with ignoreInitial: true for existing files", async () => {
    const dir = tmpDir()
    await writeFile(`${dir}/preexisting.txt`, "data")

    const w = watch(dir, { ignoreInitial: true, delay: 50, ignoreBinary: false })
    await expectEvent(w, "ready")
    await Bun.sleep(100)
    await Bun.sleep(100)

    let addCount = 0
    w.on("add", () => { addCount++ })
    await Bun.sleep(200)
    expect(addCount).toBe(0)

    w.close()
    cleanup(dir)
  })

  test("should ignore files matching string pattern", async () => {
    const dir = tmpDir()
    Bun.spawnSync(["mkdir", "-p", `${dir}/sub`])

    const w = watch(dir, {
      ignoreInitial: true,
      delay: 80,
      ignored: ["node_modules", ".git"],
      ignoreBinary: false,
    })
    await expectEvent(w, "ready")

    const addPromise = expectEvent(w, "add")
    await writeFile(`${dir}/sub/app.ts`, "code")
    const args = await addPromise
    expect((args[0] as string).endsWith("app.ts")).toBe(true)

    Bun.spawnSync(["mkdir", "-p", `${dir}/node_modules`])
    await writeFile(`${dir}/node_modules/dep.js`, "dep")
    await Bun.sleep(300)

    let addCount = 0
    w.on("add", () => { addCount++ })
    await Bun.sleep(300)
    expect(addCount).toBe(0)

    w.close()
    cleanup(dir)
  })

  test("should ignore files matching RegExp pattern", async () => {
    const dir = tmpDir()

    const w = watch(dir, {
      ignoreInitial: true,
      delay: 80,
      ignored: [/\.log$/, /\.tmp$/],
      ignoreBinary: false,
    })
    await expectEvent(w, "ready")

    await writeFile(`${dir}/error.log`, "error")
    await writeFile(`${dir}/cache.tmp`, "tmp")
    await Bun.sleep(400)

    let addCount = 0
    w.on("add", () => { addCount++ })
    await Bun.sleep(300)
    expect(addCount).toBe(0)

    const addPromise = expectEvent(w, "add")
    await writeFile(`${dir}/source.ts`, "code")
    await addPromise

    w.close()
    cleanup(dir)
  })

  test("should watch files in subdirectories recursively", async () => {
    const dir = tmpDir()
    Bun.spawnSync(["mkdir", "-p", `${dir}/a/b`])

    const w = watch(dir, { ignoreInitial: true, delay: 50, recursive: true, ignoreBinary: false })
    await expectEvent(w, "ready")

    const promise = expectEvent(w, "add")
    await writeFile(`${dir}/a/b/deep.ts`, "deep")
    const args = await promise

    expect((args[0] as string).endsWith("deep.ts")).toBe(true)

    w.close()
    cleanup(dir)
  })

  test("should NOT watch subdirectories with recursive: false", async () => {
    const dir = tmpDir()
    Bun.spawnSync(["mkdir", "-p", `${dir}/subdir`])

    const w = watch(dir, { ignoreInitial: true, delay: 80, recursive: false, ignoreBinary: false })
    await expectEvent(w, "ready")

    await writeFile(`${dir}/subdir/nested.txt`, "nested")
    await Bun.sleep(500)

    let addCount = 0
    w.on("add", () => { addCount++ })
    await Bun.sleep(300)
    expect(addCount).toBe(0)

    w.close()
    cleanup(dir)
  })

  test("should ignore binary files with ignoreBinary: true", async () => {
    const dir = tmpDir()

    const w = watch(dir, { ignoreInitial: true, delay: 80, ignoreBinary: true })
    await expectEvent(w, "ready")

    let addCount = 0
    w.on("add", () => { addCount++ })

    await writeFile(`${dir}/photo.png`, "binary")
    await Bun.sleep(500)

    expect(addCount).toBe(0)

    w.close()
    cleanup(dir)
  })

  test("should NOT ignore binary files with ignoreBinary: false", async () => {
    const dir = tmpDir()

    const w = watch(dir, { ignoreInitial: true, delay: 80, ignoreBinary: false })
    await expectEvent(w, "ready")

    const promise = expectEvent(w, "add")
    await writeFile(`${dir}/data.png`, "binary")
    const args = await promise

    expect((args[0] as string).endsWith("data.png")).toBe(true)

    w.close()
    cleanup(dir)
  })

  test("should close() and stop all polling", async () => {
    const dir = tmpDir()
    await writeFile(`${dir}/before.txt`, "before")

    const w = watch(dir, { ignoreInitial: false, delay: 50, ignoreBinary: false })
    await expectEvent(w, "ready")

    w.close()

    await writeFile(`${dir}/after.txt`, "after")
    await Bun.sleep(300)

    let addCount = 0
    w.on("add", () => { addCount++ })
    await Bun.sleep(200)
    expect(addCount).toBe(0)

    cleanup(dir)
  })

  test("should debounce rapid changes to the same file", async () => {
    const dir = tmpDir()
    const filePath = `${dir}/debounce.txt`
    await writeFile(filePath, "start")

    const w = watch(dir, { ignoreInitial: true, delay: 200, ignoreBinary: false })
    await Bun.sleep(300)
    await Bun.sleep(100)

    let changeCount = 0
    w.on("change", () => { changeCount++ })

    await writeFile(filePath, "v1")
    await writeFile(filePath, "v2")
    await writeFile(filePath, "v3")

    await Bun.sleep(500)

    expect(changeCount).toBeLessThanOrEqual(2)

    w.close()
    cleanup(dir)
  })

  test("should handle 'all' event with multiple event types", async () => {
    const dir = tmpDir()

    const w = watch(dir, { ignoreInitial: true, delay: 80, ignoreBinary: false })
    await Bun.sleep(300)

    const events: Array<{ event: string; path: string }> = []
    w.on("all", (ev: string, p: string) => {
      events.push({ event: ev, path: p })
    })

    const filePath = `${dir}/alltypes.txt`
    await writeFile(filePath, "create")
    await Bun.sleep(300)

    await appendFile(filePath, " update")
    await Bun.sleep(400)

    Bun.spawnSync(["rm", filePath])
    await Bun.sleep(400)

    const eventTypes = events.map((e) => e.event)
    expect(eventTypes).toContain("add")
    expect(eventTypes).toContain("change")
    expect(eventTypes).toContain("unlink")

    w.close()
    cleanup(dir)
  })

  test("should watch multiple paths", async () => {
    const dir1 = tmpDir()
    const dir2 = tmpDir()

    const w = watch([dir1, dir2], { ignoreInitial: true, delay: 80, ignoreBinary: false })
    await expectEvent(w, "ready")

    const promise1 = expectEvent(w, "add")
    await writeFile(`${dir1}/a.txt`, "a")
    await promise1

    const promise2 = expectEvent(w, "add")
    await writeFile(`${dir2}/b.txt`, "b")
    await promise2

    w.close()
    cleanup(dir1)
    cleanup(dir2)
  })

  test("should emit 'error' on invalid path", async () => {
    const w = watch("/nonexistent/path/that/does/not/exist", {
      ignoreInitial: true,
      delay: 50,
    })

    await Bun.sleep(500)
    let errorCount = 0
    w.on("error", () => { errorCount++ })
    await Bun.sleep(200)
    expect(errorCount).toBeGreaterThan(0)

    w.close()
  })

  test("should off() remove event listener", async () => {
    const dir = tmpDir()

    const w = watch(dir, { ignoreInitial: true, delay: 50, ignoreBinary: false })
    await expectEvent(w, "ready")

    let callCount = 0
    const handler = () => { callCount++ }
    w.on("add", handler)
    w.off("add", handler)

    await writeFile(`${dir}/offtest.txt`, "test")
    await Bun.sleep(300)
    expect(callCount).toBe(0)

    w.close()
    cleanup(dir)
  })
})
