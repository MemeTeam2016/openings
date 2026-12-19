import { Chessground } from 'chessground';
import { Chess } from 'chess.js';
import { parsePgn, formatMoves } from './pgn.js';
import { EXAMPLES } from './examples.js';
import { formatExport, parseExport } from './exportFormat.js';
import { checkGame } from './gameCheck.js';
import { makeMatcher, replay, findMatch, lichessAnalysisUrl, boardOf, movetext } from './search.js';
import { mastersQuery, mastersGame } from './sources.js';
import { makeExplorer, ratingGroups, makeCloudEval, makeEvaluator, findLines, treeToPgn, countLeaves, evalText } from './lines.js';
import { analyse, stop as engineStop, supported as engineSupported } from './engine.js';
import { isMuted, setMuted, play, playMove, unlockOnFirstGesture, renderSound } from './sound.js';
import { loadDb, searchDb, gameMoves, gameInfo } from './db.js';
import { convertFiles, saveLocalDb, loadLocalDb, deleteLocalDb, appendDb } from './localdb.js';

// ---------- storage ----------
// entries: [{ id, name, color: 'white'|'black', enabled, pgn }]
const KEY = 'openingTrainer.entries';
const OLD_W = 'openingTrainer.whitePgn';
const OLD_B = 'openingTrainer.blackPgn';

const newId = () => Math.random().toString(36).slice(2, 10);
const exampleEntries = () => EXAMPLES.map((e) => ({ id: newId(), enabled: true, ...e }));

const KEY_BAK = 'openingTrainer.backups'; // [{ t, entries }], newest last
const KEY_BAD = 'openingTrainer.unreadable'; // raw data we could not parse, never overwritten
const MAX_BACKUPS = 30;
const BACKUP_EVERY_MS = 5 * 60 * 1000;

function loadEntries() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      try {
        const list = JSON.parse(raw);
        if (Array.isArray(list)) return list;
      } catch (e) { /* unreadable */ }
      // Never silently replace data we can't read: park it under its own key first.
      if (localStorage.getItem(KEY_BAD) === null) localStorage.setItem(KEY_BAD, raw);
    }
    // migrate the old two-box format
    const w = localStorage.getItem(OLD_W);
    const b = localStorage.getItem(OLD_B);
    if (w !== null || b !== null) {
      const list = [];
      if (w && w.trim()) list.push({ id: newId(), name: 'White repertoire', color: 'white', enabled: true, pgn: w });
      if (b && b.trim()) list.push({ id: newId(), name: 'Black repertoire', color: 'black', enabled: true, pgn: b });
      return list;
    }
  } catch (e) { /* fall through */ }
  return exampleEntries();
}

let entries = loadEntries();
let saveTimer = null;

function loadBackups() {
  try {
    const list = JSON.parse(localStorage.getItem(KEY_BAK) || '[]');
    return Array.isArray(list) ? list : [];
  } catch (e) { return []; }
}

// Before overwriting the saved list, keep a copy of what was there.
// Routine edits make at most one backup every few minutes; risky actions
// (delete, import, restore, adding examples) always make one.
function backupPrevious(force) {
  const prev = localStorage.getItem(KEY);
  if (!prev) return;
  let prevEntries;
  try { prevEntries = JSON.parse(prev); } catch (e) { return; }
  if (!Array.isArray(prevEntries) || !prevEntries.length) return;
  const backups = loadBackups();
  const last = backups[backups.length - 1];
  if (last && JSON.stringify(last.entries) === prev) return;
  if (!force && last && Date.now() - last.t < BACKUP_EVERY_MS) return;
  backups.push({ t: Date.now(), entries: prevEntries });
  while (backups.length > MAX_BACKUPS) backups.shift();
  try { localStorage.setItem(KEY_BAK, JSON.stringify(backups)); } catch (e) { /* storage full: skip */ }
}

function persist(force = false) {
  clearTimeout(saveTimer);
  saveTimer = null;
  try {
    const next = JSON.stringify(entries);
    if (localStorage.getItem(KEY) === next) return true;
    backupPrevious(force);
    localStorage.setItem(KEY, next);
    localStorage.removeItem(OLD_W);
    localStorage.removeItem(OLD_B);
    return true;
  } catch (e) { return false; }
}
function scheduleSave(force = false) {
  $('save-status').textContent = 'Saving…';
  clearTimeout(saveTimer);
  const run = () => {
    $('save-status').textContent = persist(force) ? 'All changes saved' : 'Could not save (storage unavailable)';
  };
  if (force) { run(); return; }
  saveTimer = setTimeout(run, 400);
}
// Don't lose the last keystrokes if the tab is closed right after typing.
window.addEventListener('pagehide', () => { if (saveTimer) persist(); });

// Another tab of this app saved: adopt its list so this tab can't overwrite it
// with a stale copy.
window.addEventListener('storage', (e) => {
  if (e.key !== KEY && e.key !== null) return;
  if (saveTimer) return; // this tab has unsaved typing; its save will win, with a backup of the other tab's version
  entries = loadEntries();
  const view = document.body.dataset.view;
  if (view === 'setup') { renderSetup(); $('save-status').textContent = 'Updated from another tab'; }
  if (view === 'home') renderHome();
});

// Ask the browser not to evict our data under storage pressure (best effort).
try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch (e) { /* ignore */ }

function entryLines(entry) {
  const { lines, errors } = parsePgn(entry.pgn, entry.color);
  const name = entry.name.trim() || 'Untitled';
  lines.forEach((l, i) => {
    l.label = lines.length > 1 ? `${name} · line ${i + 1}/${lines.length}` : name;
    l.entryId = entry.id;
  });
  return { lines, errors };
}

function allLines() {
  return entries.filter((e) => e.enabled).flatMap((e) => entryLines(e).lines);
}

// ---------- view switching ----------
const $ = (id) => document.getElementById(id);
const views = ['home', 'setup', 'train', 'check', 'search', 'finder'];
function show(view) {
  for (const v of views) $(`view-${v}`).hidden = v !== view;
  document.body.dataset.view = view;
  // the speaker icon lives in the header of the screens with moves
  const bar = ['train', 'check', 'search', 'finder'].includes(view) && document.querySelector(`#view-${view} .bar-right`);
  const mute = $('sound-toggle');
  mute.hidden = !bar;
  if (bar && mute.parentElement !== bar) bar.append(mute);
  if (view === 'home') renderHome();
  if (view === 'setup') renderSetup();
  if (view === 'train') startTraining();
  if (view === 'check') openCheck();
  if (view === 'search') openSearch();
  if (view === 'finder') openFinder();
}

// ---------- home ----------
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
function renderHome() {
  const active = entries.filter((e) => e.enabled);
  const n = allLines().length;
  $('home-count').textContent = `${plural(n, 'line')} from ${plural(active.length, 'active PGN')}`;
  $('btn-train').disabled = n === 0;
}

// ---------- setup ----------
function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  Object.assign(node, props);
  for (const c of children) node.append(c);
  return node;
}

// Line count per entry, cached so the total doesn't re-parse every PGN on each keystroke.
const lineCounts = new WeakMap();
function countLines(entry) {
  if (!lineCounts.has(entry)) lineCounts.set(entry, entryLines(entry).lines.length);
  return lineCounts.get(entry);
}

function renderTotal() {
  let total = 0, active = 0;
  for (const e of entries) {
    const n = countLines(e);
    total += n;
    if (e.enabled) active += n;
  }
  const box = $('entries-total');
  box.hidden = entries.length === 0;
  $('select-row').hidden = entries.length === 0;
  $('btn-select-all').disabled = entries.every((e) => e.enabled);
  $('btn-select-none').disabled = !entries.some((e) => e.enabled);
  box.textContent = active === total
    ? `${plural(total, 'line')} in total`
    : `${plural(total, 'line')} in total · ${active} active`;
}

function renderSummary(entry, box) {
  const { lines, errors } = entryLines(entry);
  const count = plural(lines.length, 'line');
  lineCounts.set(entry, lines.length);
  renderTotal();
  box.replaceChildren(
    el('span', { className: 'summary-count', textContent: count }),
    ...errors.map((e) => el('div', { className: 'summary-error', textContent: e })),
  );
}

function renderEntry(entry) {
  const card = el('section', { className: 'entry' + (entry.enabled ? '' : ' off') });
  card.dataset.id = entry.id;

  const check = el('input', { type: 'checkbox', checked: entry.enabled, className: 'entry-check', title: 'Include in training' });
  check.addEventListener('change', () => {
    entry.enabled = check.checked;
    card.classList.toggle('off', !entry.enabled);
    renderTotal();
    scheduleSave();
  });

  const name = el('input', { type: 'text', value: entry.name, className: 'entry-name', placeholder: 'Name', spellcheck: false });
  name.addEventListener('input', () => { entry.name = name.value; scheduleSave(); });

  const seg = el('div', { className: 'seg', role: 'group', title: 'Side you play' });
  for (const c of ['white', 'black']) {
    const b = el('button', { type: 'button', textContent: c === 'white' ? 'White' : 'Black' });
    b.dataset.color = c;
    b.classList.toggle('on', entry.color === c);
    b.addEventListener('click', () => {
      entry.color = c;
      seg.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x.dataset.color === c));
      renderSummary(entry, summary);
      scheduleSave();
    });
    seg.append(b);
  }

  const del = el('button', { type: 'button', className: 'icon-btn', title: 'Delete', innerHTML:
    '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>' });
  del.addEventListener('click', () => {
    const label = entry.name.trim() || 'this PGN';
    if (entry.pgn.trim() && !confirm(`Delete "${label}"?`)) return;
    entries = entries.filter((e) => e !== entry);
    card.remove();
    renderEmpty();
    scheduleSave(true);
  });

  const text = el('textarea', { value: entry.pgn, spellcheck: false, placeholder: '1. e4 e5 2. Nf3 Nc6 3. Bb5 (3. Bc4 Bc5) a6 *' });
  const summary = el('div', { className: 'summary' });
  text.addEventListener('input', () => { entry.pgn = text.value; renderSummary(entry, summary); scheduleSave(); });
  renderSummary(entry, summary);

  card.append(
    el('div', { className: 'entry-head' }, [check, name, seg, del]),
    el('div', { className: 'entry-body' }, [text, summary]),
  );
  return card;
}

// Tick or untick every PGN at once.
function setAllEnabled(on) {
  for (const e of entries) e.enabled = on;
  for (const card of $('entries').children) {
    card.classList.toggle('off', !on);
    const c = card.querySelector('.entry-check');
    if (c) c.checked = on;
  }
  renderTotal();
  scheduleSave();
}

function renderEmpty() {
  $('entries-empty').hidden = entries.length > 0;
  renderTotal();
}

