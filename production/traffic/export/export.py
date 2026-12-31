"""Publish hourly cumulative HTML loads. No visitor-level input or logs."""
from datetime import datetime, timezone
from http.client import HTTPSConnection
from pathlib import Path
import json
import os
import re
import uuid


def snapshot(hour, count):
    stamp = datetime.strptime(hour, '%Y-%m-%dT%H').replace(tzinfo=timezone.utc)
    if stamp.strftime('%Y-%m-%dT%H') != hour or type(count) is not int or count < 0:
        raise ValueError('invalid hourly total')
    return {
        'event': 'server_html_hour',
        'uuid': str(uuid.uuid5(uuid.NAMESPACE_URL, f'ndverse.net/server-html/{hour}/{count}')),
        'timestamp': stamp.isoformat(),
        'distinct_id': 'ndverse-server-aggregate',
        'properties': {'html_loads': count, '$process_person_profile': False,
                       '$geoip_disable': True},
    }


def publish(event, token):
    client = HTTPSConnection('eu.i.posthog.com', timeout=10)
    try:
        client.request('POST', '/i/v0/e/', json.dumps(dict(event, api_key=token)),
                       {'Content-Type': 'application/json'})
        response = client.getresponse()
        if response.status != 200 or json.loads(response.read(1024)).get('status') != 'Ok':
            raise RuntimeError('ingestion failed')
    finally:
        client.close()


def sync(hours, path, send):
    sent = json.loads(path.read_text()) if path.exists() else {}
    sent = {key: value for key, value in sent.items() if key in hours}
    pending = [(key, snapshot(key, hours[key])) for key in sorted(hours)
               if hours[key] != sent.get(key)]
    for key, event in pending[:48]:
        send(event)
        sent[key] = hours[key]
        tmp = path.with_suffix('.tmp')
        tmp.write_text(json.dumps(sent, sort_keys=True))
        tmp.replace(path)
    return min(len(pending), 48)


if __name__ == '__main__':
    credentials = Path(os.environ['CREDENTIALS_DIRECTORY'])
    token = (credentials / 'token').read_text().strip()
    if not re.fullmatch(r'phc_[a-zA-Z0-9_-]{20,100}', token):
        raise ValueError('invalid project token')
    hours = json.loads((credentials / 'counts').read_text())['hours']
    path = Path(os.environ['STATE_DIRECTORY']) / 'sent.json'
    print('Hourly snapshots sent:', sync(hours, path, lambda event: publish(event, token)))
