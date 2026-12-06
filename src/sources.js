// Online game sources, fetched straight from the browser (no database download).
//   - Lichess masters explorer: exact positions only, top games per query.
//   - A player's games on Lichess or chess.com, streamed from their public APIs.
// Every game is turned into the same shape:
//   { id, source, white, black, whiteElo, blackElo, result, date, event, url, startFen, sans }
import { parsePgn } from './pgn.js';

const EXPLORER = 'https://explorer.lichess.ovh/masters';

const resultOf = (winner) => (winner === 'white' ? '1-0' : winner === 'black' ? '0-1' : '½-½');

/** Masters explorer for one position. opts: { since, until } years. */
export async function mastersQuery(fen, opts = {}, signal) {
  const q = new URLSearchParams({ fen, moves: '0', topGames: '15' });
  if (opts.since) q.set('since', opts.since);
  if (opts.until) q.set('until', opts.until);
  const r = await fetch(`${EXPLORER}?${q}`, { signal });
  if (r.status === 429) throw new Error('Lichess is rate-limiting requests. Wait a minute and try again.');
  if (!r.ok) throw new Error(`The Lichess explorer answered ${r.status}.`);
  const d = await r.json();
  return {
    total: d.white + d.draws + d.black,
    white: d.white, draws: d.draws, black: d.black,
    games: (d.topGames || []).map((g) => ({
      id: g.id,
      source: 'masters',
      white: g.white.name, black: g.black.name,
      whiteElo: g.white.rating, blackElo: g.black.rating,
      result: resultOf(g.winner),
      date: g.month || String(g.year || ''),
      year: g.year,
      url: null,
      startFen: undefined,
      sans: null, // loaded on demand with mastersGame()
    })),
  };
}

/** Full PGN of a masters game, parsed into sans + headers. */
export async function mastersGame(g, signal) {
  const r = await fetch(`${EXPLORER}/pgn/${encodeURIComponent(g.id)}`, { signal });
  if (!r.ok) throw new Error(`Could not load that game (${r.status}).`);
  const pgn = await r.text();
  const tag = (k) => (pgn.match(new RegExp(`\\[${k} "([^"]*)"\\]`)) || [])[1];
  const line = parsePgn(pgn, 'white', { partial: true }).lines[0];
  return {
    ...g,
    event: tag('Event'),
    date: (tag('Date') || g.date || '').replace(/\./g, '-').replace(/-\?\?/g, ''),
    startFen: line ? line.startFen : undefined,
    sans: line ? line.moves.map((m) => m.san) : [],
    pgn,
  };
}

/** Stream a Lichess user's games (newest first). onGame(game) for each. */
export async function lichessGames(user, max, onGame, signal) {
  const q = new URLSearchParams({ max: String(max), moves: 'true', tags: 'true', clocks: 'false', evals: 'false', opening: 'false' });
  const r = await fetch(`https://lichess.org/api/games/user/${encodeURIComponent(user)}?${q}`, {
    headers: { Accept: 'application/x-ndjson' }, signal,
  });
  if (r.status === 404) throw new Error(`No Lichess player called "${user}".`);
  if (r.status === 429) throw new Error('Lichess is rate-limiting requests. Wait a minute and try again.');
  if (!r.ok) throw new Error(`Lichess answered ${r.status}.`);
  const reader = r.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  const handle = (line) => {
    if (!line.trim()) return;
    let g;
    try { g = JSON.parse(line); } catch (e) { return; }
    if (g.variant !== 'standard' && g.variant !== 'fromPosition') return;
    if (!g.moves) return;
    const p = g.players || {};
    const name = (s) => (p[s] && (p[s].user ? p[s].user.name : p[s].aiLevel ? `Stockfish level ${p[s].aiLevel}` : 'Anonymous')) || '?';
    onGame({
      id: g.id,
      source: 'lichess',
      white: name('white'), black: name('black'),
      whiteElo: p.white && p.white.rating, blackElo: p.black && p.black.rating,
      result: g.status === 'started' ? '*' : resultOf(g.winner),
      date: new Date(g.createdAt).toISOString().slice(0, 10),
      event: [g.rated ? 'Rated' : 'Casual', g.speed].filter(Boolean).join(' '),
      url: `https://lichess.org/${g.id}`,
      startFen: g.initialFen && g.variant === 'fromPosition' ? g.initialFen : undefined,
      sans: g.moves.split(' '),
    });
  };
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let k;
    while ((k = buf.indexOf('\n')) >= 0) { handle(buf.slice(0, k)); buf = buf.slice(k + 1); }
  }
  handle(buf);
}

/** A chess.com player's games, newest month first, until `max` games. */
export async function chessComGames(user, max, onGame, signal) {
  const base = `https://api.chess.com/pub/player/${encodeURIComponent(user.toLowerCase())}/games`;
  const r = await fetch(`${base}/archives`, { signal });
  if (r.status === 404) throw new Error(`No chess.com player called "${user}".`);
  if (r.status === 429) throw new Error('chess.com is rate-limiting requests. Wait a minute and try again.');
  if (!r.ok) throw new Error(`chess.com answered ${r.status}.`);
  const months = ((await r.json()).archives || []).slice().reverse();
  let n = 0;
  for (const m of months) {
    const mr = await fetch(m, { signal });
    if (!mr.ok) continue;
    const games = ((await mr.json()).games || []).slice().reverse(); // newest first
    for (const g of games) {
      if (n >= max) return;
      if (g.rules !== 'chess' || !g.pgn) continue;
      const line = parsePgn(g.pgn, 'white', { partial: true }).lines[0];
      if (!line) continue;
      const tag = (k) => (g.pgn.match(new RegExp(`\\[${k} "([^"]*)"\\]`)) || [])[1];
      const res = tag('Result');
      onGame({
        id: g.uuid || g.url,
        source: 'chesscom',
        white: g.white.username, black: g.black.username,
        whiteElo: g.white.rating, blackElo: g.black.rating,
        result: res === '1/2-1/2' ? '½-½' : res || '*',
        date: g.end_time ? new Date(g.end_time * 1000).toISOString().slice(0, 10) : '',
        event: [g.rated ? 'Rated' : 'Casual', g.time_class].filter(Boolean).join(' '),
        url: g.url,
        startFen: line.startFen,
        sans: line.moves.map((x) => x.san),
      });
      n++;
    }
  }
}
