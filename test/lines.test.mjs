// Lines Finder tests with a fake engine and explorers: node test/lines.test.mjs
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import {
  makeExplorer, makeCloudEval, makeEvaluator, findLines, pickMine, treeToPgn, countLeaves, evalText, scoreCp,
  LICHESS_EXPLORER, MATE, ratingGroups,
} from '../src/lines.js';
import { parsePgn } from '../src/pgn.js';

let n = 0;
async function t(name, fn) { await fn(); n++; console.log('ok -', name); }

const fenOf = (key) => { const c = new Chess(); for (const s of key ? key.split(' ') : []) c.move(s); return c.fen(); };
const uciOf = (key, san) => { const c = new Chess(fenOf(key)); const m = c.move(san); return m.from + m.to + (m.promotion || ''); };
const keyOf = (fen, table) => Object.keys(table).find((k) => fenOf(k) === fen);

// Engine: moves-key -> [[san, cp for side to move]], best first
const ENGINE = {
  '': [['e4', 30], ['d4', 30], ['Nf3', 25]],
  'e4 e5': [['Nf3', 40], ['Bc4', 20]],
  'e4 c5': [['Nf3', 35], ['Nc3', 35], ['c3', 35]],
};
// Explorer games: moves-key -> [[san, games]]
const LICHESS = {
  '': [['e4', 1000], ['d4', 800]],
  'e4': [['e5', 400], ['c5', 350], ['c6', 150], ['e6', 100]],
  'e4 c5': [['Nf3', 300], ['Nc3', 300], ['c3', 300]],
  'e4 e5 Nf3': [['Nc6', 900], ['Nf6', 100]],
};
const MASTERS = {
  '': [['e4', 500], ['d4', 500]],
  'e4 c5': [['Nf3', 900], ['Nc3', 100], ['c3', 100]],
};
const explorerFrom = (table, log) => async (fen) => {
  const key = keyOf(fen, table);
  log && log.push(key === undefined ? '?' : key);
  const moves = key === undefined ? [] : table[key].map(([san, total]) => ({ san, uci: uciOf(key, san), total, white: 0, draws: 0, black: 0 }));
  return { total: moves.reduce((a, m) => a + m.total, 0), moves };
};
const evaluate = async (fen) => {
  const key = keyOf(fen, ENGINE);
  if (key === undefined) return new Chess(fen).moves({ verbose: true }).slice(0, 1).map((m) => ({ uci: m.lan, san: m.san, cp: 0, source: 'stockfish' }));
  return ENGINE[key].map(([san, cp]) => ({ uci: uciOf(key, san), san, cp, source: 'cloud' }));
};
// an engine that plays fixed moves in some positions
const fixed = (table, cp = 0) => async (fen) => {
  const key = keyOf(fen, table);
  if (key === undefined) return evaluate(fen);
  return [{ uci: uciOf(key, table[key]), san: table[key], cp }];
};

await t('pickMine: engine best, then masters, then lichess, then keep ties (max 3)', async () => {
  const ev = (key) => evaluate(fenOf(key));
  const ex = { masters: () => explorerFrom(MASTERS)(fenOf('')), lichess: () => explorerFrom(LICHESS)(fenOf('')) };
  // e4 = d4 in engine and masters (500 each); lichess 1000 vs 800 -> e4
  let r = await pickMine(await ev(''), { ...ex });
  assert.deepEqual([r.moves.map((m) => m.san), r.why], [['e4'], 'lichess']);
  // with tolerance 5 Nf3 (25) is equal too; it has 0 masters games, so still e4
  r = await pickMine(await ev(''), { ...ex, tolerance: 5 });
  assert.deepEqual(r.moves.map((m) => m.san), ['e4']);
  // a clear engine best needs no lookups
  let looked = false;
  r = await pickMine(await ev('e4 e5'), { masters: () => { looked = true; }, lichess: () => { looked = true; } });
  assert.deepEqual([r.moves.map((m) => m.san), r.why, looked], [['Nf3'], 'engine', false]);
  // a masters difference decides without asking Lichess
  r = await pickMine(await ev('e4 c5'), { masters: () => explorerFrom(MASTERS)(fenOf('e4 c5')), lichess: () => { throw new Error('not needed'); } });
  assert.deepEqual([r.moves.map((m) => m.san), r.why, r.moves[0].masters], [['Nf3'], 'masters', 900]);
  // everything tied: all three kept
  const none = async () => ({ total: 0, moves: [] });
  r = await pickMine(await ev('e4 c5'), { masters: none, lichess: none });
  assert.deepEqual([r.moves.map((m) => m.san).sort(), r.why], [['Nc3', 'Nf3', 'c3'], 'tied']);
});

