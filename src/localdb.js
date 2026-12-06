// "My database": convert the user's own PGN files into the packed format searched by db.js,
// in parallel Web Workers, and keep the result in this browser (IndexedDB). Nothing is uploaded.
import { parseGames } from './fastpgn.js';

const PIECE = 16 << 20; // read files in 16 MB pieces
const MARK = '\n[Event ';

// ---------- one worker's share of a file ----------

/** Find the byte offset of the first "\n[Event " at or after `pos` (or file.size). */
async function nextGameStart(file, pos) {
  if (pos <= 0) return 0;
  const mark = new TextEncoder().encode(MARK);
  for (let at = pos; at < file.size; at += 1 << 20) {
    const bytes = new Uint8Array(await file.slice(at, Math.min(file.size, at + (1 << 20) + mark.length)).arrayBuffer());
    for (let i = 0; i + mark.length <= bytes.length; i++) {
      let ok = true;
      for (let k = 0; k < mark.length; k++) if (bytes[i + k] !== mark[k]) { ok = false; break; }
      if (ok) return at + i + 1;
    }
  }
  return file.size;
}

class Growable {
  constructor(Type, n = 1 << 16) { this.Type = Type; this.a = new Type(n); this.n = 0; }
  push(v) { if (this.n === this.a.length) this.grow(1); this.a[this.n++] = v; }
  pushAll(arr) { if (this.n + arr.length > this.a.length) this.grow(arr.length); this.a.set(arr, this.n); this.n += arr.length; }
  grow(k) { const b = new this.Type(Math.max(this.a.length * 2, this.n + k)); b.set(this.a.subarray(0, this.n)); this.a = b; }
  done() { return this.a.slice(0, this.n); }
}

const dateNum = (tags) => {
  for (const k of ['Date', 'UTCDate', 'EventDate']) {
    const m = /^(\d{4})[.\-/](\d\d|\?\?)?[.\-/]?(\d\d|\?\?)?/.exec(tags[k] || '');
    if (m && m[1] !== '0000' && m[1] !== '????') {
      const mm = m[2] && m[2] !== '??' ? m[2] : '00';
      const dd = m[3] && m[3] !== '??' ? m[3] : '00';
      return +(m[1] + mm + dd);
    }
  }
  return 0;
};

/**
 * Convert the games that start in bytes [start, end) of a file.
 * @returns columns for these games (see mergeParts)
 */
