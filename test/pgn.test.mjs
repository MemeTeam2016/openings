// Parser tests: node test/pgn.test.mjs  (or npm test)
import assert from 'node:assert/strict';
import { parsePgn, formatMoves } from '../src/pgn.js';
import { EXAMPLE_WHITE, EXAMPLE_BLACK } from '../src/examples.js';
import { formatExport, parseExport } from '../src/exportFormat.js';
import { checkGame } from '../src/gameCheck.js';
import { boardOf, similarity, makeMatcher, replay, findMatch, movetext, lichessAnalysisUrl } from '../src/search.js';
import { Chess } from 'chess.js';

const sans = (l) => l.moves.map((m) => m.san).join(' ');
let n = 0;
function t(name, fn) { fn(); n++; console.log('ok -', name); }

t('examples parse without errors', () => {
  const w = parsePgn(EXAMPLE_WHITE, 'white');
  const b = parsePgn(EXAMPLE_BLACK, 'black');
  assert.deepEqual(w.errors, []);
  assert.deepEqual(b.errors, []);
  assert.equal(w.lines.length, 5); // Ruy 2 + QG 3
  assert.equal(b.lines.length, 6); // Najdorf 3 + Caro 3
});

t('variations, comments, NAGs, move numbers', () => {
  const pgn = `[Event "Test"]
1. e4 {best by test} e5!? 2. Nf3 $1 Nc6 (2... d6 3. d4 (3. Bc4 Be7) exd4) 3... ; eol comment
3. Bb5 a6 1-0`;
  const { lines, errors } = parsePgn(pgn, 'white');
  assert.deepEqual(errors, []);
  assert.deepEqual(lines.map(sans), [
    'e4 e5 Nf3 Nc6 Bb5 a6',
    'e4 e5 Nf3 d6 d4 exd4',
    'e4 e5 Nf3 d6 Bc4 Be7',
  ]);
  assert.equal(lines[0].label, 'Test · line 1/3');
});

t('multiple games, no headers, castling with zeros, checks', () => {
  const pgn = `1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. 0-0 Nf6 5. d3 O-O *
1. d4 d5 *
1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7# 1-0`;
  const { lines, errors } = parsePgn(pgn, 'white');
  assert.deepEqual(errors, []);
  assert.equal(lines.length, 3);
  assert.equal(lines[0].moves[6].san, 'O-O');
  assert.equal(lines[2].moves.at(-1).san, 'Qxf7#');
});

t('illegal move reported, other lines kept', () => {
  const { lines, errors } = parsePgn('1. e4 e5 2. Ke3 *\n\n1. d4 *', 'black');
  assert.equal(lines.length, 1);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /Ke3/);
});

t('duplicate lines removed', () => {
  const { lines } = parsePgn('1. e4 e5 *\n1. e4 e5 *', 'white');
  assert.equal(lines.length, 1);
});

t('FEN start position', () => {
  const pgn = `[FEN "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2"]
[SetUp "1"]
2. Nf3 Nc6 *`;
  const { lines, errors } = parsePgn(pgn, 'white');
  assert.deepEqual(errors, []);
  assert.equal(sans(lines[0]), 'Nf3 Nc6');
  assert.equal(formatMoves(lines[0].moves, lines[0].startFen), '2. Nf3 Nc6');
});

t('formatMoves', () => {
  assert.equal(formatMoves(['e4', 'e5', 'Nf3']), '1. e4 e5 2. Nf3');
});

t('export/import round trip', () => {
  const entries = [
    { name: 'Ruy Lopez', color: 'white', enabled: true, pgn: '[Event "x"]\n\n1. e4 e5 {c} (1... c5) 2. Nf3 *' },
    { name: '  Caro ', color: 'black', enabled: false, pgn: '1. e4 c6\n\n2. d4 d5 *' },
    { name: '', color: 'white', enabled: true, pgn: '' },
  ];
  const { text, filename } = formatExport(entries, new Date(2026, 10, 17));
  assert.equal(filename, 'opening-trainer-2026-11-17.txt');
  assert.ok(text.includes('\r\n'));
  const back = parseExport(text);
  assert.deepEqual(back, [
    { name: 'Ruy Lopez', color: 'white', enabled: true, pgn: entries[0].pgn },
    { name: 'Caro', color: 'black', enabled: false, pgn: entries[1].pgn },
    { name: 'Untitled', color: 'white', enabled: true, pgn: '' },
  ]);
});

t('import tolerates missing meta and junk before first header', () => {
  const back = parseExport('hello\n=== A ===\n1. d4 *\n=== B ===\nside: black\n1. e4 *');
  assert.deepEqual(back, [
    { name: 'A', color: 'white', enabled: true, pgn: '1. d4 *' },
    { name: 'B', color: 'black', enabled: true, pgn: '1. e4 *' },
  ]);
  assert.deepEqual(parseExport('just some text'), []);
});

