# Coaches with several teams

> **Status: code done and tested (2026-12-03); going live with the data migration (phase C).** Linked from [SPEC.md](../../SPEC.md) → *In progress*.
> This repo is public: coaches are referred to by their team names here, never by name.

## Goal
One coach can play several teams in the league. **Everything is tracked per team:** points, results, head-to-head and team stats (players' SPP etc.). First case: one coach started with **Vampires, "Frisch gezapft e.v."**, and now also plays **Bretonnians, "Seven Boys One Cup"**.
**Hard requirement:** nothing counted for the Vampires is lost or moved by mistake. For the Bretonnian games, some manual fixing is fine.

Added along the way (2026-12-03):
- **Game numbers.** Pairing two coaches' records "within 2 days" was confusing and broke for games logged later. Now every game has a number per pair of teams ("1st game against …"), which everyone agrees on and remembers.
- **Admin fixes that sync back** to the coach's phone.

## Facts (2026-12-03, live data)
- **The Vampire/Bretonnian coach isn't in the app.** He's one 📝 participant-list entry (no team name, no roster), created by the Nov 17 sheet import. All his data in the app is:
  - 6 November sheet results that point to that entry's id;
  - 8 records other coaches logged against him (5 Vampire games, 3 Bretonnian games).
- **Those 8 records were all typed by hand,** except Howdy-Partners' Dec 1 game. The Vampire team name is spelled four ways, and his coach name five ways.
- **The sheet's Dec 3 export splits him into "&lt;coach&gt; (V)" and "&lt;coach&gt; (B)".** The sheet and the app are kept separately. The league hasn't decided whether to keep both.
- **In the app:** 7 coaches, one team each. 13 participant-list entries, none with a team name yet.

## Decisions
- **The participant-list entry's id stays the league's identifier;** one entry per team. Team names aren't a good key (free text, typed many ways, renamed), and neither are coach names (the sheet uses them). Names are display text and matching hints only.
- **The old entry becomes the Vampire entry** (same id, so all its results and links stay). The Bretonnians get a new entry.
- **Head-to-head per team,** not per coach. Points, results and stats are all per team (decided 2026-12-03).
- **Game numbers, not dates, pair two records of a game.**
  - Suggested from the games the league knows so far, editable.
  - Older records without a number keep the old rule first (within 2 days), then pair by their place in order.
- **The admin can fix a coach's game:**
  - Firestore `fixes/{uid}_{matchId}` (opponent, game number, score);
  - the league applies the fix at once;
  - the coach's phone applies it to its own data at its next sync, publishes, and deletes the fix.
- **No coach names in the public repo.**
- **Rejected:**
  - *Renaming the old entry to "&lt;coach&gt; (V)" and adding a "(B)" entry, with no code change.* Typed games would stop matching, and "(V)" would leak into every label.
  - *Editing other coaches' published games directly.* The owner's phone would overwrite them at its next sync, and the rules forbid it.
  - *Pairing by game number only, also for older records.* Dry run: one unresolved older record ("BBC") shifted all later numbers of that coach, so the wrong games got paired.

## Check (sheet vs app), 2026-12-03
The app's own league code ran on the league backup and the live data, today and with the migration simulated (`app/scripts/league-check.ts`; the data stays outside the repo).
- **With the migration, the table equals the Dec 3 sheet for every team,** except one game the sheet is missing: Howdy-Partners vs Seven Boys One Cup on Nov 28 (0:2). It's real, confirmed by the admin.
- **Two games counted twice today:** RZG–Howdy-Partners (Nov 7) and Rote Brüd–Howdy-Partners (Nov 13). Howdy-Partners logged them on Nov 20 as past games, outside the 2-day window. With game numbers (both 1st games) they count once.
- **Howdy-Partners vs Necromanta Touchdownhunta, November: 2:1 for Howdy-Partners** (confirmed). The sheet and one record said 1:0. Necromanta's record was typed as "BBC", so it didn't count.
- **Importing the Dec 3 sheet with the name mapping:** 16 existing results keep their ids, 7 are added, none removed, and the table doesn't change (all 7 are already logged in the app).

## Requirements (all met in code, 2026-12-03)
- **R1 Several entries per coach,** one per team, each with its own table row, results and games.
- **R2 No data loss.**
  - Vampires: 13 points from 7 games, before and after.
  - Every other team changes only by the intended fixes.
- **R3 Clear labels:** entries show team name and coach. The participant form warns when a coach's entries need team names.
- **R4 Typed opponents:**
  - team names compared without case, spaces and punctuation;
  - a coach with several entries: the entry with the typed roster, else the oldest entry, flagged in Results.
- **R5 Sheet import maps names to entries:**
  - by the saved sheet name, else a coach's only entry; changeable in the preview and remembered;
  - the preview shows added, changed and removed results before importing.
- **R6 Several entries linked to one coach in the app.** Each gets its own team: the one the coach picked, else the one with the same name; a team plays for one entry.
- **R7 Head-to-head per team,** in League → Leaders and on a coach's own Stats page.
- **R8 Game numbers:**
  - a "1st game against …" field in pre-game, *Log a past game* and the match edit sheet, prefilled and editable;
  - the league pairs records by it;
  - results are matched by it within their own month.
- **R9 Admin fixes that sync back:** Results → *Fix*; shown as pending until the coach's phone takes it over.
- **R10 (only if the league keeps the sheet): sheet vs app comparison in the import preview.** Not built: the import preview's counts and the check script cover it for now.

## Migration (live data)
1. **Rules first:** `sheetName` on entries and the `fixes` collection (35 rule tests). Then push the app.
2. **One atomic write as the project owner** (Firebase CLI login, Firestore REST), after a fresh snapshot and a dry run on it:
   - the old entry: team "Frisch gezapft e.v.", roster Vampire, sheet name "&lt;coach&gt; (V)";
   - new entry: team "Seven Boys One Cup", roster Bretonnian, sheet name "&lt;coach&gt; (B)";
   - the November result Howdy-Partners–Necromanta Touchdownhunta: 1:0 → 2:1;
   - fix: Necromanta's "BBC" game → opponent Howdy-Partners, 1st game;
   - fix: Howdy-Partners' past game against Necromanta → 2:1, 1st game.
3. **Verify:** snapshot again and run the check (expected table: see *Check*).
4. **Rollback:**
   - clear the old entry's team name, roster and sheet name;
   - delete the new entry and the two fixes (if the phones haven't taken them over yet);
   - set the result back to 1:0.

   The snapshot from before the write is the restore point.

## When the coach joins (later)
1. He picks one of his entries in the join form. The admin approves and links the other entry to him (Participants → *In the app as*).
2. He creates both teams with the entries' team names, so they link automatically. Otherwise the League tab asks him once per entry.
3. All results and other coaches' records against either entry move to his teams. For old games: *Log a past game* with *Already in the league* (game number filled in).

## Tasks
- [x] Check sheet vs app; open questions answered by the admin
- [x] Code: entries per team, loose names, roster tiebreak, entry ↔ team, game numbers, admin fixes, sheet-import mapping, head-to-head per team
- [x] Rules + 35 rule tests; e2e extended (two teams, game number, fix synced back): all green
- [x] Dry run on live data: only the intended changes
- [ ] Rules deployed, app pushed
- [ ] Data written and verified
- [ ] SPEC.md / LEAGUE-SYNC-FIREBASE.md final, this file archived

## Log
- **2026-12-03:** Plan, data check, then implementation in the same session.
  - Answers from the admin: the Nov 28 game is real (missing in the sheet); November Howdy-Partners–Necromanta was 2:1; no coach names in the public repo; admin fixes should sync back; go live including the data.
  - Dry run showed that pure game-number pairing breaks on older records, so older records keep the 2-day rule first.
