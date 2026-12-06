// The bundled "Top games" database: loading it and searching it.
// Format: see tools/pack_db.mjs. Positions are replayed incrementally on a plain
// 64-square array, and match scores are updated square by square, so a search over
// a few hundred thousand games takes about a second.
import { boardOf } from './search.js';

const BASE = 'db/';
const CACHE = 'openings-db';

const PROMO = [0, 'q', 'r', 'b', 'n'];
const FILES = 'abcdefgh';
export const sqName = (i) => FILES[i & 7] + (8 - (i >> 3));

async function fetchGz(url, cache, onBytes) {
  let res = cache && (await cache.match(url));
  if (!res) {
    res = await fetch(url);
    if (!res.ok) throw new Error(`Could not load ${url} (${res.status}).`);
    if (cache) {
      try { await cache.put(url, res.clone()); } catch (e) { /* storage full: work without cache */ }
    }
  }
  // count downloaded bytes for progress
  const reader = res.body.getReader();
  const chunks = [];
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    chunks.push(value);
    onBytes && onBytes(value.length);
  }
  const blob = new Blob(chunks);
  const stream = blob.stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).arrayBuffer();
}

let loading = null;

/** Load the database once (cached by the browser for next time). onProgress(loadedBytes, totalBytes). */
export function loadDb(onProgress) {
  if (!loading) {
    loading = (async () => {
      const manifest = await (await fetch(`${BASE}manifest.json`, { cache: 'no-cache' })).json();
      let cache = null;
      try {
        if (self.caches) {
          cache = await caches.open(`${CACHE}-${manifest.built}-${manifest.games}`);
          // drop older versions of the database
          for (const k of await caches.keys()) if (k.startsWith(CACHE) && k !== `${CACHE}-${manifest.built}-${manifest.games}`) caches.delete(k);
        }
      } catch (e) { cache = null; }
      let loaded = 0;
      const tick = (n) => { loaded += n; onProgress && onProgress(loaded, manifest.bytes); };
      const parts = await Promise.all([
        fetchGz(`${BASE}meta.json.gz`, cache, tick).then((b) => JSON.parse(new TextDecoder().decode(b))),
        ...Array.from({ length: manifest.parts }, (_, i) => fetchGz(`${BASE}games-${i}.bin.gz`, cache, tick)),
      ]);
      const meta = parts[0];
      // join the move parts into one offsets + moves array
      let games = 0;
      let plies = 0;
      const views = parts.slice(1).map((buf) => {
        const dv = new DataView(buf);
        const n = dv.getUint32(8, true);
        const p = dv.getUint32(12, true);
        games += n;
        plies += p;
        return { buf, n, p };
      });
      const offsets = new Uint32Array(games + 1);
      const moves = new Uint16Array(plies);
      let g = 0;
      let o = 0;
      for (const v of views) {
        const off = new Uint32Array(v.buf, 16, v.n + 1);
        for (let i = 0; i < v.n; i++) offsets[g + i] = off[i] + o;
        moves.set(new Uint16Array(v.buf, 16 + 4 * (v.n + 1), v.p), o);
        g += v.n;
        o += v.p;
      }
      offsets[games] = o;
      return { manifest, meta, offsets, moves, games };
    })().catch((e) => { loading = null; throw e; });
  }
  return loading;
}

const START = boardOf('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');

/**
 * Search the database.
 * @param db from loadDb
 * @param {'exact'|'partial'|'similar'|'pawns'} mode
 * @param {string} fen
 * @param {number} threshold for 'similar'
 * @returns {Promise<Array<{g:number, ply:number, score:number}>>}
 */
