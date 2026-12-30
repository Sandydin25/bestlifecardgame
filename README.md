# Best Life

The website for **Best Life**, the card game about life created by Sandy Kraemer.
Live at https://bestlifecards.com (bestlifecardgame.us forwards there)

A plain static site (HTML, CSS and JavaScript). GitHub Pages serves this folder as is.

## Files
- `index.html`, `styles.css`: the page.
- `js/art.js`: the 12 sets, all 48 Connecting Points, icons and card builders.
- `js/main.js`: gallery, wisdom deck, How to Play scenes, mobile menu.
- `js/game.js`: the round against Smiley, full screen, the game bar. `js/sound.js`: game sounds.
- `js/engine.js`: the rules used for online games (pure functions, no page code).
- `js/stats.js`, `stats.html`: anonymous counts (visits, games played).
- `js/leaderboard.js`: the leaderboards and optional username sign-in, shared by all four games.
- `js/travel.js`: the change from one game to the next: a cover in the next game's style that turns into its title.
  Loaded in `<head>` on all four pages; keep its `?v=` the same everywhere so it comes from the cache.
- `js/faces.js`: Smiley, Sam, Rosie, Max, Lou and the computer opponents, all on one spring-driven rig (`<bl-face>`).
- `js/board3d.js`: the Best Life board in 3D (three.js), built from `build/src/path-board3d.js` with `npm run build:path`.
  Fetched only when someone reaches for the board; without WebGL, `js/progress.js` draws a flat one.
- `js/progress.js`, `progress.css`: the Best Life board (points, medals, streaks), shared by all four games.
- `js/config.js`: the Firebase web config. These values are public by design; the browser key is
  restricted to this site's addresses in Google Cloud, and `database.rules.json` protects the data.

## Bundled files (built, but committed so the site needs no build to serve)
`js/hero3d.js` (the 3D box, three.js) and `js/online.js` (family games online, Firebase) are built from `build/src/`:

```
cd build
npm install
npm run build
```

## On Guard (`onguard/`)
Sandy's tilting marble game, published by Parker Brothers, rebuilt for the web.
Same-phone two-player, online play, and practice against the computer.
- `onguard/game.js`: drawing, input, screens, sound. `onguard/physics.js`: the board simulation and practice bot.
- `onguard/net.js` is built from `build/src/onguard-net.js` (`cd build && npm run build:onguard`).
- Fonts are self-hosted (Barlow, Barlow Condensed, JetBrains Mono; SIL Open Font License, files in `onguard/fonts/`).
- The BEST LIFE | ON GUARD switch at the top of both pages links them with a sliding pill and a wipe.

## Leaderboards
- One board per computer opponent (`bl_smiley`, `og_*`, `stt_*`) and one per maze (`mm_classic`,
  `mm_daily_<date>`), stored at `lb/boards/<board>/<uid>`. Online and same-device games don't count.
- Results are kept on the device first (`bl-board` in localStorage), so nobody has to sign in to play.
  Signing in sends them to the boards and follows the player to other devices.
- A username is a Firebase email/password account at `<username>@players.bestlifecards.com`. No mail is
  ever sent, so passwords can't be reset. To remove a name, delete the user under Firebase console >
  Authentication and their rows under `lb/boards`.
- Scores come from the player's browser. The rules stop people changing each other's rows, lowering
  totals or adding games faster than they could be played, but can't prove a game really happened.
- `?fast` and `?test` games never count.
- `node --test test/leaderboard.test.cjs` in `build/` checks the parts that work without Firebase.

## The faces
- `<bl-face skin="max" data-mood="happy">` anywhere on any page. Set `data-mood` for how they feel, call `react(mood, ms)`
  for a passing reaction, `lookAt(x, y, ms)` to turn their head and `poke()` for a tap. Skins and moods are lists at the top
  of the file; everything between two moods is worked out by the springs.
- `BL.rival(stage)` seats one behind a game board: On Guard and Stac-Tac-Toe's computer players, and Smiley in Master Maze.

## The Best Life board
- 48 spaces, one per card in the deck. A win in any game is 1 point and 1 space; each day visited adds 1, and
  every seventh day in a row adds 3 more. Bronze 12, Silver 24, Gold 36, Hall of Fame 48, then another lap.
- What counts as a win: beating a computer opponent or an online player; finishing a same-device game that has
  a winner; the "Feather Finger" award or better in solo Master Maze. Ties and losses only count as played.
- Points are never stored. They are added up from the leaderboard records, this device's other results and the
  days visited (`bl-path` in localStorage), so wins from before the board existed count too.
- Signed-in players sync to `progress/<uid>`, which only they can read. Until that rule is published, wins
  against the computer still follow the account and everything else stays on the device.
- `node --test test/progress.test.cjs` in `build/` checks it, including two devices on one account.

## Firebase
- Project `best-life-card-game`: Realtime Database plus anonymous and email/password sign-in.
- `database.rules.json` is the source of truth for the security rules. Paste it into
  Firebase console > Realtime Database > Rules and publish after any change.

© 2026 SFK and Associates LLC · BEST LIFE™