// ---------- history (backups) ----------
function fmtTime(t) {
  return new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function openHistory() {
  if (saveTimer) persist(); // include any pending typing in "current"
  const backups = loadBackups().slice().reverse();
  const list = $('history-list');
  if (!backups.length) {
    list.replaceChildren(el('p', { className: 'muted', textContent: 'No backups yet. One is made automatically before deletes, imports and restores, and every few minutes while you edit.' }));
  } else {
    list.replaceChildren(...backups.map((b) => {
      const names = b.entries.map((e) => (e.name || '').trim() || 'Untitled');
      const btn = el('button', { className: 'ghost', textContent: 'Restore' });
      btn.addEventListener('click', () => restoreBackup(b));
      return el('div', { className: 'history-item' }, [
        el('div', { className: 'history-info' }, [
          el('div', { className: 'history-time', textContent: `${fmtTime(b.t)} · ${plural(b.entries.length, 'PGN')}` }),
          el('div', { className: 'history-names muted', textContent: names.join(', ') }),
        ]),
        btn,
      ]);
    }));
  }
  $('history').showModal();
}

function restoreBackup(b) {
  if (!confirm(`Restore the ${plural(b.entries.length, 'PGN')} saved ${fmtTime(b.t)}?\nYour current list is backed up first, so you can undo this from History.`)) return;
  entries = JSON.parse(JSON.stringify(b.entries));
  persist(true);
  $('history').close();
  renderSetup();
  $('save-status').textContent = 'Restored backup';
}

function renderSetup() {
  $('entries').replaceChildren(...entries.map(renderEntry));
  renderEmpty();
  $('save-status').textContent = '';
}

const exportText = () => formatExport(entries);

// Import matches PGNs by name (case and extra spaces ignored). A PGN whose name
// is already in the list overwrites that entry in place (keeping its spot);
// extra copies of that name left by older imports are removed. New names are
// added at the end. A backup is made first.
const nameKey = (e) => ((e.name || '').trim() || 'Untitled').replace(/\s+/g, ' ').toLowerCase();
const samePgn = (a, b) => (a || '').replace(/\s+/g, ' ').trim() === (b || '').replace(/\s+/g, ' ').trim();

function importText(text) {
  const incoming = parseExport(text);
  if (!incoming.length) return { added: 0, updated: 0, skipped: 0, removed: 0, found: 0 };
  // Last PGN with a given name in the file wins.
  const byName = new Map();
  for (const e of incoming) byName.set(nameKey(e), e);
  let added = 0, updated = 0, skipped = 0, removed = 0;
  const seen = new Set();
  const next = [];
  for (const cur of entries) {
    const key = nameKey(cur);
    const inc = byName.get(key);
    if (!inc) { next.push(cur); continue; }
    if (seen.has(key)) { removed++; continue; } // duplicate of a name being overwritten
    seen.add(key);
    if (cur.name === inc.name && cur.color === inc.color && cur.enabled === inc.enabled && samePgn(cur.pgn, inc.pgn)) skipped++;
    else updated++;
    next.push({ ...cur, name: inc.name, color: inc.color, enabled: inc.enabled, pgn: inc.pgn });
  }
  for (const [key, inc] of byName) {
    if (seen.has(key)) continue;
    next.push({ id: newId(), ...inc });
    added++;
  }
  entries = next;
  persist(true);
  return { added, updated, skipped, removed, found: incoming.length };
}

function pickImportFile() {
  const input = el('input', { type: 'file', accept: '.txt,text/plain' });
  input.addEventListener('change', async () => {
    const file = input.files && input.files[0];
    if (!file) return;
    const { added, updated, skipped, removed, found } = importText(await file.text());
    renderSetup();
    if (!found) {
      $('save-status').textContent = `No PGNs found in ${file.name}`;
      return;
    }
    const parts = [];
    if (added) parts.push(`${added} added`);
    if (updated) parts.push(`${updated} overwritten`);
    if (skipped) parts.push(`${skipped} unchanged`);
    if (removed) parts.push(`${plural(removed, 'duplicate')} removed`);
    $('save-status').textContent = `Imported: ${parts.join(', ')}`;
    if (added) $('entries').lastElementChild.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });
  input.click();
}

function downloadExport() {
  const { text, filename } = exportText();
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
  const a = el('a', { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function addEntry() {
  const entry = { id: newId(), name: '', color: 'white', enabled: true, pgn: '' };
  entries.push(entry);
  const card = renderEntry(entry);
  $('entries').append(card);
  renderEmpty();
  card.querySelector('.entry-name').focus();
  card.scrollIntoView({ behavior: 'smooth', block: 'center' });
  scheduleSave();
}

// chessground's redrawAll() rebuilds the board's SVG layer, but a redraw that was
// already queued still draws arrows into the old, discarded layer and records them
// as drawn, so they never appear. After the queued frame, forget that record and
// draw again into the current layer.
function redraw(board) {
  board.redrawAll();
  requestAnimationFrame(() => {
    board.state.drawable.prevSvgHash = '';
    board.state.dom.redrawNow();
  });
}

// ---------- training ----------
let cg = null;
let chess = null;
let line = null;
let ply = 0;
let mistakes = 0;
let lastLineKey = null;
let busy = false;
let timers = [];

const lineKey = (l) => l.color + '|' + l.moves.map((m) => m.san).join(' ');
function later(fn, ms) { timers.push(setTimeout(fn, ms)); }
function clearTimers() { timers.forEach(clearTimeout); timers = []; }

function dests() {
  const map = new Map();
  for (const m of chess.moves({ verbose: true })) {
    if (!map.has(m.from)) map.set(m.from, []);
    map.get(m.from).push(m.to);
  }
  return map;
}
const turnColor = () => (chess.turn() === 'w' ? 'white' : 'black');

function ensureBoard() {
  if (cg) return;
  cg = Chessground($('board'), {
    coordinates: true,
    animation: { enabled: true, duration: 200 },
    highlight: { lastMove: true, check: true },
    premovable: { enabled: false },
    draggable: { showGhost: true },
    movable: { free: false, showDests: true, events: { after: onUserMove } },
    drawable: { enabled: true },
  });
}

function syncBoard(lastMove) {
  const userTurn = ply < line.moves.length && turnColor() === line.color && !busy;
  cg.set({
    fen: chess.fen(),
    orientation: line.color,
    turnColor: turnColor(),
    check: chess.inCheck(),
    lastMove,
    movable: { color: userTurn ? line.color : undefined, dests: userTurn ? dests() : new Map() },
  });
}

function pickLine() {
  const lines = allLines();
  if (!lines.length) return null;
  let pool = lines;
  if (lines.length > 1 && lastLineKey) {
    pool = lines.filter((l) => lineKey(l) !== lastLineKey);
    if (!pool.length) pool = lines;
  }
  return pool[Math.floor(Math.random() * pool.length)];
}

function startTraining(specific) {
  clearTimers();
  ensureBoard();
  line = specific || pickLine();
  if (!line) { show('home'); return; }
  lastLineKey = lineKey(line);
  chess = new Chess(line.startFen);
  ply = 0;
  mistakes = 0;
  busy = false;
  cg.setAutoShapes([]);
  hideX();
  $('complete').hidden = true;
  $('train-side').textContent = `You play ${line.color === 'white' ? 'White' : 'Black'}`;
  $('train-side').dataset.color = line.color;
  renderProgress();
  syncBoard(undefined);
  redraw(cg);
  advance();
}

function renderProgress() {
  const played = line.moves.slice(0, ply);
  $('train-moves').textContent = played.length ? formatMoves(played, line.startFen) : '—';
  const userMoves = line.moves.filter((_, i) => isUserPly(i)).length;
  const done = line.moves.slice(0, ply).filter((_, i) => isUserPly(i)).length;
  $('train-progress-bar').style.width = userMoves ? `${(100 * done) / userMoves}%` : '100%';
  $('train-mistakes').textContent = mistakes ? `${mistakes} mistake${mistakes === 1 ? '' : 's'}` : '';
  let status = '';
  if (ply >= line.moves.length) status = 'Line complete';
  else if (isUserPly(ply)) status = 'Your move';
  else status = 'Opponent is moving…';
  $('train-status').textContent = status;
}

function isUserPly(i) {
  // whose move is ply i, given the starting side to move
  const startWhite = !line.startFen || line.startFen.split(/\s+/)[1] !== 'b';
  const white = (i % 2 === 0) === startWhite;
  return (white ? 'white' : 'black') === line.color;
}

// Called whenever it may be the trainer's turn.
function advance() {
  renderProgress();
  if (ply >= line.moves.length) { finish(); return; }
  if (isUserPly(ply)) { syncBoard(lastMoveOf(ply - 1)); return; }
  busy = true;
  syncBoard(lastMoveOf(ply - 1));
  later(() => {
    const m = line.moves[ply];
    chess.move(m.san);
    ply++;
    busy = false;
    syncBoard([m.from, m.to]);
    playMove(m.san);
    advance();
  }, ply === 0 ? 450 : 350);
}

function lastMoveOf(i) {
  if (i < 0) return undefined;
  const m = line.moves[i];
  return [m.from, m.to];
}

function onUserMove(orig, dest) {
  if (!line || busy || ply >= line.moves.length) return;
  const expected = line.moves[ply];
  // castling: chessground may report king-to-rook; chess.js dests use king-to-target
  const rookSq = expected.san.startsWith('O-O')
    ? (expected.san.startsWith('O-O-O') ? 'a' : 'h') + expected.from[1]
    : null;
  const ok = expected.from === orig && (expected.to === dest || dest === rookSq);
  if (ok) {
    chess.move(expected.san); // includes the correct promotion piece
    playMove(expected.san);
    ply++;
    cg.setAutoShapes([]);
    syncBoard([orig, dest]);
    advance();
    return;
  }
  // wrong move
  mistakes++;
  busy = true;
  play('wrong');
  showX(dest);
  renderProgress();
  later(() => {
    busy = false;
    hideX();
    syncBoard(lastMoveOf(ply - 1));
  }, 650);
}

function squarePos(sq) {
  const f = sq.charCodeAt(0) - 97;
  const r = parseInt(sq[1], 10) - 1;
  const white = line.color === 'white';
  return { left: (white ? f : 7 - f) * 12.5, top: (white ? 7 - r : r) * 12.5 };
}
function showX(sq) {
  const x = $('wrong-x');
  const p = squarePos(sq);
  x.style.left = p.left + '%';
  x.style.top = p.top + '%';
  x.hidden = false;
  x.classList.remove('flash');
  void x.offsetWidth; // restart animation
  x.classList.add('flash');
  const board = $('board-shell');
  board.classList.remove('shake');
  void board.offsetWidth;
  board.classList.add('shake');
}
function hideX() { $('wrong-x').hidden = true; }

function hint() {
  if (!line || ply >= line.moves.length || !isUserPly(ply)) return;
  const m = line.moves[ply];
  cg.setAutoShapes([{ orig: m.from, dest: m.to, brush: 'green' }]);
}

function finish() {
  syncBoard(lastMoveOf(ply - 1));
  $('complete-moves').textContent = formatMoves(line.moves, line.startFen);
  $('complete-name').textContent = line.label;
  $('complete-sub').textContent = mistakes === 0
    ? 'Perfect — no mistakes.'
    : `${mistakes} mistake${mistakes === 1 ? '' : 's'} along the way.`;
  later(() => { $('complete').hidden = false; $('btn-next').focus(); }, 250);
}

// ---------- game check ----------
let checkCg = null;
let checkSide = null;
let checkState = null; // { game, res, fens, cur }

function openCheck() {
  if (!checkCg) {
    checkCg = Chessground($('check-board'), {
      viewOnly: true,
      coordinates: true,
      animation: { enabled: true, duration: 150 },
      highlight: { lastMove: true, check: true },
      drawable: { enabled: false, visible: true },
    });
  }
  if (!checkState) {
    checkCg.set({ fen: 'start', orientation: checkSide || 'white', lastMove: undefined });
    checkCg.setAutoShapes([]);
  }
  redraw(checkCg);
}

function setCheckSide(c) {
  checkSide = c;
  document.querySelectorAll('#check-side button').forEach((b) => b.classList.toggle('on', b.dataset.color === c));
  $('check-side').parentElement.classList.remove('need');
  if (checkState) runCheck(); else checkCg && checkCg.set({ orientation: c });
}

// "8. Bd3" / "8... Bd3" for ply i of a game starting at startFen
function moveLabel(i, san, startFen) {
  const parts = (startFen || '').split(/\s+/);
  const startBlack = parts[1] === 'b';
  const startNo = parseInt(parts[5], 10) || 1;
  const p = i + (startBlack ? 1 : 0);
  const no = startNo + Math.floor(p / 2);
  return p % 2 === 0 ? `${no}. ${san}` : `${no}... ${san}`;
}

function runCheck() {
  const text = $('check-pgn').value;
  $('check-error').textContent = '';
  $('check-note').textContent = '';
  const fail = (msg) => {
    $('check-error').textContent = msg;
    $('check-result').hidden = true;
    checkState = null;
    checkCg.set({ fen: 'start', orientation: checkSide || 'white', lastMove: undefined, check: false });
    checkCg.setAutoShapes([]);
  };
  if (!text.trim()) { fail('Paste a game first.'); return; }
  if (!checkSide) {
    $('check-side').parentElement.classList.add('need');
    $('check-error').textContent = 'Which side did you play?';
    return;
  }
  const { lines, errors } = parsePgn(text, checkSide, { partial: true });
  // The first game's main line (variations and later games are ignored).
  const game = lines[0] && lines[0].game === 0 && lines[0].variation === 0 ? lines[0] : null;
  if (!game) {
    const bad = errors[0] && /illegal move "(.*)" at ply 1$/.exec(errors[0]);
    fail(bad ? `Couldn't read the first move ("${bad[1]}"). Is this a PGN?` : 'No moves found in that PGN.');
    return;
  }
  const sideName = checkSide === 'white' ? 'White' : 'Black';
  const mine = entries.filter((e) => e.color === checkSide);
  const rep = mine.flatMap((e) => entryLines(e).lines);
  const res = checkGame(game, checkSide, rep);
  const games = new Set(lines.map((l) => l.game)).size;
  const notes = [];
  if (game.truncated) {
    const bad = /illegal move "(.*)" at ply (\d+)$/.exec(errors[0] || '');
    const where = bad && moveLabel(+bad[2] - 1, bad[1], game.startFen);
    notes.push(bad
      ? (bad[1] === '--'
        ? `A null move (--) on move ${where.split('.')[0]} isn't supported, so only the moves before it were checked.`
        : `Move ${where} isn't legal there, so only the moves before it were checked.`)
      : 'Part of this game could not be read, so only the moves before it were checked.');
  }
  if (games > 1) notes.push(`That PGN has ${games} games; only the first one was checked.`);
  $('check-note').textContent = notes.join(' ');

  const fens = [];
  const c = new Chess(game.startFen);
  fens.push(c.fen());
  for (const m of game.moves) { c.move(m.san); fens.push(c.fen()); }
  checkState = { game, res, fens, cur: res.matched };

  const total = game.moves.length;
  const lbl = (i) => moveLabel(i, game.moves[i].san, game.startFen);
  const list = (ms) => ms.map((m) => `<b>${moveLabel(res.matched, m.san, game.startFen)}</b>`).join(', ');
  const moveNo = (i) => lbl(i).split('.')[0];
  const rejoin = res.rejoin != null
    ? ` The game came back into your prep after <b class="good">${lbl(res.rejoin - 1)}</b>.`
    : '';
  let head = '';
  let detail = '';
  if (res.status === 'noPrep') {
    head = 'Not in your prep';
    detail = mine.length
      ? `None of your ${sideName} PGNs reach this game's starting position.` + rejoin
      : `You have no ${sideName} PGNs in Set up yet.`;
  } else if (res.status === 'complete') {
    head = game.truncated ? 'Every move checked is in your prep' : 'The whole game is in your prep';
    detail = `All ${total} half-moves${game.truncated ? ' checked' : ''} follow your ${sideName} PGNs.`;
  } else if (res.status === 'you') {
    head = `You left your prep on move ${moveNo(res.matched)}`;
    detail = `You played <b class="bad">${lbl(res.matched)}</b>. Your prep has ${list(res.expected)}.` + rejoin;
  } else if (res.status === 'opponent') {
    head = `Your opponent left your prep on move ${moveNo(res.matched)}`;
    detail = `They played <b class="bad">${lbl(res.matched)}</b>, which your PGNs don't cover. ` +
      `Your prep only has ${list(res.expected)} here.` + rejoin;
  } else if (res.status === 'prepEnded' && res.matched === 0) {
    head = 'Your prep ends where this game starts';
    detail = `Your ${sideName} PGNs have no moves from this game's starting position.`;
  } else if (res.status === 'prepEnded') {
    head = `Your prep ran out after move ${moveNo(res.matched - 1)}`;
    detail = `Your PGNs stop after <b class="good">${lbl(res.matched - 1)}</b>. ` +
      `The game went on with <b>${lbl(res.matched)}</b>.`;
  }
  $('check-head').textContent = head;
  $('check-detail').innerHTML = detail;
  $('check-bar').style.width = `${total ? (100 * res.matched) / total : 0}%`;
  $('check-count').textContent = `${res.matched} of ${plural(total, 'half-move')} in your prep` +
    (res.matched ? `, through ${lbl(res.matched - 1)}` : '');
  // The prep lines the game followed, and where it moved from one line to another.
  const pathBox = $('check-path');
  pathBox.replaceChildren();
  const tps = new Map(); // ply -> segment that starts with a change of line
  if (res.path.length) {
    const ol = el('ol');
    res.path.forEach((s) => {
      const kind = s.kind === 'start' ? 'Followed' : s.kind === 'branch' ? 'Continued with' : 'Transposed into';
      const range = s.to - s.from === 1 ? lbl(s.from) : `${lbl(s.from)} – ${lbl(s.to - 1)}`;
      const how = s.kind === 'transpose'
        ? (s.byMove ? `${lbl(s.from)} reaches a position from this line` : 'this line gets here by a different move order')
        : '';
      const li = el('li', { title: 'Show this position' }, [
        el('span', { className: 'kind', textContent: kind + ' ' }),
        el('span', { className: 'name', textContent: s.label }),
        el('span', { className: 'range', textContent: range + (how ? ` · ${how}` : '') }),
      ]);
      li.addEventListener('click', () => gotoCheck(s.from + 1));
      ol.append(li);
      if (s.kind !== 'start') tps.set(s.from, s);
    });
    pathBox.append(el('h4', { textContent: res.path.length > 1 ? 'Lines followed' : 'Line followed' }), ol);
  }

  const box = $('check-moves');
  box.replaceChildren();
  game.moves.forEach((m, i) => {
    const label = lbl(i);
    const showNo = i === 0 || label.indexOf('...') === -1;
    if (showNo) box.append(el('span', { className: 'num', textContent: label.slice(0, label.indexOf(' ') + 1) }));
    const cls = 'mv' + (i < res.matched ? ' in' : '') + (i === res.matched && res.status !== 'prepEnded' ? ' dev' : '') +
      (tps.has(i) ? ' tp' : '');
    const span = el('span', { className: cls, textContent: m.san });
    if (tps.has(i)) span.title = `${tps.get(i).kind === 'branch' ? 'Continues with' : 'Transposes into'} ${tps.get(i).label}`;
    span.dataset.ply = i + 1;
    span.addEventListener('click', () => gotoCheck(i + 1));
    box.append(span, ' ');
  });
  $('check-result').hidden = false;
  gotoCheck(res.matched);
}

// Show the position after `n` plies. At the point where the game left the prep,
// draw the move played (red) and the prep moves (green).
function gotoCheck(n) {
  if (!checkState) return;
  const { game, res, fens } = checkState;
  n = Math.max(0, Math.min(n, game.moves.length));
  if (n !== checkState.cur && n > 0) playMove(game.moves[n - 1].san);
  checkState.cur = n;
  const last = n > 0 ? game.moves[n - 1] : null;
  const fen = fens[n];
  checkCg.set({
    fen,
    orientation: checkSide,
    turnColor: fen.split(' ')[1] === 'w' ? 'white' : 'black',
    lastMove: last ? [last.from, last.to] : undefined,
    check: new Chess(fen).inCheck(),
  });
  const shapes = [];
  if (n === res.matched && res.played && res.status !== 'complete') {
    for (const m of res.expected) shapes.push({ orig: m.from, dest: m.to, brush: 'green' });
    shapes.push({ orig: res.played.from, dest: res.played.to, brush: res.status === 'prepEnded' ? 'blue' : 'red' });
  }
  checkCg.setAutoShapes(shapes);
  $('check-moves').querySelectorAll('.mv').forEach((s) => {
    const on = +s.dataset.ply === n;
    s.classList.toggle('cur', on);
    if (on) s.scrollIntoView({ block: 'nearest' });
  });
}

// ---------- search games ----------
let searchCg = null;
let searchPos = new Chess(); // the position to search for
let searchStartFen = null; // when the position came from a FEN
let searchLine = []; // moves loaded or played from the start; the position can be at any of them
let searchMode = 'exact';
let searchSrc = 'top';
let searchOrient = 'white';
let searchRun = null; // { abort, ... } of the running search
let searchResults = []; // [{ game, rep, hit }]
let searchMasters = null; // { fen, ids:Set, nextYear } for "Load more"
let searchGame = null; // { game, rep, hit, cur } shown on the board

function openSearch() {
  if (!searchCg) {
    searchCg = Chessground($('search-board'), {
      coordinates: true,
      animation: { enabled: true, duration: 150 },
      highlight: { lastMove: true, check: true },
      drawable: { enabled: false, visible: true },
      movable: { free: false, showDests: true },
      events: {
        move: (o, d) => { if (!editState) onSearchMove(o, d); },
        select: (k) => { if (editState) onEditSelect(k); },
      },
    });
    setupEditPaint();
  }
  if (editState) { /* keep the board being edited */ } else if (searchGame) gotoSearch(searchGame.cur); else showSearchPos();
  redraw(searchCg);
}

function searchDests() {
  const dests = new Map();
  let list = [];
  try { list = searchPos.moves({ verbose: true }); } catch (e) { list = []; } // edited, illegal position
  for (const m of list) {
    if (!dests.has(m.from)) dests.set(m.from, []);
    dests.get(m.from).push(m.to);
  }
  return dests;
}

function showSearchPos() {
  const hist = searchPos.history({ verbose: true });
  const last = hist[hist.length - 1];
  const turn = searchPos.turn() === 'w' ? 'white' : 'black';
  searchCg.set({
    fen: searchPos.fen(),
    orientation: searchOrient,
    turnColor: turn,
    lastMove: last ? [last.from, last.to] : undefined,
    check: safeInCheck(searchPos),
    viewOnly: false,
    movable: { color: turn, dests: searchDests(), free: false },
    draggable: { deleteOnDropOff: false },
  });
  searchCg.setAutoShapes([]);
  // every move of the line is clickable; the ones after the current position are dimmed
  const box = $('search-pos-moves');
  box.replaceChildren();
  searchLine.forEach((san, i) => {
    const label = moveLabel(i, san, searchStartFen || undefined);
    if (i === 0 || label.indexOf('...') === -1) box.append(el('span', { className: 'num', textContent: label.slice(0, label.indexOf(' ') + 1) }));
    const span = el('span', { className: 'mv' + (i + 1 === hist.length ? ' cur' : i >= hist.length ? ' ahead' : ''), textContent: san });
    span.title = 'Go to this position';
    span.addEventListener('click', () => jumpSearch(i + 1));
    box.append(span, ' ');
  });
}

/** Put the position after n moves of the line on the board. */
function jumpSearch(n) {
  n = Math.max(0, Math.min(searchLine.length, n));
  let h = searchPos.history().length;
  if (n === h) return;
  while (h > n) { searchPos.undo(); h--; }
  while (h < n) {
    try { searchPos.move(searchLine[h]); } catch (e) { searchLine = searchLine.slice(0, h); break; }
    h++;
  }
  if (h > 0) playMove(searchLine[h - 1]);
  showSearchPos();
  searchChanged();
}

function onSearchMove(from, to) {
  let mv = null;
  try { mv = searchPos.move({ from, to, promotion: 'q' }); } catch (e) { mv = null; }
  if (!mv) { showSearchPos(); return; }
  const h = searchPos.history();
  // a different move from the line's next one starts a new line from here
  if (searchLine[h.length - 1] !== mv.san) searchLine = h;
  playMove(mv.san);
  showSearchPos();
  searchChanged();
}

// The position changed: old results no longer apply.
function searchChanged() {
  if (searchRun) searchRun.abort();
  searchResults = [];
  searchMasters = null;
  $('search-results').replaceChildren();
  $('search-status').textContent = '';
  $('search-error').textContent = '';
  $('btn-search-more').hidden = true;
}

/**
 * Read a FEN or a list of moves (PGN). Returns { pos, startFen, line } or { error },
 * plus `warn` when an illegal move cut the moves short.
 */
function parsePositionText(text) {
  // A FEN has 8 ranks separated by '/'.
  if (/^[1-8pnbrqkPNBRQK]+(\/[1-8pnbrqkPNBRQK]+){7}(\s|$)/.test(text)) {
    const f = text.split(/\s+/);
    const fen = f.length >= 4 ? text : `${f[0]} ${f[1] || 'w'} - - 0 1`;
    let pos;
    try { pos = new Chess(fen); } catch (e) { return { error: 'That FEN is not a legal position.' }; }
    return { pos, startFen: pos.fen(), line: [] };
  }
  const { lines, errors } = parsePgn(text, 'white', { partial: true });
  const l = lines[0];
  if (!l) return { error: "That isn't a list of moves or a FEN." };
  const pos = new Chess(l.startFen);
  for (const m of l.moves) pos.move(m.san);
  const bad = l.truncated && /illegal move "(.*)" at ply (\d+)$/.exec(errors[0] || '');
  return {
    pos, startFen: l.startFen || null, line: pos.history(),
    warn: bad ? `Move ${moveLabel(+bad[2] - 1, bad[1], l.startFen)} isn't legal there, so the position is from just before it.` : '',
  };
}

function loadSearchInput() {
  const text = $('search-fen').value.trim();
  if (!text) { resetSearchPos(); return; }
  searchChanged(); // also clears the old error
  const r = parsePositionText(text);
  if (r.error) { $('search-error').textContent = r.error; return; }
  searchPos = r.pos;
  searchStartFen = r.startFen;
  searchLine = r.line;
  if (r.warn) $('search-error').textContent = r.warn;
  showSearchPos();
}

function resetSearchPos() {
  searchPos = new Chess();
  searchStartFen = null;
  searchLine = [];
  showSearchPos();
  searchChanged();
}

function undoSearchMove() {
  // the line stays, so the moves undone can be clicked again
  jumpSearch(searchPos.history().length - 1);
}

function setSearchSeg(id, v) {
  document.querySelectorAll(`#${id} button`).forEach((b) => b.classList.toggle('on', b.dataset.v === v));
}

function updateSearchOpts() {
  setSearchSeg('search-mode', searchMode);
  setSearchSeg('search-src', searchSrc);
  $('search-sim-row').hidden = searchMode !== 'similar';
  $('local-box').hidden = searchSrc !== 'local';
  if (searchSrc === 'local') ensureLocal();
  $('search-src-note').textContent = searchSrc === 'local' ? '' : searchSrc === 'top' ? topNote()
    : searchMode === 'exact'
      ? 'Over-the-board master games from the Lichess explorer.'
      : 'The Lichess masters explorer can only search exact positions. Pick Top games or My database for the other match types.';
  $('btn-search-run').disabled = searchSrc === 'masters' && searchMode !== 'exact';
  if (searchSrc === 'top' && !topManifest) {
    fetch('db/manifest.json', { cache: 'no-cache' }).then((r) => r.json()).then((m) => {
      topManifest = m;
      if (searchSrc === 'top') $('search-src-note').textContent = topNote();
    }).catch(() => {});
  }
}

let topManifest = null;
let topDb = null;

// ---------- My database ----------
let localDb = null;
let localChecked = false;
let localBusy = null; // running conversion
let localFiles = null; // files waiting for the user to confirm
const MB = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(n / 1e6))} MB`);
const CORES = Math.max(1, Math.min(8, (navigator.hardwareConcurrency || 4) - 1));
const MB_PER_SEC = 15 * CORES; // measured: about 15-20 MB of plain PGN per second per core

function ensureLocal() {
  renderLocal();
  if (localChecked) return;
  localChecked = true;
  loadLocalDb().then((db) => { if (db && !localDb) localDb = db; renderLocal(); });
}

function estimate(bytes) {
  const sec = bytes / 1e6 / MB_PER_SEC + 2;
  return sec < 60 ? 'under a minute' : `about ${Math.round(sec / 60)} minute${sec < 90 ? '' : 's'}`;
}

function renderLocal() {
  const m = localDb && localDb.manifest;
  $('local-info').textContent = m
    ? `${m.games.toLocaleString()} games from ${m.files.slice(0, 3).join(', ')}${m.files.length > 3 ? ` and ${m.files.length - 3} more` : ''}` +
      (m.skipped ? ` (${m.skipped.toLocaleString()} skipped: Chess960, set-up positions or unreadable).` : '.')
    : localChecked ? 'No database loaded in this browser yet.' : '';
  $('local-rate').textContent = `${estimate(1e9)} per GB on this computer`;
  $('btn-local-add').textContent = m ? 'Add PGN files…' : 'Load PGN files…';
  $('btn-local-add').disabled = !!localBusy;
  $('btn-local-remove').hidden = !m || !!localBusy;
}

function pickLocalFiles(files) {
  if (!files.length) return;
  localFiles = [...files];
  const size = localFiles.reduce((t, f) => t + f.size, 0);
  const names = localFiles.length === 1 ? localFiles[0].name : `${localFiles.length} files`;
  $('local-confirm-text').textContent = `Convert ${names} (${MB(size)})? This takes ${estimate(size)}; keep this tab open until it finishes.` +
    (localDb ? ` The games are added to the ${localDb.manifest.games.toLocaleString()} already in your database.` : '') +
    (size > 2e9 ? ' This is over 2 GB, so the browser may run out of memory; splitting the file into smaller ones is safer.' : '');
  $('local-confirm').hidden = false;
}

async function startLocalConvert() {
  const files = localFiles;
  localFiles = null;
  $('local-confirm').hidden = true;
  if (!files) return;
  $('search-error').textContent = '';
  $('local-progress').hidden = false;
  $('btn-local-stop').hidden = false;
  const t0 = Date.now();
  const show = (done, total) => {
    $('local-bar').style.width = `${(100 * done) / total}%`;
    $('local-progress-text').textContent = `Converting… ${MB(done)} of ${MB(total)} (${Math.round((100 * done) / total)}%)`;
  };
  show(0, files.reduce((t, f) => t + f.size, 0));
  localBusy = convertFiles(files, typeof WORKER_URL !== 'undefined' ? WORKER_URL : null, show);
  renderLocal();
  try {
    const got = await localBusy.promise;
    $('btn-local-stop').hidden = true;
    const db = localDb ? appendDb(localDb, got) : got;
    $('local-progress-text').textContent = `Saving ${db.games.toLocaleString()} games in this browser…`;
    let kept = true;
    try { await saveLocalDb(db); } catch (e) { kept = false; console.warn('Saving the database failed:', e); }
    localDb = db;
    searchChanged();
    $('local-progress').hidden = true;
    $('search-status').textContent = `Converted ${got.games.toLocaleString()} games in ${Math.round((Date.now() - t0) / 1000)} s.` +
      (kept ? '' : ' The browser would not store them (storage full or a private window), so they last only until this tab is closed.');
  } catch (e) {
    $('local-progress').hidden = true;
    if (e.message !== 'stopped') $('search-error').textContent = `Converting failed: ${e.message}`;
    else $('search-status').textContent = 'Stopped. Nothing was added.';
  } finally {
    localBusy = null;
    renderLocal();
  }
}

async function removeLocalDb() {
  if (!confirm('Remove your database from this browser? Your PGN files are not affected.')) return;
  await deleteLocalDb().catch(() => {});
  localDb = null;
  searchChanged();
  renderLocal();
}
function topNote() {
  const m = topManifest;
  const yr = (d) => (d || '').slice(0, 4);
  return m
    ? `${m.games.toLocaleString()} classical over-the-board games, ${yr(m.from)}–${yr(m.to)}, between players ` +
      `averaging ${m.minAvgElo}+ rating, from the Lichess broadcast database (CC BY-SA 4.0). ` +
      `${Math.round(m.bytes / 1e6)} MB, downloaded once and then kept by your browser.`
    : 'Classical over-the-board games from the Lichess broadcast database (CC BY-SA 4.0), downloaded once and then kept by your browser.';
}

// A result from a packed database (Top games or My database); game info is built only when shown.
const RES = { 1: '1-0', 0: '0-1', '=': '½-½', '*': '*' };
class PackedItem {
  constructor(db, src, h) { this.db = db; this.src = src; this.g = h.g; this.hit = { ply: h.ply, score: h.score }; this.rep = null; this._game = null; }
  get res() { return RES[this.db.meta.r[this.g]]; }
  get game() {
    if (!this._game) this._game = { ...gameInfo(this.db, this.g), source: this.src, dbIndex: this.g, sans: null };
    return this._game;
  }
  set game(v) { this._game = v; }
}
const packedDb = (src) => (src === 'local' ? localDb : topDb);

// SAN of the moves of database game g, up to `upto` plies (all by default).
function topSans(g, upto = Infinity, db = topDb) {
  const c = new Chess();
  const out = [];
  for (const m of gameMoves(db, g)) {
    if (out.length >= upto) break;
    let mv = null;
    try { mv = c.move(m); } catch (e) { mv = null; }
    if (!mv) break;
    out.push(mv.san);
  }
  return out;
}

const resultClass = (r) => (r === '1-0' ? 'w' : r === '0-1' ? 'b' : 'd');

function searchRow(item) {
  const g = item.game;
  const elo = (n) => (n ? ` (${n})` : '');
  let at = '';
  if (item.hit && item.hit.ply === 0) at = 'starting position';
  else if (item.hit) {
    const san = item.rep ? item.rep.moves[item.hit.ply - 1].san : topSans(g.dbIndex, item.hit.ply, packedDb(g.source))[item.hit.ply - 1];
    at = `after ${moveLabel(item.hit.ply - 1, san, g.startFen)}`;
  }
  const metaParts = [g.date, g.event, at].filter(Boolean);
  const b = el('button', { className: 'sr', type: 'button' }, [
    el('span', { className: 'who' }, [
      el('span', { textContent: `${g.white}${elo(g.whiteElo)} – ${g.black}${elo(g.blackElo)}` }),
      el('span', { className: 'res ' + resultClass(g.result), textContent: g.result }),
    ]),
    el('span', { className: 'meta' }, [
      metaParts.join(' · '),
      ...(searchMode === 'similar' && item.hit ? [' · ', el('span', { className: 'score', textContent: `${Math.round(item.hit.score * 100)}%` })] : []),
    ]),
  ]);
  b.addEventListener('click', () => openSearchGame(item));
  return b;
}

function renderSearchResults() {
  const want = $('search-result').value;
  const list = want ? searchResults.filter((it) => (it.res || it.game.result) === want) : searchResults;
  const name = { '1-0': 'White win', '½-½': 'draw', '0-1': 'Black win' }[want];
  $('search-filter-note').textContent = want && searchResults.length
    ? `${plural(list.length, name)} of ${plural(searchResults.length, 'game')}` + (list.length > 300 ? ', showing 300.' : '.')
    : '';
  $('search-results').replaceChildren(...list.slice(0, 300).map(searchRow));
}

async function runSearch() {
  if (searchRun) searchRun.abort();
  const ctrl = new AbortController();
  const run = { abort: () => ctrl.abort(), signal: ctrl.signal };
  searchRun = run;
  searchResults = [];
  searchMasters = null;
  $('search-results').replaceChildren();
  $('search-error').textContent = '';
  $('btn-search-more').hidden = true;
  const status = (t) => { if (searchRun === run) $('search-status').textContent = t; };
  const fen = searchPos.fen();
  if (searchMode === 'partial' && !/[a-z]/i.test(fen.split(' ')[0])) {
    $('search-error').textContent = 'Put at least one piece on the board (Edit board) for a partial search.';
    searchRun = null;
    return;
  }
  try {
    if (searchSrc === 'top' || searchSrc === 'local') {
      if (searchSrc === 'top' && !topDb) {
        status('Downloading the game database (first time only)…');
        topDb = await loadDb((got, total) => status(
          `Downloading the game database (first time only)… ${Math.round(got / 1e6)} of ${Math.round(total / 1e6)} MB`));
        topManifest = topDb.manifest;
      }
      if (searchSrc === 'local' && !localDb) {
        $('search-error').textContent = localBusy ? 'Wait until your PGN files are converted.' : 'Load a PGN file first (Load PGN files…).';
        status('');
        return;
      }
      if (searchRun !== run) return;
      const pdb = packedDb(searchSrc);
      const thr = +$('search-sim').value;
      const hits = await searchDb(pdb, searchMode, fen, thr, (done, all) => status(`Searching ${Math.round((100 * done) / all)}%…`));
      if (searchRun !== run) return;
      const M = pdb.meta;
      if (searchSrc === 'local') {
        // your own files are in file order: show the strongest, then the newest games first
        const key = (g) => (M.we[g] + M.be[g]) * 1e9 + M.d[g];
        hits.sort((a, b) => (searchMode === 'similar' ? b.score - a.score : 0) || key(b.g) - key(a.g));
      } else if (searchMode === 'similar') hits.sort((a, b) => b.score - a.score || a.g - b.g);
      let w = 0; let d = 0; let b = 0;
      for (const h of hits) { const r = M.r[h.g]; if (r === '1') w++; else if (r === '0') b++; else if (r === '=') d++; }
      searchResults = hits.map((h) => new PackedItem(pdb, searchSrc, h));
      renderSearchResults();
      const what = { exact: 'reached this exact position', partial: 'had these pieces on these squares', similar: `had a position with at least ${Math.round(thr * 100)}% of the pieces on the same squares`, pawns: 'had the same pawn structure' }[searchMode];
      const n = hits.length;
      const all = `${pdb.games.toLocaleString()}${searchSrc === 'local' ? ' in your database' : ''}`;
      status(n
        ? `${plural(n, 'game')} of ${all} ${what} (White won ${pct(w, n)}, draws ${pct(d, n)}, Black won ${pct(b, n)}).` +
          (n > 300 ? ` Showing the ${searchMode === 'similar' ? 'closest' : 'highest-rated'} 300.` : '')
        : `None of the ${all} games ${what}.`);
    } else if (searchSrc === 'masters') {
      status('Searching master games…');
      const d = await mastersQuery(fen, {}, run.signal);
      if (searchRun !== run) return;
      searchMasters = { fen, ids: new Set(d.games.map((g) => g.id)), nextYear: new Date().getFullYear(), total: d.total };
      searchResults = d.games.map((game) => ({ game, rep: null, hit: null }));
      renderSearchResults();
      status(d.total
        ? `${d.total.toLocaleString()} master games reached this position (White won ${pct(d.white, d.total)}, ` +
          `draws ${pct(d.draws, d.total)}, Black won ${pct(d.black, d.total)}). Showing the top ${searchResults.length}.`
        : 'No master games reached this position.');
      $('btn-search-more').hidden = d.total <= searchResults.length;
    }
  } catch (e) {
    if (e.name === 'AbortError' || searchRun !== run) return;
    status('');
    $('search-error').textContent = searchSrc === 'top' && location.protocol === 'file:'
      ? 'Top games cannot be loaded from a file on disk. Use the online site, or run "npm run serve".'
      : e instanceof TypeError
        ? 'Could not reach the server. Check your internet connection.'
        : e.message;
  } finally {
    if (searchRun === run) searchRun = null;
  }
}

const pct = (n, t) => `${Math.round((100 * n) / t)}%`;

// Masters: the explorer returns at most 15 top games per query, so page back year by year.
async function moreMasters() {
  const m = searchMasters;
  if (!m || searchRun) return;
  const ctrl = new AbortController();
  const run = { abort: () => ctrl.abort(), signal: ctrl.signal };
  searchRun = run;
  $('btn-search-more').disabled = true;
  const before = searchResults.length;
  try {
    while (searchResults.length < before + 15 && m.nextYear >= 1900 && searchRun === run) {
      const y = m.nextYear--;
      $('search-status').textContent = `Looking at master games from ${y}…`;
      const d = await mastersQuery(m.fen, { since: y, until: y }, run.signal);
      for (const game of d.games) {
        if (m.ids.has(game.id)) continue;
        m.ids.add(game.id);
        searchResults.push({ game, rep: null, hit: null });
      }
    }
    if (searchRun !== run) return;
    renderSearchResults();
    $('search-status').textContent = `${m.total.toLocaleString()} master games reached this position. Showing ${searchResults.length}.`;
    $('btn-search-more').hidden = m.nextYear < 1900 || searchResults.length >= m.total;
  } catch (e) {
    if (e.name !== 'AbortError') $('search-error').textContent = e.message;
  } finally {
    $('btn-search-more').disabled = false;
    if (searchRun === run) searchRun = null;
  }
}

async function openSearchGame(item) {
  let { game } = item;
  if (!game.sans && game.dbIndex != null) game.sans = topSans(game.dbIndex, Infinity, packedDb(game.source));
  if (!game.sans) {
    $('search-status').textContent = 'Loading game…';
    try {
      game = item.game = await mastersGame(game);
    } catch (e) {
      $('search-error').textContent = e instanceof TypeError ? 'Could not reach the server.' : e.message;
      return;
    }
    $('search-status').textContent = '';
  }
  if (!item.rep) {
    item.rep = game.rep || (game.rep = replay(game));
    if (!item.hit) item.hit = findMatch(item.rep, makeMatcher('exact', searchPos.fen())) || { ply: 0, score: 0 };
  }
  const { rep, hit } = item;
  searchGame = { game, rep, hit, cur: hit.ply };
  $('search-setup').hidden = true;
  $('search-game').hidden = false;
  const elo = (n) => (n ? ` (${n})` : '');
  $('sg-title').textContent = `${game.white}${elo(game.whiteElo)} – ${game.black}${elo(game.blackElo)}  ${game.result}`;
  $('sg-sub').textContent = [game.event, game.date].filter(Boolean).join(' · ');
  $('sg-orig').hidden = !game.url;
  if (game.url) $('sg-orig').href = game.url;
  $('sg-orig').textContent = /^https:\/\/lichess\.org\//.test(game.url || '') ? 'Game on Lichess' : 'Original game';
  const box = $('sg-moves');
  box.replaceChildren();
  rep.moves.forEach((m, i) => {
    const label = moveLabel(i, m.san, game.startFen);
    if (i === 0 || label.indexOf('...') === -1) box.append(el('span', { className: 'num', textContent: label.slice(0, label.indexOf(' ') + 1) }));
    const span = el('span', { className: 'mv' + (i + 1 === hit.ply ? ' hit' : ''), textContent: m.san });
    span.dataset.ply = i + 1;
    span.addEventListener('click', () => gotoSearch(i + 1));
    box.append(span, ' ');
  });
  gotoSearch(hit.ply);
}

function gotoSearch(n) {
  const sg = searchGame;
  if (!sg) return;
  n = Math.max(0, Math.min(n, sg.rep.moves.length));
  if (n !== sg.cur && n > 0) playMove(sg.rep.moves[n - 1].san);
  sg.cur = n;
  const c = new Chess(sg.game.startFen);
  for (let i = 0; i < n; i++) c.move(sg.rep.moves[i].san);
  const last = n > 0 ? sg.rep.moves[n - 1] : null;
  searchCg.set({
    fen: c.fen(),
    orientation: searchOrient,
    turnColor: c.turn() === 'w' ? 'white' : 'black',
    lastMove: last ? [last.from, last.to] : undefined,
    check: c.inCheck(),
    viewOnly: true,
  });
  $('sg-moves').querySelectorAll('.mv').forEach((s) => {
    const on = +s.dataset.ply === n;
    s.classList.toggle('cur', on);
    if (on) s.scrollIntoView({ block: 'nearest' });
  });
  $('sg-analysis').href = lichessAnalysisUrl(sg.rep.moves.map((m) => m.san), sg.game.startFen, n, c.fen(), searchOrient);
}

function closeSearchGame() {
  searchGame = null;
  $('search-game').hidden = true;
  $('search-setup').hidden = false;
  showSearchPos();
}

// ---------- board editor (Game Search) ----------
let editState = null; // { armed: piece|'erase'|null, turn: 'w'|'b' }
const PIECES = ['king', 'queen', 'rook', 'bishop', 'knight', 'pawn'];

function safeInCheck(c) {
  try { return c.inCheck(); } catch (e) { return false; }
}

function openEditor() {
  if (searchGame) closeSearchGame();
  editState = { armed: null, turn: searchPos.turn() };
  $('search-setup').hidden = true;
  $('search-editor').hidden = false;
  $('edit-error').textContent = '';
  setSearchSeg('edit-turn', editState.turn);
  const pal = $('palette');
  if (!pal.children.length) {
    for (const color of ['white', 'black']) {
      for (const role of PIECES) {
        const b = el('button', { type: 'button', title: `${color} ${role}` }, [el('piece', { className: `${role} ${color}` })]);
        b.dataset.color = color;
        b.dataset.role = role;
        b.addEventListener('click', () => armPalette(b));
        pal.append(b);
      }
      if (color === 'white') {
        const er = el('button', { type: 'button', title: 'Remove pieces', className: 'erase' });
        er.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4.5h6V7M6.5 7l1 13h9l1-13M10 11v6M14 11v6"/></svg>';
        er.dataset.role = 'erase';
        er.addEventListener('click', () => armPalette(er));
        pal.append(er);
      } else {
        const none = el('button', { type: 'button', title: 'Move pieces (no piece picked)', className: 'erase', textContent: '✋' });
        none.dataset.role = '';
        none.addEventListener('click', () => armPalette(none));
        pal.append(none);
      }
    }
  }
  armPalette(null);
  searchCg.set({
    lastMove: undefined,
    check: false,
    turnColor: 'white',
    movable: { free: true, color: 'both', dests: new Map(), showDests: false },
    draggable: { deleteOnDropOff: true },
  });
  searchCg.setAutoShapes([]);
}

function armPalette(btn) {
  const role = btn && btn.dataset.role;
  editState.armed = !role ? null : role === 'erase' ? 'erase' : { role, color: btn.dataset.color };
  $('palette').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === btn && !!role));
}

function onEditSelect(key) {
  const a = editState.armed;
  if (!a) return;
  searchCg.setPieces(new Map([[key, a === 'erase' ? undefined : { role: a.role, color: a.color }]]));
  searchCg.selectSquare(null);
}

// With a palette piece (or the trash can) picked, pressing on the board and dragging
// places (or removes) that piece on every square the pointer passes over.
let paintLast = null;
let paintPt = null; // last pointer position, to fill in squares skipped by a fast drag
function editSquareAt(x, y) {
  const r = $('search-board').querySelector('cg-board').getBoundingClientRect();
  const f = Math.floor(((x - r.left) / r.width) * 8);
  const k = Math.floor(((y - r.top) / r.height) * 8);
  if (f < 0 || f > 7 || k < 0 || k > 7) return null;
  return searchOrient === 'white' ? 'abcdefgh'[f] + (8 - k) : 'hgfedcba'[f] + (k + 1);
}
function paintAt(x, y) {
  const from = paintPt || { x, y };
  paintPt = { x, y };
  const step = $('search-board').querySelector('cg-board').getBoundingClientRect().width / 32;
  const n = Math.max(1, Math.ceil(Math.hypot(x - from.x, y - from.y) / step));
  for (let i = 1; i <= n; i++) {
    const key = editSquareAt(from.x + ((x - from.x) * i) / n, from.y + ((y - from.y) * i) / n);
    if (!key || key === paintLast) continue;
    paintLast = key;
    onEditSelect(key);
  }
}
function setupEditPaint() {
  const host = $('search-board');
  const armed = () => editState && editState.armed;
  // keep chessground from starting its own select/drag while painting
  const block = (e) => { if (armed()) { e.stopPropagation(); if (e.cancelable) e.preventDefault(); } };
  host.addEventListener('mousedown', block, true);
  host.addEventListener('touchstart', block, { capture: true, passive: false });
  host.addEventListener('pointerdown', (e) => {
    if (!armed() || e.button > 0) return;
    e.stopPropagation();
    e.preventDefault();
    paintLast = null;
    paintPt = null;
    host.setPointerCapture(e.pointerId);
    paintAt(e.clientX, e.clientY);
    const move = (ev) => { if (ev.pointerId === e.pointerId && armed()) paintAt(ev.clientX, ev.clientY); };
    const up = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      host.removeEventListener('pointermove', move);
      host.removeEventListener('pointerup', up);
      host.removeEventListener('pointercancel', up);
      paintLast = null;
    };
    host.addEventListener('pointermove', move);
    host.addEventListener('pointerup', up);
    host.addEventListener('pointercancel', up);
  }, true);
}

// Castling rights that the piece placement allows (king and rook on their home squares).
function inferCastling(board) {
  const at = (sq, p) => board[sq] === p;
  let c = '';
  if (at(60, 'K')) { if (at(63, 'R')) c += 'K'; if (at(56, 'R')) c += 'Q'; }
  if (at(4, 'k')) { if (at(7, 'r')) c += 'k'; if (at(0, 'r')) c += 'q'; }
  return c || '-';
}

function finishEditor(apply) {
  if (apply) {
    const placement = searchCg.getFen();
    const board = boardOf(placement);
    const fen = `${placement} ${editState.turn} ${inferCastling(board)} - 0 1`;
    let legal = true;
    let why = '';
    try { new Chess(fen); } catch (e) { legal = false; why = e.message; }
    let pos;
    try { pos = new Chess(fen, { skipValidation: true }); } catch (e) { $('edit-error').textContent = e.message; return; }
    searchPos = pos;
    searchStartFen = fen;
    searchLine = [];
    $('search-fen').value = fen;
    searchChanged();
    if (!legal && searchMode !== 'partial') {
      $('search-error').textContent = `This position can be searched, but it isn't a legal chess position (${why.replace(/^Invalid FEN: /i, '').replace(/\.$/, '')}), so moves can't be played from it. To find games with just these pieces on these squares, pick Partial.`;
    }
  }
  editState = null;
  $('search-editor').hidden = true;
  $('search-setup').hidden = false;
  showSearchPos();
}

// Move navigation keys, as on Lichess: ← / → one move, ↑ / Home first, ↓ / End last.
const NAV_KEYS = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -1e9, ArrowDown: 1e9, Home: -1e9, End: 1e9 };

/** Step through moves with the mouse wheel over `host`. stepper() gives a (delta) => void, or null to scroll the page. */
function onBoardWheel(host, stepper) {
  let acc = 0;
  let last = 0;
  host.addEventListener('wheel', (e) => {
    const step = stepper();
    if (!step || e.ctrlKey) return;
    e.preventDefault();
    const now = e.timeStamp;
    if (now - last > 300) acc = 0; // a new gesture
    last = now;
    const dy = e.deltaMode === 1 ? e.deltaY * 40 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
    // one move per notch of a mouse wheel, however far the notch scrolls;
    // touchpads send many small deltas, so a longer swipe is needed per move
    if (Math.abs(dy) >= 50) { acc = 0; step(dy > 0 ? 1 : -1); return; }
    acc += dy;
    if (Math.abs(acc) >= 100) { step(acc > 0 ? 1 : -1); acc = 0; }
  }, { passive: false });
}

// ---------- Lines Finder ----------
// Lichess login (OAuth with PKCE: no app registration or secret needed). The token is
// kept in this browser only and is sent only to Lichess.
const KEY_TOKEN = 'openingTrainer.lichessToken';
const KEY_PKCE = 'openingTrainer.lichessPkce';
const LICHESS = 'https://lichess.org';
const CLIENT_ID = 'opening-trainer';
const redirectUri = () => location.origin + location.pathname;
const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
let finderLoginNote = '';

function lichessToken() {
  try {
    const t = JSON.parse(localStorage.getItem(KEY_TOKEN) || 'null');
    if (!t || !t.token) return null;
    if (t.expires && Date.now() > t.expires) { localStorage.removeItem(KEY_TOKEN); return null; }
    return t.token;
  } catch (e) { return null; }
}
function saveLichessToken(token, expiresIn) {
  try { localStorage.setItem(KEY_TOKEN, JSON.stringify({ token, expires: expiresIn ? Date.now() + expiresIn * 1000 : null })); } catch (e) { /* ignore */ }
  finderExplorers = null;
}

async function lichessLogin() {
  if (location.protocol === 'file:' || !crypto.subtle) {
    finderLoginNote = 'Logging in works from the website copy of the trainer. Here, paste a Lichess API token instead.';
    $('finder-token-box').open = true;
    renderFinderLogin();
    return;
  }
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
  const state = b64url(crypto.getRandomValues(new Uint8Array(16)));
  sessionStorage.setItem(KEY_PKCE, JSON.stringify({ verifier, state }));
  location.href = `${LICHESS}/oauth?${new URLSearchParams({
    response_type: 'code', client_id: CLIENT_ID, redirect_uri: redirectUri(),
    code_challenge_method: 'S256', code_challenge: challenge, state,
  })}`;
}

/** Back from the Lichess login page? Finish logging in. Returns true if this page load was a login return. */
async function finishLichessLogin() {
  const p = new URLSearchParams(location.search);
  if (!p.has('state') || !(p.has('code') || p.has('error'))) return false;
  let saved = null;
  try { saved = JSON.parse(sessionStorage.getItem(KEY_PKCE) || 'null'); } catch (e) { saved = null; }
  sessionStorage.removeItem(KEY_PKCE);
  history.replaceState(null, '', location.pathname + location.hash);
  if (!saved || saved.state !== p.get('state')) { finderLoginNote = 'That login could not be checked. Please try again.'; return true; }
  if (p.has('error')) { finderLoginNote = 'Lichess login was cancelled.'; return true; }
  try {
    const r = await fetch(`${LICHESS}/api/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'authorization_code', code: p.get('code'), code_verifier: saved.verifier, redirect_uri: redirectUri(), client_id: CLIENT_ID }),
    });
    if (!r.ok) throw new Error(String(r.status));
    const d = await r.json();
    saveLichessToken(d.access_token, d.expires_in);
    finderLoginNote = '';
  } catch (e) {
    finderLoginNote = `Lichess login failed (${e.message}). Please try again.`;
  }
  return true;
}

