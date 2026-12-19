# Opening Trainer

A small chess opening trainer that runs in your browser. Paste your repertoire as PGN, drill
random lines on a Lichess-style board, check your own games against your prep, search
a database of strong players' games for any position, and let Lines Finder build
repertoire lines from engine evals and what Lichess players actually play.

Everything runs on your computer: no account, no server, no tracking. The trainer and Game
check work fully offline. Only **Game Search** and **Lines Finder** go online: Game Search to
download the Top games database once and to ask the Lichess masters explorer, Lines Finder
to ask the Lichess explorer and cloud analysis.

## Contents

- [Start it](#start-it)
- [Set up: your repertoire](#set-up-your-repertoire)
- [Train](#train)
- [Game check](#game-check)
- [Game Search](#game-search)
- [Lines Finder](#lines-finder)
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

## Lines Finder

Builds a repertoire for you from a starting position: your best move at every turn, and
every reply opponents really play.

1. **Starting position:** play moves on the board, or paste moves (PGN) or a FEN and press
   **Load**. Undo and Reset work as in Game Search.
2. **You play:** White or Black (the board turns to face you).
3. **Moves deep:** how many of *your* moves each line goes. Every line ends on your move.
4. **Follow replies played over** (default 30%): at each opponent move, only replies played
   more often than this are followed. For example, after 1. g4 d5 (you play Black) White's
   2. Bg2 is played most of the time, so only lines after 2. Bg2 are added; a reply under
   the threshold is left out.
5. Press **Find lines**. **Stop** keeps what was found so far.

**How your move is picked.** The engine evaluates the position: the Lichess cloud analysis
when the position is in it (deep and instant), otherwise **Stockfish 19** running in your
browser for the time you choose (**Stockfish time per position**, 2 s by default). The
engine's best move is played. If its top moves are equal (**Moves count as equal within**:
the same eval by default, or within 0.05 to 0.30 pawns), the tie is broken by how often
**masters** played each move, then by how often **Lichess** players in your rating range
did. If that still doesn't separate them, each of the tied moves (at most 3) is kept as its
own branch.

**Where opponent replies come from:** Lichess rapid and classical games in the rating range
you pick under **Lichess ratings** (2000 and up by default). Lichess groups games by the two
players' average rating, in steps of 0–999, 1000–1199, … 2200–2499 and 2500+, so the range
follows those steps. Lichess only opens this database to logged-in users, so press
**Log in with Lichess** first. It uses Lichess's standard login page; the trainer never
sees your password, asks for no permissions, and keeps the login in this browser only
(**Log out** ends it). If the login button can't be used (for example on the `index.html`
copy opened from disk), paste a personal API token instead: create one on Lichess with no
boxes ticked.

A line stops early when the position has fewer than 10 games, when no reply is played over
the threshold, or at the game's end; the reason is shown in grey. A search looks at no more
than 300 positions.

**Results** are shown as a tree. Bold moves are yours, with the engine's eval (from White's
side; `=` marks moves kept because of a tie); the others show how often opponents played
them. Hover a move for details, click it to see the position, or step through with
← / → (↑ goes back to your starting position). Then:

- **Add to my openings** saves the tree as a PGN with all its variations under the name you
  give (each branch becomes a line in training). If you already have an opening with that
  name, you're asked before it is replaced.
- **Copy PGN** copies it, with the evals and percentages as comments.

## Sound

Moves make a short thunk in Train, Game check, Game Search and Lines Finder, including when you step
through a game, captures make a heavier slam, and a wrong move in training gets a short soft buzz. The small grey speaker icon in the top right
corner of those screens mutes them, and the choice is remembered. The sounds are made by the browser
on the fly (no sound files).

## Keyboard shortcuts

| Where | Keys |
|---|---|
| Train | **H** hint, **R** restart the line, **N** next line (**Enter** on the completion card) |
| Game check | **←** / **→** step through the game, **↑** / **↓** (or **Home** / **End**) jump to the start / end |
| Game Search | **←** / **→** step through the loaded moves or the open game, **↑** / **↓** (or **Home** / **End**) jump to the start / end; **Enter** in the box loads it |
| Lines Finder | **←** / **→** step through your starting moves and on into the lines found (first branch), **↑** / **↓** jump to the start / end |
| Mouse wheel | Over the board in Game check, Game Search and Lines Finder: scroll **down** for the next move, **up** for the previous one (as on Lichess) |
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
  Lines Finder sends the positions it looks at to the Lichess explorer and cloud analysis,
  with your Lichess login for the player database. The login token is kept in this
  browser's `localStorage` and sent only to Lichess.
- The page has a strict Content-Security-Policy: it only runs its own scripts and can only
  connect to itself, the Lichess explorer and lichess.org (cloud analysis and login).

## Develop / rebuild

Requires Node.js (16+ works).

```bash
npm install      # chessground, chess.js, esbuild (from the official npm registry)
npm test         # parser, Game check, search and Lines Finder tests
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
| `src/lines.js` | Lines Finder: explorer and cloud-eval queries, move picking, tree to PGN |
| `src/engine.js`, `vendor/stockfish/` | Stockfish 19 lite (WebAssembly) in a Web Worker |
| `src/sound.js` | Move sounds, synthesized with the Web Audio API |
| `src/examples.js` | Sample openings |
| `src/style.css` | Styles (imports the chessground board and piece CSS) |
| `build.mjs`, `serve.mjs` | Build script and optional local server |
| `tools/` | Builds the Top games database; `verify_fastpgn.mjs` checks the fast PGN reader |
| `test/pgn.test.mjs`, `test/db.test.mjs`, `test/lines.test.mjs` | Tests: parser, Game check, search, database search against chess.js, Lines Finder |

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
- **[Stockfish.js](https://github.com/nmrugg/stockfish.js)** 19 lite (`vendor/stockfish/`),
  the Stockfish chess engine compiled to WebAssembly, © the Stockfish developers and
  Nathan Rugg, **GPL-3.0**. License: [`vendor/stockfish/LICENSE-stockfish.txt`](vendor/stockfish/LICENSE-stockfish.txt)
- **Top games database** (`db/`): games from the
  [Lichess broadcast database](https://database.lichess.org/#broadcasts), © Lichess and the
  broadcasters, **CC BY-SA 4.0**. Trimmed and re-encoded for this app (see
  [`db/LICENSE.txt`](db/LICENSE.txt)); the trimmed database is CC BY-SA 4.0 as well.
- **[esbuild](https://github.com/evanw/esbuild)** (MIT), used only at build time. It is not
  included in the built app.

Because the built bundle contains GPL-3.0 code, this app as a whole is distributed under
**GPL-3.0-or-later**.
