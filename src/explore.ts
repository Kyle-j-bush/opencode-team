// What /swarm-explore knows about a project before any model reads it: every source file and its size.
import { lstat, readFile } from "node:fs/promises"
import { join } from "node:path"

export type SourceFile = { path: string; lines: number }
export type Area = { title: string; paths: string[]; focus: string }

const generated = /(^|\/)(node_modules|dist|build|vendor|target|coverage|__snapshots__)(\/|$)|\.(png|jpe?g|gif|webp|ico|icns|pdf|zip|gz|tar|woff2?|ttf|otf|mp[34]|wasm|lockb?|snap|map|min\.js)$|(^|\/)(package-lock\.json|pnpm-lock\.yaml)$/i

/** The project's own files. `skip` keeps out the ones the explorers may not read. */
export async function inventory(root: string, skip: (path: string) => boolean): Promise<SourceFile[]> {
  // A repository's own settings must not be able to make git run a program.
  const git = Bun.spawn(["git", "-c", "core.fsmonitor=false", "ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: root, stdout: "pipe", stderr: "ignore", timeout: 30_000 })
  const [listed, status] = await Promise.all([new Response(git.stdout).text(), git.exited])
  const paths = status === 0 ? listed.split("\0") : await Array.fromAsync(new Bun.Glob("**/*").scan({ cwd: root }))
  const files: SourceFile[] = []
  for (const path of paths) {
    if (!path || generated.test(path) || skip(path)) continue
    const full = join(root, path)
    const info = await lstat(full).catch(() => undefined)
    if (!info?.isFile() || info.size > 1_000_000) continue
    const data = await readFile(full).catch(() => undefined)
    if (!data || data.subarray(0, 8_000).includes(0)) continue
    let lines = 0
    for (const byte of data) if (byte === 10) lines++
    files.push({ path, lines })
    if (files.length === 20_000) break
  }
  return files.sort((a, b) => a.path.localeCompare(b.path))
}

export const linesOf = (files: SourceFile[]) => files.reduce((total, file) => total + file.lines, 0)

/** A small project is quicker for one agent to read than to divide. */
export const areaCount = (lines: number, most: number) => lines < 8_000 ? 1 : Math.max(2, Math.min(most, Math.ceil(lines / 12_000)))

/** The files in the given folders and files. "folder/*" is the folder's own files, without its subfolders. */
export const under = (files: SourceFile[], paths: string[]) => {
  const roots = paths.map((path) => path.replace(/^\.\//, "").replace(/\/+$/, ""))
  return files.filter((file) => roots.some((root) => root === "." || file.path === root || file.path.startsWith(`${root}/`)
    || root.endsWith("*") && file.path.startsWith(root.slice(0, -1)) && !file.path.slice(root.length - 1).includes("/")))
}

/** The folder tree with sizes, opened up from the biggest folders down until it has about `most` lines. */
export function overview(files: SourceFile[], most = 150): string {
  type Entry = { name: string; files: SourceFile[]; folder: boolean }
  const open = (prefix: string, inside: SourceFile[]): Entry[] => {
    const children = new Map<string, Entry>()
    for (const file of inside) {
      const [head, ...rest] = file.path.slice(prefix.length).split("/")
      const name = `${prefix}${head}${rest.length ? "/" : ""}`
      const child = children.get(name) ?? { name, files: [], folder: rest.length > 0 }
      child.files.push(file)
      children.set(name, child)
    }
    const all = [...children.values()]
    const loose = all.filter((entry) => !entry.folder)
    // Many files side by side are one entry, or their folder could never be opened.
    return loose.length <= 12 ? all : [...all.filter((entry) => entry.folder), { name: `${prefix}*`, files: loose.flatMap((entry) => entry.files), folder: false }]
  }
  const entries = open("", files)
  for (;;) {
    const next = entries.filter((entry) => entry.folder).map((entry) => ({ entry, children: open(entry.name, entry.files) }))
      // The top folder is always opened, however much is in it: one line would tell the mapper nothing.
      .filter(({ children }) => entries.length === 1 || entries.length - 1 + children.length <= most)
      .sort((a, b) => linesOf(b.entry.files) - linesOf(a.entry.files))[0]
    if (!next) break
    entries.splice(entries.indexOf(next.entry), 1, ...next.children)
  }
  return entries.sort((a, b) => a.name.localeCompare(b.name))
    .map((entry) => {
      if (entry.folder) return `${entry.name} (${entry.files.length} files, ${linesOf(entry.files)} lines)`
      if (!entry.name.endsWith("*")) return `${entry.name} (${linesOf(entry.files)})`
      const largest = [...entry.files].sort((a, b) => b.lines - a.lines).slice(0, 30).map((file) => `${file.path.split("/").at(-1)} ${file.lines}`)
      return `${entry.name} (${entry.files.length} files, ${linesOf(entry.files)} lines): ${largest.join(", ")}${entry.files.length > 30 ? ", …" : ""}`
    }).join("\n")
}

/** An explorer's own files. A very large area lists its biggest ones. */
export function fileList(files: SourceFile[], most = 300): string {
  const shown = files.length <= most ? files : [...files].sort((a, b) => b.lines - a.lines).slice(0, most).sort((a, b) => a.path.localeCompare(b.path))
  return [...shown.map((file) => `${file.path} (${file.lines})`), ...shown.length < files.length ? [`and ${files.length - shown.length} smaller files`] : []].join("\n")
}
