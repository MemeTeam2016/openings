import { Chessground } from 'chessground';
import { Chess } from 'chess.js';
import { parsePgn, formatMoves } from './pgn.js';
import { EXAMPLES } from './examples.js';
import { formatExport, parseExport } from './exportFormat.js';
import { checkGame } from './gameCheck.js';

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
const views = ['home', 'setup', 'train', 'check'];
function show(view) {
  for (const v of views) $(`view-${v}`).hidden = v !== view;
  document.body.dataset.view = view;
  if (view === 'home') renderHome();
  if (view === 'setup') renderSetup();
  if (view === 'train') startTraining();
  if (view === 'check') openCheck();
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

// Import adds the file's PGNs to the list, skipping any that are already there
// (same name, side and moves).
const sameKey = (e) => [(e.name || '').trim(), e.color, (e.pgn || '').replace(/\s+/g, ' ').trim()].join('|');

function importText(text) {
  const incoming = parseExport(text);
  if (!incoming.length) return { added: 0, skipped: 0, found: 0 };
  const existing = new Set(entries.map(sameKey));
  let added = 0;
  let skipped = 0;
  for (const e of incoming) {
    const key = sameKey(e);
    if (existing.has(key)) { skipped++; continue; }
    existing.add(key);
    entries.push({ id: newId(), ...e });
    added++;
  }
  persist(true);
  return { added, skipped, found: incoming.length };
}

function pickImportFile() {
  const input = el('input', { type: 'file', accept: '.txt,text/plain' });
  input.addEventListener('change', async () => {
    const file = input.files && input.files[0];
    if (!file) return;
    const { added, skipped, found } = importText(await file.text());
    renderSetup();
    if (!found) {
      $('save-status').textContent = `No PGNs found in ${file.name}`;
      return;
    }
    $('save-status').textContent = `Imported ${plural(added, 'PGN')}` +
      (skipped ? ` (${skipped} already here)` : '');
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
    ply++;
    cg.setAutoShapes([]);
    syncBoard([orig, dest]);
    advance();
    return;
  }
  // wrong move
  mistakes++;
  busy = true;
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

// ---------- wiring ----------
window.addEventListener('DOMContentLoaded', () => {
  $('btn-train').addEventListener('click', () => show('train'));
  $('btn-setup').addEventListener('click', () => show('setup'));
  document.querySelectorAll('[data-home]').forEach((b) =>
    b.addEventListener('click', () => { clearTimers(); show('home'); }));
  $('btn-add').addEventListener('click', addEntry);
  $('btn-export').addEventListener('click', downloadExport);
  $('btn-import').addEventListener('click', pickImportFile);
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
  document.addEventListener('keydown', (e) => {
    if (document.body.dataset.view !== 'check' || !checkState) return;
    if (e.target.tagName === 'TEXTAREA' || e.target.tagName === 'INPUT') return;
    const d = { ArrowLeft: -1, ArrowRight: 1, Home: -1e9, End: 1e9 }[e.key];
    if (d) { e.preventDefault(); gotoCheck(checkState.cur + d); }
  });
  document.addEventListener('keydown', (e) => {
    if (document.body.dataset.view !== 'train') return;
    if (e.target.tagName === 'TEXTAREA' || e.target.tagName === 'INPUT') return;
    if (e.key === 'n' || (e.key === 'Enter' && !$('complete').hidden)) { e.preventDefault(); startTraining(); }
    if (e.key === 'h') hint();
    if (e.key === 'r') startTraining(line);
  });
  window.addEventListener('resize', () => { cg && redraw(cg); checkCg && redraw(checkCg); });
  show('home');
});

// small hook for automated testing
window.__trainer = {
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
  exportText,
  importText: (t) => { const r = importText(t); renderSetup(); return r; },
};
