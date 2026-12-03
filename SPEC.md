# Blood Bowl Buben — Spec

The main spec of the app: what it does today, what's being built, what's next, and where the details are.
**This file describes the app as it should behave; the code follows it.** League rule decisions are in [DECISIONS.md](DECISIONS.md).

**Live:** https://krymnos.github.io/blood-bowl-buben/ · **Last updated:** 2026-12-03

**Ruleset:** the league's *Verfassung Vol. 3* (see [DECISIONS.md](DECISIONS.md)), on top of the official **Sevens** rules from *Spike! Journal 22* and the *Third Season Edition* rulebook. Only Sevens. No other formats.

## How we work (spec-driven)

- **This file** describes the app as it is now, by area, plus what's in progress and the backlog. Bigger areas have their own spec in `docs/`, linked from here.
- **Small change** (one session, no data migration): add it to the *Backlog* with its acceptance criteria, build it, then move it into its area below as current behaviour.
- **Bigger change** (several sessions, design choices, a migration): one file, `docs/features/<name>.md`, holding the goal, requirements with acceptance criteria, the current state, the design, the migration, tasks, open questions and a dated log. It's linked under *In progress*. A new session reads that file to pick up where the last one stopped.
- **Done** means the code, its tests, and this file (and any area spec) are updated. The feature file is then cut down to what's worth knowing later: what changed and why, decisions and rejected options, the migration that ran, and gotchas. It moves to `docs/archive/YYYY-MM-<name>.md`; task lists and step-by-step notes are dropped. The archive is history; this file stays the truth.
- **League rule decisions** go into [DECISIONS.md](DECISIONS.md), not here.

## In progress

- **[Coaches with several teams](docs/features/multi-team-coaches.md)**: a coach plays two teams in the league (Vampires and Bretonnians); everything is tracked per team. Code done and tested 2026-12-03; going live with the data migration.

## Backlog

- **Inducement rule texts.** Tapping an inducement opens a sheet with its rule text.
  - Works in pre-game step 4 (tap the name; the +/− stepper works as before) and in the 📖 Rules tab.
  - Every inducement on the Verfassung list has a text: the Verfassung's wording where it has one, otherwise the rulebook's, shortened and in English like the rest of the app.
  - The texts live in the app's rules data (`app/src/rules/sevens.ts`), so they work offline at the table. No web link.
- **From the original roadmap, not built yet:**
  - a printable team sheet, like the paper version

## Guiding ideas

- **Mobile-first web app (PWA).** It's used at the table on a phone, so it can be installed to the home screen and works offline.
- **One event log for everything.** A match is a list of events (TD, casualty, completion, weather change, inducement bought…). Stats, records, and replays are all computed from it.
- **Rules data lives separately from app code.** Rosters, skills, inducements, and tables go in versioned data, so a FAQ or errata update means editing data, not code.
- **Assist, don't enforce.** The app does the arithmetic (TV, treasury, limits) and shows warnings, but the coach always has the final say, just like at the table.
- **Everything is editable after the fact.**

## Tech stack

| Layer | Choice | Why |
|---|---|---|
| UI | React + TypeScript + Vite | fast to build, typed data model |
| Styling | Tailwind CSS | quick mobile layouts |
| Local storage | IndexedDB via Dexie | works offline, the phone is the main copy |
| Hosting | GitHub Pages (public code repo) | free, HTTPS (needed for a PWA), no server to maintain |
| Backup | private GitHub repo via REST API | free, versioned, no own server |
| League sync | Firebase Auth + Firestore, Spark plan | personal logins, access rules enforced on Google's side, free |

---

## Features (current behaviour)

Prices, limits and rule details are in [DECISIONS.md](DECISIONS.md); this list only says what the app does.

