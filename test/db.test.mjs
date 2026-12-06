// Checks the fast database search (src/db.js) against chess.js replays: node test/db.test.mjs
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { searchDb, gameMoves } from '../src/db.js';
import { replay, findMatch, makeMatcher } from '../src/search.js';
import { parseGames, mainlineSans } from '../src/fastpgn.js';

const PROMO = { q: 1, r: 2, b: 3, n: 4 };
const sq = (s) => (8 - +s[1]) * 8 + (s.charCodeAt(0) - 97);
const GAMES = [
  'e4 e5 Nf3 Nc6 Bc4 Bc5 O-O Nf6 d3 O-O',
  'd4 d5 c4 e6 Nc3 Nf6 Bg5 Be7 e3 O-O Nf3 Nbd7 Qc2 c5 O-O-O',
  'e4 Nf6 e5 d5 exd6 exd6 d4 Be7 Nf3 O-O',                   // en passant
  'e4 d5 exd5 c6 dxc6 Nf6 cxb7 Bd7 bxa8=Q Qc7 Qxa7 e5 h4 Bc5 Rh3 O-O', // promotion + black castles
  'f4 e5 g4 Qh4#',
  'a4 h5 a5 h4 a6 h3 axb7 hxg2 bxa8=N gxh1=R',                // under-promotions both sides
  'd4 e6 Nc3 Bb4 e3 b6 Ne2 Bb7 Nf4 Nf6 a3 Bxc3+ bxc3 O-O',    // Ne2 with the c3 knight pinned
];
const games = GAMES.map((g) => g.split(' '));
const enc = games.map((sans) => {
  const c = new Chess();
  return sans.map((s) => { const m = c.move(s); return sq(m.from) | (sq(m.to) << 6) | ((PROMO[m.promotion] || 0) << 12); });
});
const offsets = new Uint32Array(games.length + 1);
enc.forEach((e, i) => { offsets[i + 1] = offsets[i] + e.length; });
const moves = new Uint16Array(offsets[games.length]);
enc.forEach((e, i) => moves.set(e, offsets[i]));
const db = { offsets, moves, games: games.length };

// the fast PGN decoder gives the same moves as chess.js
const pgn = GAMES.map((g, i) => `[Event "t${i}"]\n[White "a"]\n[Black "b"]\n\n` +
  g.split(' ').map((x, k) => (k % 2 ? '' : `${k / 2 + 1}. `) + x + (k === 1 ? ' { [%clk 1:00:00] } (2. Nf3 Nc6)' : '')).join(' ') + ' *').join('\n\n');
const fast = [];
parseGames(pgn, (tags, mv) => fast.push([...mv]));
assert.deepEqual(fast, enc.map((e) => [...e]));
assert.deepEqual(mainlineSans('1. e4 {c} (1. d4 (1. c4)) 1... e5!? $1 2.Nf3 *'), ['e4', 'e5!?', 'Nf3']);

// round trip of the move encoding
games.forEach((sans, g) => {
  const c = new Chess();
  for (const m of gameMoves(db, g)) c.move(m);
  assert.deepEqual(c.history(), sans);
});

let checks = 0;
for (const [gi, sans] of games.entries()) {
  const c = new Chess();
  for (let p = 0; p <= sans.length; p++) {
    const fen = c.fen();
    // partial: a few of the pieces only (every third one)
    let k = 0;
    const sparse = fen.split(' ')[0].replace(/[1-8]/g, (d) => '1'.repeat(+d)).replace(/[a-zA-Z]/g, (ch) => (k++ % 3 ? '1' : ch)) + ' w - - 0 1';
    for (const [mode, thr, target] of [['exact', 1, fen], ['pawns', 1, fen], ['similar', 0.9, fen], ['similar', 0.75, fen], ['partial', 1, fen], ['partial', 1, sparse]]) {
      const fen = target;
      const got = await searchDb(db, mode, fen, thr);
      const want = [];
      games.forEach((s, g) => {
        const h = findMatch(replay({ sans: s }), makeMatcher(mode, fen, thr), mode === 'similar');
        if (h) want.push({ g, ply: h.ply, score: h.score });
      });
      assert.deepEqual(got.map((x) => [x.g, x.ply, +x.score.toFixed(6)]), want.map((x) => [x.g, x.ply, +x.score.toFixed(6)]), `${mode} ${thr} at game ${gi} ply ${p}`);
      checks++;
    }
    if (p < sans.length) c.move(sans[p]);
  }
}
console.log(`db search matches chess.js in ${checks} searches`);