async function lichessLogout() {
  const token = lichessToken();
  localStorage.removeItem(KEY_TOKEN);
  finderExplorers = null;
  renderFinderLogin();
  if (token) fetch(`${LICHESS}/api/token`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } }).catch(() => {});
}

function renderFinderLogin() {
  const on = !!lichessToken();
  $('finder-login-text').textContent = finderLoginNote || (on
    ? 'Logged in to Lichess. Opponent replies come from Lichess rapid and classical games in the Lichess ratings range you pick.'
    : 'Opponent replies come from Lichess rapid and classical games in the Lichess ratings range you pick. Lichess only shares that database with logged-in users, so log in first (a free account is fine; the trainer gets no access to your account beyond reading public data).');
  $('btn-finder-login').hidden = on;
  $('btn-finder-logout').hidden = !on;
  $('finder-token-box').hidden = on;
}

let finderCg = null;
let finderPos = new Chess();
let finderStartFen = null;
let finderLine = [];
let finderColor = 'white';
let finderRun = null; // AbortController of the running search
let finderResult = null; // { root, startFen, prefix, color, parents: Map }
let finderSel = null; // tree node shown on the board, or null for the input position
let finderExplorers = null; // shared caches: { explore, masters, cloud }

function openFinder() {
  if (!finderCg) {
    finderCg = Chessground($('finder-board'), {
      coordinates: true,
      animation: { enabled: true, duration: 150 },
      highlight: { lastMove: true, check: true },
      drawable: { enabled: false, visible: true },
      movable: { free: false, showDests: true },
      events: { move: onFinderMove },
    });
  }
  renderFinderLogin();
  if (finderSel) selectFinderNode(finderSel); else showFinderPos();
  redraw(finderCg);
}

