// Position search over a list of games: exact position, similar position (share of
// pieces on the same squares) and same pawn structure. Pure functions, no DOM.
import { Chess } from 'chess.js';

/** FEN -> 64-char board string, a8..h8, a7..h1; '.' = empty. */
export function boardOf(fen) {
  let out = '';
  for (const ch of fen.split(/\s+/)[0]) {
    if (ch === '/') continue;
    out += /\d/.test(ch) ? '.'.repeat(+ch) : ch;
  }
  return out;
}
const turnOf = (fen) => (fen.split(/\s+/)[1] === 'b' ? 'b' : 'w');
const pawnsOf = (b) => b.replace(/[^pP]/g, '.');

/**
 * Share of pieces on the same squares: pieces that match / pieces in the bigger of
 * the two positions. 1 = identical placement.
 */
export function similarity(a, b) {
  let same = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < 64; i++) {
    const x = a.charCodeAt(i);
    const y = b.charCodeAt(i);
    if (x !== 46) na++;
    if (y !== 46) nb++;
    if (x !== 46 && x === y) same++;
  }
  const n = Math.max(na, nb);
  return n ? same / n : 1;
}

/**
 * @param {'exact'|'partial'|'similar'|'pawns'} mode
 * @param {string} fen target position
 * @param {number} [threshold] for 'similar', e.g. 0.9
 * @returns {(board: string, turn: 'w'|'b') => number} score in 0..1, or -1 for no match
 */
export function makeMatcher(mode, fen, threshold = 0.9) {
  const target = boardOf(fen);
  const turn = turnOf(fen);
  if (mode === 'exact') return (b, t) => (b === target && t === turn ? 1 : -1);
  if (mode === 'partial') {
    // every piece in the target on its square; the rest of the board and the side to move can be anything
    const sq = [];
    for (let i = 0; i < 64; i++) if (target[i] !== '.') sq.push(i);
    return (b) => (sq.every((i) => b[i] === target[i]) ? 1 : -1);
  }
  if (mode === 'pawns') {
    const p = pawnsOf(target);
    return (b) => (pawnsOf(b) === p ? 1 : -1);
  }
  return (b) => {
    const s = similarity(b, target);
    return s >= threshold - 1e-9 ? s : -1;
  };
}

/**
 * Replay a game once and keep every position (board strings and side to move).
 * Stops at the first move that can't be played.
 */
export function replay(game) {
  let chess;
  try { chess = new Chess(game.startFen); } catch (e) { return null; }
  const fen0 = chess.fen();
  const boards = [boardOf(fen0)];
  const turns = [turnOf(fen0)];
  const moves = [];
  for (const san of game.sans) {
    let mv = null;
    try { mv = chess.move(san); } catch (e) { mv = null; }
    if (!mv) break;
    moves.push({ san: mv.san, from: mv.from, to: mv.to });
    const f = chess.fen();
    boards.push(boardOf(f));
    turns.push(turnOf(f));
  }
  return { boards, turns, moves };
}

/**
 * First position in a replayed game that matches. For 'similar', the best-scoring
 * position wins (the earliest one among equals).
 * @returns {{ply: number, score: number} | null} ply = number of moves played to reach it
 */
export function findMatch(rep, matcher, best = false) {
  let hit = null;
  for (let i = 0; i < rep.boards.length; i++) {
    const s = matcher(rep.boards[i], rep.turns[i]);
    if (s < 0) continue;
    if (!best) return { ply: i, score: s };
    if (!hit || s > hit.score) hit = { ply: i, score: s };
    if (s === 1) break;
  }
  return hit;
}

/** Movetext with move numbers, e.g. "1. e4 e5 2. Nf3", for a game starting at startFen. */
export function movetext(sans, startFen) {
  const parts = (startFen || '').split(/\s+/);
  let ply = parts[1] === 'b' ? 1 : 0;
  let no = parseInt(parts[5], 10) || 1;
  const out = [];
  sans.forEach((s, i) => {
    if (ply % 2 === 0) out.push(`${no}.`);
    else if (i === 0) out.push(`${no}...`);
    out.push(s);
    if (ply % 2 === 1) no++;
    ply++;
  });
  return out.join(' ');
}

/**
 * Lichess analysis board with the game loaded, opened at `ply`.
 * Lichess can't load a game that starts from a FEN this way, so such games open
 * at the position after `ply` instead (pass it as fenAtPly).
 */
export function lichessAnalysisUrl(sans, startFen, ply, fenAtPly, orientation = 'white') {
  const color = orientation === 'black' ? '?color=black' : ''; // open the board the same way round
  if (startFen) {
    const fen = fenAtPly || startFen;
    return `https://lichess.org/analysis/standard/${fen.trim().split(/\s+/).map(encodeURIComponent).join('_').replace(/%2F/g, '/')}${color}`;
  }
  return `https://lichess.org/analysis/pgn/${encodeURIComponent(movetext(sans))}${color}${ply ? `#${ply}` : ''}`;
}
