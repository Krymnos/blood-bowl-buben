/** League-wide results: pairing both coaches' records of a game, the table, head-to-head and leaderboards. */
import type { LeagueRef, Match, MatchEvent } from '../db'
import type { LeagueSettings } from '../rules/sevens'
import type { LeagueData, LeagueMatch, LeagueResult, LeagueTeam, MatchFix, Participant } from './league'
import { computeStats, type PlayerStats } from './stats'
import { teamValue } from './team'

export const teamKey = (r: LeagueRef) => `${r.uid}:${r.teamId}`
const selfKey = (m: { uid: string; match: Pick<Match, 'teamId'> }) => teamKey({ uid: m.uid, teamId: m.match.teamId })
export const POINTS = { w: 3, d: 1, l: 0 }

/** A match with an admin fix applied: the fix's opponent replaces name, coach, roster, links and game number. */
export function applyFix(m: Match, f: Pick<MatchFix, 'opponent' | 'score'>): Match {
  const { pid: _p, ref: _r, nr: _n, ...rest } = m.opponent
  return {
    ...m,
    ...(f.opponent ? { opponent: { ...rest, ...f.opponent } } : {}),
    ...(f.score ? { score: { ...f.score } } : {}),
  }
}
const DAY = 24 * 3600_000
/**
 * Older records have no game number: two of them (or one and a numbered one) this close together are the same game,
 * as before game numbers existed. Two unpaired records this close together are flagged.
 */
const TWIN_WINDOW = 2 * DAY

/** Typed names are compared without case, spaces and punctuation: "Frischgezapft e.V." = "Frisch gezapft e.v.". */
export const looseName = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
/** How an entry is shown: its team name with the coach, or just the coach while it has no team name. */
export const entryLabel = (p: Pick<Participant, 'coach' | 'team'>) => (p.team ? `${p.team} (${p.coach})` : p.coach)
export const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`

/** 'YYYY-MM' → first and last moment of that month (local time) */
export function monthRange(month: string): [number, number] {
  const [y, m] = month.split('-').map(Number)
  return [new Date(y, m - 1, 1).getTime(), new Date(y, m, 1).getTime() - 1]
}
/**
 * When a coach's record can be the same game as a recorded result (same two teams): within the result's month or
 * the month after (a pair plays once per month, catch-up games from earlier months are allowed), or within 14 days
 * of a dated result.
 */
export function inResultWindow(r: Pick<LeagueResult, 'date' | 'month'>, date: number) {
  if (r.month) {
    const [from, to] = monthRange(r.month)
    return date >= from && date <= to + 31 * DAY
  }
  return Math.abs(date - r.date) <= 14 * DAY
}
/** A record with another score can only be a result's game (by its game number) in the result's own month, or ±3 days. */
function inResultMonth(r: Pick<LeagueResult, 'date' | 'month'>, date: number) {
  if (!r.month) return Math.abs(date - r.date) <= 3 * DAY
  const [from, to] = monthRange(r.month)
  return date >= from && date <= to
}

const casFor = (ev: MatchEvent[]) => ev.filter((e) => e.type === 'cas' && e.side === 'us').length
const casAgainst = (ev: MatchEvent[]) => ev.filter((e) => e.type === 'cas' && e.side === 'them' && e.cause !== 'self').length

export interface LeagueGame {
  id: string
  date: number
  /** side a: team key whose record is the primary one, or for a recorded result a team key / `#<pid>` */
  a: string
  /**
   * side b: a team key in the app, `#<pid>` (a participant not in the app yet), or null: not counted
   * (opponent not on the participant list, e.g. a friendly)
   */
  b: string | null
  /** which game between these two teams it is (1 = the first) */
  nr?: number
  /** side b's name/coach when it isn't a team in the app (from the participant list, else as typed) */
  paper?: { name: string; coach: string }
  /** side a's name/coach when it isn't a team in the app (only for recorded results) */
  paperA?: { name: string; coach: string }
  score: { a: number; b: number }
  cas: { a: number; b: number }
  /** one or both coaches' records; none for a recorded result no coach logged */
  records: LeagueMatch[]
  /** the admin's recorded result: the game itself (no records), or the one a coach's record replaced */
  result?: LeagueResult
  /** both coaches logged it, but differently (or differently from the recorded result it's linked to) */
  mismatch?: string
  /** a recorded result that might be the same game as this coach's record (same teams, close, other score) */
  maybeSame?: LeagueGame
  /** something to check that doesn't change the count: a guessed opponent, or a game number that may be wrong */
  note?: string
}

