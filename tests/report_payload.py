"""Read the data a report.html carries, the way its own script does (see src/payload.rs)."""
import base64
import gzip
import json
import re

INTERNED = {'session_days': ('project', 'session_id', 'title', 'file'), 'runs': ('project', 'trigger'),
            'activity': ('project', 'date'), 'agent_activity': ('project', 'date', 'kind'),
            'landed_daily': ('project', 'date')}


def decode(html):
    payload = re.search(r'const PAYLOAD = "([^"]*)";', html).group(1)
    assert re.fullmatch(r'[A-Za-z0-9+/]+=*', payload), 'payload is not plain base64'
    data = json.loads(gzip.decompress(base64.b64decode(payload)))
    strings = data.pop('strings')
    for name, fields in INTERNED.items():
        for row in data.get(name, []):
            for field in fields:
                if isinstance(row.get(field), int):
                    row[field] = strings[row[field]]
    return data