export async function searchDb(db, mode, fen, threshold = 0.9, onProgress) {
  const T = new Uint8Array(64);
  const tb = boardOf(fen);
  for (let i = 0; i < 64; i++) T[i] = tb.charCodeAt(i) === 46 ? 0 : tb.charCodeAt(i);
  const turn = fen.split(/\s+/)[1] === 'b' ? 1 : 0;
  let nT = 0;
  for (let i = 0; i < 64; i++) if (T[i]) nT++;
  const isPawn = (c) => c === 80 || c === 112; // 'P' 'p'
  const TP = new Uint8Array(64);
  for (let i = 0; i < 64; i++) TP[i] = isPawn(T[i]) ? T[i] : 0;

  const B = new Uint8Array(64);
  const S = new Uint8Array(64);
  for (let i = 0; i < 64; i++) S[i] = START.charCodeAt(i) === 46 ? 0 : START.charCodeAt(i);
  const { offsets, moves, games } = db;
  const out = [];
  const exact = mode === 'exact';
  const pawns = mode === 'pawns';
  const partial = mode === 'partial';
  const eps = 1e-9;

  for (let g = 0; g < games; g++) {
    B.set(S);
    let n = 32;
    // same: pieces on the same square as in the target; diff: pawn squares that differ
    let same = 0;
    let diff = 0;
    for (let i = 0; i < 64; i++) {
      if (B[i] && B[i] === T[i]) same++;
      const bp = isPawn(B[i]) ? B[i] : 0;
      if (bp !== TP[i]) diff++;
    }
    const set = (i, v) => {
      const old = B[i];
      if (old === v) return;
      if (old && old === T[i]) same--;
      if (v && v === T[i]) same++;
      const op = isPawn(old) ? old : 0;
      const np = isPawn(v) ? v : 0;
      if (op !== TP[i]) diff--;
      if (np !== TP[i]) diff++;
      if (old) n--;
      if (v) n++;
      B[i] = v;
    };
    let best = -1;
    let bestPly = -1;
    const end = offsets[g + 1];
    let ply = 0;
    for (let k = offsets[g]; ; k++, ply++) {
      // check the position after `ply` moves
      if (pawns) {
        if (diff === 0) { best = 1; bestPly = ply; break; }
      } else if (partial) {
        if (same === nT) { best = 1; bestPly = ply; break; }
      } else if (exact) {
        if (same === nT && n === nT && (ply & 1) === turn) { best = 1; bestPly = ply; break; }
      } else {
        const s = same / (n > nT ? n : nT);
        if (s + eps >= threshold && s > best + eps) { best = s; bestPly = ply; if (s >= 1) break; }
      }
      if (k >= end) break;
      const m = moves[k];
      const from = m & 63;
      const to = (m >> 6) & 63;
      const promo = m >> 12;
      const p = B[from];
      // en passant: a pawn moving diagonally to an empty square
      if ((p === 80 || p === 112) && ((from ^ to) & 7) && !B[to]) set((from & 56) | (to & 7), 0);
      // castling: the king moves two files, so the rook moves too
      if ((p === 75 || p === 107) && Math.abs((from & 7) - (to & 7)) === 2) {
        const row = from & 56;
        if ((to & 7) === 6) { set(row + 5, B[row + 7]); set(row + 7, 0); } else { set(row + 3, B[row]); set(row, 0); }
      }
      let np = p;
      if (promo) { np = PROMO[promo].charCodeAt(0); if (p === 80) np -= 32; } // uppercase for White
      set(from, 0);
      set(to, np);
    }
    if (bestPly >= 0) out.push({ g, ply: bestPly, score: best });
    if ((g & 16383) === 16383) {
      onProgress && onProgress(g + 1, games);
      await new Promise((r) => setTimeout(r));
    }
  }
  return out;
}

/** The moves of game g as {from, to, promotion} (squares like 'e2'), for chess.js. */
export function gameMoves(db, g) {
  const res = [];
  for (let k = db.offsets[g]; k < db.offsets[g + 1]; k++) {
    const m = db.moves[k];
    res.push({ from: sqName(m & 63), to: sqName((m >> 6) & 63), promotion: PROMO[m >> 12] || undefined });
  }
  return res;
}

/** Game info for display. */
export function gameInfo(db, g) {
  const M = db.meta;
  const d = String(M.d[g] || '');
  const date = d.length === 8 ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`.replace(/-00/g, '') : '';
  const r = M.r[g];
  const ro = M.ro ? M.ro[g] : -1;
  return {
    white: M.players[M.w[g]], black: M.players[M.b[g]],
    whiteElo: M.we[g] || undefined, blackElo: M.be[g] || undefined,
    result: r === '1' ? '1-0' : r === '0' ? '0-1' : r === '=' ? '½-½' : '*',
    date,
    event: (M.events[M.e[g]] || '') + (M.rl[g] && M.rl[g] !== '?' ? `${M.events[M.e[g]] ? ', ' : ''}round ${M.rl[g]}` : ''),
    url: M.url ? M.url[g] || null : ro >= 0 && M.g[g] ? `https://lichess.org/broadcast/${M.rounds[ro]}/${M.g[g]}` : null,
  };
}