/** Name key of an opponent (team name, else coach name): typed opponents are matched to the participant list by it. */
export function paperKey(o: { name?: string; coach?: string }): string | null {
  const n = looseName(o.name ?? '')
  if (n) return `~${n}`
  const c = looseName(o.coach ?? '')
  return c ? `~coach:${c}` : null
}
/** a participant who isn't in the app yet (own row, from the records of the coaches who played them) */
export const isPaper = (k: string | null | undefined) => !!k && k.startsWith('#')
const byCreated = (a: Participant, b: Participant) => (a.createdAt ?? Infinity) - (b.createdAt ?? Infinity) || a.id.localeCompare(b.id)

/**
 * Which of a joined coach's teams plays as which of their entries: the team the coach picked for it (`leaguePid`),
 * else the team with the entry's name, else (a coach with a single entry) their only team. A team plays for one entry.
 * `unsure`: no team for this entry, but the coach has teams that aren't assigned yet.
 */
function coachTeams(d: LeagueData, uid: string): Map<string, { team?: LeagueTeam; unsure?: boolean }> {
  const entries = d.participants.filter((p) => p.uid === uid).sort(byCreated)
  const teams = d.teams.filter((t) => t.uid === uid)
  const out = new Map<string, { team?: LeagueTeam; unsure?: boolean }>()
  const used = new Set<LeagueTeam>()
  const take = (p: Participant, t: LeagueTeam) => (out.set(p.id, { team: t }), used.add(t))
  for (const p of entries) {
    const t = teams.find((t) => t.team.leaguePid === p.id && !used.has(t))
    if (t) take(p, t)
  }
  for (const p of entries) {
    if (out.has(p.id) || !looseName(p.team)) continue
    const ts = teams.filter((t) => !used.has(t) && looseName(t.team.name) === looseName(p.team))
    if (ts.length === 1) take(p, ts[0])
  }
  if (entries.length === 1 && !out.has(entries[0].id) && teams.length === 1) take(entries[0], teams[0])
  const free = teams.some((t) => !used.has(t))
  for (const p of entries) if (!out.has(p.id)) out.set(p.id, { unsure: free })
  return out
}
/** The team a participant plays as once they joined (see `coachTeams`); none while they're not in the app. */
export function participantTeam(d: LeagueData, p: Participant): { team?: LeagueTeam; unsure?: boolean } {
  return p.uid ? (coachTeams(d, p.uid).get(p.id) ?? {}) : {}
}

type Resolver = {
  /** participant id → table key */
  byPid: Map<string, string>
  /** team name key → table key (participant list first, then team names in the app); ambiguous names are left out */
  byName: Map<string, string>
  /** coach name → that coach's entries, oldest first */
  byCoach: Map<string, Participant[]>
  /** table keys of the teams in the app */
  teams: Set<string>
}
export function resolver(d: LeagueData): Resolver {
  const byPid = new Map<string, string>()
  const names = new Map<string, string | null>()
  const listed = new Map<string, string | null>()
  const byCoach = new Map<string, Participant[]>()
  // a name used twice is ambiguous: left out
  const put = (m: Map<string, string | null>, pk: string | null, k: string) => pk && m.set(pk, m.has(pk) && m.get(pk) !== k ? null : k)
  for (const t of d.teams) put(names, paperKey({ name: t.team.name }), teamKey({ uid: t.uid, teamId: t.team.id }))
  const assigned = new Map<string, { team?: LeagueTeam }>()
  for (const uid of new Set(d.participants.map((p) => p.uid).filter((u): u is string => !!u))) for (const [pid, x] of coachTeams(d, uid)) assigned.set(pid, x)
  for (const p of [...d.participants].sort(byCreated)) {
    const team = assigned.get(p.id)?.team
    const k = team ? teamKey({ uid: team.uid, teamId: team.team.id }) : `#${p.id}`
    byPid.set(p.id, k)
    put(listed, paperKey({ name: p.team }), k)
    if (team) put(listed, paperKey({ name: team.team.name }), k)
    const c = looseName(p.coach)
    if (c) byCoach.set(c, [...(byCoach.get(c) ?? []), p])
  }
  const byName = new Map(names)
  for (const [pk, k] of listed) byName.set(pk, k)
  const teams = new Set(d.teams.map((t) => teamKey({ uid: t.uid, teamId: t.team.id })))
  return { byPid, byName: new Map([...byName].filter((e): e is [string, string] => e[1] != null)), byCoach, teams }
}

