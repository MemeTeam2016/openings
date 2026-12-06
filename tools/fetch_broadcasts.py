"""Download the Lichess broadcast database (CC BY-SA 4.0) and keep classical games.

Usage: python tools/fetch_broadcasts.py <data dir>
Writes <data dir>/raw/*.pgn.zst (cached) and <data dir>/classical.tsv with one game per line:
date, event, round, white, black, white elo, black elo, result, game url, SAN moves.
Needs: pip install zstandard
"""
import io
import os
import re
import subprocess
import sys

import zstandard

LIST = 'https://database.lichess.org/broadcast/list.txt'
data = sys.argv[1] if len(sys.argv) > 1 else 'data'
raw = os.path.join(data, 'raw')
os.makedirs(raw, exist_ok=True)
UA = 'opening-trainer-db-builder'


def fetch(url, dest=None):
    """Download with curl (uses the system's certificate store)."""
    args = ['curl', '-sSfL', '--retry', '3', '-A', UA, url]
    if dest:
        subprocess.run(args + ['-o', dest], check=True)
        return None
    return subprocess.run(args, check=True, capture_output=True).stdout

FAST = re.compile(r'blitz|rapid|bullet|armageddon|speed|fischer ?random|960|freestyle|chess ?9lx|'
                  r'tcec|ccrl|engine|computer|stockfish|leela|\blc0\b|komodo|\bai\b|online|titled tuesday|'
                  r'basque|bughouse|crazyhouse|blindfold|simul|hybrid|tie-?\s?breaks?|play-?offs?|'
                  # online or rapid series that are often relayed without a time control
                  r'champions chess tour|airthings|legends of chess|global chess (league|challenge)|mrdodgy|'
                  r'carlsen (invitational|tour)|crypto cup|chessable masters|meltwater|clutch|lindores|'
                  r'steinitz memorial|skilling|opera euro|new in chess classic|goldmoney|aimchess|oslo esports|'
                  r'julius baer|charity cup|nations cup|pro chess league|chess24|esports', re.I)
ENGINE_NAME = re.compile(r'stockfish|leela|\blc0\b|komodo|dragon|torch|berserk|ethereal|rubichess|'
                         r'koivisto|caissa|obsidian|alphazero|houdini|rybka|fritz', re.I)


def tc_minutes(tc):
    """Rough time for 60 moves in minutes (FIDE: classical if >= 60), or None if unknown."""
    t = tc.strip().lower()
    m = re.match(r'^(\d+)\s*\+\s*(\d+)$', t)  # 90+30 (minutes) or 5400+30 (seconds)
    if m:
        base, inc = int(m.group(1)), int(m.group(2))
        return (base / 60 if base >= 150 else base) + inc
    m = re.match(r'^\d+/(\d+)', t)  # PGN standard "40/6600:1800+30": first period in seconds
    if m:
        return int(m.group(1)) / 60
    if re.match(r'^\d+$', t):
        base = int(t)
        return base / 60 if base >= 150 else base
    t = re.sub(r'^\d+\s*moves?\s*(in|/)\s*', '', t)  # "40 moves in 90 minutes ..."
    m = re.search(r'(\d+)\s*(h|hours?|m|mins?|minutes?|minuten|minutos|\'|s|secs?|seconds?)?', t)
    if not m:
        return None
    base, unit = int(m.group(1)), (m.group(2) or '')
    if unit.startswith('h'):
        base *= 60
    elif unit.startswith('s') or (not unit and base >= 150):
        base /= 60
    inc = re.search(r'(\d+)\s*(?:s|secs?|seconds?|sek|segundos)', t[m.end():])
    return base + (int(inc.group(1)) if inc else 0)


