# Opening Trainer

A small chess opening trainer that runs in your browser. Paste your repertoire as PGN, drill
random lines on a Lichess-style board, check your own games against your prep, and search
a database of strong players' games for any position.

Everything runs on your computer: no account, no server, no tracking. The trainer and Game
check work fully offline. Only **Game Search** goes online, to download the Top games
database once and to ask the Lichess masters explorer.

## Contents

- [Start it](#start-it)
- [Set up: your repertoire](#set-up-your-repertoire)
- [Train](#train)
- [Game check](#game-check)
- [Game Search](#game-search)
- [Sound](#sound)
- [Keyboard shortcuts](#keyboard-shortcuts)
- [Your data and privacy](#your-data-and-privacy)
- [Develop / rebuild](#develop--rebuild)
- [Credits and licenses](#credits-and-licenses)

## Start it

**Online:** <https://memeteam2016.github.io/openings/> (GitHub Pages, works on any computer).

**Locally**, pick one:

- **Double-click `Open Trainer.cmd`**, or open **`index.html`** directly in your browser.
  The app is already built, so this is all you need. (Top games and My database's fast
  multi-core conversion need a web address, so use the online site or the local server for those.)
- `npm run serve`, then go to <http://localhost:5174> (a tiny local server with no dependencies).

The home screen has four buttons: **Train**, **Set up**, **Game check** and **Game Search**.
It also shows how many lines your ticked PGNs contain.

## Set up: your repertoire

Your repertoire is a list of named PGNs. Each one has:

- a **checkbox**: only ticked PGNs are used in training;
- a **name** you can edit, shown while training;
- a **White / Black** toggle for the side you play;
- **×** to delete it.

**Select all** and **Deselect all** above the list tick or untick every PGN at once.

**+ Add PGN** adds a new one, and **Add examples** adds the sample openings again (you get
four on first launch). Changes save automatically.

**What PGN is understood:** paste standard PGN. Several games in one PGN are fine, and every
main line and every (nested) variation becomes its own training line. Headers, `{comments}`,
`; comments`, NAGs (`$1`, `!?`), move numbers (`12.` / `12...`), results and `0-0` castling
are all handled. A `[FEN "..."]` header starts the game from that position. The line count
under each PGN updates as you type, and lines with illegal moves are listed in red and skipped.

**Backups and moving between computers:**

- **Export** downloads a `.txt` file with every PGN's name, side, ticked state and moves.
- **Import** reads that file back. A PGN whose name you already have (capitals and extra
  spaces ignored) overwrites that entry in place: its side, ticked state and moves are
  replaced, and any extra copies with that name are removed. New names are added at the end.
  A backup is taken first, so **History** can undo an import.
- **History** lists automatic backups of your list, taken before every delete, import,
  restore or "Add examples", and every few minutes while you edit (the last 30 are kept).
  Any of them can be restored.
- If the site is open in several tabs, each tab picks up the others' saves, so an old tab
  can't overwrite newer changes.

Backups live in the same browser storage as your PGNs, so for a copy that survives clearing
browser data, use **Export**.

## Train

**Train** picks a random line from all ticked PGNs. You play your side (the board is flipped
for Black lines) and the trainer plays the other side's moves automatically.

- A wrong move flashes a red **X** and is taken back.
- **Hint** shows an arrow for the right move, **Restart** starts the line again, and **Skip**
  moves on to another line.
- At the end of the line you get a summary of the moves and **Next line →**.

## Game check

Paste a game's PGN (for example from chess.com or Lichess), pick the side you played, and
press **Check game**. It compares the game move by move with all your PGNs for that side
(ticked or not) and tells you:

- how far the game followed your prep;
- whether **you** left it, your **opponent** left it, or your prep **ran out**;
- if the game left your prep and later came back to one of its positions.

The board opens where the game left your prep, with your prep's move(s) as green arrows and
the move actually played in red. Click any move, use ← / →, or scroll the mouse wheel over the board to step through the game.

Matching is by **position**, so a transposition (reaching a prep position by a different
move order) counts as staying in your prep. **Lines followed** lists which of your lines the
game followed and where it transposed from one line into another (also shown with a dotted
underline in the move list); click one to jump there.

Only the first game's main line is checked. A game that starts from a `[FEN]` position is
checked from there. If a move can't be read (an illegal move or a null move `--`), the moves
before it are still checked.

## Game Search

Find games that reached a position, or one like it.

### 1. Set up the position

- **Play moves** on the board. **Undo** takes one back, **Reset** goes back to the start,
  **Flip** turns the board.
- **Paste** moves, a whole PGN, or a FEN into the box and press **Load** (or Enter).
  The loaded game's moves are listed under the box: **click any move** (or use ← / →,
  Home / End) to put that position on the board. Later moves are dimmed but stay clickable.
  Playing a different move on the board starts a new line from there.
- **Edit board** to place pieces freely:
  - pick a piece from the palette and click squares to place it, or **hold the mouse button
    and drag** to place it on every square you pass over;
  - the **trash can** removes pieces the same way;
  - **✋** lets you drag pieces around instead;
  - **Start position** and **Clear board** reset the board, and **White / Black** sets the
    side to move. Castling rights follow from where the kings and rooks stand.
  - **Done** uses the position, **Cancel** (or Backspace) throws the changes away.
  A position doesn't have to be legal (for example a few pieces without kings): it can still
  be searched, which is what **Partial** is for.

### 2. Choose how to match

- **Exact**: the same pieces on the same squares, with the same side to move.
- **Partial**: only the pieces on your board must be on their squares; the rest of the board
  and the side to move can be anything. Set up a handful of pieces with **Edit board**
  (say a Najdorf pawn and knight setup) to find every game that had that pattern.
- **Similar**: at least a chosen share (100% down to 75%, 90% by default) of the pieces on
  the same squares. The share is counted against the position with more pieces, and the
  best-matching position in each game is shown.
- **Pawns**: the same pawn structure, whatever the other pieces are doing.

### 3. Choose which games to search

- **Top games** (the default): about 300,000 classical over-the-board games from 2019-2026
  between players averaging 2140+ rating, built from the Lichess broadcast database (no online,
  blitz, rapid or tiebreak games). About 50 MB, downloaded the first time you search and then
  kept by the browser. Works with every match type; a search takes a second or two.
- **Masters**: asks the Lichess masters explorer (millions of over-the-board games). It only
  supports **Exact** positions. It shows how many master games reached the position and the
  top games, and **Load more games** pages back year by year.
- **My database**: your own PGN files. **Load PGN files…** shows a warning with the expected
  time first, then converts the files inside the browser (nothing is uploaded) using several
  CPU cores, roughly 100-300 MB of PGN per second on a typical computer. The result is kept
  in this browser for next time; more files can be added later, and **Remove database**
  deletes it. Only the main line of each game is kept; Chess960 games and games from set-up
  positions are skipped. Very large files (several GB) may run out of memory.

### 4. Results

Press **Search**. You get the number of matching games and the score (White wins / draws /
Black wins). Up to 300 games are listed, closest or highest-rated first. **Result** filters
the list to White wins, draws or Black wins.

Click a game to see it on the board at the matching position (highlighted in the move list).
Step through it with ← / → or by clicking moves. From there you can open it in the
**Lichess analysis board** at that move (facing the same way as your board), or open the original game page when its link is
known (Top games link to the Lichess broadcast). **← Back to results** (or Backspace) returns to the list.

## Sound

Moves make a short thunk in Train, Game check and Game Search, including when you step
through a game, captures make a heavier slam, and a wrong move in training gets a short soft buzz. The small grey speaker icon in the top right
corner of Train, Game check and Game Search mutes them, and the choice is remembered. The sounds are made by the browser
on the fly (no sound files).

## Keyboard shortcuts

| Where | Keys |
|---|---|
| Train | **H** hint, **R** restart the line, **N** next line (**Enter** on the completion card) |
| Game check | **←** / **→** step through the game, **↑** / **↓** (or **Home** / **End**) jump to the start / end |
| Game Search | **←** / **→** step through the loaded moves or the open game, **↑** / **↓** (or **Home** / **End**) jump to the start / end; **Enter** in the box loads it |
| Mouse wheel | Over the board in Game check and Game Search: scroll **down** for the next move, **up** for the previous one (as on Lichess) |
| Everywhere | **Backspace** goes back one step: closes a game or the board editor in Game Search, takes back a move on the Search board or in Game check, and returns home from Set up and Train |

Keys are ignored while you are typing in a box.

## Your data and privacy

- Your PGNs and their backups are saved in the browser's `localStorage`. They belong to that
  browser and that address: the online site, `index.html` opened from disk, and
  `http://localhost:5174` each keep their own separate copy. Use one consistently, and
  **Export** a copy if your PGNs matter to you.
- My database is stored in the browser's IndexedDB, and the Top games download in the
  browser cache. Clearing site data removes them (they can be loaded again).
- Nothing you type is uploaded. Game Search sends only the position you search for to the
  Lichess masters explorer (Masters), and downloads the Top games files from this site.
- The page has a strict Content-Security-Policy: it only runs its own scripts and can only
  connect to itself and the Lichess explorer.

## Develop / rebuild

Requires Node.js (16+ works).

```bash
npm install      # chessground, chess.js, esbuild (from the official npm registry)
npm test         # parser, Game check and search tests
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

Layout:

| Path | What |
|---|---|
| `index.html`, `dist/` | Built app (open this) |
| `src/main.js` | UI and training logic |
| `src/pgn.js` | PGN parser: games, then variations, then validated lines |
| `src/gameCheck.js` | Compares a played game with your prep (Game check) |
| `src/search.js` | Position matching for Game Search (exact, partial, similar, pawns) |
| `src/db.js` | Loads and searches the Top games database |
| `src/fastpgn.js`, `src/localdb.js`, `src/localdbWorker.js` | My database: fast PGN reader, conversion in Web Workers, browser storage |
| `db/` | Top games database (built by `tools/fetch_broadcasts.py` + `tools/pack_db.mjs`) |
| `src/sources.js` | Fetches games from the Lichess masters explorer |
| `src/sound.js` | Move sounds, synthesized with the Web Audio API |
| `src/examples.js` | Sample openings |
| `src/style.css` | Styles (imports the chessground board and piece CSS) |
| `build.mjs`, `serve.mjs` | Build script and optional local server |
| `tools/` | Builds the Top games database; `verify_fastpgn.mjs` checks the fast PGN reader |
| `test/pgn.test.mjs`, `test/db.test.mjs` | Tests: parser, Game check, search, database search against chess.js |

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
