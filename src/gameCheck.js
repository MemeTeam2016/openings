// Compares a played game against repertoire lines, by position.
// Matching by position (not move order) means transpositions and games that
// start from a FEN are recognised.
import { Chess } from 'chess.js';

// Position identity: placement, side to move, castling rights, en passant square.
const posKey = (fen) => fen.split(/\s+/).slice(0, 4).join(' ');
const moveKey = (m) => m.from + m.to + (m.promotion || '');

/**
 * Index repertoire lines: for every position in them, the prep moves played from
 * it and the labels of the lines that pass through it.
 */
export function indexLines(lines) {
  const index = new Map(); // posKey -> { moves: Map(moveKey -> move), sources: Set(label) }
  const at = (key) => {
    let e = index.get(key);
    if (!e) index.set(key, (e = { moves: new Map(), sources: new Set() }));
    return e;
  };
  for (const l of lines) {
    let chess;
    try { chess = new Chess(l.startFen); } catch (e) { continue; }
    const label = l.label || l.name;
    for (const m of l.moves) {
      const e = at(posKey(chess.fen()));
      e.sources.add(label);
      if (!e.moves.has(moveKey(m))) e.moves.set(moveKey(m), m);
      chess.move(m.san);
    }
    at(posKey(chess.fen())).sources.add(label); // final position of the line
  }
  return index;
}

/**
 * @param {{moves: Array<{san,from,to,promotion}>, startFen?: string}} game
 * @param {'white'|'black'} side the side the user played in this game
 * @param {Array} lines repertoire lines (from parsePgn) for that side
 * @returns {{
 *   matched: number,      // plies of the game played inside the prep
 *   status: 'complete'|'you'|'opponent'|'prepEnded'|'noPrep',
 *   played: object|null,  // the game move at ply `matched` (the first one outside the prep)
 *   expected: Array,      // prep moves in the position before that move
 *   sources: string[],    // labels of the prep lines through the last prep position
 *   userPly: boolean,     // whether ply `matched` is the user's move
 *   rejoin: number|null   // a later ply after which the game is back in a prep position
 * }}
 */
export function checkGame(game, side, lines) {
  const index = indexLines(lines);
  const chess = new Chess(game.startFen);
  const fens = [chess.fen()];
  for (const m of game.moves) { chess.move(m.san); fens.push(chess.fen()); }
  const turnAt = (i) => (fens[i].split(' ')[1] === 'w' ? 'white' : 'black');
  const isUser = (i) => turnAt(Math.min(i, fens.length - 1)) === side;

  const result = (status, matched, expected) => {
    let rejoin = null;
    if (status === 'you' || status === 'opponent') {
      for (let j = matched + 2; j < fens.length; j++) {
        const e = index.get(posKey(fens[j]));
        if (e && e.moves.size) { rejoin = j; break; }
      }
    }
    const here = index.get(posKey(fens[matched]));
    return {
      matched,
      status,
      played: game.moves[matched] || null,
      expected,
      sources: here ? [...here.sources] : [],
      userPly: isUser(matched),
      rejoin,
    };
  };

  if (!index.get(posKey(fens[0]))) {
    // The game doesn't start in a prep position; it may still transpose in.
    const r = result('noPrep', 0, []);
    r.path = [];
    for (let j = 1; j < fens.length; j++) {
      const e = index.get(posKey(fens[j]));
      if (e && e.moves.size) { r.rejoin = j; break; }
    }
    return r;
  }

  let r = null;
  for (let i = 0; i < game.moves.length && !r; i++) {
    // Still in the prep if the move leads to any prep position (a transposition counts).
    if (index.has(posKey(fens[i + 1]))) continue;
    const e = index.get(posKey(fens[i]));
    r = e.moves.size
      ? result(isUser(i) ? 'you' : 'opponent', i, [...e.moves.values()])
      : result('prepEnded', i, []);
  }
  r = r || result('complete', game.moves.length, []);
  r.path = linePath(game, fens, lines, r.matched);
  return r;
}

/**
 * Which prep lines the game followed, ply by ply, for plies [0, matched).
 * Returns segments { label, from, to, kind } (plies from..to-1), where kind is
 *   'start'      the first line the game follows,
 *   'branch'     a line that played the same moves so far, then goes its own way,
 *   'transpose'  a line that reached this position by a different move order.
 * A segment can also start with a move that no line plays from that position but
 * that still lands in one of the line's positions (a transposition by a different move).
 */
export function linePath(game, fens, lines, matched) {
  const keys = fens.map(posKey);
  const info = [];
  for (const l of lines) {
    let chess;
    try { chess = new Chess(l.startFen); } catch (e) { continue; }
    const at = new Map(); // posKey -> first index in the line
    const mk = [];
    for (const m of l.moves) {
      const k = posKey(chess.fen());
      if (!at.has(k)) at.set(k, mk.length);
      mk.push(moveKey(m));
      chess.move(m.san);
    }
    const k = posKey(chess.fen());
    if (!at.has(k)) at.set(k, mk.length);
    info.push({ label: l.label || l.name, at, mk });
  }
  const gk = game.moves.map(moveKey);
  // How many game plies from ply i the line plays, starting in the position before ply i.
  const run = (L, i) => {
    let k = L.at.get(keys[i]);
    if (k === undefined) return -1;
    let n = 0;
    while (i + n < matched && k + n < L.mk.length && L.mk[k + n] === gk[i + n]) n++;
    return n;
  };
  // Did the line get to the position before ply i with exactly the game's moves?
  const sameHistory = (L, i) => {
    const k0 = L.at.get(keys[0]);
    if (k0 === undefined || k0 + i > L.mk.length) return false;
    for (let t = 0; t < i; t++) if (L.mk[k0 + t] !== gk[t]) return false;
    return true;
  };

  const path = [];
  let cur = null;
  let i = 0;
  while (i < matched) {
    if (cur && i < cur.to) { i = cur.to; continue; }
    // Lines that play this move from this position; prefer the one that keeps going longest,
    // then one with the game's own move order.
    let best = null;
    let bestN = 0;
    for (const L of info) {
      const n = run(L, i);
      if (n > bestN || (n === bestN && n > 0 && best && !sameHistory(best, i) && sameHistory(L, i))) { best = L; bestN = n; }
    }
    if (best) {
      const kind = !path.length && i === 0 ? 'start' : sameHistory(best, i) ? 'branch' : 'transpose';
      cur = { label: best.label, from: i, to: i + bestN, kind };
      path.push(cur);
      continue;
    }
    // No line plays this move here, but it lands in a prep position: jump to a line through it.
    let jump = null;
    let jumpN = -1;
    for (const L of info) {
      const n = run(L, i + 1);
      if (n > jumpN) { jump = L; jumpN = n; }
    }
    if (!jump) break; // can't happen while i < matched
    cur = { label: jump.label, from: i, to: i + 1 + Math.max(0, jumpN), kind: 'transpose', byMove: true };
    path.push(cur);
  }
  return path;
}