await t('findLines as white: replies over 30%, lines end on your move', async () => {
  const log = [];
  const res = await findLines({ fen: fenOf(''), color: 'white', depth: 2, evaluate, explore: explorerFrom(LICHESS, log), exploreMasters: explorerFrom(MASTERS) });
  const r = res.root;
  assert.deepEqual(r.children.map((c) => c.san), ['e4']);
  const e4 = r.children[0];
  assert.equal(e4.why, 'lichess');
  assert.deepEqual(e4.children.map((c) => c.san), ['e5', 'c5']); // c6 15%, e6 10% not followed
  assert.deepEqual(e4.children[0].children.map((c) => c.san), ['Nf3']);
  assert.deepEqual(e4.children[1].children.map((c) => c.san), ['Nf3']); // masters decided
  assert.equal(e4.children[0].children[0].children.length, 0);
  assert.equal(countLeaves(r), 2);
  assert.ok(!log.includes('e4 e5 Nf3'), 'no lookups past the last move');
});

await t('findLines: ties branch, positions without games end a line', async () => {
  const none = async () => ({ total: 0, moves: [] });
  const res = await findLines({ fen: fenOf('e4 c5'), color: 'white', depth: 2, evaluate, explore: explorerFrom(LICHESS), exploreMasters: none });
  // Masters has nothing, Lichess ties 300/300/300: three branches
  assert.equal(res.root.children.length, 3);
  assert.ok(res.root.children.every((c) => c.why === 'tied'));
  const res2 = await findLines({ fen: fenOf('e4'), color: 'black', depth: 3, evaluate: fixed({ 'e4': 'c5' }, 10), explore: explorerFrom(LICHESS), exploreMasters: explorerFrom(MASTERS) });
  const c5 = res2.root.children[0];
  assert.equal(c5.san, 'c5');
  assert.deepEqual(c5.children.map((c) => c.san), ['Nf3', 'Nc3', 'c3']); // 33% each
  assert.match(c5.children[0].children[0].end, /no games here/);
});

await t('threshold, position limit', async () => {
  const res = await findLines({ fen: fenOf(''), color: 'white', depth: 3, threshold: 0.5, evaluate, explore: explorerFrom(LICHESS), exploreMasters: explorerFrom(MASTERS) });
  assert.match(res.root.children[0].end, /no reply played over 50%/);
  const res2 = await findLines({ fen: fenOf(''), color: 'white', depth: 5, maxNodes: 2, evaluate, explore: explorerFrom(LICHESS), exploreMasters: explorerFrom(MASTERS) });
  assert.equal(res2.capped, true);
  assert.equal(res2.positions, 2);
});

await t('treeToPgn gives a PGN the trainer reads as the same lines', async () => {
  const res = await findLines({ fen: fenOf('e4'), color: 'black', depth: 2,
    evaluate: fixed({ 'e4': 'c5', 'e4 c5 Nc3': 'Nc6', 'e4 c5 Nf3': 'd6', 'e4 c5 c3': 'Nf6' }, -25),
    explore: explorerFrom(LICHESS), exploreMasters: explorerFrom(MASTERS) });
  const pgn = treeToPgn(res.root, { prefix: ['e4'] });
  assert.match(pgn, /^1\. e4 1\.\.\. c5 \{\+0\.25\} 2\. Nf3 \{33% of games\} \(2\. Nc3 \{33% of games\} 2\.\.\. Nc6 \{\+0\.25\}\)/);
  const { lines, errors } = parsePgn(pgn, 'black');
  assert.deepEqual(errors, []);
  assert.deepEqual(lines.map((l) => l.moves.map((m) => m.san).join(' ')), ['e4 c5 Nf3 d6', 'e4 c5 Nc3 Nc6', 'e4 c5 c3 Nf6']);
  const pgn2 = treeToPgn(res.root, { startFen: fenOf('e4'), name: 'Test "x"' });
  assert.match(pgn2, /\[Event "Test x"\]\n\[SetUp "1"\]\n\[FEN "rnbqkbnr\/pppppppp\/8\/8\/4P3\/8\/PPPP1PPP\/RNBQKBNR b KQkq - 0 1"\]\n\n1\.\.\. c5/);
  assert.deepEqual(parsePgn(pgn2, 'black').errors, []);
});

await t('scores: mates, eval text', () => {
  assert.equal(scoreCp({ cp: 35 }), 35);
  assert.ok(scoreCp({ mate: 1 }) > scoreCp({ mate: 5 }));
  assert.ok(scoreCp({ mate: -1 }) < scoreCp({ mate: -5 }));
  assert.equal(evalText(35, true), '+0.35');
  assert.equal(evalText(35, false), '-0.35');
  assert.equal(evalText(MATE - 3, true), '#3');
  assert.equal(evalText(MATE - 3, false), '#-3');
});

