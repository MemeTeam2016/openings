// Lines Finder: builds a repertoire tree.
//
// At each of your moves it asks the engine (Lichess cloud eval, or Stockfish in the
// browser when the position isn't in the cloud) for its top 3 moves and plays the best.
// Moves the engine rates equal are ordered by how often masters played them, then by
// how often Lichess players in the chosen rating range did; if they are still tied, each
// one (up to 3) is kept as its own branch.
// At each opponent move it follows every reply played more often than the threshold
// in Lichess rapid and classical games in the chosen rating range (2000+ by default).
import { Chess } from 'chess.js';

export const LICHESS_EXPLORER = 'https://explorer.lichess.ovh/lichess';
export const MASTERS_EXPLORER = 'https://explorer.lichess.ovh/masters';
export const CLOUD_EVAL = 'https://lichess.org/api/cloud-eval';
export const LICHESS_PARAMS = { variant: 'standard', speeds: 'rapid,classical' };
// The explorer groups games by the players' average rating: 0-999, 1000-1199, …, 2200-2499, 2500+.
export const RATING_GROUPS = [0, 1000, 1200, 1400, 1600, 1800, 2000, 2200, 2500];
export const DEFAULT_RATINGS = [2000, 2200, 2500];
/** Rating groups inside [min, max): min is a group start, max a group end (Infinity = no limit). */
export function ratingGroups(min, max = Infinity) {
  return RATING_GROUPS.filter((g, i) => g >= min && (RATING_GROUPS[i + 1] ?? Infinity) <= max);
}
export const MATE = 100000;

// DOMException is missing in older Node (the tests); browsers have it
const abortError = () => (typeof DOMException !== 'undefined' ? new DOMException('Aborted', 'AbortError') : Object.assign(new Error('Aborted'), { name: 'AbortError' }));
const sleep = (ms, signal) => new Promise((resolve, reject) => {
  const t = setTimeout(resolve, ms);
  if (signal) signal.addEventListener('abort', () => { clearTimeout(t); reject(abortError()); }, { once: true });
});
const defaultFetch = (...a) => fetch(...a);

/**
 * Make a fetcher for one explorer ('lichess' or 'masters').
 * Returns (fen, signal) => { total, moves:[{ uci, san, total, white, draws, black }] }.
 * Results are cached; a 429 waits a minute and retries, as Lichess asks.
 */
export function makeExplorer({ db = 'lichess', token = null, ratings = DEFAULT_RATINGS, fetchFn = defaultFetch, onWait = () => {} } = {}) {
  const cache = new Map();
  return async function explore(fen, signal) {
    if (cache.has(fen)) return cache.get(fen);
    const q = new URLSearchParams(db === 'masters' ? { fen, moves: '30', topGames: '0' } : { ...LICHESS_PARAMS, ratings: ratings.join(','), fen, moves: '30', topGames: '0', recentGames: '0' });
    const url = `${db === 'masters' ? MASTERS_EXPLORER : LICHESS_EXPLORER}?${q}`;
    const headers = db === 'lichess' && token ? { Authorization: `Bearer ${token}` } : {};
    for (let attempt = 0; ; attempt++) {
      const r = await fetchFn(url, { signal, headers });
      if (r.status === 429 && attempt < 3) { onWait(60); await sleep(60000, signal); continue; }
      if (r.status === 401) { const e = new Error('Lichess needs you to log in to use its player database.'); e.auth = true; throw e; }
      if (r.status === 429) throw new Error('Lichess is rate-limiting requests. Wait a few minutes and try again.');
      if (!r.ok) throw new Error(`The Lichess explorer answered ${r.status}.`);
      const d = await r.json();
      const sum = (o) => (o.white || 0) + (o.draws || 0) + (o.black || 0);
      const out = {
        total: sum(d),
        moves: (d.moves || []).map((m) => ({ uci: m.uci, san: m.san, total: sum(m), white: m.white || 0, draws: m.draws || 0, black: m.black || 0 })),
      };
      cache.set(fen, out);
      return out;
    }
  };
}

/** Engine score as a number for the side to move: centipawns, or ±MATE for mates (sooner is more extreme). */
export function scoreCp(s) {
  if (s.mate != null) return s.mate > 0 ? MATE - s.mate : -MATE - s.mate;
  return s.cp;
}

