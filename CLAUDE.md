# Notes for Claude sessions

## Specs (read first)
- [SPEC.md](SPEC.md) is the main spec: current behaviour by area, *In progress*, *Backlog*. League rule decisions are in [DECISIONS.md](DECISIONS.md).
- Working on a feature listed under *In progress*: read its `docs/features/<name>.md` first, and keep its tasks, open questions and log up to date as you go (dated entries).
- Follow "How we work" in SPEC.md: small changes go in the Backlog; bigger ones get a feature file. A feature isn't done until SPEC.md (and any area spec in `docs/`) describes the new behaviour. Then the feature file is cut down and moved to `docs/archive/YYYY-MM-<name>.md`.
- Never commit league data (league backup JSON, sheet exports): it holds other coaches' data. Keep it in the session scratchpad.

## Git
- Several Claude sessions may work in this repo at the same time. **Stage only the files your session changed, by path.** Never `git add -A`, `git add .` or `git commit -a`. Check `git status` first and leave changes you didn't make alone (ask if unsure).
- Commit or push only when the user asks.
- For bigger parallel work, use a git worktree (own folder and branch), merged into `main` when done.
- The dev server and the Firebase emulators use fixed ports (e2e: 5180, Firestore 8181, Auth 9099): don't run the tests from two sessions at once.
