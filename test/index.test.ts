import { test, expect, describe, beforeAll, afterAll } from "bun:test"
import { watch, Watcher } from "../src/index.ts"
import { mkdtempSync, mkdirSync, rmSync, unlinkSync } from "node:fs"
import { join } from "node:path"

function tmpDir(): string {
  return mkdtempSync("bun-watcher-")
}

async function writeFile(path: string, content: string): Promise<void> {
  await Bun.write(path, content)
}

async function appendFile(path: string, content: string): Promise<void> {
  const existing = await Bun.file(path).text().catch(() => "")
  await Bun.write(path, existing + content)
}

async function wait(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

function expectEvent(w: Watcher, event: string, timeoutMs = 3000): Promise<unknown[]> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Timeout waiting for "${event}" event (${timeoutMs}ms)`))
    }, timeoutMs)

    if (event === "error") {
      w.on(event, (...args) => {
        clearTimeout(timer)
        resolve(args)
      })
    } else {
      w.on(event, (...args) => {
        clearTimeout(timer)
        resolve(args)
      })
    }
  })
}

describe("bun-watcher", () => {
  test("should emit 'add' when a new file is created", async () => {
    const dir = tmpDir()
    const w = watch(dir, { ignoreInitial: true, delay: 50, recursive: true, ignoreBinary: false })
    const promise = expectEvent(w, "add")

    await writeFile(join(dir, "new.txt"), "hello")
    const args = await promise

    expect(args[0]).toBeString()
    expect((args[0] as string).endsWith("new.txt")).toBe(true)

    w.close()
    rmSync(dir, { recursive: true, force: true })
  })

  test("should emit 'change' when a file is modified", async () => {
    const dir = tmpDir()
    const filePath = join(dir, "modify.txt")
    await writeFile(filePath, "initial")

    const w = watch(dir, { ignoreInitial: true, delay: 80, ignoreBinary: false })
    await wait(300)

    const promise = expectEvent(w, "change")
    await appendFile(filePath, " updated")
    const args = await promise

    expect(args[0]).toBeString()
    expect((args[0] as string).endsWith("modify.txt")).toBe(true)

    w.close()
    rmSync(dir, { recursive: true, force: true })
  })

  test("should emit 'unlink' when a file is deleted", async () => {
    const dir = tmpDir()
    const filePath = join(dir, "delete.txt")
    await writeFile(filePath, "bye")

    const w = watch(dir, { ignoreInitial: true, delay: 80, ignoreBinary: false })
    await wait(300)

    const promise = expectEvent(w, "unlink")
    unlinkSync(filePath)
    const args = await promise

    expect(args[0]).toBeString()
    expect((args[0] as string).endsWith("delete.txt")).toBe(true)

    w.close()
    rmSync(dir, { recursive: true, force: true })
  })

  test("should emit 'all' event with event type and path", async () => {
    const dir = tmpDir()
    const w = watch(dir, { ignoreInitial: true, delay: 50, ignoreBinary: false })
    const promise = expectEvent(w, "all")

    await writeFile(join(dir, "allevent.txt"), "test")
    const args = await promise

    expect(args[0]).toBe("add")
    expect(args[1]).toBeString()
    expect((args[1] as string).endsWith("allevent.txt")).toBe(true)

    w.close()
    rmSync(dir, { recursive: true, force: true })
  })

  test("should emit 'ready' event after initial scan", async () => {
    const dir = tmpDir()
    const w = watch(dir, { ignoreInitial: true, delay: 50 })

    const args = await expectEvent(w, "ready")
    expect(args).toBeArray()
    expect(args.length).toBe(0)

    w.close()
    rmSync(dir, { recursive: true, force: true })
  })

  test("should emit 'add' with ignoreInitial: false for existing files", async () => {
    const dir = tmpDir()
    await writeFile(join(dir, "existing.txt"), "existing")

    const w = watch(dir, { ignoreInitial: false, delay: 50, ignoreBinary: false })
    const args = await expectEvent(w, "add")

    expect(args[0]).toBeString()
    expect((args[0] as string).endsWith("existing.txt")).toBe(true)

    w.close()
    rmSync(dir, { recursive: true, force: true })
  })

  test("should NOT emit 'add' with ignoreInitial: true for existing files", async () => {
    const dir = tmpDir()
    await writeFile(join(dir, "preexisting.txt"), "data")

    const w = watch(dir, { ignoreInitial: true, delay: 50, ignoreBinary: false })
    await expectEvent(w, "ready")
    await wait(300)

    let addCount = 0
    w.on("add", () => { addCount++ })
    await wait(200)
    expect(addCount).toBe(0)

    w.close()
    rmSync(dir, { recursive: true, force: true })
  })

  test("should ignore files matching string pattern", async () => {
    const dir = tmpDir()
    await mkdirSync(join(dir, "sub"), { recursive: true })

    const w = watch(dir, {
      ignoreInitial: true,
      delay: 80,
      ignored: ["node_modules", ".git"],
      ignoreBinary: false,
    })
    await expectEvent(w, "ready")

    const addPromise = expectEvent(w, "add")
    await writeFile(join(dir, "sub", "app.ts"), "code")
    const args = await addPromise
    expect((args[0] as string).endsWith("app.ts")).toBe(true)

    await writeFile(join(dir, "node_modules", "dep.js"), "dep")
    await wait(300)

    let addCount = 0
    w.on("add", () => { addCount++ })
    await wait(300)
    expect(addCount).toBe(0)

    w.close()
    rmSync(dir, { recursive: true, force: true })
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

    await writeFile(join(dir, "error.log"), "error")
    await writeFile(join(dir, "cache.tmp"), "tmp")
    await wait(400)

    let addCount = 0
    w.on("add", () => { addCount++ })
    await wait(300)
    expect(addCount).toBe(0)

    const addPromise = expectEvent(w, "add")
    await writeFile(join(dir, "source.ts"), "code")
    await addPromise

    w.close()
    rmSync(dir, { recursive: true, force: true })
  })

  test("should watch files in subdirectories recursively", async () => {
    const dir = tmpDir()
    mkdirSync(join(dir, "a", "b"), { recursive: true })

    const w = watch(dir, { ignoreInitial: true, delay: 50, recursive: true, ignoreBinary: false })
    await expectEvent(w, "ready")

    const promise = expectEvent(w, "add")
    await writeFile(join(dir, "a", "b", "deep.ts"), "deep")
    const args = await promise

    expect((args[0] as string).endsWith("deep.ts")).toBe(true)

    w.close()
    rmSync(dir, { recursive: true, force: true })
  })

  test("should NOT watch subdirectories with recursive: false", async () => {
    const dir = tmpDir()
    mkdirSync(join(dir, "subdir"), { recursive: true })

    const w = watch(dir, { ignoreInitial: true, delay: 80, recursive: false, ignoreBinary: false })
    await expectEvent(w, "ready")

    await writeFile(join(dir, "subdir", "nested.txt"), "nested")
    await wait(500)

    let addCount = 0
    w.on("add", () => { addCount++ })
    await wait(300)
    expect(addCount).toBe(0)

    w.close()
    rmSync(dir, { recursive: true, force: true })
  })

  test("should ignore binary files with ignoreBinary: true", async () => {
    const dir = tmpDir()

    const w = watch(dir, { ignoreInitial: true, delay: 80, ignoreBinary: true })
    await expectEvent(w, "ready")

    let addCount = 0
    w.on("add", () => { addCount++ })

    await writeFile(join(dir, "photo.png"), "binary")
    await wait(500)

    expect(addCount).toBe(0)

    w.close()
    rmSync(dir, { recursive: true, force: true })
  })

  test("should NOT ignore binary files with ignoreBinary: false", async () => {
    const dir = tmpDir()

    const w = watch(dir, { ignoreInitial: true, delay: 80, ignoreBinary: false })
    await expectEvent(w, "ready")

    const promise = expectEvent(w, "add")
    await writeFile(join(dir, "data.png"), "binary")
    const args = await promise

    expect((args[0] as string).endsWith("data.png")).toBe(true)

    w.close()
    rmSync(dir, { recursive: true, force: true })
  })

  test("should close() and stop all polling", async () => {
    const dir = tmpDir()
    await writeFile(join(dir, "before.txt"), "before")

    const w = watch(dir, { ignoreInitial: false, delay: 50, ignoreBinary: false })
    await expectEvent(w, "ready")

    w.close()

    await writeFile(join(dir, "after.txt"), "after")
    await wait(300)

    let addCount = 0
    w.on("add", () => { addCount++ })
    await wait(200)
    expect(addCount).toBe(0)

    rmSync(dir, { recursive: true, force: true })
  })

  test("should debounce rapid changes to the same file", async () => {
    const dir = tmpDir()
    const filePath = join(dir, "debounce.txt")
    await writeFile(filePath, "start")

    const w = watch(dir, { ignoreInitial: true, delay: 200, ignoreBinary: false })
    await wait(300)

    let changeCount = 0
    w.on("change", () => { changeCount++ })

    await writeFile(filePath, "v1")
    await writeFile(filePath, "v2")
    await writeFile(filePath, "v3")

    await wait(500)

    expect(changeCount).toBeLessThanOrEqual(2)

    w.close()
    rmSync(dir, { recursive: true, force: true })
  })

  test("should handle 'all' event with all event types", async () => {
    const dir = tmpDir()

    const w = watch(dir, { ignoreInitial: true, delay: 80, ignoreBinary: false })
    await wait(300)

    const events: Array<{ event: string; path: string }> = []
    w.on("all", (ev: string, p: string) => {
      events.push({ event: ev, path: p })
    })

    const filePath = join(dir, "alltypes.txt")
    await writeFile(filePath, "create")
    await wait(300)

    await appendFile(filePath, " update")
    await wait(400)

    unlinkSync(filePath)
    await wait(400)

    const eventTypes = events.map((e) => e.event)
    expect(eventTypes).toContain("add")
    expect(eventTypes).toContain("change")
    expect(eventTypes).toContain("unlink")

    w.close()
    rmSync(dir, { recursive: true, force: true })
  })

  test("should watch multiple paths", async () => {
    const dir1 = tmpDir()
    const dir2 = tmpDir()

    const w = watch([dir1, dir2], { ignoreInitial: true, delay: 80, ignoreBinary: false })
    await expectEvent(w, "ready")

    const promise1 = expectEvent(w, "add")
    await writeFile(join(dir1, "a.txt"), "a")
    await promise1

    const promise2 = expectEvent(w, "add")
    await writeFile(join(dir2, "b.txt"), "b")
    await promise2

    w.close()
    rmSync(dir1, { recursive: true, force: true })
    rmSync(dir2, { recursive: true, force: true })
  })

  test("should emit 'error' on invalid path", async () => {
    const w = watch("/nonexistent/path/that/does/not/exist", {
      ignoreInitial: true,
      delay: 50,
    })

    await wait(500)
    let errorCount = 0
    w.on("error", () => { errorCount++ })
    await wait(200)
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

    await writeFile(join(dir, "offtest.txt"), "test")
    await wait(300)
    expect(callCount).toBe(0)

    w.close()
    rmSync(dir, { recursive: true, force: true })
  })
})