function showFinderPos() {
  finderSel = null;
  markFinderSel();
  const hist = finderPos.history({ verbose: true });
  const last = hist[hist.length - 1];
  const turn = finderPos.turn() === 'w' ? 'white' : 'black';
  const dests = new Map();
  for (const m of finderPos.moves({ verbose: true })) {
    if (!dests.has(m.from)) dests.set(m.from, []);
    dests.get(m.from).push(m.to);
  }
  finderCg.set({
    fen: finderPos.fen(), orientation: finderColor, turnColor: turn,
    lastMove: last ? [last.from, last.to] : undefined, check: safeInCheck(finderPos),
    viewOnly: false, movable: { color: turn, dests, free: false },
  });
  const box = $('finder-pos-moves');
  box.replaceChildren();
  finderLine.forEach((san, i) => {
    const label = moveLabel(i, san, finderStartFen || undefined);
    if (i === 0 || label.indexOf('...') === -1) box.append(el('span', { className: 'num', textContent: label.slice(0, label.indexOf(' ') + 1) }));
    const span = el('span', { className: 'mv' + (i + 1 === hist.length ? ' cur' : i >= hist.length ? ' ahead' : ''), textContent: san });
    span.title = 'Go to this position';
    span.addEventListener('click', () => jumpFinder(i + 1));
    box.append(span, ' ');
  });
}