### Rules data
- Rosters for all Third Season teams plus the Spike! 22 Sevens additions: positionals, QTY limits, cost, MA/ST/AG/PA/AV, skills, primary/secondary categories, special rules (Bribery & Corruption, Masters of Undeath…). 31 Sevens rosters were checked against bbroster.com (the league's roster source of truth), incl. NAF Slann.
- Skill list with categories. Skill chips link to the skill on bloodbowlbase.
- Sevens tables: injury and casualty (Verfassung D16), kick-off events, weather, Prayers to Nuffle (D16), Expensive Mistakes, inducements and prices.
- The full rules reference is in the app (📖 Rules tab), so every table and sequence is at hand during a game.
- Data model: League → Team → Player → Match → Event.

### Team management
- Create a team by draft (600k, 7–11 players, max 4 non-Linemen, QTY limits) with live counters for team value / current team value, treasury, budget left and rule warnings. "Finish draft" sets the treasury to 0.
- Staff: re-rolls, assistant coaches, cheerleaders, apothecary, Goblin lawyer, Star Player, dedicated fans.
- Player cards: stats, skills (base and gained), value with skill increases, injuries (MNG, niggles, stat loss, dead), number, name. Advancements by SPP, scouting rolls after advancing.
- Free edit of the team and players (values are set directly, no gold is charged or refunded) for house rules and corrections.
- A coach can have several teams on one phone.

### Match tracker
- **Pre-game** steps 0–5: Star Player, fan factor, weather, journeymen, inducements (Petty Cash only), kick/receive roll-off. Optional Prayers to Nuffle roller. Opponent typed in or picked from the league, and which game against them it is ("2nd game against …": suggested, editable; both coaches give a game the same number).
- **Live log** with big buttons: TD, completion, casualty (with injury result), interception, deflection, foul, sent-off, KO, TTM throw/landing, kick-off event, weather change, turn/half markers. Blocks only under "more". Re-roll tracker. Every entry can be undone or edited by tapping it.
- Injuries from own actions (failed dodge, rush, Nuffle) are recorded too; editing a finished match log re-syncs them.
- **Post-game** steps 1–7: outcome (incl. concession), winnings, dedicated fans, random MVP and advancements, hire/fire (incl. buying journeymen), Expensive Mistakes, next team value.
- Built-in dice roller (optional; physical dice still work).
- Match details and the match log stay editable after the game.

### Stats
- Career page per player: games, TDs, casualties, completions, interceptions, MVPs, KOs, blocks, fouls, sent-offs, casualties taken, blunders; advancements and highlights from the match logs.
- Team stats: W-D-L, TD and CAS difference, streak; records (biggest win, most TDs in a game, total winnings, lost to Expensive Mistakes, fallen heroes); head-to-head against each opponent team; weather and kick-off event counts.
- Leaderboards across the team's players.

### Backup
- Cloud backup to a private GitHub repository: automatic after each game, conflict check, restore. JSON export/import as well. See [docs/HOSTING.md](docs/HOSTING.md).

### League
Every coach publishes their teams and finished games; everyone sees all teams, a league table, results and league-wide leaderboards. Firebase (Google sign-in + Firestore); the phone stays the main copy.
- 🏟️ League tab: Table · Results · Teams (read-only) · Leaders, plus Admin for the admin (join requests, participant list, members, import of the old league sheet).
- The admin-made participant list decides who's in the league: **one entry per team**, so a coach can play several teams. Games against listed teams count even before their coach uses the app. Points, results, head-to-head and team stats are all per team.
- Opponent picker in pre-game. Both coaches' records of a game are paired by their game number and count once; different scores are flagged. Typed opponents are matched by team name (case, spaces and punctuation ignored), then by coach (and roster).
- The admin can fix a coach's game (opponent, game number, score) in Results; the league uses the fix at once, and the coach's phone takes it over at its next sync.
- Import of the old league sheet maps every sheet name to an entry (remembered), and shows what will change before importing.
- Restore your own data from the league on a new phone.
- **Detail spec and status:** [docs/LEAGUE-SYNC-FIREBASE.md](docs/LEAGUE-SYNC-FIREBASE.md). Status: live, rollout to the rest of the league ongoing.

### Hosting
- GitHub Pages from the public repository, deployed by GitHub Actions on every push to `main`. Phones pick up a new version the next time the app is opened. See [docs/HOSTING.md](docs/HOSTING.md).

---

## Parked

- **Part 2: Online play.** Not planned and may never be built. Details are in [docs/PART2-ONLINE-PLAY.md](docs/PART2-ONLINE-PLAY.md) (kept separate so it stays out of the way).
