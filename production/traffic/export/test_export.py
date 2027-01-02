from pathlib import Path
from tempfile import TemporaryDirectory
import json
import unittest
from unittest.mock import patch

import export


class ExportTests(unittest.TestCase):
    def test_partial_retry(self):
        with TemporaryDirectory() as directory:
            path = Path(directory) / 'sent.json'
            hours = {'2026-12-31T14': 1, '2026-12-31T15': 3}
            events = []

            def interrupted(event):
                events.append(event)
                if len(events) == 2:
                    raise TimeoutError

            with self.assertRaises(TimeoutError):
                export.sync(hours, path, interrupted)
            self.assertEqual(json.loads(path.read_text()), {'2026-12-31T14': 1})
            self.assertEqual(export.sync(hours, path, events.append), 1)
            self.assertEqual(events[-1], events[-2])
            self.assertEqual(export.sync(hours, path, events.append), 0)
            hours['2026-12-31T15'] = 4
            self.assertEqual(export.sync(hours, path, events.append), 1)
            self.assertNotEqual(events[-1]['uuid'], events[-2]['uuid'])

    def test_fields(self):
        event = export.snapshot('2026-12-31T15', 3)
        self.assertEqual(event['properties'], {'html_loads': 3, '$process_person_profile': False,
                                               '$geoip_disable': True})
        self.assertEqual(event['timestamp'], '2026-12-31T15:00:00+00:00')
        for value in (True, 'a', -1):
            with self.assertRaises(ValueError):
                export.snapshot('2026-12-31T15', value)

    @patch.object(export, 'HTTPSConnection')
    def test_transport(self, connection):
        response = connection.return_value.getresponse.return_value
        response.read.return_value = b'{"status":"Ok"}'
        for status in (301, 429, 500):
            response.status = status
            with self.assertRaises(RuntimeError):
                export.publish({}, 'fake')
        response.status = 200
        export.publish({}, 'fake')
        response.read.return_value = b'{"status":"Error"}'
        with self.assertRaises(RuntimeError):
            export.publish({}, 'fake')


if __name__ == '__main__':
    unittest.main()
