import { execFile } from "node:child_process"
import { readFile } from "node:fs/promises"
import { totalmem } from "node:os"
import { promisify } from "node:util"
import { Effect, Layer } from "effect"
import { ResourceMonitor, type MemoryReading } from "../../application/jobs/ResourceMonitor.ts"

// Memory for the worker. In a container with a memory limit (Docker, ECS),
// the cgroup's own usage and limit: everything in the container, browsers
// included. Elsewhere, the resident memory of this process and every process
// it started (the browsers), against WORKER_MEMORY_LIMIT_MB or the machine's
// total.

const run = promisify(execFile)

const readNumber = async (path: string): Promise<number | undefined> => {
  const text = (await readFile(path, "utf8").catch(() => "")).trim()
  const value = Number(text)
  return text !== "" && text !== "max" && Number.isFinite(value) ? value : undefined
}

/** cgroup v2, then v1; undefined when not limited by one. */
const fromCgroup = async (): Promise<MemoryReading | undefined> => {
  const v2Limit = await readNumber("/sys/fs/cgroup/memory.max")
  const v2Used = await readNumber("/sys/fs/cgroup/memory.current")
  if (v2Limit !== undefined && v2Used !== undefined) {
    // Page cache the kernel can drop doesn't count as pressure.
    const stat = await readFile("/sys/fs/cgroup/memory.stat", "utf8").catch(() => "")
    const inactive = Number(/^inactive_file (\d+)$/m.exec(stat)?.[1] ?? 0)
    return { usedBytes: Math.max(0, v2Used - inactive), limitBytes: v2Limit }
  }
  const v1Limit = await readNumber("/sys/fs/cgroup/memory/memory.limit_in_bytes")
  const v1Used = await readNumber("/sys/fs/cgroup/memory/memory.usage_in_bytes")
  // v1 reports a huge number when unlimited.
  if (v1Limit !== undefined && v1Used !== undefined && v1Limit < 2 ** 60) return { usedBytes: v1Used, limitBytes: v1Limit }
  return undefined
}

/** Resident memory of this process and all its descendants, from `ps`. */
export const processTreeBytes = async (rootPid = process.pid): Promise<number> => {
  const { stdout } = await run("ps", ["-A", "-o", "pid=,ppid=,rss="])
  const rows = stdout.trim().split("\n").map((line) => line.trim().split(/\s+/).map(Number)).filter((r) => r.length === 3 && r.every(Number.isFinite))
  const children = new Map<number, Array<number>>()
  const rss = new Map<number, number>()
  for (const [pid, ppid, kb] of rows as Array<[number, number, number]>) {
    children.set(ppid, [...(children.get(ppid) ?? []), pid])
    rss.set(pid, kb * 1024)
  }
  let total = 0
  const stack = [rootPid]
  const seen = new Set<number>()
  while (stack.length > 0) {
    const pid = stack.pop() as number
    if (seen.has(pid)) continue
    seen.add(pid)
    total += rss.get(pid) ?? 0
    stack.push(...(children.get(pid) ?? []))
  }
  return total
}

export const NodeResourceMonitor = {
  /** `limitMb` overrides the limit when there's no container limit (WORKER_MEMORY_LIMIT_MB). */
  layer: (options: { readonly limitMb?: number } = {}) =>
    Layer.succeed(
      ResourceMonitor,
      ResourceMonitor.of({
        memory: Effect.promise(async () => {
          const cgroup = await fromCgroup()
          if (cgroup !== undefined) return cgroup
          const used = await processTreeBytes().catch(() => process.memoryUsage().rss)
          return { usedBytes: used, limitBytes: options.limitMb !== undefined ? options.limitMb * 1024 * 1024 : totalmem() }
        }),
      }),
    ),
}
