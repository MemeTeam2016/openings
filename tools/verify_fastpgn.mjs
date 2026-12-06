// Checks the fast PGN decoder on a real PGN file: node tools/verify_fastpgn.mjs <file.pgn>
import { readFileSync } from 'node:fs';
import { Chess } from 'chess.js';
import { parseGames, mainlineSans } from '../src/fastpgn.js';
const text = readFileSync(process.argv[2], 'utf8');
const t0 = Date.now();
const fast = [];
const r = parseGames(text, (tags, mv) => fast.push({ tags, mv }));
const dt = (Date.now() - t0) / 1000;
const plies = fast.reduce((s, g) => s + g.mv.length, 0);
console.log(`fast: ${r.games} games, ${r.skipped} skipped, ${plies} plies in ${dt}s = ${Math.round(r.games / dt)} games/s, ${(text.length / 1e6 / dt).toFixed(1)} MB/s`);
// compare with chess.js on a sample
const PROMO = { q: 1, r: 2, b: 3, n: 4 };
const sq = (s) => (8 - +s[1]) * 8 + (s.charCodeAt(0) - 97);
let bad = 0; let checked = 0; const t1 = Date.now();
for (let i = 0; i < fast.length; i += 3) {
  const g = fast[i];
  const c = new Chess();
  const want = [];
  // re-derive movetext from the same game: use chess.js on decoded fast moves is circular, so compare by replaying SAN from fast moves' squares with chess.js legality
  for (const m of g.mv) {
    const from = m & 63; const to = (m >> 6) & 63; const pr = m >> 12;
    const name = (i) => 'abcdefgh'[i & 7] + (8 - (i >> 3));
    let mv = null;
    try { mv = c.move({ from: name(from), to: name(to), promotion: pr ? ' qrbn'[pr] : undefined }); } catch (e) { mv = null; }
    if (!mv) { bad++; console.log('illegal at', i, c.history().length, g.tags.White, g.tags.Black); break; }
  }
  checked++;
}
console.log(`chess.js accepted every decoded move in ${checked - bad} of ${checked} games (${((Date.now() - t1) / 1000).toFixed(1)}s for chess.js replay)`);
