# Opening Trainer

A small, local-only chess opening trainer. Paste your repertoire as PGN, then drill
random lines on a Lichess-style board. Works offline (no server, no CDN, no account), except **Game Search**, which fetches master games
from the Lichess explorer and downloads the Top games database.

## Start it

**Online:** <https://memeteam2016.github.io/openings/> (GitHub Pages, works on any computer).

**Locally**, pick one:

- **Double-click `Open Trainer.cmd`**, or open **`index.html`** directly in your browser.
  The app is already built, so this is all you need.
- `npm run serve`, then go to <http://localhost:5174> (optional tiny local server, no dependencies).

Your PGNs are saved in the browser's `localStorage`, so they stay between launches,
but they belong to that browser and that address. Opening `index.html` from disk and
opening `http://localhost:5174` count as two separate stores. Use one of them consistently,
and keep a copy of your PGNs somewhere safe if they matter to you.

## Use it

- **Set up**: a list of named PGNs. Each one has:
  - a **checkbox**, so only ticked PGNs are used in training;
  - a **name** you can edit, which is shown while training;
  - a **White / Black** toggle for the side you play;
  - **×** to delete it.

  **Export** (top right) downloads a `.txt` file with every PGN's name, side, active state
  and moves, which is handy as a backup or for moving to another computer. **Import** reads
  that file back in and adds its PGNs to your list, skipping any you already have with the
  same name, side and moves. **History** lists automatic backups of your PGN list
  (taken before every delete, import, restore or "Add examples", and every few minutes while
  editing; the last 30 are kept) and can restore any of them. If the site is open in several
  tabs, each tab picks up saves from the others, so an old tab can't overwrite newer changes.
  Backups live in the same browser storage as your PGNs, so for a copy that survives clearing
  browser data, use **Export**.
  **+ Add PGN** at the bottom adds a new one, and **Add examples** adds the sample openings
  again. Changes save automatically. Paste standard PGN. Several games in one PGN are fine,
  and every mainline and every (nested) variation becomes its own line. Headers,
  `{comments}`, `; comments`, NAGs (`$1`, `!?`), move numbers (`12.` / `12...`), results and
  `0-0` castling are all handled. A `[FEN "..."]` header starts the game from that position.
  The line count under each PGN updates as you type, and lines with illegal moves are listed
  in red and skipped. On first launch you get four example PGNs. If you used the earlier
  two-box version, your White and Black boxes are converted into two entries automatically.
- **Train**: picks a random line from all ticked PGNs. You play that side, and the
  board is flipped for Black lines. The trainer plays the other side's moves automatically.
  A wrong move flashes a red **X** and is taken back. At the end of the line you get a summary
  and **Next line**.
  - Keys: **H** shows a hint arrow, **R** restarts the line, **N** (or **Enter** on the
    completion card) goes to the next line.
- **Game check**: paste a game's PGN (e.g. from chess.com or Lichess), pick the side you
  played, and press **Check game**. It compares the game move by move with all your PGNs
  for that side (ticked or not) and tells you how far the game followed your prep, and
  whether you left it, your opponent left it, or your prep ran out. The board opens at
  that point, with your prep's move(s) in green and the move played in red. Click any
  move, or use ← / →, to step through the game. Matching is by position, so transpositions
  count as staying in your prep, a game that starts from a `[FEN]` position is checked from
  there, and if a game leaves your prep and later reaches one of its positions again, that
  is mentioned too. Under the result, **Lines followed** lists which of your lines the game
  followed and where it transposed from one line into another (also marked with a dotted
  underline in the move list); click one to jump there. Only the first game's main line is checked. If a move can't be read
  (an illegal move or a null move `--`), the moves before it are still checked.
