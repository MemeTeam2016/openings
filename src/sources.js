// The Lichess masters explorer, fetched straight from the browser (exact positions only,
// top games per query). Every game is turned into this shape:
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
