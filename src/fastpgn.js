// Fast PGN -> packed moves, for loading a user's own database.
// Much faster than replaying with chess.js: a SAN move is resolved by looking only at the
// pieces that could make it, and the full legality check (pins) runs only when two pieces
// could. Output uses the same move encoding as tools/pack_db.mjs:
//   from | to << 6 | promo << 12, squares 0 = a8 .. 63 = h1, promo 0 none 1 q 2 r 3 b 4 n.

const P = 80; const N = 78; const B = 66; const R = 82; const Q = 81; const K = 75; // 'P','N',...
const lower = (c) => c + 32;
const PROMO_CODE = { Q: 1, R: 2, B: 3, N: 4, q: 1, r: 2, b: 3, n: 4 };
const START = 'rnbqkbnrpppppppp' + '\0'.repeat(32) + 'PPPPPPPPRNBQKBNR';

const KN = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]];
const KG = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
const ORTHO = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const DIAG = [[1, 1], [1, -1], [-1, 1], [-1, -1]];

export class FastBoard {
  constructor() {
    this.b = new Uint8Array(64);
    this.reset();
  }

  reset() {
    for (let i = 0; i < 64; i++) this.b[i] = START.charCodeAt(i);
    this.white = true;
    this.ep = -1;
    this.castle = 15; // 1 K, 2 Q, 4 k, 8 q
  }

  // own piece code for a role letter ('N' -> 78 for White, 110 for Black)
  code(role) { return this.white ? role : lower(role); }

  attacked(sq, byWhite) {
    const b = this.b;
    const f = sq & 7; const r = sq >> 3;
    const own = (c) => (byWhite ? c : lower(c));
    for (const [df, dr] of KN) {
      const ff = f + df; const rr = r + dr;
      if (ff >= 0 && ff < 8 && rr >= 0 && rr < 8 && b[rr * 8 + ff] === own(N)) return true;
    }
    for (const [df, dr] of KG) {
      const ff = f + df; const rr = r + dr;
      if (ff >= 0 && ff < 8 && rr >= 0 && rr < 8 && b[rr * 8 + ff] === own(K)) return true;
    }
    // pawns: a white pawn attacks upwards (towards rank index - 1)
    const pr = byWhite ? r + 1 : r - 1;
    if (pr >= 0 && pr < 8) {
      if (f > 0 && b[pr * 8 + f - 1] === own(P)) return true;
      if (f < 7 && b[pr * 8 + f + 1] === own(P)) return true;
    }
    for (const [dirs, a, c] of [[ORTHO, own(R), own(Q)], [DIAG, own(B), own(Q)]]) {
      for (const [df, dr] of dirs) {
        let ff = f + df; let rr = r + dr;
        while (ff >= 0 && ff < 8 && rr >= 0 && rr < 8) {
          const x = b[rr * 8 + ff];
          if (x) { if (x === a || x === c) return true; break; }
          ff += df; rr += dr;
        }
      }
    }
    return false;
  }

  // Would moving from -> to (plain move, no ep/castle) leave our own king in check?
  leavesCheck(from, to) {
    const b = this.b;
    const moved = b[from]; const cap = b[to];
    b[to] = moved; b[from] = 0;
    const k = b.indexOf(this.code(K));
    const bad = k >= 0 && this.attacked(k, !this.white);
    b[from] = moved; b[to] = cap;
    return bad;
  }

  canReach(role, from, to) {
    const df = (to & 7) - (from & 7); const dr = (to >> 3) - (from >> 3);
    if (role === N) return (Math.abs(df) === 1 && Math.abs(dr) === 2) || (Math.abs(df) === 2 && Math.abs(dr) === 1);
    if (role === K) return Math.max(Math.abs(df), Math.abs(dr)) === 1;
    const straight = df === 0 || dr === 0;
    const diag = Math.abs(df) === Math.abs(dr);
    if (role === R ? !straight : role === B ? !diag : !(straight || diag)) return false;
    const sf = Math.sign(df); const sr = Math.sign(dr);
    let s = from + sr * 8 + sf;
    while (s !== to) { if (this.b[s]) return false; s += sr * 8 + sf; }
    return true;
  }

