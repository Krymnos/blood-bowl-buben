# Coaches with several teams (done 2026-12-03)

> Archived feature file: what changed, why, and what's worth knowing later. Current behaviour: [SPEC.md](../../SPEC.md) and [LEAGUE-SYNC-FIREBASE.md](../LEAGUE-SYNC-FIREBASE.md).
> This repo is public: coaches are referred to by their team names, never by name.

## What and why
One coach started the season with Vampires ("Frisch gezapft e.v.") and added Bretonnians ("Seven Boys One Cup"). The league had assumed one team per coach in a few places. **Everything is now per team:** points, results, head-to-head, team stats.

Two things came up during the data check and were built in the same go:
- **Game numbers.** Two coaches' records of a game used to be paired "within 2 days". That broke for games logged later as past games: two games counted twice. Now every game has a number per pair of teams ("1st game against …").
- **Admin fixes that sync back.** The phone is the main copy, so a typo'd record could only be fixed on that coach's phone. Now the admin can fix it, and the phone takes the fix over.

## What changed
- **One participant-list entry per team.** The entry id stays the league's identifier (results and picked links store it). Names are display text and matching hints only. Entries got `sheetName` (the name in the old league sheet) and are ordered by `createdAt`.
- **Typed opponents:**
  - team names compared without case, spaces and punctuation (the Vampire name was typed four ways);
  - a coach with several entries is told apart by roster, else the oldest entry is used and Results flags it.
- **Entry ↔ team in the app** is a per-coach assignment: the coach's pick, else the same team name, else the only team (only for a coach with a single entry). A team plays for one entry.
- **Game numbers** in pre-game, *Log a past game* and the match edit sheet: suggested from the league's games, editable. Pairing:
  - both records numbered → the same number;
  - an older record without a number → within 2 days, else the same place in order;
  - results: same score in their window, or the same number in their own month.
- **Admin fixes:** `fixes/{uid}_{matchId}`. The league applies them at once; the owner's phone applies the fix to its own data at the next sync, publishes, and deletes it.
- **Sheet import:** each sheet name is mapped to an entry (changeable, remembered), and the preview shows added, changed and removed results before importing.
- **Head-to-head per team** (League → Leaders, and a coach's own Stats page).
- **Tooling:** `app/scripts/league-check.ts` runs the app's league logic on a league backup, with simulated admin changes and a sheet export.

## Decisions and rejected options
- **Not team names as the identifier:** free text, typed many ways, renamed. **Not coach names either:** they're what broke.
- **Rejected: renaming the old entry to "&lt;coach&gt; (V)" and adding "(B)", with no code change.** Typed games would stop matching, and "(V)" would leak into every label.
- **Rejected: editing other coaches' published games directly.** The rules forbid it, and the owner's phone would overwrite them at its next sync.
- **Rejected: pairing older records by game number only.** The dry run showed one unresolved older record shifting all of that coach's later numbers, which paired the wrong games.
- **Head-to-head per coach rejected:** the league tracks everything per team.

## Migration that ran (2026-12-03)
- **Data check:** the app's league code ran on the league backup and on the live data, compared with the Dec 3 sheet export.
  - One game was missing from the sheet (Howdy-Partners vs Seven Boys One Cup, Nov 28, 0:2: real).
  - One score was wrong in the sheet (Howdy-Partners–Necromanta Touchdownhunta, November: 2:1, not 1:0).
  - Two games counted twice (Howdy-Partners' past games against RZG and Rote Brüd).
- **Order:** rules deployed (35 rule tests, e2e green) → app pushed → one atomic Firestore commit as the project owner (Firebase CLI login, REST), after a fresh snapshot and a dry run:
  - the old entry became "Frisch gezapft e.v." (Vampire), same id;
  - new entry "Seven Boys One Cup" (Bretonnian);
  - the November result Howdy-Partners–Necromanta set to 2:1;
  - two fixes: Necromanta's "BBC" record → Howdy-Partners, 1st game; Howdy-Partners' past game → 2:1, 1st game.
- **Result:** the live table equals the dry run, with no warnings left.
  - Frisch gezapft e.v.: 13 points from 7 games (unchanged).
  - Seven Boys One Cup: 6 points from 3 games.
  - RZG: 7 points and Rote Brüd: 8 (no double counts).
  - Howdy-Partners: 4 points from 10 games.
  - Every team equals the Dec 3 sheet, except the Nov 28 game the sheet is missing.
  - The two fixes stay pending until those coaches open the new app version.

## Gotchas
- **League data must never go into this repo** (public). Backups and snapshots stay in a session scratchpad.
- **A game typed against an opponent that doesn't resolve shifts that coach's older numbering.** New games store their number, so this only affects records from before 2026-12-03. The admin fixes those with Results → *Fix*.
- **Phones on an old app version** compute the table with the old rules until the app is opened again (display only).
- **When the coach joins:** he picks one entry; the admin links the other (Participants → *In the app as*). He names his teams like the entries, or picks per entry in the League tab.