export async function convertRange(file, start, end, onBytes, stopped) {
  const from = await nextGameStart(file, start);
  const to = end >= file.size ? file.size : await nextGameStart(file, end);
  const moves = new Growable(Uint16Array, 1 << 20);
  const offsets = new Growable(Uint32Array);
  const we = new Growable(Uint16Array); const be = new Growable(Uint16Array);
  const d = new Growable(Uint32Array);
  const w = new Growable(Int32Array); const b = new Growable(Int32Array); const e = new Growable(Int32Array);
  const players = new Map(); const events = new Map();
  const rl = []; const url = [];
  let r = '';
  let skipped = 0;
  const id = (map, s) => { let v = map.get(s); if (v === undefined) { v = map.size; map.set(s, v); } return v; };
  const onGame = (tags, mv) => {
    offsets.push(moves.n);
    moves.pushAll(mv);
    w.push(id(players, tags.White || '?')); b.push(id(players, tags.Black || '?'));
    we.push(+tags.WhiteElo || 0); be.push(+tags.BlackElo || 0);
    const res = tags.Result;
    r += res === '1-0' ? '1' : res === '0-1' ? '0' : res === '1/2-1/2' ? '=' : '*';
    d.push(dateNum(tags));
    e.push(id(events, tags.Event && tags.Event !== '?' ? tags.Event : ''));
    rl.push(tags.Round && tags.Round !== '?' && tags.Round !== '-' ? tags.Round : '');
    const site = tags.Link || tags.GameURL || tags.Site || '';
    url.push(/^https?:\/\//.test(site) ? site : '');
  };
  const dec = new TextDecoder();
  let carry = '';
  for (let at = from; at < to && !(stopped && stopped()); at += PIECE) {
    const bytes = await file.slice(at, Math.min(to, at + PIECE)).arrayBuffer();
    const last = at + PIECE >= to;
    carry += dec.decode(bytes, { stream: !last });
    let cut = last ? carry.length : carry.lastIndexOf(MARK);
    if (cut <= 0) continue; // no whole game yet
    if (!last) cut += 1;
    skipped += parseGames(carry.slice(0, cut), onGame).skipped;
    carry = carry.slice(cut);
    onBytes && onBytes(bytes.byteLength);
  }
  offsets.push(moves.n);
  return {
    moves: moves.done(), offsets: offsets.done(),
    w: w.done(), b: b.done(), we: we.done(), be: be.done(), d: d.done(), e: e.done(),
    r, rl, url, players: [...players.keys()], events: [...events.keys()], skipped,
  };
}

// ---------- the whole conversion ----------

/** Join the parts of several workers / files into one database. */
export function mergeParts(parts, info) {
  const games = parts.reduce((s, p) => s + p.offsets.length - 1, 0);
  const plies = parts.reduce((s, p) => s + p.moves.length, 0);
  const offsets = new Uint32Array(games + 1);
  const moves = new Uint16Array(plies);
  const meta = {
    v: 1, local: true, count: games,
    w: new Int32Array(games), b: new Int32Array(games), we: new Uint16Array(games), be: new Uint16Array(games),
    d: new Uint32Array(games), e: new Int32Array(games), r: '', rl: [], url: [], players: [], events: [],
    ro: null, g: null, rounds: [],
  };
  const pmap = new Map(); const emap = new Map();
  const gid = (map, list, s) => { let v = map.get(s); if (v === undefined) { v = list.length; map.set(s, v); list.push(s); } return v; };
  let g = 0; let o = 0; let skipped = 0;
  const rs = [];
  for (const p of parts) {
    const n = p.offsets.length - 1;
    const pl = p.players.map((s) => gid(pmap, meta.players, s));
    const ev = p.events.map((s) => gid(emap, meta.events, s));
    for (let i = 0; i < n; i++) {
      offsets[g + i] = p.offsets[i] + o;
      meta.w[g + i] = pl[p.w[i]]; meta.b[g + i] = pl[p.b[i]];
      meta.e[g + i] = ev[p.e[i]];
    }
    moves.set(p.moves, o);
    meta.we.set(p.we, g); meta.be.set(p.be, g); meta.d.set(p.d, g);
    rs.push(p.r);
    for (let i = 0; i < n; i++) { meta.rl.push(p.rl[i]); meta.url.push(p.url[i]); }
    g += n; o += p.moves.length; skipped += p.skipped;
  }
  offsets[games] = o;
  meta.r = rs.join('');
  return { manifest: { ...info, games, plies, skipped }, meta, offsets, moves, games };
}

/**
 * Convert PGN files with parallel workers.
 * @param {File[]} files
 * @param {(done:number,total:number)=>void} onProgress bytes read so far
 * @returns {{ promise: Promise<db>, stop: () => void }}
 */
export function convertFiles(files, workerUrl, onProgress) {
  const total = files.reduce((s, f) => s + f.size, 0);
  let done = 0;
  let stop = false;
  const workers = [];
  const tick = (n) => { done += n; onProgress && onProgress(Math.min(done, total), total); };
  const cores = Math.max(1, Math.min(8, (navigator.hardwareConcurrency || 4) - 1));
  const promise = (async () => {
    // split every file into ranges of at least 32 MB, one per worker
    const jobs = [];
    for (const f of files) {
      const k = Math.max(1, Math.min(cores, Math.ceil(f.size / (32 << 20))));
      for (let i = 0; i < k; i++) jobs.push({ file: f, start: Math.floor((f.size * i) / k), end: Math.floor((f.size * (i + 1)) / k) });
    }
    let useWorkers = !!workerUrl && typeof Worker !== 'undefined';
    const run = (job) => new Promise((resolve, reject) => {
      if (stop) { reject(new Error('stopped')); return; }
      if (!useWorkers) {
        convertRange(job.file, job.start, job.end, tick, () => stop).then(resolve, reject);
        return;
      }
      let wk;
      try { wk = new Worker(workerUrl); } catch (e) { useWorkers = false; run(job).then(resolve, reject); return; }
      workers.push(wk);
      wk.onmessage = (ev) => {
        if (ev.data.bytes) tick(ev.data.bytes);
        if (ev.data.result) { wk.terminate(); resolve(ev.data.result); }
        if (ev.data.error) { wk.terminate(); reject(new Error(ev.data.error)); }
      };
      wk.onerror = (ev) => { wk.terminate(); reject(new Error(ev.message || 'The converter stopped unexpectedly.')); };
      wk.postMessage(job);
    });
    // run at most `cores` jobs at once, keep results in file order
    const results = new Array(jobs.length);
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(cores, jobs.length) }, async () => {
      while (next < jobs.length) {
        const i = next++;
        results[i] = await run(jobs[i]);
      }
    }));
    if (stop) throw new Error('stopped');
    return mergeParts(results, { files: files.map((f) => f.name), bytes: total, built: new Date().toISOString().slice(0, 10) });
  })();
  return { promise, stop: () => { stop = true; workers.forEach((w) => w.terminate()); } };
}

