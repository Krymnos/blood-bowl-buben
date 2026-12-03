# Blood Bowl Buben

Blood Bowl Sevens companion: team manager, live match tracker and stats. (Async online play is parked: [docs/PART2-ONLINE-PLAY.md](docs/PART2-ONLINE-PLAY.md).)
Spec (what the app does, what is in progress, backlog): [SPEC.md](SPEC.md). League rules: [DECISIONS.md](DECISIONS.md).

```bash
cd app
npm install
npm run dev        # http://localhost:5179 (also on your LAN, for the phone)
npm run build      # static PWA in app/dist, host anywhere
```

Hosting (GitHub Pages) and cloud backup (private GitHub repository): see [docs/HOSTING.md](docs/HOSTING.md).
League sync (Firebase): plan and status in [docs/LEAGUE-SYNC-FIREBASE.md](docs/LEAGUE-SYNC-FIREBASE.md); security rules and their tests in [firebase/](firebase/README.md).

Rules data (`app/src/data/*.json`) was generated from bloodbowlbase.ru (Third Season + Spike! 22 errata). Rosters were checked against the league's source of truth, the Sevens rosters on bbroster.com (2026-11-06): Sevens tiers, leagues, skill categories and the NAF Slann roster come from there. Unofficial fan tool, not affiliated with Games Workshop.
