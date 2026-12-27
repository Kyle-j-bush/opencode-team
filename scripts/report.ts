// Prints the scoreboard: bun run report [path/to/scoreboard.jsonl]
export {}
const path = process.argv[2] ?? ".plan/scoreboard.jsonl"
const file = Bun.file(path)
if (!(await file.exists())) {
  console.log(`No scoreboard at ${path} yet.`)
  process.exit(0)
}
const rows = (await file.text()).split("\n").filter(Boolean).map((line) => JSON.parse(line))
console.table(
  rows.map((r) => ({
    area: r.area,
    outcome: r.outcome,
    resumed: r.resumed,
    changed: r.changed,
    turns: r.turns,
    seconds: r.seconds,
    "new tokens": r.input + r.cacheWrite,
    "cached tokens": r.cacheRead,
    output: r.output,
    context: r.context,
  })),
)
