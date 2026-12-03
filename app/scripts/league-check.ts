/**
 * League check: runs the app's own league logic on a league backup (`league-backup.json` from the private backup
 * repo, or Settings → League → Download league backup) and prints every game, every warning and the table.
 * Optionally simulates admin changes first, and compares with an export of the old league sheet.
 *
 * League data holds other coaches' data: keep the backup, the sheet and the simulation file OUT of this repo.
 *
 *   cd app && ./node_modules/.bin/rolldown scripts/league-check.ts -o <tmp>/league-check.mjs -f esm -p node
 *   node <tmp>/league-check.mjs <league-backup.json> [--sim <changes.json>] [--sheet <sheet.csv> --map <names.json>]
 *
 * changes.json: { "participants": [{ "id": "…", "team": "…", "rosterId": "…" }, { "id": "NEW1", "coach": "…", "team": "…" }],
 *                 "results": [{ "id": "…", "score": { "a": 2, "b": 1 } }],
 *                 "fixes": [{ "uid": "…", "matchId": 3, "opponent": { … }, "score": { "us": 2, "them": 1 } }] }
 *   (a participant with a known id is updated, otherwise added; a result is updated; fixes are applied as pending.)
 * names.json: { "<name in the sheet>": "<participant id>" } for names that aren't simply a coach's only entry.
 */
import { readFileSync } from 'node:fs'
import { parseLeagueSheet, monthDate } from '../src/logic/sheetImport'
import { applyFix, leagueGames, leagueTable, type LeagueGame } from '../src/logic/leagueTable'
import type { LeagueData, LeagueResult, MatchFix, Participant } from '../src/logic/league'

const args = process.argv.slice(2)
const opt = (k: string) => (args.includes(k) ? args[args.indexOf(k) + 1] : undefined)
const read = (p: string) => JSON.parse(readFileSync(p, 'utf8'))
const B = read(args[0])
const sim = opt('--sim') ? read(opt('--sim')!) : {}

const coachName: Record<string, string> = {}
for (const m of B.members) coachName[m.uid] = m.coach
let participants: Participant[] = B.participants.map((p: Participant) => ({ ...p }))
for (const x of sim.participants ?? []) {
  const i = participants.findIndex((p) => p.id === x.id)
  if (i >= 0) participants[i] = { ...participants[i], ...x }
  else participants = [...participants, { team: '', createdAt: Date.now(), ...x }]
}
let results: LeagueResult[] = B.results.map((r: LeagueResult) => {
  const x = (sim.results ?? []).find((y: LeagueResult) => y.id === r.id)
  return x ? { ...r, ...x } : r
})
const fixes: MatchFix[] = [...(B.fixes ?? []), ...(sim.fixes ?? []).map((f: MatchFix) => ({ ...f, id: `${f.uid}_${f.matchId}` }))]

// the old league sheet, imported with its names mapped to entries (as the app's import does)
const sheetPath = opt('--sheet')
const sheet = sheetPath ? parseLeagueSheet(readFileSync(sheetPath, 'utf8')) : undefined
if (sheet) {
  const names: Record<string, string> = opt('--map') ? read(opt('--map')!) : {}
  const norm = (s: string) => s.trim().toLowerCase()
  const pid = (n: string) => {
    if (names[n]) return names[n]
    const ps = participants.filter((p) => norm(p.sheetName ?? '') === norm(n) || norm(p.coach) === norm(n))
    if (ps.length !== 1) throw new Error(`sheet name "${n}" is not one entry: add it to --map`)
    return ps[0].id
  }
  const imported = sheet.games.map((g): LeagueResult => {
    const [a, b] = [pid(g.a), pid(g.b)]
    return { id: `sheet-${g.month}-${[a, b].sort().join('-')}`, a, b, score: { a: g.sa, b: g.sb }, date: monthDate(g.month), month: g.month, source: 'sheet' }
  })
  const before = new Map(results.map((r) => [r.id, r]))
  const keep = new Set(imported.map((r) => r.id))
  const removed = results.filter((r) => r.source === 'sheet' && sheet.months.includes(r.month ?? '') && !keep.has(r.id))
  console.log(`sheet import: ${imported.length} results, ${imported.filter((r) => !before.has(r.id)).length} new, ${removed.length} removed${sheet.warnings.length ? `; warnings: ${sheet.warnings.join(' / ')}` : ''}`)
  results = [...results.filter((r) => !(r.source === 'sheet' && sheet.months.includes(r.month ?? ''))), ...imported]
}

const data: LeagueData = {
  members: B.members, participants, results, fixes, coachName, fromCache: false,
  teams: B.teams.map((t: any) => ({ uid: t.uid, coach: coachName[t.uid] ?? t.coach, team: t.team, players: t.players })),
  matches: B.matches.map((m: any) => {
    const fix = fixes.find((f) => f.uid === m.uid && f.matchId === m.match.id)
    return { uid: m.uid, match: fix ? applyFix(m.match, fix) : m.match, events: m.events, ...(fix ? { fix } : {}) }
  }),
}

const day = (t: number) => new Date(t).toISOString().slice(0, 10)
const label = (k: string | null) => {
  if (!k) return '∅'
  if (k.startsWith('#')) {
    const p = participants.find((p) => `#${p.id}` === k)
    return `📝${p ? p.team || p.coach : k}`
  }
  return data.teams.find((t) => `${t.uid}:${t.team.id}` === k)?.team.name ?? k
}
const games: LeagueGame[] = leagueGames(data).sort((x, y) => x.date - y.date)
console.log(`\n${games.length} games`)
for (const g of games) {
  const src = g.records.length ? `${g.records.length === 2 ? 'both coaches' : 'one coach'}${g.result ? ' + result' : ''}` : 'result only'
  const typed = g.b ? '' : ` [not counted: typed "${g.paper?.name}"]`
  const fixed = g.records.some((r) => r.fix) ? ' ✎fix' : ''
  console.log(`${day(g.date)} ${label(g.a)} ${g.score.a}:${g.score.b} ${label(g.b)}${g.nr ? ` #${g.nr}` : ''}${typed} · ${src}${fixed}`)
  for (const w of [g.mismatch, g.note, g.maybeSame && `maybe the same game as the record of ${day(g.maybeSame.date)}`].filter(Boolean)) console.log(`      ⚠️ ${w}`)
}
console.log('\ntable')
for (const r of leagueTable(data, games)) console.log(`${String(r.pts).padStart(3)} pts  ${r.p} games ${r.w}-${r.d}-${r.l}  TD ${r.tdFor}:${r.tdAgainst}  ${r.name}`)
if (sheet) {
  // points per sheet name, from the sheet itself
  const pts = new Map<string, number>()
  for (const g of sheet.games) {
    const [x, y] = g.sa > g.sb ? [3, 0] : g.sa < g.sb ? [0, 3] : [1, 1]
    pts.set(g.a, (pts.get(g.a) ?? 0) + x)
    pts.set(g.b, (pts.get(g.b) ?? 0) + y)
  }
  console.log(`\nsheet points: ${[...pts].sort((a, b) => b[1] - a[1]).map(([n, p]) => `${n} ${p}`).join(' · ')}`)
}