/** Lichess cloud eval: (fen, signal) => [{ uci, cp }] for the side to move, or null if not cached / unavailable. */
export function makeCloudEval({ fetchFn = defaultFetch, multiPv = 3 } = {}) {
  let blockedUntil = 0;
  return async function cloud(fen, signal) {
    if (Date.now() < blockedUntil) return null;
    let r;
    try { r = await fetchFn(`${CLOUD_EVAL}?${new URLSearchParams({ fen, multiPv: String(multiPv) })}`, { signal }); } catch (e) {
      if (e.name === 'AbortError') throw e;
      return null;
    }
    if (r.status === 429) { blockedUntil = Date.now() + 60000; return null; }
    if (!r.ok) return null;
    const d = await r.json();
    const flip = fen.split(' ')[1] === 'b' ? -1 : 1; // cloud scores are from White's side
    return (d.pvs || []).map((p) => ({
      uci: p.moves.split(' ')[0],
      cp: flip * scoreCp(p.mate != null ? { mate: p.mate } : { cp: p.cp }),
      depth: d.depth,
    }));
  };
}

/**
 * Combine cloud eval and a local engine into evaluate(fen, signal) => [{ uci, san, cp, depth, source }], best first.
 * local: ({ fen, multipv, movetime }) => { lines: [{ depth, score, pv }] } (engine.js analyse), or null.
 */
export function makeEvaluator({ cloud, local, movetime = 2000, multipv = 3 }) {
  const cache = new Map();
  return async function evaluate(fen, signal) {
    if (cache.has(fen)) return cache.get(fen);
    const chess = new Chess(fen);
    const legal = chess.moves({ verbose: true });
    const want = Math.min(multipv, legal.length);
    if (!want) return [];
    let list = cloud ? await cloud(fen, signal) : null;
    let source = 'cloud';
    if (!list || list.length < want) {
      if (!local) throw new Error('This position is not in the Lichess cloud, and the engine is not available in this browser.');
      if (signal && signal.aborted) throw abortError();
      const res = await local({ fen, multipv: want, movetime });
      // a search cut short by Stop is shallow: don't use or cache it
      if (signal && signal.aborted) throw abortError();
      list = res.lines.filter((l) => l.pv && l.pv.length).map((l) => ({ uci: l.pv[0], cp: scoreCp(l.score), depth: l.depth }));
      source = 'stockfish';
    }
    const out = [];
    for (const e of list) {
      const m = legal.find((x) => x.from + x.to + (x.promotion || '') === e.uci);
      if (m && !out.some((o) => o.uci === e.uci)) out.push({ ...e, san: m.san, source });
    }
    out.sort((a, b) => b.cp - a.cp);
    cache.set(fen, out);
    return out;
  };
}

const gamesOf = (data, uci) => { const m = data && data.moves.find((x) => x.uci === uci); return m ? m.total : 0; };

/**
 * Choose your move(s) from the engine's list.
 * Moves within `tolerance` centipawns of the best count as equal; they are ordered by
 * masters games, then Lichess games. Moves still tied with the first are all kept (max 3).
 * Returns { moves: [eval + { masters, lichess }], why: 'engine'|'masters'|'lichess'|'tied' }.
 */
export async function pickMine(evals, { tolerance = 0, masters, lichess }) {
  if (!evals.length) return { moves: [], why: 'none' };
  const top = evals[0].cp;
  const eq = evals.filter((e) => top - e.cp <= tolerance).slice(0, 3);
  if (eq.length === 1) return { moves: [{ ...eq[0] }], why: 'engine' };
  const md = await masters();
  let c = eq.map((e) => ({ ...e, masters: gamesOf(md, e.uci) }));
  c.sort((a, b) => b.masters - a.masters);
  if (c[0].masters !== c[1].masters) return { moves: [c[0]], why: 'masters' };
  const ld = await lichess();
  c = c.map((e) => ({ ...e, lichess: gamesOf(ld, e.uci) }));
  c.sort((a, b) => b.masters - a.masters || b.lichess - a.lichess);
  const tied = c.filter((e) => e.masters === c[0].masters && e.lichess === c[0].lichess);
  return tied.length === 1 ? { moves: tied, why: 'lichess' } : { moves: tied, why: 'tied' };
}

/**
 * Build the tree.
 * opts: { fen, color, depth (your moves), threshold (0..1), tolerance (cp), minGames, maxNodes,
 *         evaluate, explore (Lichess players), exploreMasters, signal, onProgress }
 * Your node: { san, uci, fen, mine: true, cp, source, why, masters?, lichess?, children }
 * Opponent node: { san, uci, fen, mine: false, games, share, children }
 * A node where the line stops early has `end` (why).
 */