await t('cloud eval: White-side scores flipped for Black, misses fall back to the local engine', async () => {
  const fen = fenOf('g4 d5');
  const fenB = fenOf('g4');
  const fetchFn = async (url) => {
    const f = new URL(url).searchParams.get('fen');
    if (f === fen) return { status: 200, ok: true, json: async () => ({ depth: 48, pvs: [{ moves: 'f1g2 c8g4', cp: -94 }, { moves: 'c2c4 c8g4', cp: -100 }] }) };
    if (f === fenB) return { status: 200, ok: true, json: async () => ({ depth: 40, pvs: [{ moves: 'd7d5 f1g2', cp: -80 }] }) };
    return { status: 404, ok: false };
  };
  const cloud = makeCloudEval({ fetchFn });
  assert.deepEqual((await cloud(fen)).map((p) => [p.uci, p.cp]), [['f1g2', -94], ['c2c4', -100]]);
  assert.deepEqual((await cloud(fenB)).map((p) => [p.uci, p.cp]), [['d7d5', 80]]);
  assert.equal(await cloud(fenOf('e4')), null);
  let localCalls = 0;
  const local = async ({ fen: f, multipv }) => { localCalls++; return { lines: [{ depth: 20, score: { cp: 12 }, pv: [new Chess(f).moves({ verbose: true })[0].lan] }].slice(0, multipv) }; };
  const evalr = makeEvaluator({ cloud, local, multipv: 2 });
  const a = await evalr(fen);
  assert.deepEqual([a[0].san, a[0].source, localCalls], ['Bg2', 'cloud', 0]);
  const b = await evalr(fenB); // cloud has 1 line, 2 wanted
  assert.deepEqual([b[0].source, localCalls], ['stockfish', 1]);
  await evalr(fenB);
  assert.equal(localCalls, 1, 'cached');
  // Stop during a local search: the cut-short result is neither returned nor cached
  const ac = new AbortController();
  const slow = async (o) => { ac.abort(); return local(o); };
  const evalStop = makeEvaluator({ cloud, local: slow, multipv: 2 });
  await assert.rejects(evalStop(fenB, ac.signal), { name: 'AbortError' });
  const again = await evalStop(fenB, new AbortController().signal);
  assert.equal(again[0].source, 'stockfish');
  assert.equal(localCalls, 3, 'searched again after the stopped search');
});

await t('explorer: query, token, cache, 401', async () => {
  const calls = [];
  const fetchFn = async (url, init) => {
    calls.push({ url, init });
    if (init.headers.Authorization !== 'Bearer tok') return { status: 401, ok: false };
    return { status: 200, ok: true, json: async () => ({ white: 5, draws: 3, black: 2, moves: [{ uci: 'e2e4', san: 'e4', white: 5, draws: 3, black: 2 }] }) };
  };
  const ex = makeExplorer({ db: 'lichess', token: 'tok', fetchFn });
  const fen = fenOf('');
  const d = await ex(fen);
  await ex(fen);
  assert.equal(calls.length, 1);
  assert.equal(d.total, 10);
  const u = new URL(calls[0].url);
  assert.equal(u.origin + u.pathname, LICHESS_EXPLORER);
  assert.equal(u.searchParams.get('speeds'), 'rapid,classical');
  assert.equal(u.searchParams.get('ratings'), '2000,2200,2500');
  const ranged = makeExplorer({ db: 'lichess', token: 'tok', ratings: ratingGroups(1600, 2200), fetchFn });
  await ranged(fen);
  assert.equal(new URL(calls[calls.length - 1].url).searchParams.get('ratings'), '1600,1800,2000');
  await assert.rejects(makeExplorer({ db: 'lichess', fetchFn })(fen), (e) => e.auth === true);
  const m = makeExplorer({ db: 'masters', fetchFn: async (url, init) => { calls.push({ url, init }); return { status: 200, ok: true, json: async () => ({ white: 1, draws: 0, black: 0, moves: [] }) }; } });
  await m(fen);
  assert.match(calls[calls.length - 1].url, /^https:\/\/explorer\.lichess\.ovh\/masters\?/);
  assert.equal(calls[calls.length - 1].init.headers.Authorization, undefined);
});

await t('rating groups from a range', () => {
  assert.deepEqual(ratingGroups(2000), [2000, 2200, 2500]);
  assert.deepEqual(ratingGroups(0, 1200), [0, 1000]);
  assert.deepEqual(ratingGroups(1800, 2500), [1800, 2000, 2200]);
  assert.deepEqual(ratingGroups(2500, Infinity), [2500]);
  assert.deepEqual(ratingGroups(2200, 2000), []);
});

console.log(`\n${n} tests passed`);