/**
 * Which side b a record was played against: the picked team in the app (ref), else the picked participant (pid),
 * else the participant (or team in the app) with that team name, else the entry of the coach with that name (a coach
 * with several entries: the one with the opponent's roster; otherwise their oldest entry, with a note).
 * Null = not counted.
 */
export function resolveOpponent(
  m: { uid: string; match: Pick<Match, 'teamId' | 'opponent'> },
  d: LeagueData,
  r = resolver(d),
): { key: string | null; note?: string } {
  const self = selfKey(m)
  const o = m.match.opponent
  const ok = (k: string | undefined, note?: string) => (k && k !== self ? { key: k, ...(note ? { note } : {}) } : undefined)
  const entries = r.byCoach.get(looseName(o.coach ?? '')) ?? []
  const roster = (p: Participant) => p.rosterId || (r.teams.has(r.byPid.get(p.id) ?? '') ? d.teams.find((t) => teamKey({ uid: t.uid, teamId: t.team.id }) === r.byPid.get(p.id))?.team.rosterId : undefined)
  const sameRoster = o.rosterId ? entries.filter((p) => roster(p) === o.rosterId) : []
  return (
    (o.ref && r.teams.has(teamKey(o.ref)) ? ok(teamKey(o.ref)) : undefined) ??
    (o.pid ? ok(r.byPid.get(o.pid)) : undefined) ??
    ok(r.byName.get(paperKey({ name: o.name }) ?? '')) ??
    (entries.length === 1 ? ok(r.byPid.get(entries[0].id)) : undefined) ??
    (sameRoster.length === 1 ? ok(r.byPid.get(sameRoster[0].id)) : undefined) ??
    (entries.length > 1
      ? ok(
          r.byPid.get(entries[0].id),
          `Opponent typed as coach “${o.coach}”${o.rosterId ? '' : ' without a roster'}: counted for ${entryLabel(entries[0])}. If it was another of their teams, pick the opponent from the league in the game.`,
        )
      : undefined) ?? { key: null }
  )
}
export const opponentKey = (m: LeagueMatch, d: LeagueData, r = resolver(d)) => resolveOpponent(m, d, r).key

