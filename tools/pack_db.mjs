// Pack classical.tsv (from fetch_broadcasts.py) into the compact game database the
// Search tab downloads. Usage:
//   node tools/pack_db.mjs <classical.tsv> <out dir> [budget MB, default 50]
// Output: <out dir>/games-N.bin.gz (moves) and <out dir>/meta.json.gz (players, events, ...).
//
// Moves file: "OTDB" u32 version, u32 games, u32 plies, u32 offsets[games + 1], u16 moves[plies].
// A move is from | to << 6 | promo << 12, squares 0 = a8 .. 63 = h1, promo 0 none 1 q 2 r 3 b 4 n.
// Castling is stored as the king's move. Games are sorted by average rating, highest first,
// and the lowest-rated games are dropped until everything fits in the budget.
import { readFileSync, writeFileSync, mkdirSync, readdirSync, unlinkSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { cpus } from 'node:os';
import { fileURLToPath } from 'node:url';
import { Chess } from 'chess.js';

const PROMO = { q: 1, r: 2, b: 3, n: 4 };
const sq = (s) => (8 - +s[1]) * 8 + (s.charCodeAt(0) - 97);

function encode(sans) {
  const c = new Chess();
  const out = new Uint16Array(sans.length);
  let n = 0;
  for (const san of sans) {
    let m = null;
    try { m = c.move(san); } catch (e) { m = null; }
    if (!m) break;
    out[n++] = sq(m.from) | (sq(m.to) << 6) | ((PROMO[m.promotion] || 0) << 12);
  }
  return out.slice(0, n);
}

if (!isMainThread) {
  const res = workerData.map((sans) => encode(sans.split(' ')));
  parentPort.postMessage(res, res.map((a) => a.buffer));
} else {
  const [, , tsv, outDir, budgetArg] = process.argv;
  const budget = (+budgetArg || 50) * 1e6;
  mkdirSync(outDir, { recursive: true });

  // read + dedupe
  const seen = new Set();
  const games = [];
  for (const line of readFileSync(tsv, 'utf8').split('\n')) {
    if (!line) continue;
    const [date, event, round, white, black, we, be, result, url, sans] = line.split('\t');
    if (!sans) continue;
    const key = `${white.toLowerCase()}|${black.toLowerCase()}|${sans}`;
    if (seen.has(key)) continue;
    seen.add(key);
    games.push({ date, event, round, white, black, we: +we, be: +be, result, url, sans });
  }
  console.log(`${games.length} unique games`);

  // encode in parallel
  const nw = Math.max(1, cpus().length - 1);
  const size = Math.ceil(games.length / nw);
  const t0 = Date.now();
  const parts = await Promise.all(Array.from({ length: nw }, (_, i) => new Promise((resolve, reject) => {
    const w = new Worker(fileURLToPath(import.meta.url), { workerData: games.slice(i * size, (i + 1) * size).map((g) => g.sans) });
    w.on('message', resolve);
    w.on('error', reject);
  })));
  parts.flat().forEach((m, i) => { games[i].moves = m; });
  console.log(`encoded in ${((Date.now() - t0) / 1000).toFixed(0)} s`);

  const usable = games.filter((g) => g.moves.length >= 8);
  usable.sort((a, b) => (b.we + b.be) - (a.we + a.be) || (b.date < a.date ? -1 : 1));

  // meta tables
  function buildMeta(list) {
    const players = new Map();
    const events = new Map();
    const rounds = new Map();
    const pid = (n) => { if (!players.has(n)) players.set(n, players.size); return players.get(n); };
    const eid = (n) => { if (!events.has(n)) events.set(n, events.size); return events.get(n); };
    const rid = (n) => { if (!rounds.has(n)) rounds.set(n, rounds.size); return rounds.get(n); };
    const meta = { v: 1, count: list.length, w: [], b: [], we: [], be: [], r: '', d: [], e: [], rl: [], ro: [], g: [] };
    let r = '';
    for (const g of list) {
      meta.w.push(pid(g.white)); meta.b.push(pid(g.black));
      meta.we.push(g.we); meta.be.push(g.be);
      r += g.result === '1-0' ? '1' : g.result === '0-1' ? '0' : g.result === '1/2-1/2' ? '=' : '*';
      meta.d.push(+(g.date || '0').replace(/\D/g, '').padEnd(8, '0').slice(0, 8) || 0);
      meta.e.push(eid(g.event));
      meta.rl.push(g.round);
      // https://lichess.org/broadcast/<tour>/<round>/<roundId>/<gameId>
      const m = /broadcast\/(.+)\/([^/]+)$/.exec(g.url || '');
      meta.ro.push(m ? rid(m[1]) : -1);
      meta.g.push(m ? m[2] : '');
    }
    meta.r = r;
    meta.players = [...players.keys()];
    meta.events = [...events.keys()];
    meta.rounds = [...rounds.keys()];
    return gzipSync(JSON.stringify(meta), { level: 9 });
  }

  function buildMoves(list) {
    const plies = list.reduce((s, g) => s + g.moves.length, 0);
    const head = 16 + 4 * (list.length + 1);
    const buf = Buffer.alloc(head + 2 * plies);
    buf.write('OTDB', 0, 'latin1');
    buf.writeUInt32LE(1, 4);
    buf.writeUInt32LE(list.length, 8);
    buf.writeUInt32LE(plies, 12);
    let off = 0;
    list.forEach((g, i) => {
      buf.writeUInt32LE(off, 16 + 4 * i);
      for (let k = 0; k < g.moves.length; k++) buf.writeUInt16LE(g.moves[k], head + 2 * (off + k));
      off += g.moves.length;
    });
    buf.writeUInt32LE(off, 16 + 4 * list.length);
    return gzipSync(buf, { level: 9 });
  }

  // Find how many games fit: estimate from a sample, then check the real size.
  const sizeOf = (n) => {
    const list = usable.slice(0, n);
    const chunks = [];
    for (let i = 0; i < n; i += 100000) chunks.push(buildMoves(list.slice(i, i + 100000)));
    return { chunks, meta: buildMeta(list) };
  };
  let lo = 0;
  let hi = usable.length;
  let best = null;
  for (let iter = 0; iter < 8 && lo < hi; iter++) {
    const mid = iter === 0 ? hi : Math.floor((lo + hi + 1) / 2);
    const r = sizeOf(mid);
    const total = r.chunks.reduce((s, c) => s + c.length, 0) + r.meta.length;
    console.log(`${mid} games -> ${(total / 1e6).toFixed(1)} MB`);
    if (total <= budget) { best = { n: mid, ...r, total }; lo = mid; if (iter === 0) break; } else hi = mid - 1;
  }
  if (!best) throw new Error('nothing fits');
  for (const f of readdirSync(outDir)) if (/^games-\d+\.bin\.gz$|^meta\.json\.gz$|^manifest\.json$/.test(f)) unlinkSync(`${outDir}/${f}`);
  best.chunks.forEach((c, i) => writeFileSync(`${outDir}/games-${i}.bin.gz`, c));
  writeFileSync(`${outDir}/meta.json.gz`, best.meta);
  const last = usable[best.n - 1];
  const dates = usable.slice(0, best.n).map((g) => g.date).filter((d) => /^20\d\d/.test(d)).sort(); // ignore placeholder dates like 1899
  const manifest = {
    version: 1,
    games: best.n,
    parts: best.chunks.length,
    bytes: best.total,
    minAvgElo: Math.round((last.we + last.be) / 2),
    from: dates[0], to: dates[dates.length - 1],
    built: new Date().toISOString().slice(0, 10),
  };
  writeFileSync(`${outDir}/manifest.json`, JSON.stringify(manifest, null, 2) + '\n');
  console.log(manifest);
}