function jumpFinder(n) {
  n = Math.max(0, Math.min(finderLine.length, n));
  let h = finderPos.history().length;
  if (n !== h) {
    while (h > n) { finderPos.undo(); h--; }
    while (h < n) { finderPos.move(finderLine[h]); h++; }
    if (h > 0) playMove(finderLine[h - 1]);
  }
  showFinderPos();
}

function onFinderMove(from, to) {
  if (finderSel) return;
  let mv = null;
  try { mv = finderPos.move({ from, to, promotion: 'q' }); } catch (e) { mv = null; }
  if (!mv) { showFinderPos(); return; }
  const h = finderPos.history();
  if (finderLine[h.length - 1] !== mv.san) finderLine = h;
  playMove(mv.san);
  showFinderPos();
}

function loadFinderInput() {
  $('finder-error').textContent = '';
  const text = $('finder-fen').value.trim();
  if (!text) { resetFinderPos(); return; }
  const r = parsePositionText(text);
  if (r.error) { $('finder-error').textContent = r.error; return; }
  finderPos = r.pos;
  finderStartFen = r.startFen;
  finderLine = r.line;
  if (r.warn) $('finder-error').textContent = r.warn;
  showFinderPos();
}

function resetFinderPos() {
  finderPos = new Chess();
  finderStartFen = null;
  finderLine = [];
  showFinderPos();
}