// ---------- keeping it in the browser ----------

const IDB = 'openingTrainer.myDatabase';
function idb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore('db');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
// Chrome stores at most ~130 MB per IndexedDB value, so the database is saved in chunks.
const CHUNK_BYTES = 32 << 20;
const CHUNK_ITEMS = 100000;
const TYPED = ['offsets', 'moves', 'w', 'b', 'we', 'be', 'd', 'e'];
const LISTS = ['players', 'events', 'rl', 'url'];
const typedOf = (db, k) => (k === 'offsets' || k === 'moves' ? db[k] : db.meta[k]);

export async function saveLocalDb(db) {
  const d = await idb();
  await new Promise((resolve, reject) => {
    const t = d.transaction('db', 'readwrite');
    const st = t.objectStore('db');
    st.clear();
    const head = { manifest: db.manifest, games: db.games, chunks: {} };
    for (const k of TYPED) {
      const a = typedOf(db, k);
      const per = Math.floor(CHUNK_BYTES / a.BYTES_PER_ELEMENT);
      let n = 0;
      for (let i = 0; i < a.length; i += per, n++) st.put(a.slice(i, i + per), `${k}:${n}`);
      head.chunks[k] = { n, type: a.constructor.name, length: a.length };
    }
    for (const k of LISTS) {
      const a = db.meta[k];
      let n = 0;
      for (let i = 0; i < a.length; i += CHUNK_ITEMS, n++) st.put(a.slice(i, i + CHUNK_ITEMS), `${k}:${n}`);
      head.chunks[k] = { n };
    }
    const r = db.meta.r;
    let n = 0;
    for (let i = 0; i < r.length; i += CHUNK_BYTES, n++) st.put(r.slice(i, i + CHUNK_BYTES), `r:${n}`);
    head.chunks.r = { n };
    st.put(head, 'head');
    t.oncomplete = resolve;
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('Could not save the database (is the browser storage full?)'));
  }).finally(() => d.close());
}

export async function loadLocalDb() {
  try {
    const d = await idb();
    const st = () => d.transaction('db', 'readonly').objectStore('db');
    const get = (k) => new Promise((resolve, reject) => { const q = st().get(k); q.onsuccess = () => resolve(q.result); q.onerror = () => reject(q.error); });
    const head = await get('head');
    if (!head) { d.close(); return null; }
    const T = { Uint16Array, Uint32Array, Int32Array };
    const meta = { v: 1, local: true, count: head.games, ro: null, g: null, rounds: [] };
    const out = { manifest: head.manifest, games: head.games, meta };
    for (const k of TYPED) {
      const c = head.chunks[k];
      const a = new T[c.type](c.length);
      let at = 0;
      for (let i = 0; i < c.n; i++) { const part = await get(`${k}:${i}`); a.set(part, at); at += part.length; }
      if (k === 'offsets' || k === 'moves') out[k] = a; else meta[k] = a;
    }
    for (const k of LISTS) {
      const parts = [];
      for (let i = 0; i < head.chunks[k].n; i++) parts.push(await get(`${k}:${i}`));
      meta[k] = [].concat(...parts);
    }
    const rs = [];
    for (let i = 0; i < head.chunks.r.n; i++) rs.push(await get(`r:${i}`));
    meta.r = rs.join('');
    d.close();
    return out;
  } catch (e) {
    console.warn('Loading the saved database failed:', e);
    return null;
  }
}

export async function deleteLocalDb() {
  const d = await idb();
  await new Promise((resolve, reject) => {
    const t = d.transaction('db', 'readwrite');
    t.objectStore('db').clear();
    t.oncomplete = resolve;
    t.onerror = () => reject(t.error);
  }).finally(() => d.close());
}

/** Add the games of `b` after those of `a`. */
export function appendDb(a, b) {
  const part = (db) => ({
    moves: db.moves, offsets: db.offsets, w: db.meta.w, b: db.meta.b, we: db.meta.we, be: db.meta.be,
    d: db.meta.d, e: db.meta.e, r: db.meta.r, rl: db.meta.rl, url: db.meta.url,
    players: db.meta.players, events: db.meta.events, skipped: db.manifest.skipped || 0,
  });
  return mergeParts([part(a), part(b)], {
    files: [...a.manifest.files, ...b.manifest.files],
    bytes: a.manifest.bytes + b.manifest.bytes,
    built: b.manifest.built,
  });
}