/** Every finished game in the league, counted once. */
export function leagueGames(d: LeagueData): LeagueGame[] {
  const res = resolver(d)
  const pById = new Map(d.participants.map((p) => [`#${p.id}`, p]))
  const recs = d.matches
    .filter((m) => m.match?.status === 'done' && res.teams.has(selfKey(m)))
    .map((m) => {
      const o = resolveOpponent(m, d, res)
      return { m, self: selfKey(m), opp: o.key, note: o.note, nr: 0, numbered: m.match.opponent.nr != null }
    })
    .sort((x, y) => x.m.match.date - y.m.match.date || x.m.match.id - y.m.match.id)
  // game number: as stored on the record, else (older records) its place among this team's games against that team
  const seen = new Map<string, number>()
  for (const x of recs) {
    if (!x.opp) continue
    const k = `${x.self}|${x.opp}`
    seen.set(k, (seen.get(k) ?? 0) + 1)
    x.nr = x.m.match.opponent.nr ?? seen.get(k)!
  }
  // pair both coaches' records of a game (same two teams): both numbered → the same game number; an older record
  // without one → logged within 2 days, else the same place in order. Best candidates first: same score, closest date.
  type Rec = (typeof recs)[number]
  const agrees = (x: Rec, y: Rec) => x.m.match.score.us === y.m.match.score.them && x.m.match.score.them === y.m.match.score.us
  const cands: { x: Rec; y: Rec; rank: number }[] = []
  recs.forEach((x, i) => {
    if (!x.opp || isPaper(x.opp)) return
    for (const y of recs.slice(i + 1)) {
      if (y.self !== x.opp || y.opp !== x.self) continue
      const diff = Math.abs(y.m.match.date - x.m.match.date)
      const tier = x.numbered && y.numbered ? (x.nr === y.nr ? 0 : -1) : diff <= TWIN_WINDOW ? 1 : x.nr === y.nr ? 2 : -1
      if (tier >= 0) cands.push({ x, y, rank: tier * 1e14 + (agrees(x, y) ? 0 : 1e13) + diff })
    }
  })
  const partner = new Map<Rec, Rec>()
  for (const c of cands.sort((p, q) => p.rank - q.rank)) {
    if (partner.has(c.x) || partner.has(c.y)) continue
    partner.set(c.x, c.y)
    partner.set(c.y, c.x)
  }
  const who = (r: LeagueMatch) => d.coachName[r.uid] ?? '?'
  const used = new Set<Rec>()
  const games: LeagueGame[] = []
  for (const r of recs) {
    if (used.has(r)) continue
    used.add(r)
    const other = partner.get(r)
    if (other) used.add(other)
    // primary record: deterministic, so every phone shows the same table
    const [p, q] = other && other.self < r.self ? [other, r] : [r, other]
    const pm = p.m.match
    const listed = p.opp ? pById.get(p.opp) : undefined
    const g: LeagueGame = {
      id: `${p.m.uid}:${pm.id}`,
      date: pm.date,
      a: p.self,
      b: p.opp,
      ...(p.opp ? { nr: p.nr } : {}),
      paper: listed
        ? { name: listed.team || listed.coach, coach: listed.coach }
        : p.opp
          ? undefined
          : { name: pm.opponent.name || 'Opponent', coach: pm.opponent.coach ?? '' },
      score: { a: pm.score.us, b: pm.score.them },
      // each side's casualties from its own coach's log when there is one
      cas: { a: casFor(p.m.events), b: q ? casFor(q.m.events) : casAgainst(p.m.events) },
      records: q ? [p.m, q.m] : [p.m],
      ...(p.note || q?.note ? { note: [p.note, q?.note].filter(Boolean).join(' ') } : {}),
    }
    if (q) {
      const qs = q.m.match.score
      if (qs.us !== pm.score.them || qs.them !== pm.score.us) g.mismatch = `${who(p.m)} logged ${pm.score.us}–${pm.score.them}, ${who(q.m)} logged ${qs.them}–${qs.us}`
    }
    games.push(g)
  }
  // two unpaired records of the same two teams, close together: maybe one game with two different game numbers
  for (const g of games) {
    if (g.records.length !== 1 || !g.b || isPaper(g.b)) continue
    const twin = games.find((x) => x !== g && x.records.length === 1 && x.a === g.b && x.b === g.a && Math.abs(x.date - g.date) <= TWIN_WINDOW)
    if (!twin) continue
    const note = `Maybe the same game as ${who(twin.records[0])}’s ${ordinal(twin.nr ?? 0)} game against this team: both coaches must give it the same game number.`
    g.note = g.note ? `${g.note} ${note}` : note
  }
  return addResults(d, res, games).sort((x, y) => y.date - x.date)
}

/**
 * Recorded results count unless a coach's record is the same game: linked to it (`match.resultId`), or the same two
 * teams with the same score in the result's window, or with the same game number (the n-th result between them) in
 * the result's own month. Then the record counts (it has the details); a different score is flagged.
 */