function setFinderColor(c) {
  finderColor = c;
  setSearchSeg('finder-color', c);
  if (finderCg) finderCg.set({ orientation: c });
}

/** The chosen Lichess rating groups, e.g. [2000, 2200, 2500]; empty if the range is backwards. */
function finderRatings() {
  const max = $('finder-rmax').value;
  return ratingGroups(+$('finder-rmin').value, max === '' ? Infinity : +max);
}

function finderTools(ratings) {
  const token = lichessToken();
  const onWait = (s) => { $('finder-status').textContent = `Lichess asked to slow down: waiting ${s} seconds…`; };
  const rkey = ratings.join(',');
  if (finderExplorers && finderExplorers.rkey !== rkey && finderExplorers.token === token) {
    // a new rating range only needs a new Lichess explorer; keep the engine and Masters caches
    finderExplorers.rkey = rkey;
    finderExplorers.explore = makeExplorer({ db: 'lichess', token, ratings, onWait });
  }
  if (!finderExplorers || finderExplorers.token !== token) {
    finderExplorers = {
      token, rkey,
      explore: makeExplorer({ db: 'lichess', token, ratings, onWait }),
      masters: makeExplorer({ db: 'masters', onWait }),
      cloud: makeCloudEval(),
      evaluators: new Map(),
    };
  }
  return finderExplorers;
}

