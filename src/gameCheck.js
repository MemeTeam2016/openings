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
    for (let j = 1; j < fens.length; j++) {
      const e = index.get(posKey(fens[j]));
      if (e && e.moves.size) { r.rejoin = j; break; }
    }
    return r;
  }

  for (let i = 0; i < game.moves.length; i++) {
    // Still in the prep if the move leads to any prep position (a transposition counts).
    if (index.has(posKey(fens[i + 1]))) continue;
    const e = index.get(posKey(fens[i]));
    if (!e.moves.size) return result('prepEnded', i, []);
    return result(isUser(i) ? 'you' : 'opponent', i, [...e.moves.values()]);
  }
  return result('complete', game.moves.length, []);
}