function addResults(d: LeagueData, res: Resolver, games: LeagueGame[]): LeagueGame[] {
  const pById = new Map(d.participants.map((p) => [p.id, p]))
  const sides = (r: LeagueResult) => [res.byPid.get(r.a), res.byPid.get(r.b)] as const
  // number of each result: its place among the results of the same two teams
  const rNr = new Map<string, number>()
  const pairs = new Map<string, LeagueResult[]>()
  for (const r of d.results) {
    const [ka, kb] = sides(r)
    if (!ka || !kb || ka === kb) continue
    const k = [ka, kb].sort().join('|')
    pairs.set(k, [...(pairs.get(k) ?? []), r])
  }
  for (const rs of pairs.values()) rs.sort((x, y) => x.date - y.date || x.id.localeCompare(y.id)).forEach((r, i) => rNr.set(r.id, i + 1))
  type Cand = { r: LeagueResult; g: LeagueGame; flip: boolean; rank: number }
  const cands: Cand[] = []
  for (const r of d.results) {
    const [ka, kb] = sides(r)
    if (!ka || !kb || ka === kb) continue
    for (const g of games) {
      const flip = g.a === kb && g.b === ka
      if (!flip && !(g.a === ka && g.b === kb)) continue
      const [sa, sb] = flip ? [g.score.b, g.score.a] : [g.score.a, g.score.b]
      const days = Math.abs(g.date - r.date) / DAY
      const sameNr = g.nr === rNr.get(r.id)
      const sameScore = sa === r.score.a && sb === r.score.b
      if (g.records.some((m) => m.match.resultId === r.id)) cands.push({ r, g, flip, rank: 0 })
      else if (sameScore && inResultWindow(r, g.date)) cands.push({ r, g, flip, rank: (sameNr ? 1 : 2) + days / 1e3 })
      else if (sameNr && inResultMonth(r, g.date)) cands.push({ r, g, flip, rank: 3 + days / 1e3 })
    }
  }
  const taken = new Set<LeagueGame>()
  const replaced = new Set<string>()
  for (const c of cands.sort((x, y) => x.rank - y.rank)) {
    if (taken.has(c.g) || replaced.has(c.r.id)) continue
    taken.add(c.g)
    replaced.add(c.r.id)
    c.g.result = c.r
    const [sa, sb] = c.flip ? [c.r.score.b, c.r.score.a] : [c.r.score.a, c.r.score.b]
    if (sa !== c.g.score.a || sb !== c.g.score.b) {
      const note = `the league records say ${sa}–${sb}`
      c.g.mismatch = c.g.mismatch ? `${c.g.mismatch}; ${note}` : `Logged ${c.g.score.a}–${c.g.score.b}, but ${note}`
    }
  }
  const out = [...games]
  const label = (k: string, pid: string) => {
    if (!isPaper(k)) return undefined
    const p = pById.get(pid)
    return { name: p?.team || p?.coach || '?', coach: p?.coach ?? '' }
  }
  for (const r of d.results) {
    if (replaced.has(r.id)) continue
    const [ka, kb] = sides(r)
    if (!ka || !kb || ka === kb) continue
    const g: LeagueGame = {
      id: `r:${r.id}`,
      date: r.date,
      a: ka,
      b: kb,
      nr: rNr.get(r.id),
      paperA: label(ka, r.a),
      paper: label(kb, r.b),
      score: { ...r.score },
      cas: r.cas ? { ...r.cas } : { a: 0, b: 0 },
      records: [],
      result: r,
    }
    // same two teams, close in time, but another score: maybe the same game typed differently
    g.maybeSame = games.find((x) => !x.result && ((x.a === ka && x.b === kb) || (x.a === kb && x.b === ka)) && inResultWindow(r, x.date))
    out.push(g)
  }
  return out
}

/**
 * Suggested game number for a game of team `self` against `opponent` (1 = their first game): the games between the
 * two teams the league knows of (both coaches' records and recorded results) before `before`, plus one. Without league
 * data (or for an opponent not on the list): this team's own finished games against an opponent of that name.
 * `own`: this team's matches; `exclude`: the match being edited.
 */