  /** Play one SAN move. Returns the encoded move, or -1 if it can't be played. */
  san(tok) {
    const b = this.b;
    const s = tok.replace(/[+#!?]+$/, '');
    // castling
    if (s === 'O-O' || s === 'O-O-O' || s === '0-0' || s === '0-0-0') {
      const long = s.length > 3;
      const row = this.white ? 56 : 0;
      if (b[row + 4] !== this.code(K)) return -1;
      const rookFrom = row + (long ? 0 : 7);
      if (b[rookFrom] !== this.code(R)) return -1;
      const to = row + (long ? 2 : 6);
      b[row + 4] = 0; b[rookFrom] = 0;
      b[to] = this.code(K); b[row + (long ? 3 : 5)] = this.code(R);
      this.castle &= this.white ? ~3 : ~12;
      this.ep = -1;
      this.white = !this.white;
      return (row + 4) | (to << 6);
    }
    let m = /^([a-h])(?:x([a-h]))?([1-8])(?:=?([NBRQnbrq]))?$/.exec(s);
    if (m) return this.pawn(m);
    m = /^([NBRQK])([a-h])?([1-8])?x?([a-h])([1-8])$/.exec(s);
    if (!m) return -1;
    const role = m[1].charCodeAt(0);
    const to = (8 - +m[5]) * 8 + (m[4].charCodeAt(0) - 97);
    const target = b[to];
    if (target && (target < 97) === this.white) return -1; // own piece on target
    const me = this.code(role);
    const ff = m[2] ? m[2].charCodeAt(0) - 97 : -1;
    const fr = m[3] ? 8 - +m[3] : -1;
    let from = -1;
    let count = 0;
    const cands = [];
    for (let i = 0; i < 64; i++) {
      if (b[i] !== me) continue;
      if (ff >= 0 && (i & 7) !== ff) continue;
      if (fr >= 0 && (i >> 3) !== fr) continue;
      if (!this.canReach(role, i, to)) continue;
      cands.push(i);
      count++;
    }
    if (count === 1) from = cands[0];
    else if (count > 1) {
      const ok = cands.filter((c) => !this.leavesCheck(c, to));
      if (ok.length !== 1) return -1;
      from = ok[0];
    } else return -1;
    b[to] = me; b[from] = 0;
    if (role === K) this.castle &= this.white ? ~3 : ~12;
    this.rookRights(from); this.rookRights(to);
    this.ep = -1;
    this.white = !this.white;
    return from | (to << 6);
  }

  rookRights(sq) {
    if (sq === 63) this.castle &= ~1; else if (sq === 56) this.castle &= ~2;
    else if (sq === 7) this.castle &= ~4; else if (sq === 0) this.castle &= ~8;
  }

  pawn(m) {
    const b = this.b;
    const tf = (m[2] || m[1]).charCodeAt(0) - 97;
    const to = (8 - +m[3]) * 8 + tf;
    const dir = this.white ? 8 : -8; // from = to + dir for a one-square move
    const me = this.code(P);
    let from;
    let epCap = -1;
    if (m[2]) { // capture from file m[1]
      from = to + dir - tf + (m[1].charCodeAt(0) - 97);
      if (b[from] !== me) return -1;
      if (!b[to]) { if (to !== this.ep) return -1; epCap = to + dir; }
      else if ((b[to] < 97) === this.white) return -1;
    } else {
      if (b[to]) return -1;
      if (b[to + dir] === me) from = to + dir;
      else if (!b[to + dir] && b[to + 2 * dir] === me && ((to >> 3) === (this.white ? 4 : 3))) from = to + 2 * dir;
      else return -1;
    }
    const lastRank = this.white ? 0 : 7;
    let promo = 0;
    let piece = me;
    if ((to >> 3) === lastRank) {
      promo = PROMO_CODE[m[4] || 'Q'];
      piece = this.code((m[4] || 'Q').toUpperCase().charCodeAt(0));
    } else if (m[4]) return -1;
    b[to] = piece; b[from] = 0;
    if (epCap >= 0) b[epCap] = 0;
    this.rookRights(to);
    this.ep = Math.abs(from - to) === 16 ? (from + to) >> 1 : -1;
    this.white = !this.white;
    return from | (to << 6) | (promo << 12);
  }
}

/** Movetext -> SAN tokens of the main line (comments, variations, NAGs, numbers removed). */
export function mainlineSans(text) {
  const out = [];
  let depth = 0;
  let i = 0;
  const n = text.length;
  while (i < n) {
    const c = text.charCodeAt(i);
    if (c === 123) { const e = text.indexOf('}', i + 1); i = e < 0 ? n : e + 1; continue; } // {
    if (c === 59) { const e = text.indexOf('\n', i + 1); i = e < 0 ? n : e + 1; continue; } // ;
    if (c === 40) { depth++; i++; continue; } // (
    if (c === 41) { if (depth) depth--; i++; continue; } // )
    if (c <= 32) { i++; continue; }
    let j = i;
    while (j < n) {
      const d = text.charCodeAt(j);
      if (d <= 32 || d === 123 || d === 40 || d === 41 || d === 59) break;
      j++;
    }
    if (depth === 0) {
      let t = text.slice(i, j);
      const dot = t.lastIndexOf('.');
      if (dot >= 0) t = t.slice(dot + 1);
      if (t && t[0] !== '$' && t !== '1-0' && t !== '0-1' && t !== '1/2-1/2' && t !== '*' && !/^\d+$/.test(t)) out.push(t);
    }
    i = j;
  }
  return out;
}

const TAG = /^\[(\w+)\s+"((?:[^"\\]|\\.)*)"\]\s*$/;

/**
 * Parse PGN text holding whole games. Calls onGame(tags, encodedMoves:Uint16Array) for
 * standard-start games; returns { games, skipped } counts.
 */
export function parseGames(text, onGame) {
  const board = new FastBoard();
  const buf = new Uint16Array(1024);
  let games = 0;
  let skipped = 0;
  let tags = {};
  let move = [];
  const flush = () => {
    if (!move.length) { tags = {}; return; }
    const mt = move.join('\n');
    move = [];
    if (tags.FEN || (tags.Variant && !/^(standard|chess)$/i.test(tags.Variant))) { skipped++; tags = {}; return; }
    board.reset();
    let n = 0;
    for (const s of mainlineSans(mt)) {
      if (n >= buf.length) break;
      const e = board.san(s);
      if (e < 0) break;
      buf[n++] = e;
    }
    if (n >= 2) { games++; onGame(tags, buf.slice(0, n)); } else skipped++;
    tags = {};
  };
  let start = 0;
  const len = text.length;
  while (start < len) {
    let end = text.indexOf('\n', start);
    if (end < 0) end = len;
    let line = text.slice(start, end);
    if (line.endsWith('\r')) line = line.slice(0, -1);
    start = end + 1;
    if (line[0] === '[') {
      const m = TAG.exec(line);
      if (m) {
        if (move.length) flush();
        tags[m[1]] = m[2];
        continue;
      }
    }
    if (line.trim()) move.push(line);
  }
  flush();
  return { games, skipped };
}