async function runFinder() {
  if (finderRun) return;
  $('finder-error').textContent = '';
  if (!lichessToken()) {
    $('finder-error').textContent = 'Log in with Lichess first: its player database is only open to logged-in users.';
    return;
  }
  const ratings = finderRatings();
  if (!ratings.length) {
    $('finder-error').textContent = 'The lowest rating must be below the highest one.';
    $('finder-status').textContent = '';
    return;
  }
  const depth = Math.max(1, Math.min(15, parseInt($('finder-depth').value, 10) || 5));
  $('finder-depth').value = depth;
  const movetime = +$('finder-time').value;
  const tools = finderTools(ratings);
  if (!tools.evaluators.has(movetime)) {
    tools.evaluators.set(movetime, makeEvaluator({ cloud: tools.cloud, local: engineSupported ? (o) => analyse(o) : null, movetime }));
  }
  const evaluate = tools.evaluators.get(movetime);
  // count engine runs for the status line
  let local = 0;
  const countingEval = async (fen, signal) => {
    const r = await evaluate(fen, signal);
    if (r[0] && r[0].source === 'stockfish' && !r.counted) { r.counted = true; local++; }
    return r;
  };
  const ac = new AbortController();
  finderRun = ac;
  $('btn-finder-run').disabled = true;
  $('btn-finder-stop').hidden = false;
  $('finder-result').hidden = true;
  $('finder-status').textContent = 'Starting…';
  const startFen = finderPos.fen();
  const prefix = finderPos.history();
  try {
    const res = await findLines({
      fen: startFen, color: finderColor, depth,
      threshold: +$('finder-threshold').value,
      tolerance: +$('finder-tol').value,
      evaluate: countingEval, explore: tools.explore, exploreMasters: tools.masters,
      signal: ac.signal,
      onProgress: ({ positions }) => {
        $('finder-status').textContent = `Checked ${plural(positions, 'position')}${local ? ` (${local} with Stockfish)` : ''}…`;
      },
    });
    finderResult = { ...res, startFen: finderStartFen, prefix, color: finderColor };
    renderFinderTree();
    const n = res.root.children.length ? countLeaves(res.root) : 0;
    $('finder-status').textContent = (res.stopped ? 'Stopped. ' : '') + (n
      ? `${plural(n, 'line')} from ${plural(res.positions, 'position')}.`
      : `No lines found from this position${res.root.end ? ` (${res.root.end})` : ''}.`) +
      (res.capped ? ' The search stopped at its limit of 300 positions: try fewer moves or a higher percentage.' : '');
  } catch (e) {
    if (e.auth) { localStorage.removeItem(KEY_TOKEN); finderExplorers = null; renderFinderLogin(); }
    $('finder-error').textContent = e.message || String(e);
    $('finder-status').textContent = '';
  } finally {
    finderRun = null;
    $('btn-finder-run').disabled = false;
    $('btn-finder-stop').hidden = true;
  }
}

function stopFinder() {
  if (!finderRun) return;
  finderRun.abort();
  engineStop();
}

function renderFinderTree() {
  const res = finderResult;
  res.parents = new Map();
  const box = $('finder-tree');
  box.replaceChildren();
  $('finder-result').hidden = !res.root.children.length;
  if (!res.root.children.length) return;
  const startFen = res.startFen || undefined;
  const moverWhite = (ply) => moveLabel(ply, '', startFen).indexOf('...') === -1;

  const moveSpan = (node, ply, force) => {
    const label = moveLabel(ply, node.san, startFen);
    const span = el('span', { className: 'fmv' + (node.mine ? ' mine' : '') });
    span.append(force || label.indexOf('...') === -1 ? label : node.san);
    const note = node.mine
      ? evalText(node.cp, moverWhite(ply)) + (node.why === 'tied' ? ' =' : '')
      : `${Math.round(node.share * 100)}%`;
    span.append(el('small', { textContent: ' ' + note }));
    span.title = node.mine
      ? `Engine ${evalText(node.cp, moverWhite(ply))} (${node.source === 'cloud' ? 'Lichess cloud' : 'Stockfish'})` +
        (node.why === 'masters' ? `. Tied with another move; picked for more Masters games (${node.masters}).` : '') +
        (node.why === 'lichess' ? `. Tied with another move; picked for more Lichess games (${node.lichess}).` : '') +
        (node.why === 'tied' ? '. Tied with another move in engine eval, Masters games and Lichess games.' : '')
      : `The opponent played this in ${Math.round(node.share * 100)}% of games here (${node.games} games)`;
    span.addEventListener('click', () => selectFinderNode(node));
    node.el = span;
    return span;
  };

  // a run of single moves on one line; a branch point opens an indented list
  const renderRun = (node, parent, ply, force, into) => {
    const row = el('div', { className: 'frow' });
    into.append(row);
    let cur = node;
    let par = parent;
    let p = ply;
    let f = force;
    for (;;) {
      res.parents.set(cur, par);
      row.append(moveSpan(cur, p, f), ' ');
      f = false;
      if (cur.end) row.append(el('span', { className: 'fend', textContent: `(${cur.end})` }));
      if (cur.children.length === 1) { par = cur; cur = cur.children[0]; p++; continue; }
      if (cur.children.length > 1) {
        const list = el('div', { className: 'fbranch' });
        into.append(list);
        for (const c of cur.children) renderRun(c, cur, p + 1, true, list);
      }
      break;
    }
  };
  res.parents.set(res.root, null);
  if (res.root.end) box.append(el('p', { className: 'fend', textContent: res.root.end }));
  const top = el('div', { className: 'fbranch top' });
  box.append(top);
  for (const c of res.root.children) renderRun(c, res.root, res.prefix.length, true, top);
  if (!$('finder-name').value.trim() || $('finder-name').dataset.auto === '1') {
    const start = res.prefix.length ? movetext(res.prefix, res.startFen || undefined) : (res.startFen ? 'from a position' : 'from the start');
    $('finder-name').value = `${res.color === 'white' ? 'White' : 'Black'}: ${start}`.slice(0, 60);
    $('finder-name').dataset.auto = '1';
  }
}

function markFinderSel() {
  document.querySelectorAll('#finder-tree .fmv.cur').forEach((x) => x.classList.remove('cur'));
  if (finderSel && finderSel.el) finderSel.el.classList.add('cur');
}

function selectFinderNode(node) {
  if (!node || !finderResult || !finderResult.parents.has(node) || node === finderResult.root) { showFinderPos(); return; }
  finderSel = node;
  markFinderSel();
  const c = new Chess(node.fen);
  finderCg.set({
    fen: node.fen, orientation: finderResult.color, turnColor: c.turn() === 'w' ? 'white' : 'black',
    lastMove: [node.uci.slice(0, 2), node.uci.slice(2, 4)], check: safeInCheck(c), viewOnly: true,
  });
  playMove(node.san);
}

function stepFinder(d) {
  if (!finderResult || !finderResult.parents) return;
  if (!finderSel) {
    if (d > 0 && finderResult.root.children[0]) selectFinderNode(finderResult.root.children[0]);
    return;
  }
  if (d < 0) {
    let p = finderSel;
    for (let i = 0; i < Math.min(-d, 999) && p; i++) p = finderResult.parents.get(p);
    if (!p || p === finderResult.root) showFinderPos(); else selectFinderNode(p);
  } else {
    let p = finderSel;
    for (let i = 0; i < Math.min(d, 999) && p.children.length; i++) p = p.children[0];
    if (p !== finderSel) selectFinderNode(p);
  }
}

function finderPgn() {
  const r = finderResult;
  return treeToPgn(r.root, { startFen: r.startFen, prefix: r.prefix, name: $('finder-name').value.trim() });
}