export function suggestGameNr(
  d: LeagueData | undefined,
  self: { uid?: string; teamId: number },
  opponent: Match['opponent'],
  own: Match[],
  before = Infinity,
  exclude?: number,
): number {
  if (d && self.uid) {
    const me = { uid: self.uid, match: { teamId: self.teamId, opponent } }
    const opp = resolveOpponent(me, d).key
    if (opp) {
      const mine = teamKey({ uid: self.uid, teamId: self.teamId })
      // a result with only a month counts as earlier once its month is over (in the same month it's likely this game)
      const when = (g: LeagueGame) => (!g.records.length && g.result?.month ? monthRange(g.result.month)[1] : g.date)
      const n = leagueGames(d).filter(
        (g) => ((g.a === mine && g.b === opp) || (g.a === opp && g.b === mine)) && when(g) < before && !g.records.some((m) => m.uid === self.uid && m.match.id === exclude),
      ).length
      return n + 1
    }
  }
  const same = (o: Match['opponent']) =>
    (opponent.ref && o.ref ? teamKey(opponent.ref) === teamKey(o.ref) : false) ||
    (!!opponent.pid && opponent.pid === o.pid) ||
    (!!looseName(opponent.name) && looseName(opponent.name) === looseName(o.name))
  return own.filter((m) => m.status === 'done' && m.id !== exclude && m.date < before && same(m.opponent)).length + 1
}

export interface PaperTeam { key: string; participant: Participant; name: string; coach: string; games: LeagueGame[] }
/** Participants not in the app yet (or not linked to a team yet), with the games logged against them. */
export function paperTeams(d: LeagueData, games: LeagueGame[]): PaperTeam[] {
  const r = resolver(d)
  return d.participants
    .filter((p) => isPaper(r.byPid.get(p.id)))
    .map((p) => {
      const key = `#${p.id}`
      return { key, participant: p, name: p.team || p.coach, coach: p.coach, games: games.filter((g) => g.a === key || g.b === key) }
    })
}

export interface TableRow {
  key: string
  /** the team in the app; absent for a participant not in the app yet */
  team?: LeagueTeam
  name: string
  coach: string
  p: number
  w: number
  d: number
  l: number
  tdFor: number
  tdAgainst: number
  casFor: number
  casAgainst: number
  pts: number
}

/**
 * League table. Win 3, draw 1, loss 0. Every participant has a row from the start; one not in the app yet gets
 * their results from the records of the coaches who played them.
 */
export function leagueTable(d: LeagueData, games: LeagueGame[]): TableRow[] {
  const rows = new Map<string, TableRow>()
  const blank = { p: 0, w: 0, d: 0, l: 0, tdFor: 0, tdAgainst: 0, casFor: 0, casAgainst: 0, pts: 0 }
  for (const t of d.teams) {
    const key = teamKey({ uid: t.uid, teamId: t.team.id })
    rows.set(key, { key, team: t, name: t.team.name, coach: t.coach, ...blank })
  }
  for (const pt of paperTeams(d, games)) rows.set(pt.key, { key: pt.key, name: pt.name, coach: pt.coach, ...blank })
  const add = (key: string, tf: number, ta: number, cf: number, ca: number) => {
    const r = rows.get(key)
    if (!r) return
    r.p++
    r.tdFor += tf
    r.tdAgainst += ta
    r.casFor += cf
    r.casAgainst += ca
    const res = tf > ta ? 'w' : tf < ta ? 'l' : 'd'
    r[res]++
    r.pts += POINTS[res]
  }
  for (const g of games) {
    if (!g.b) continue
    add(g.a, g.score.a, g.score.b, g.cas.a, g.cas.b)
    add(g.b, g.score.b, g.score.a, g.cas.b, g.cas.a)
  }
  return [...rows.values()].sort(
    (x, y) =>
      y.pts - x.pts ||
      y.tdFor - y.tdAgainst - (x.tdFor - x.tdAgainst) ||
      y.casFor - y.casAgainst - (x.casFor - x.casAgainst) ||
      y.tdFor - x.tdFor ||
      x.p - y.p ||
      x.name.localeCompare(y.name),
  )
}