export async function findLines(opts) {
  const { fen, color, depth, threshold = 0.3, tolerance = 0, minGames = 10, maxNodes = 300,
    evaluate, explore, exploreMasters, signal, onProgress = () => {} } = opts;
  const me = color === 'white' ? 'w' : 'b';
  let positions = 0;
  let capped = false;

  const childOf = (chess, san, extra) => {
    const c = new Chess(chess.fen());
    const mv = c.move(san);
    return { san: mv.san, uci: mv.from + mv.to + (mv.promotion || ''), fen: c.fen(), children: [], ...extra };
  };

  async function expand(node, chess, left) {
    if (signal && signal.aborted) throw abortError();
    if (left === 0) return; // lines end with your last move
    if (chess.isGameOver()) { node.end = 'game over'; return; }
    if (positions >= maxNodes) { capped = true; node.end = 'stopped: position limit'; return; }
    positions++;
    onProgress({ positions });
    if (chess.turn() === me) {
      const fen = chess.fen();
      const evals = await evaluate(fen, signal);
      const { moves, why } = await pickMine(evals, {
        tolerance,
        masters: () => exploreMasters(fen, signal),
        lichess: () => explore(fen, signal),
      });
      if (!moves.length) { node.end = 'no moves'; return; }
      for (const m of moves) {
        const child = childOf(chess, m.san, { mine: true, cp: m.cp, source: m.source, why, masters: m.masters, lichess: m.lichess });
        node.children.push(child);
        chess.move(m.san);
        await expand(child, chess, left - 1);
        chess.undo();
      }
    } else {
      const data = await explore(chess.fen(), signal);
      node.games = data.total;
      if (data.total < minGames) { node.end = data.total ? `only ${data.total} game${data.total === 1 ? '' : 's'} here` : 'no games here'; return; }
      const replies = data.moves.filter((m) => m.total / data.total > threshold).sort((a, b) => b.total - a.total);
      if (!replies.length) { node.end = `no reply played over ${Math.round(threshold * 100)}%`; return; }
      for (const m of replies) {
        const child = childOf(chess, m.san, { mine: false, games: m.total, share: m.total / data.total });
        node.children.push(child);
        chess.move(m.san);
        await expand(child, chess, left);
        chess.undo();
      }
    }
  }

  const chess = new Chess(fen);
  const root = { fen: chess.fen(), children: [] };
  let stopped = false;
  try {
    await expand(root, chess, depth);
  } catch (e) {
    if (e.name !== 'AbortError') throw e;
    stopped = true; // keep what was found so far
  }
  return { root, positions, capped, stopped };
}

/** Number of lines (end positions) in the tree. */
export function countLeaves(node) {
  if (!node.children.length) return 1;
  return node.children.reduce((n, c) => n + countLeaves(c), 0);
}

/** Engine score as text from White's side, e.g. +0.35, -1.20, #3, #-2. cp is for the side that played `fen`'s previous move. */
export function evalText(cp, moverIsWhite) {
  const w = moverIsWhite ? cp : -cp;
  if (Math.abs(w) > MATE - 1000) {
    const n = MATE - Math.abs(w);
    return w > 0 ? `#${n}` : `#-${n}`;
  }
  return (w >= 0 ? '+' : '') + (w / 100).toFixed(2);
}

const WHY = { masters: 'more Masters games', lichess: 'more Lichess games', tied: 'tied' };

/**
 * PGN with variations. prefix: SAN moves played from startFen before the tree's root.
 * startFen: null for the normal start position.
 */
export function treeToPgn(tree, { startFen = null, prefix = [], name = '' } = {}) {
  const base = new Chess(startFen || undefined);
  const parts = base.fen().split(' ');
  const startBlack = parts[1] === 'b';
  const startNo = parseInt(parts[5], 10) || 1;
  const whiteAt = (ply) => (ply + (startBlack ? 1 : 0)) % 2 === 0;
  const label = (ply, force) => {
    const p = ply + (startBlack ? 1 : 0);
    const no = startNo + Math.floor(p / 2);
    return p % 2 === 0 ? `${no}. ` : force ? `${no}... ` : '';
  };
  const comment = (n, ply) => (n.mine
    ? `{${evalText(n.cp, whiteAt(ply))}${WHY[n.why] ? ', ' + WHY[n.why] : ''}}`
    : `{${Math.round(n.share * 100)}% of games}`);

  // emit the alternatives `kids` at `ply`; kids[0] is the main line
  function emit(kids, ply, out) {
    if (!kids.length) return;
    const [main, ...alts] = kids;
    out.push(label(ply, true) + main.san, comment(main, ply));
    for (const a of alts) {
      const sub = [label(ply, true) + a.san, comment(a, ply)];
      emit(a.children, ply + 1, sub);
      out.push(`(${sub.join(' ')})`);
    }
    emit(main.children, ply + 1, out);
  }

  const out = [];
  prefix.forEach((san, i) => out.push(label(i, i === 0) + san));
  emit(tree.children, prefix.length, out);
  const head = [];
  if (name) head.push(`[Event "${name.replace(/["\\]/g, '')}"]`);
  if (startFen) head.push('[SetUp "1"]', `[FEN "${base.fen()}"]`);
  return (head.length ? head.join('\n') + '\n\n' : '') + out.join(' ') + ' *';
}
