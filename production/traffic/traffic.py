"""Private hourly aggregate for the static VPS. No per-request fields."""
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo
import fcntl
import json
import os
import re
import subprocess
import sys

STATE = Path('/var/lib/ndv-traffic')
CONTAINER = 'ndv-public-live-web-1'
HOUR = '%Y-%m-%dT%H'


def docker(*args):
    return subprocess.check_output(['/usr/bin/docker', *args], timeout=12, text=True).strip()


def combine(state, rows, boot, now):
    hours = state.setdefault('hours', {})
    cutoff = (now - timedelta(days=30)).strftime(HOUR)
    current = now.strftime(HOUR)
    previous = state.get('last', {}) if state.get('boot') == boot else {}
    last = {}
    expired = []
    for line in rows.splitlines():
        match = re.fullmatch(r'/tmp/ndv-(\d{4}-\d\d-\d\dT\d\d)\.count (\d{1,9})', line)
        if not match:
            raise ValueError('unexpected counter file')
        key, size = match.groups()
        datetime.strptime(key, HOUR)
        if key > current or int(size) % 2:
            raise ValueError('invalid counter')
        count = int(size) // 2
        if key >= cutoff:
            hours[key] = hours.get(key, 0) + max(0, count - previous.get(key, 0))
            last[key] = count
        if key < (now - timedelta(hours=1)).strftime(HOUR):
            expired.append('/tmp/ndv-' + key + '.count')
    state.update(boot=boot, last=last, hours={k: v for k, v in hours.items() if k >= cutoff},
                 updated=now.isoformat(timespec='minutes'))
    return expired


def collect():
    os.umask(0o077)
    with (STATE / 'lock').open('w') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        path = STATE / 'counts.json'
        state = json.loads(path.read_text()) if path.exists() else {}
        def started():
            return docker('inspect', '-f', '{{.State.StartedAt}}', CONTAINER)
        boot = started()
        rows = docker('exec', CONTAINER, 'sh', '-ec',
                      'for f in /tmp/ndv-*.count; do [ -f "$f" ] || continue; stat -c "%n %s" "$f"; done')
        if started() != boot:
            raise RuntimeError('container restarted during read')
        expired = combine(state, rows, boot, datetime.now(timezone.utc))
        tmp = STATE / 'counts.new'
        tmp.write_text(json.dumps(state, sort_keys=True))
        tmp.replace(path)
        if expired:
            docker('exec', CONTAINER, 'rm', '-f', *expired)


def report():
    state = json.loads((STATE / 'counts.json').read_text())
    tz = ZoneInfo('Asia/Nicosia')
    print('Last sample:', state['updated'])
    print('Cyprus date   HTML loads')
    days = {}
    for hour, count in state['hours'].items():
        day = datetime.strptime(hour, HOUR).replace(tzinfo=timezone.utc).astimezone(tz).date()
        days[day] = days.get(day, 0) + count
    today = datetime.now(tz).date()
    for day in sorted(set(days) | {today}):
        print(day, days.get(day, 0))


if __name__ == '__main__':
    if sys.argv[1:] == ['collect']:
        collect()
    elif not sys.argv[1:]:
        report()
    else:
        sys.exit('usage: traffic.py [collect]')