export interface H2H { a: string; b: string; w: number; d: number; l: number; tdFor: number; tdAgainst: number }
/** Team vs team records (from team a's view; table keys, also teams not in the app yet). */
export function headToHead(games: LeagueGame[]): H2H[] {
  const map = new Map<string, H2H>()
  for (const g of games) {
    if (!g.b || g.a === g.b) continue
    let [ka, kb, sa, sb] = [g.a, g.b, g.score.a, g.score.b]
    if (ka > kb) [ka, kb, sa, sb] = [kb, ka, sb, sa]
    const k = `${ka}|${kb}`
    const x = map.get(k) ?? { a: ka, b: kb, w: 0, d: 0, l: 0, tdFor: 0, tdAgainst: 0 }
    if (sa > sb) x.w++
    else if (sa < sb) x.l++
    else x.d++
    x.tdFor += sa
    x.tdAgainst += sb
    map.set(k, x)
  }
  return [...map.values()].sort((x, y) => y.w + y.d + y.l - (x.w + x.d + x.l))
}

/** Name and coach of a table key: a team in the app, else a participant-list entry. */
export function keyLabel(d: LeagueData, key: string): { name: string; coach: string } {
  const t = findTeam(d, key)
  if (t) return { name: t.team.name, coach: t.coach }
  const p = d.participants.find((p) => `#${p.id}` === key)
  return { name: p ? p.team || p.coach : '?', coach: p?.coach ?? '' }
}

export interface LeaguePlayerRow { key: string; t: LeagueTeam; player: LeagueTeam['players'][number]; stats: PlayerStats }
/** Career stats of every player in the league, each from their own coach's match logs. */
export function leaguePlayers(d: LeagueData, settings: LeagueSettings): LeaguePlayerRow[] {
  const out: LeaguePlayerRow[] = []
  for (const t of d.teams) {
    const ms = d.matches.filter((m) => m.uid === t.uid && m.match.teamId === t.team.id)
    const stats = computeStats(t.players, ms.map((m) => m.match), ms.flatMap((m) => m.events), settings)
    for (const p of t.players) out.push({ key: `${t.uid}:${t.team.id}:${p.id}`, t, player: p, stats: stats.get(p.id)! })
  }
  return out
}

export const findTeam = (d: LeagueData | undefined, key: string | null | undefined) =>
  key ? d?.teams.find((t) => teamKey({ uid: t.uid, teamId: t.team.id }) === key) : undefined

export type OpponentEntry = { key: string; name: string; coach: string; rosterId: string; color?: string; ctv?: number; ref?: LeagueRef; pid?: string }
/**
 * The league's opponents for team pickers: every participant-list entry (as its team in the app once linked, or 📝),
 * plus teams in the app that aren't on the list. Entries and teams of `exceptUid` are left out.
 */
export function opponentEntries(d: LeagueData | undefined, exceptUid?: string): OpponentEntry[] {
  const entries: OpponentEntry[] = []
  const covered = new Set<string>()
  for (const p of d?.participants ?? []) {
    const { team: t } = d ? participantTeam(d, p) : {}
    if (t) covered.add(teamKey({ uid: t.uid, teamId: t.team.id }))
    if (p.uid && p.uid === exceptUid) continue
    entries.push(
      t
        ? { key: p.id, pid: p.id, name: t.team.name, coach: t.coach, rosterId: t.team.rosterId, color: t.team.color, ctv: teamValue(t.team, t.players).ctv, ref: { uid: t.uid, teamId: t.team.id } }
        : { key: p.id, pid: p.id, name: p.team || p.coach, coach: p.coach, rosterId: p.rosterId ?? '' },
    )
  }
  for (const t of d?.teams ?? []) {
    const k = teamKey({ uid: t.uid, teamId: t.team.id })
    if (t.uid === exceptUid || covered.has(k)) continue
    entries.push({ key: k, name: t.team.name, coach: t.coach, rosterId: t.team.rosterId, color: t.team.color, ctv: teamValue(t.team, t.players).ctv, ref: { uid: t.uid, teamId: t.team.id } })
  }
  return entries.sort((a, b) => a.coach.localeCompare(b.coach) || a.name.localeCompare(b.name))
}
