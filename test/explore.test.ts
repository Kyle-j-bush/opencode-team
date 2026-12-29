import { expect, test } from "bun:test"
import { mkdir, mkdtemp, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { areaCount, inventory, overview, under } from "../src/explore.ts"

test("the file list leaves out what explorers may not or need not read", async () => {
  const root = await mkdtemp(join(tmpdir(), "explore-"))
  await mkdir(join(root, "src"))
  await mkdir(join(root, "node_modules"))
  await writeFile(join(root, "src/a.ts"), "one\ntwo\n")
  await writeFile(join(root, "node_modules/dep.js"), "x\n")
  await writeFile(join(root, "image.dat"), Buffer.from([1, 0, 2]))
  await writeFile(join(root, "secret.txt"), "x\n")
  await symlink(join(root, "src/a.ts"), join(root, "link.ts"))
  expect(await inventory(root, (path) => path === "secret.txt")).toEqual([{ path: "src/a.ts", lines: 2 }])
})

test("a small project gets one explorer, and a big one is capped", () => {
  expect([areaCount(1_300, 8), areaCount(9_000, 8), areaCount(50_000, 8), areaCount(500_000, 8)]).toEqual([1, 2, 5, 8])
})

test("areas are folders or files, and the overview opens the biggest folders first", () => {
  const files = [{ path: "a/big/x.ts", lines: 900 }, { path: "a/big/y.ts", lines: 100 }, { path: "ab/z.ts", lines: 5 }, { path: "top.ts", lines: 1 }]
  expect(under(files, ["a/"]).map((file) => file.path)).toEqual(["a/big/x.ts", "a/big/y.ts"])
  expect(under(files, ["."]).length).toBe(4)
  expect(overview(files, 3)).toBe("a/big/ (2 files, 1000 lines)\nab/z.ts (5)\ntop.ts (1)")
  const many = Array.from({ length: 20 }, (_, i) => ({ path: `deep/dir/f${i}.ts`, lines: i }))
  expect(overview(many, 3)).toStartWith("deep/dir/* (20 files, 190 lines): f19.ts 19, ")
  expect(under([...many, { path: "deep/dir/sub/x.ts", lines: 1 }], ["deep/dir/*"]).length).toBe(20)
})