function addFinderLines() {
  if (!finderResult) return;
  const name = $('finder-name').value.trim() || 'Lines Finder';
  const pgn = finderPgn();
  const same = entries.find((e) => nameKey(e) === nameKey({ name }));
  if (same) {
    if (!confirm(`You already have "${same.name}". Replace its moves with these lines?\nYour list is backed up first, so you can undo this from History.`)) return;
    same.pgn = pgn;
    same.color = finderResult.color;
    same.enabled = true;
  } else {
    entries.push({ id: newId(), name, color: finderResult.color, enabled: true, pgn });
  }
  persist(true);
  lineCounts.delete(same);
  const n = parsePgn(pgn, finderResult.color).lines.length;
  $('finder-status').textContent = `${same ? 'Replaced' : 'Added'} "${name}" ${same ? 'in' : 'to'} your openings (${plural(n, 'line')}). Find it under Set up.`;
}

async function copyFinderPgn() {
  if (!finderResult) return;
  try {
    await navigator.clipboard.writeText(finderPgn());
    $('finder-status').textContent = 'PGN copied.';
  } catch (e) {
    $('finder-error').textContent = 'Could not copy: your browser blocked the clipboard.';
  }
}

// ---------- sound ----------
function setupSound() {
  unlockOnFirstGesture();
  const btn = $('sound-toggle');
  const show = () => {
    const m = isMuted();
    btn.setAttribute('aria-pressed', String(m));
    btn.title = m ? 'Sound is off: click to turn move sounds on' : 'Mute move sounds';
    btn.setAttribute('aria-label', m ? 'Turn move sounds on' : 'Mute move sounds');
  };
  show();
  btn.addEventListener('click', () => { setMuted(!isMuted()); show(); play('move'); });
}

// ---------- wiring ----------
window.addEventListener('DOMContentLoaded', () => {
  setupSound();
  $('btn-train').addEventListener('click', () => show('train'));
  $('btn-setup').addEventListener('click', () => show('setup'));
  document.querySelectorAll('[data-home]').forEach((b) =>
    b.addEventListener('click', () => { clearTimers(); show('home'); }));
  $('btn-add').addEventListener('click', addEntry);
  $('btn-export').addEventListener('click', downloadExport);
  $('btn-import').addEventListener('click', pickImportFile);
  $('btn-select-all').addEventListener('click', () => setAllEnabled(true));
  $('btn-select-none').addEventListener('click', () => setAllEnabled(false));
  $('btn-history').addEventListener('click', openHistory);
  $('history-close').addEventListener('click', () => $('history').close());
  $('history').addEventListener('click', (e) => { if (e.target === $('history')) $('history').close(); });
  $('btn-examples').addEventListener('click', () => {
    entries.push(...exampleEntries());
    renderSetup();
    scheduleSave(true);
  });
  $('btn-next').addEventListener('click', () => startTraining());
  $('btn-skip').addEventListener('click', () => startTraining());
  $('btn-restart').addEventListener('click', () => startTraining(line));
  $('btn-hint').addEventListener('click', hint);
  $('btn-check').addEventListener('click', () => show('check'));
  $('btn-check-run').addEventListener('click', runCheck);
  document.querySelectorAll('#check-side button').forEach((b) =>
    b.addEventListener('click', () => setCheckSide(b.dataset.color)));
  $('btn-search').addEventListener('click', () => show('search'));
  $('btn-finder').addEventListener('click', () => show('finder'));
  $('btn-finder-load').addEventListener('click', loadFinderInput);
  $('finder-fen').addEventListener('keydown', (e) => { if (e.key === 'Enter') loadFinderInput(); });
  $('btn-finder-undo').addEventListener('click', () => { if (finderSel) showFinderPos(); else jumpFinder(finderPos.history().length - 1); });
  $('btn-finder-reset').addEventListener('click', () => { $('finder-fen').value = ''; $('finder-error').textContent = ''; resetFinderPos(); });
  document.querySelectorAll('#finder-color button').forEach((b) => b.addEventListener('click', () => setFinderColor(b.dataset.v)));
  $('btn-finder-run').addEventListener('click', runFinder);
  $('btn-finder-stop').addEventListener('click', stopFinder);
  $('btn-finder-login').addEventListener('click', lichessLogin);
  $('btn-finder-logout').addEventListener('click', lichessLogout);
  $('btn-finder-token').addEventListener('click', () => {
    const v = $('finder-token').value.trim();
    if (!v) return;
    saveLichessToken(v, 0);
    $('finder-token').value = '';
    finderLoginNote = '';
    renderFinderLogin();
  });
  $('btn-finder-add').addEventListener('click', addFinderLines);
  $('btn-finder-copy').addEventListener('click', copyFinderPgn);
  $('finder-name').addEventListener('input', () => { $('finder-name').dataset.auto = ''; });
  finishLichessLogin().then((back) => { if (back) show('finder'); });
  $('btn-search-load').addEventListener('click', loadSearchInput);
  $('search-fen').addEventListener('keydown', (e) => { if (e.key === 'Enter') loadSearchInput(); });
  $('btn-search-undo').addEventListener('click', undoSearchMove);
  $('btn-search-reset').addEventListener('click', () => { $('search-fen').value = ''; resetSearchPos(); });
  $('btn-search-flip').addEventListener('click', () => {
    searchOrient = searchOrient === 'white' ? 'black' : 'white';
    searchCg.set({ orientation: searchOrient });
  });
  document.querySelectorAll('#search-mode button').forEach((b) => b.addEventListener('click', () => {
    searchMode = b.dataset.v; searchChanged(); updateSearchOpts();
  }));
  document.querySelectorAll('#search-src button').forEach((b) => b.addEventListener('click', () => {
    searchSrc = b.dataset.v; searchChanged(); updateSearchOpts();
  }));
  $('search-sim').addEventListener('change', searchChanged);
  $('btn-search-run').addEventListener('click', runSearch);
  $('btn-search-more').addEventListener('click', moreMasters);
  $('btn-search-back').addEventListener('click', closeSearchGame);
  $('btn-search-edit').addEventListener('click', openEditor);
  $('btn-edit-done').addEventListener('click', () => finishEditor(true));
  $('btn-edit-cancel').addEventListener('click', () => finishEditor(false));
  $('btn-edit-start').addEventListener('click', () => searchCg.set({ fen: 'start' }));
  $('btn-edit-clear').addEventListener('click', () => searchCg.set({ fen: '8/8/8/8/8/8/8/8' }));
  document.querySelectorAll('#edit-turn button').forEach((b) => b.addEventListener('click', () => {
    editState.turn = b.dataset.v; setSearchSeg('edit-turn', b.dataset.v);
  }));
  $('search-result').addEventListener('change', renderSearchResults);
  $('btn-local-add').addEventListener('click', () => { $('local-file').value = ''; $('local-file').click(); });
  $('local-file').addEventListener('change', () => pickLocalFiles($('local-file').files));
  $('btn-local-go').addEventListener('click', startLocalConvert);
  $('btn-local-cancel').addEventListener('click', () => { localFiles = null; $('local-confirm').hidden = true; });
  $('btn-local-stop').addEventListener('click', () => localBusy && localBusy.stop());
  $('btn-local-remove').addEventListener('click', removeLocalDb);
  updateSearchOpts();
  // Backspace goes back one step: out of a game or the board editor, takes back a move,
  // or returns to the home screen.
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Backspace' || e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target;
    if (t.tagName === 'TEXTAREA' || t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.isContentEditable) return;
    if ($('history').open) return;
    const view = document.body.dataset.view;
    e.preventDefault();
    if (view === 'search') {
      if (editState) finishEditor(false);
      else if (searchGame) closeSearchGame();
      else undoSearchMove();
    } else if (view === 'finder') {
      if (finderSel) stepFinder(-1); else if (finderPos.history().length) jumpFinder(finderPos.history().length - 1); else show('home');
    } else if (view === 'check') {
      if (checkState) gotoCheck(checkState.cur - 1); else show('home');
    } else if (view === 'setup' || view === 'train') {
      clearTimers();
      show('home');
    }
  });
  // Mouse wheel over a board steps through the moves, as on Lichess: down = next, up = back.
  onBoardWheel($('search-board'), () => {
    if (editState) return null;
    if (searchGame) return (d) => gotoSearch(searchGame.cur + d);
    return searchLine.length ? (d) => jumpSearch(searchPos.history().length + d) : null;
  });
  onBoardWheel($('check-board'), () => (checkState ? (d) => gotoCheck(checkState.cur + d) : null));
  const finderStepper = () => {
    if (finderSel || (finderResult && !finderLine.length)) return finderResult ? stepFinder : null;
    if (!finderLine.length) return null;
    return (d) => {
      const h = finderPos.history().length;
      // past the end of the typed moves, carry on into the lines found from there
      if (d > 0 && h >= finderLine.length && finderResult && finderResult.prefix.length === h) stepFinder(1);
      else jumpFinder(h + d);
    };
  };
  onBoardWheel($('finder-board'), finderStepper);
  document.addEventListener('keydown', (e) => {
    if (document.body.dataset.view !== 'finder') return;
    if (e.target.tagName === 'TEXTAREA' || e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
    const d = NAV_KEYS[e.key];
    const step = d && finderStepper();
    if (step) { e.preventDefault(); step(d); }
  });
  document.addEventListener('keydown', (e) => {
    if (document.body.dataset.view !== 'search' || editState) return;
    if (e.target.tagName === 'TEXTAREA' || e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
    const d = NAV_KEYS[e.key];
    if (!d || (!searchGame && !searchLine.length)) return; // nothing to step through: keep normal scrolling
    e.preventDefault();
    if (searchGame) gotoSearch(searchGame.cur + d); else jumpSearch(searchPos.history().length + d);
  });
  document.addEventListener('keydown', (e) => {
    if (document.body.dataset.view !== 'check' || !checkState) return;
    if (e.target.tagName === 'TEXTAREA' || e.target.tagName === 'INPUT') return;
    const d = NAV_KEYS[e.key];
    if (d) { e.preventDefault(); gotoCheck(checkState.cur + d); }
  });
  document.addEventListener('keydown', (e) => {
    if (document.body.dataset.view !== 'train') return;
    if (e.target.tagName === 'TEXTAREA' || e.target.tagName === 'INPUT') return;
    if (e.key === 'n' || (e.key === 'Enter' && !$('complete').hidden)) { e.preventDefault(); startTraining(); }
    if (e.key === 'h') hint();
    if (e.key === 'r') startTraining(line);
  });
  window.addEventListener('resize', () => { cg && redraw(cg); checkCg && redraw(checkCg); searchCg && redraw(searchCg); finderCg && redraw(finderCg); });
  show('home');
});

// small hook for automated testing
window.__trainer = {
  sound: { renderSound, isMuted },
  get line() { return line; },
  get ply() { return ply; },
  get fen() { return chess && chess.fen(); },
  get busy() { return busy; },
  move: (o, d) => onUserMove(o, d),
  start: (l) => startTraining(l),
  allLines,
  parsePgn,
  get entries() { return entries; },
  get check() { return checkState; },
  get checkShapes() { return checkCg && checkCg.state.drawable.autoShapes; },
  get checkBoard() { return checkCg; },
  get search() { return { results: searchResults, game: searchGame, fen: searchPos.fen(), running: !!searchRun }; },
  get searchBoard() { return searchCg; },
  pickLocalFiles, startLocalConvert,
  get localDb() { return localDb; },
  exportText,
  importText: (t) => { const r = importText(t); renderSetup(); return r; },
};
