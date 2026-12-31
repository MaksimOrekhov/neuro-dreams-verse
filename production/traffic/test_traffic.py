import os
import socket
import subprocess
import tempfile
import time
import unittest
from datetime import datetime, timezone
from http.client import HTTPConnection
from pathlib import Path

from traffic import combine

HERE = Path(__file__).resolve().parent
ORIGIN = HERE.parent / 'nginx.conf'


class TestTraffic(unittest.TestCase):
    def test_collection(self):
        now = datetime(2026, 12, 31, 10, tzinfo=timezone.utc)
        state = {}
        row = '/tmp/ndv-2026-12-31T10.count '
        for boot, size in [('a', 2), ('a', 2), ('a', 8), ('b', 4)]:
            combine(state, row + str(size), boot, now)
        self.assertEqual(state['hours'], {'2026-12-31T10': 6})
        self.assertEqual(combine(state, '/tmp/ndv-2026-12-01T01.count 6', 'b', now),
                         ['/tmp/ndv-2026-12-01T01.count'])
        self.assertNotIn('2026-12-01T01', state['hours'])
        for bad in ['bad 5', row + '3', '/tmp/ndv-2026-12-32T01.count 2']:
            with self.assertRaises(ValueError):
                combine({}, bad, 'c', now)

    def test_real_nginx(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / 'index.html').write_text('ok')
            (root / 'revision.json').write_text('{}')
            (root / 'previous').mkdir()
            (root / 'logs').mkdir()
            with socket.socket() as sock:
                sock.bind(('127.0.0.1', 0))
                port = sock.getsockname()[1]
            conf = ORIGIN.read_text().replace('include /etc/nginx/mime.types;',
                                               'types { text/html html; application/json json; }')
            conf = conf.replace('  access_log off;', (HERE / 'traffic.conf').read_text())
            conf = conf.replace('listen 8080;', f'listen 127.0.0.1:{port};')
            conf = conf.replace('/tmp/', tmp + '/').replace('/srv;', tmp + ';')
            (root / 'nginx.conf').write_text(conf)
            process = subprocess.Popen([os.environ.get('TEST_NGINX', 'nginx'), '-p', tmp,
                                        '-c', str(root / 'nginx.conf'), '-g', 'daemon off;'])
            try:
                for _ in range(100):
                    if (root / 'nginx.pid').exists() or process.poll() is not None:
                        break
                    time.sleep(.02)
                def hit(path='/', method='GET', status=200, **extra):
                    http = HTTPConnection('127.0.0.1', port, timeout=3)
                    headers = {'User-Agent': 'Mozilla/5.0 Safari/605.1', 'Sec-Fetch-Dest': 'document',
                               'Cookie': 'secret', 'Referer': 'https://test.invalid/private'}
                    http.request(method, path, headers=headers | extra)
                    res = http.getresponse()
                    res.read()
                    http.close()
                    self.assertEqual(res.status, status)
                hit('/?q=private')
                hit('/index.html')
                hit('/desktop')
                hit('/index.html', method='HEAD')
                hit('/revision.json')
                hit('/absent', status=404)
                hit(**{'Sec-Fetch-Dest': 'image'})
                hit(**{'Sec-Fetch-Dest': ''})
                hit(**{'Purpose': 'prefetch'})
                hit(**{'Sec-Purpose': 'prefetch;anonymous-client-ip'})
                for agent in ['Mozilla/5.0 Googlebot', 'Mozilla/5.0 HeadlessChrome', 'curl', '']:
                    hit(**{'User-Agent': agent})
                self.assertEqual(b''.join(p.read_bytes() for p in root.glob('ndv-*.count')),
                                 b'+\n' * 3)
            finally:
                process.terminate()
                process.wait(timeout=5)


if __name__ == '__main__':
    unittest.main()