t('game check: deviations, prep end, full match', () => {
  const rep = parsePgn('1. e4 e5 2. Nf3 Nc6 3. Bb5 (3. Bc4 Bc5) a6 4. Ba4 Nf6 *', 'white').lines;
  const g = (pgn) => parsePgn(pgn, 'white').lines[0];
  // opponent leaves prep
  let r = checkGame(g('1. e4 e5 2. Nf3 d6 3. d4 *'), 'white', rep);
  assert.equal(r.status, 'opponent'); assert.equal(r.matched, 3);
  assert.deepEqual(r.expected.map((m) => m.san), ['Nc6']); assert.equal(r.played.san, 'd6');
  // user leaves prep
  r = checkGame(g('1. e4 e5 2. Nf3 Nc6 3. d4 exd4 *'), 'white', rep);
  assert.equal(r.status, 'you'); assert.equal(r.matched, 4);
  assert.deepEqual(r.expected.map((m) => m.san).sort(), ['Bb5', 'Bc4']);
  // prep runs out (variation 3. Bc4 Bc5 ends)
  r = checkGame(g('1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. c3 Nf6 *'), 'white', rep);
  assert.equal(r.status, 'prepEnded'); assert.equal(r.matched, 6);
  // game ends inside prep
  r = checkGame(g('1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 *'), 'white', rep);
  assert.equal(r.status, 'complete'); assert.equal(r.matched, 6);
  // first move differs: user (white) deviates at ply 0
  r = checkGame(g('1. d4 d5 *'), 'white', rep);
  assert.equal(r.status, 'you'); assert.equal(r.matched, 0);
  // no repertoire at all
  r = checkGame(g('1. d4 d5 *'), 'black', []);
  assert.equal(r.status, 'noPrep');
  // chess.com style clock comments, user is Black
  const blackRep = parsePgn('1. e4 c6 2. d4 d5 3. e5 Bf5 *', 'black').lines;
  r = checkGame(g('[White "a"]\n1. e4 {[%clk 0:09:58]} 1... c6 {[%clk 0:09:59]} 2. d4 d5 3. Nc3 dxe4 1-0'), 'black', blackRep);
  assert.equal(r.status, 'opponent'); assert.equal(r.matched, 4); assert.equal(r.userPly, false);
});

t('game check: transpositions, FEN starts, partial games', () => {
  const W = parsePgn('1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 *', 'white').lines;
  const g = (pgn) => parsePgn(pgn, 'white', { partial: true }).lines[0];
  // a move-order transposition into another line stays in prep
  const both = parsePgn('1. e4 e5 2. Nf3 Nc6 3. Bb5 *\n\n1. Nf3 Nc6 2. e4 e5 3. Bc4 *', 'white').lines;
  let r = checkGame(g('1. Nf3 Nc6 2. e4 e5 3. Bb5 a6'), 'white', both);
  assert.equal(r.status, 'prepEnded'); assert.equal(r.matched, 5);
  // leaving and coming back is reported as a rejoin
  r = checkGame(g('1. Nf3 Nc6 2. e4 e5 3. Bb5'), 'white', W);
  assert.equal(r.status, 'you'); assert.equal(r.matched, 0); assert.equal(r.rejoin, 4);
  // a FEN start inside the prep
  const B = parsePgn('1. e4 c6 2. d4 d5 *', 'black').lines;
  r = checkGame(g('[FEN "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1"]\n1... c6 2. d4 d5'), 'black', B);
  assert.equal(r.status, 'complete'); assert.equal(r.matched, 3);
  // a FEN start that is the last position of the prep
  r = checkGame(g('[FEN "r1bqkbnr/1ppp1ppp/p1n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 0 4"]\n4. Ba4'), 'white', W);
  assert.equal(r.status, 'prepEnded'); assert.equal(r.matched, 0);
  // partial: legal moves before an illegal one are kept and marked
  const p = parsePgn('1. e4 e5 2. Nf3 Nc6 3. Bb6 a6', 'white', { partial: true });
  assert.equal(p.lines[0].moves.length, 4); assert.equal(p.lines[0].truncated, true); assert.equal(p.errors.length, 1);
  assert.equal(parsePgn('1. e4 e5 2. Nf3 Nc6 3. Bb6 a6', 'white').lines.length, 0);
  // promotions must match the piece
  const P = parsePgn('[FEN "8/P7/8/8/8/8/8/k6K w - - 0 1"]\n1. a8=Q Kb2 *', 'white').lines;
  r = checkGame(g('[FEN "8/P7/8/8/8/8/8/k6K w - - 0 1"]\n1. a8=N Kb2'), 'white', P);
  assert.equal(r.status, 'you'); assert.equal(r.expected[0].san, 'a8=Q+');
});