- **Game Search**: set up a position by playing moves on the board, pasting moves or a
  FEN, or with **Edit board** (place and remove pieces freely, or hold the mouse button and drag to place or remove a
  piece on every square you pass over; pick the side to move; castling
  rights follow from where the kings and rooks stand). After loading a game, click any of
  its moves (or use ← / →) to search from that position. Then choose how to match it and which games to search:
  - **Exact**: the same pieces on the same squares, with the same side to move.
  - **Partial**: only the pieces you placed (e.g. five pieces set up with **Edit board**) on
    their squares; the rest of the board and the side to move can be anything.
  - **Similar**: at least a chosen share (90% by default) of the pieces on the same squares.
    The share is counted against the position with more pieces, and the best-matching
    position in each game is shown.
  - **Pawns**: the same pawn structure, whatever the other pieces are doing.

  **Top games** (the default) searches a database of classical over-the-board games between
  strong players, built from the Lichess broadcast database (about 50 MB, downloaded the first
  time you search and then kept by the browser). It works with every match type, shows
  the results for White / draws / Black, and lists the closest or highest-rated games first.
  **My database** searches your own PGN files: **Load PGN files…** converts them inside
  the browser (nothing is uploaded) with a fast built-in move reader running on several cores,
  roughly 100-300 MB of PGN per second on a typical computer, and keeps the result in this
  browser for next time. More files can be added later, and **Remove database** deletes it.
  Only the main line of each game is kept; Chess960 games and games from set-up positions
  are skipped. Very large files (several GB) may run out of memory.
  **Masters** asks the Lichess masters explorer (over-the-board games), which only supports
  exact positions: it shows how many master games reached the position and their top games,
  and **Load more games** pages back year by year. **Result** filters
  the list to White wins, draws or Black wins. Click a
  game to see it on the board at the matching position, step through it with ← / →, and
  open it in the Lichess analysis board at that move (a game that starts from a FEN opens at
  that position instead), or on the site it came from.

**Backspace** goes back one step: out of a game or the board editor in Game Search, takes
back a move on the Search board or in Game check, and returns to the home screen from
Set up and Train (it is ignored while you are typing in a box).

## Develop / rebuild

Requires Node.js (16+ works).

```bash
npm install      # chessground, chess.js, esbuild (from the official npm registry)
npm test         # PGN parser tests
npm run build    # writes dist/app.js, dist/app.css and copies src/index.html -> index.html
```

To update the online version, rebuild, then commit and push. The built `dist/` folder is
committed, and GitHub Pages serves the `main` branch root:

```bash
npm run build && git add -A && git commit -m "Update" && git push
```

To rebuild the Top games database (downloads about 1 GB from database.lichess.org into a
folder outside the repo, needs `pip install zstandard`):

```bash
python tools/fetch_broadcasts.py ../openings-data
node tools/pack_db.mjs ../openings-data/classical.tsv db 50
```

Saved PGNs live in each browser, so the online site and your local copy each keep their own.

Layout:

| Path | What |
|---|---|
| `index.html`, `dist/` | Built app (open this) |
| `src/main.js` | UI and training logic |
| `src/pgn.js` | PGN parser: games, then variations, then validated lines |
| `src/gameCheck.js` | Compares a played game with your prep (Game check) |
| `src/search.js` | Position matching for Game Search (exact, similar, pawns) |
| `src/db.js` | Loads and searches the Top games database |
| `src/fastpgn.js`, `src/localdb.js`, `src/localdbWorker.js` | My database: fast PGN reader, conversion in Web Workers, browser storage |
| `db/` | Top games database (built by `tools/fetch_broadcasts.py` + `tools/pack_db.mjs`) |
| `src/sources.js` | Fetches games from the Lichess masters explorer |
| `src/examples.js` | Sample openings |
| `src/style.css` | Styles (imports the chessground board and piece CSS) |
| `build.mjs`, `serve.mjs` | Build script and optional local server |
| `test/pgn.test.mjs` | Parser tests |

## Credits and licenses

This app bundles the following open-source software into `dist/`:

- **[chessground](https://github.com/lichess-org/chessground)** 9.2.1, the Lichess board UI,
  © Thibault Duplessis and contributors, **GPL-3.0-or-later**. Its assets include the
  Lichess "brown" board theme.
  License: [`licenses/chessground-GPL-3.0.txt`](licenses/chessground-GPL-3.0.txt)
- **cburnett piece set** (shipped in chessground's `chessground.cburnett.css`), by
  Colin M.L. Burnett, licensed **GPLv2+** (as used by Lichess; see
  [lichess-org/lila COPYING.md](https://github.com/lichess-org/lila/blob/master/COPYING.md)).
- **[chess.js](https://github.com/jhlywa/chess.js)** 1.4.0, move generation and validation,
  © Jeff Hlywa, **BSD-2-Clause**.
  License: [`licenses/chess.js-BSD-2-Clause.txt`](licenses/chess.js-BSD-2-Clause.txt)
- **Top games database** (`db/`): games from the
  [Lichess broadcast database](https://database.lichess.org/#broadcasts), © Lichess and the
  broadcasters, **CC BY-SA 4.0**. Trimmed and re-encoded for this app (see
  [`db/LICENSE.txt`](db/LICENSE.txt)); the trimmed database is CC BY-SA 4.0 as well.
- **[esbuild](https://github.com/evanw/esbuild)** (MIT), used only at build time. It is not
  included in the built app.

Because the built bundle contains GPL-3.0 code, this app as a whole is distributed under
**GPL-3.0-or-later**.
