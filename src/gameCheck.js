// Compares a played game against repertoire lines, move by move.

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const fenKey = (fen) => (fen || START).split(/\s+/).slice(0, 4).join(' ');
const moveKey = (m) => m.from + m.to + (m.promotion || '');

/**
 * @param {{moves: Array<{san,from,to,promotion}>, startFen?: string}} game
 * @param {'white'|'black'} side the side the user played in this game
 * @param {Array} lines repertoire lines (from parsePgn) for that side
 * @returns {{
 *   matched: number,            // plies of the game that follow the prep
 *   status: 'complete'|'you'|'opponent'|'prepEnded'|'noPrep',
 *   played: object|null,        // the game move at the first non-prep ply
 *   expected: Array,            // prep moves at that ply (unique)
 *   sources: string[],          // labels of the deepest matching lines
 *   userPly: boolean            // whether ply `matched` is the user's move
 * }}
 */
export function checkGame(game, side, lines) {
  const startKey = fenKey(game.startFen);
  let pool = lines.filter((l) => fenKey(l.startFen) === startKey && l.moves.length);
  const startWhite = startKey.split(' ')[1] !== 'b';
  const isUser = (i) => ((i % 2 === 0) === startWhite ? 'white' : 'black') === side;

  if (!pool.length) {
    return { matched: 0, status: 'noPrep', played: game.moves[0] || null, expected: [], sources: [], userPly: isUser(0) };
  }

  let i = 0;
  let sources = pool;
  for (; i < game.moves.length; i++) {
    const cont = pool.filter((l) => l.moves.length > i);
    if (!cont.length) {
      return result('prepEnded', i, sources, []);
    }
    const k = moveKey(game.moves[i]);
    const next = cont.filter((l) => moveKey(l.moves[i]) === k);
    if (!next.length) {
      const seen = new Map();
      for (const l of cont) seen.set(moveKey(l.moves[i]), l.moves[i]);
      return result(isUser(i) ? 'you' : 'opponent', i, cont, [...seen.values()]);
    }
    pool = next;
    sources = next;
  }
  return result('complete', i, sources, []);

  function result(status, matched, src, expected) {
    return {
      matched,
      status,
      played: game.moves[matched] || null,
      expected,
      sources: [...new Set(src.map((l) => l.label || l.name))],
      userPly: isUser(matched),
    };
  }
}