t('game check: line path follows transpositions between lines', () => {
  const R = parsePgn('1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 *\n\n1. Nf3 Nc6 2. e4 e5 3. Bc4 Bc5 4. c3 *', 'white').lines;
  R.forEach((l, i) => { l.label = 'L' + (i + 1); });
  const g = (pgn) => parsePgn(pgn, 'white').lines[0];
  const p = (r) => r.path.map((s) => `${s.label}:${s.from}-${s.to}:${s.kind}`).join(' ');
  // one line all the way
  let r = checkGame(g('1. e4 e5 2. Nf3 Nc6 3. Bb5 a6'), 'white', R);
  assert.equal(p(r), 'L1:0-6:start');
  // starts in line 1, transposes into line 2 (reached by another move order)
  r = checkGame(g('1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. c3'), 'white', R);
  assert.equal(r.status, 'complete'); assert.equal(p(r), 'L1:0-4:start L2:4-7:transpose');
  // and the other way round
  r = checkGame(g('1. Nf3 Nc6 2. e4 e5 3. Bb5 a6 4. Ba4 Nf6'), 'white', R);
  assert.equal(r.status, 'prepEnded'); assert.equal(p(r), 'L2:0-4:start L1:4-7:transpose');
  // a move no line plays from here that still lands in another line's position
  const J = parsePgn('1. e4 e5 2. Nf3 *\n\n[FEN "r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3"]\n3. Bb5 a6 *', 'white').lines;
  J.forEach((l, i) => { l.label = 'J' + (i + 1); });
  r = checkGame(g('1. e4 e5 2. Nf3 Nc6 3. Bb5 a6'), 'white', J);
  assert.equal(p(r), 'J1:0-3:start J2:3-6:transpose'); assert.equal(r.path[1].byMove, true);
  // nothing in prep: no path
  assert.deepEqual(checkGame(g('1. d4 d5'), 'black', []).path, []);
});

t('search: exact, similar and pawn-structure matching', () => {
  const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  assert.equal(boardOf(START).length, 64);
  assert.equal(similarity(boardOf(START), boardOf(START)), 1);
  const game = { sans: 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6'.split(' ') };
  const rep = replay(game);
  assert.equal(rep.boards.length, 9);
  const after = (sans) => { const c = new Chess(); sans.forEach((x) => c.move(x)); return c.fen(); };
  // exact: Nf3 / Nc6 order transposed still finds the position
  let fen = after(['Nf3', 'Nc6', 'e4', 'e5']);
  assert.deepEqual(findMatch(rep, makeMatcher('exact', fen)), { ply: 4, score: 1 });
  // exact needs the same side to move
  assert.equal(findMatch(rep, makeMatcher('exact', fen.replace(' w ', ' b '))), null);
  // similar: one knight on a different square is 31/32
  fen = after(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4']);
  assert.equal(findMatch(rep, makeMatcher('exact', fen)), null);
  const s = findMatch(rep, makeMatcher('similar', fen, 0.9), true);
  assert.equal(s.ply, 4); assert.equal(s.score, 31 / 32); // bishop still on f1: the earliest of the equal scores
  assert.equal(findMatch(rep, makeMatcher('similar', fen, 1), true), null);
  // pawns: any position with pawns on e4/e5 and the rest at home
  fen = after(['e4', 'e5', 'Bc4', 'Bc5', 'Qh5']);
  assert.equal(findMatch(rep, makeMatcher('pawns', fen)).ply, 2);
  // partial: just these pieces on these squares, any side to move
  assert.equal(findMatch(rep, makeMatcher('partial', '8/8/8/4p3/B7/8/8/8 b - - 0 1')).ply, 7);
  assert.equal(findMatch(rep, makeMatcher('partial', '8/8/8/8/8/8/8/R7 w - - 0 1')).ply, 0);
  assert.equal(findMatch(rep, makeMatcher('partial', '8/8/8/8/8/8/8/N7 w - - 0 1')), null);
  // lichess link
  assert.equal(movetext(['e4', 'e5', 'Nf3']), '1. e4 e5 2. Nf3');
  assert.equal(movetext(['c6', 'd4'], 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1'), '1... c6 2. d4');
  assert.equal(lichessAnalysisUrl(['e4', 'e5'], undefined, 2), 'https://lichess.org/analysis/pgn/1.%20e4%20e5#2');
  assert.equal(lichessAnalysisUrl(['e4', 'e5'], undefined, 2, undefined, 'black'), 'https://lichess.org/analysis/pgn/1.%20e4%20e5?color=black#2');
  assert.equal(lichessAnalysisUrl(['c6'], 'k7/8/8/8/8/8/8/K7 b - - 0 1', 1, 'k7/8/8/8/8/8/8/K7 w - - 1 2'), 'https://lichess.org/analysis/standard/k7/8/8/8/8/8/8/K7_w_-_-_1_2');
});

console.log(`\n${n} tests passed`);