def clean_moves(movetext):
    s = re.sub(r'\{[^}]*\}', ' ', movetext)
    s = re.sub(r';[^\n]*', ' ', s)
    prev = None
    while prev != s:  # remove (nested) variations
        prev = s
        s = re.sub(r'\([^()]*\)', ' ', s)
    out = []
    for tok in s.split():
        tok = re.sub(r'^\d+\.+', '', tok)
        if not tok or re.match(r'^\$\d+$', tok) or tok in ('1-0', '0-1', '1/2-1/2', '*'):
            continue
        tok = tok.rstrip('!?')
        if tok:
            out.append(tok)
    return out


def game_date(tags):
    """YYYY-MM-DD (or shorter) from Date, falling back to UTCDate; '' if neither is usable."""
    for k in ('Date', 'UTCDate'):
        d = tags.get(k, '').strip()
        m = re.match(r'^((?:19[5-9]|20[0-4])\d)[.\-/](\d\d|\?\?)[.\-/](\d\d|\?\?)$', d)
        if m:
            return '-'.join(x for x in m.groups() if '?' not in x)
        m = re.match(r'^(\d\d)[./](\d\d)[./]((?:19|20)\d\d)$', d)  # 21/03/2022
        if m:
            return f'{m.group(3)}-{m.group(2)}-{m.group(1)}'
    return ''


def games(text):
    for block in re.split(r'\n\n(?=\[Event )', text):
        head, _, body = block.partition('\n\n')
        tags = dict(re.findall(r'^\[(\w+) "((?:[^"\\]|\\.)*)"\]', head, re.M))
        yield tags, body


def keep(tags, sans):
    if tags.get('Variant', 'Standard').lower() not in ('standard', ''):
        return False
    if 'FEN' in tags or tags.get('SetUp') == '1':
        return False
    if len(sans) < 8:
        return False
    try:
        we, be = int(tags.get('WhiteElo', '')), int(tags.get('BlackElo', ''))
    except ValueError:
        return False
    if we < 1800 or be < 1800:
        return False
    ev = ' '.join(tags.get(k, '') for k in ('Event', 'BroadcastName', 'Round'))
    if FAST.search(ev):
        return False
    if ENGINE_NAME.search(tags.get('White', '') + ' ' + tags.get('Black', '')):
        return False
    mins = tc_minutes(tags.get('TimeControl', ''))
    if mins is not None and mins < 60:
        return False
    return True


def main():
    urls = fetch(LIST).decode().split()
    # only download from the Lichess database site, whatever the list says
    urls = [u for u in urls if re.match(r'^https://database\.lichess\.org/broadcast/lichess_db_broadcast_\d{4}-\d{2}\.pgn\.zst$', u)]
    out_path = os.path.join(data, 'classical.tsv')
    total = kept = 0
    with open(out_path, 'w', encoding='utf8', newline='\n') as out:
        for url in sorted(urls):
            path = os.path.join(raw, url.rsplit('/', 1)[1])
            if not os.path.exists(path):
                tmp = path + '.part'
                fetch(url, tmp)
                os.replace(tmp, path)
            with open(path, 'rb') as f:
                text = io.TextIOWrapper(zstandard.ZstdDecompressor().stream_reader(f),
                                        encoding='utf8', errors='replace').read()
            n = k = 0
            for tags, body in games(text):
                n += 1
                sans = clean_moves(body)
                if not keep(tags, sans):
                    continue
                k += 1
                row = [game_date(tags), tags.get('Event', ''), tags.get('Round', ''),
                       tags.get('White', ''), tags.get('Black', ''), tags.get('WhiteElo', ''),
                       tags.get('BlackElo', ''), tags.get('Result', ''), tags.get('GameURL', ''), ' '.join(sans)]
                out.write('\t'.join(x.replace('\t', ' ').replace('\n', ' ') for x in row) + '\n')
            total += n
            kept += k
            print(f'{os.path.basename(path)}: {k} of {n} kept', flush=True)
    print(f'done: {kept} of {total} games kept -> {out_path}', flush=True)


if __name__ == '__main__':
    main()
