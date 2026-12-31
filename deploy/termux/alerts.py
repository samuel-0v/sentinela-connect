"""Observa gravações e recibos do Sentinela e entrega alertas pelo ntfy."""
import argparse
from datetime import datetime, timedelta, timezone
import errno
import fcntl
import socket
import struct
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import time
from urllib.error import HTTPError
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

EVENTS = ('offline', 'recovery', 'drive', 'auth', 'storage', 'stuck', 'corrupt', 'daily', 'battery', 'nightBattery',
          'heat', 'power', 'powerLoss', 'drain', 'gap')
TOPIC = re.compile(r'sentinela-[a-f0-9]{48}\Z')
CAMERA = re.compile(r'[a-z][a-z0-9_-]{0,31}\Z')
STAMP = re.compile(r'\d{8}T\d{6}Z\Z')
LOG_TIME = re.compile(r'^([\d-]{10})[_T]([\d:]{8})(?:\.\d+)?\s+(.*)')
TICK = 15
BUNDLE_SECONDS = 600
DRIVE_DELAY = 20 * 60
STORAGE_LIMIT = 10 * 1024**3
QUEUE_LIMIT = 100

try:
    REPORT_ZONE = ZoneInfo(os.environ.get('CAMERA_TIMEZONE', 'America/Sao_Paulo'))
except ZoneInfoNotFoundError:
    REPORT_ZONE = timezone(timedelta(hours=-3))


def iso(stamp):
    return datetime.fromtimestamp(stamp, timezone.utc).isoformat()


def stamp(name):
    try:
        return datetime.strptime(name, '%Y%m%dT%H%M%SZ').replace(tzinfo=timezone.utc).timestamp()
    except ValueError:
        return 0


def read_json(path):
    try:
        data = json.loads(path.read_text())
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def write_json(path, data):
    temp = path.with_suffix('.tmp')
    with temp.open('w') as stream:
        json.dump(data, stream, ensure_ascii=False, separators=(',', ':'))
    temp.replace(path)


def config(path):
    doc = read_json(path)
    topic = doc.get('topic', '')
    events = doc.get('events')
    report = doc.get('reportTime', '08:00')
    delay = doc.get('offlineMinutes')
    night = doc.get('nightPercent')
    return {
        'enabled': doc.get('enabled') is True and isinstance(topic, str) and bool(TOPIC.fullmatch(topic)),
        'topic': topic if isinstance(topic, str) else '',
        'offlineMinutes': delay if type(delay) is int and 1 <= delay <= 60 else 2,
        'nightPercent': night if type(night) is int and 20 <= night <= 100 else 50,
        'reminderMinutes': 60 if doc.get('reminderMinutes') == 60 else 0,
        'reportTime': report if isinstance(report, str) and re.fullmatch(r'(?:[01]\d|2[0-3]):[0-5]\d', report) else '08:00',
        'events': {key: not isinstance(events, dict) or events.get(key) is not False for key in EVENTS},
    }


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def publish(topic, message, priority):
    if not TOPIC.fullmatch(topic):
        raise ValueError('Tópico inválido')
    url = 'https://ntfy.sh/' + topic
    req = Request(url, data=message.encode(), headers={
        'Title': 'Sentinela Connect', 'Priority': str(priority),
        'Content-Type': 'text/plain; charset=utf-8',
    })
    with build_opener(ProxyHandler({}), NoRedirect()).open(req, timeout=5) as response:
        if not 200 <= response.status < 300:
            raise OSError('Resposta inesperada do ntfy')


def reachable():
    try:
        with build_opener(ProxyHandler({}), NoRedirect()).open('https://ntfy.sh/v1/health', timeout=3) as response:
            return json.loads(response.read(1024)).get('healthy') is True
    except (OSError, ValueError, AttributeError):
        return False


def command(args):
    try:
        result = subprocess.run(args, capture_output=True, text=True, timeout=3, check=False)
        return result.returncode, result.stdout
    except (OSError, subprocess.TimeoutExpired):
        return None, ''


def recorder_state(data, camera, termux):
    if termux:
        service = data / 'services' / ('rec-' + camera)
        code, result = command(['sv', 'status', str(service)])
        if code != 0:
            return 'unknown'
        if 'want down' in result or result.startswith('down:') and 'want up' not in result:
            return 'paused'
        return 'on' if result.startswith(('run:', 'down:')) else 'unknown'
    unit = 'camera-app-recorder.service' if camera == 'sala' else f'sentinela-camera@{camera}.service'
    code, result = command(['systemctl', '--user', 'show', unit, '-p', 'ActiveState', '--value'])
    if code != 0:
        return 'unknown'
    state = result.strip()
    if state in ('inactive', 'deactivating'):
        return 'paused'
    return 'on' if state in ('active', 'activating', 'failed', 'reloading') else 'unknown'


def file_lines(path, cursors, limit=256 * 1024):
    """Lê anexos em ordem e acompanha rotações pela identidade do arquivo."""
    try:
        with path.open('rb') as stream:
            info = os.fstat(stream.fileno())
            key = f'{info.st_dev}:{info.st_ino}'
            offset = cursors.get(key, 0)
            stream.seek(offset if offset <= info.st_size else 0)
            if info.st_size - stream.tell() > limit:
                stream.seek(max(0, info.st_size - limit))
                stream.readline()
            start = stream.tell()
            lines = stream.read(limit)
            lines = lines[:lines.rfind(b'\n') + 1]
            return key, start + len(lines), lines
    except OSError:
        return '', 0, b''


def scan_lines(paths, cursors, zone=timezone.utc):
    seen = {}
    for path in paths:
        key, offset, lines = file_lines(path, cursors)
        if key:
            seen[key] = offset
        for line in lines.decode(errors='replace').splitlines():
            match = LOG_TIME.match(line)
            if not match:
                continue
            try:
                at = datetime.fromisoformat(match[1] + 'T' + match[2]).replace(tzinfo=zone).timestamp()
            except ValueError:
                continue
            yield at, match[3]
    cursors.clear()
    cursors.update(seen)


def log_events(data, camera, memory, termux, now):
    if termux:
        logdir = data / 'services' / ('rec-' + camera) / 'log' / 'events'
        return scan_lines([*sorted(logdir.glob('@*.s')), logdir / 'current'], memory.setdefault('cursors', {}))
    unit = 'camera-app-recorder.service' if camera == 'sala' else f'sentinela-camera@{camera}.service'
    since = str(int(memory.get('journalAt', now - 180)) - 1)
    code, lines = command(['journalctl', '--user', '-u', unit, '--since', '@'+since, '-o', 'json', '-n', '150', '--no-pager'])
    if code != 0:
        return []
    events = []
    threshold = memory.get('journalAt', 0)
    for line in lines.splitlines():
        try:
            item = json.loads(line)
            at = int(item['__REALTIME_TIMESTAMP']) / 1e6
            if at > threshold and isinstance(item.get('MESSAGE'), str):
                events.append((at, item['MESSAGE']))
        except (ValueError, KeyError, TypeError):
            continue
    memory['journalAt'] = max([threshold, *(at for at, _ in events)])
    return events


def inspect_minute(file):
    """None indicates confirmed unusable video. Operational failures must raise."""
    if file.stat().st_size == 0:
        return None
    result = subprocess.run([
        'ffprobe', '-v', 'error', '-select_streams', 'v:0', '-count_packets',
        '-show_entries', 'stream=nb_read_packets:format=duration', '-of', 'json', str(file)
    ], capture_output=True, timeout=10)
    if result.returncode == 1 and b'Invalid data found when processing input' in result.stderr:
        return None
    result.check_returncode()
    if result.stderr.strip():
        raise ValueError('Leitura de vídeo inconclusiva')
    doc = json.loads(result.stdout)
    streams = doc['streams']
    if not streams or streams[0].get('nb_read_packets') in (None, 'N/A', '0'):
        return None
    duration = float(doc['format']['duration'])
    if not 0 < duration < 86400:
        raise ValueError('Duração inconclusiva')
    return duration


def identity(info):
    return [info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns]


def isolate_block(folder, key, now):
    """Only process stable, closed blocks already rejected by the recorder."""
    start = stamp(key)
    end = start + BUNDLE_SECONDS
    if not start or now < end + 90 or key in read_json(folder / 'uploaded.json'):
        return
    minutes = folder / 'minutes'
    files = sorted(p for p in minutes.glob('*.mkv') if STAMP.fullmatch(p.stem))
    if not files or stamp(files[-1].stem) < end:
        return
    group = [p for p in files if start <= stamp(p.stem) < end]
    if not group or any(p.is_symlink() or not p.is_file() for p in group):
        return
    stats = {p: p.stat() for p in group}
    if any(s.st_mtime > now - 60 for s in stats.values()):
        return
    bad, seconds = [], 0.0
    for p in group:
        length = inspect_minute(p)
        if length is None:
            bad.append(p)
        elif stats[p].st_size >= 1024:
            seconds += length
    if not bad or any(identity(p.stat()) != identity(st) for p, st in stats.items()):
        return
    quarantine = folder / 'quarantine' / 'unplayable'
    quarantine.mkdir(mode=0o700, parents=True, exist_ok=True)
    # Persist before moving. A restart can resume an incomplete isolation.
    record = quarantine / (key + '.json')
    item = {'files': {p.name: identity(stats[p]) for p in bad}, 'seconds': round(seconds)}
    write_json(record, item)
    finish_isolation(folder, item)
    return item


def finish_isolation(folder, item):
    for name in item['files']:
        if not re.fullmatch(r'\d{8}T\d{6}Z\.mkv', name):
            raise ValueError('Nome inválido')
        source = folder / 'minutes' / name
        target = folder / 'quarantine' / 'unplayable' / name
        if source.exists() and (source.is_symlink() or identity(source.stat()) != item['files'][name]):
            raise ValueError('Segmento alterado')
        if target.is_symlink():
            raise ValueError('Destino inválido')
        if target.exists():
            if source.exists() or identity(target.stat()) != item['files'][name]:
                raise ValueError('Conflito de quarentena')
            continue
        # The monitor holds the exclusive lock. Rename on the same filesystem
        # preserves the inode and requires no hard-link support on Android.
        source.rename(target)


def recovery_text(key, item, uploaded):
    seconds = item['seconds']
    gap = max(0, BUNDLE_SECONDS - seconds)
    status = 'Enviado ao Drive' if uploaded else ('Aguardando envio' if seconds else 'Sem vídeo recuperável')
    return (f"Bloco de {local_time(stamp(key))}. {status}. "
            f"Vídeo válido: {seconds // 60}min{seconds % 60:02d}s. "
            f"Déficit estimado: {gap // 60}min{gap % 60:02d}s. "
            f"Arquivos isolados: {len(item['files'])}.")


def pending_buckets(camera_dir, now, last_closed):
    receipts = read_json(camera_dir / 'uploaded.json')
    blocks = set()
    try:
        with os.scandir(camera_dir / 'minutes') as entries:
            entries = sorted(e.name[:-4] for e in entries if e.name.endswith('.mkv') and STAMP.fullmatch(e.name[:-4]))
    except OSError:
        return blocks
    if entries and entries[-1] != last_closed:
        entries.pop()
    for name in entries:
        bucket = stamp(name) // BUNDLE_SECONDS * BUNDLE_SECONDS
        if now >= bucket + BUNDLE_SECONDS + 30:
            key = datetime.fromtimestamp(bucket, timezone.utc).strftime('%Y%m%dT%H%M%SZ')
            if key not in receipts:
                blocks.add(bucket)
    return blocks


def local_time(at):
    return datetime.fromtimestamp(at, REPORT_ZONE).strftime('%d/%m às %H:%M')


def generic_camera(camera):
    if camera == 'sala':
        return 'Câmera principal'
    suffix = re.fullmatch(r'camera(\d{1,3})', camera)
    return 'Câmera ' + suffix[1] if suffix else 'Câmera adicional'


def wifi_connected():
    """Android wlan0 link and IPv4 availability, without retaining addresses."""
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
            interface = struct.pack('256s', b'wlan0')
            flags = struct.unpack_from('H', fcntl.ioctl(sock, 0x8913, interface), 16)[0]
            if not flags & 1 or not flags & 64:  # IFF_UP, IFF_RUNNING
                return False
            return any(fcntl.ioctl(sock, 0x8915, interface)[20:24])
    except OSError as exc:
        return False if exc.errno in (errno.ENODEV, errno.EADDRNOTAVAIL, errno.ENETDOWN) else None


def battery_reading():
    """Only return battery readings used by the panel. Never invoke a shell."""
    try:
        raw = subprocess.run(['termux-battery-status'], capture_output=True, timeout=4, check=True)
        data = json.loads(raw.stdout)
    except (OSError, ValueError, subprocess.SubprocessError):
        return None
    if not isinstance(data, dict):
        return None
    level, plug = data.get('percentage'), data.get('plugged')
    if type(level) is not int or not 0 <= level <= 100 or not isinstance(plug, str):
        return None
    if plug != 'UNPLUGGED' and not plug.startswith('PLUGGED_'):
        return None
    temperature = data.get('temperature')
    if type(temperature) not in (int, float) or not -40 <= temperature <= 100:
        temperature = None
    return level, plug != 'UNPLUGGED', temperature


def discharge_rate(samples, now, level, plugged):
    # Use only a continuous stretch off the charger. Keep at most three hours.
    if plugged or (samples and (now - samples[-1][0] not in range(1, 301)
                                or level > samples[-1][1])):
        samples.clear()
    if plugged:
        return None
    samples.append([now, level])
    while now - samples[0][0] > 10800:
        samples.pop(0)
    seconds, drop = now - samples[0][0], samples[0][1] - level
    if seconds >= 3600 and drop >= 3:
        return round(drop * 3600 / seconds, 2)
    return None


class Monitor:
    def __init__(self, root, termux, sender=publish, connectivity=reachable):
        self.data = root / 'data'
        self.directory = self.data / 'alerts'
        self.directory.mkdir(mode=0o700, parents=True, exist_ok=True)
        self.state = read_json(self.directory / 'state.json')
        self.cameras = self.state.setdefault('cameras', {})
        self.open = self.state.setdefault('open', {})
        self.history = self.state.setdefault('history', [])
        self.queue = self.state.setdefault('queue', [])
        self.totals = self.state.setdefault('totals', {})
        self.termux = termux
        self.history_file = self.directory / 'battery-history.json'
        self.samples = read_json(self.history_file).get('samples', [])
        if not isinstance(self.samples, list):
            self.samples = []
        self.sender = sender
        self.connectivity = connectivity

    def enqueue(self, event, text, priority=3):
        if self.settings['enabled'] and self.settings['events'][event]:
            self.queue.append({'event': event, 'text': text, 'priority': priority})
            if len(self.queue) > QUEUE_LIMIT:
                del self.queue[0]

    def incident(self, camera, kind, event, active, now, message, recovered='', started=None, notify=True):
        key = f'{camera}/{kind}'
        label = generic_camera(camera) if camera else 'Sentinela'
        current = self.open.get(key)
        if active and current is None:
            current = {'camera': camera, 'type': kind, 'message': message,
                       'startedAt': iso(now if started is None else min(now, started)), 'endedAt': None}
            self.open[key] = current
            if notify:
                self.enqueue(event, f'{label} • {message} Detectado em {local_time(now)}.', 4)
        elif not active and current is not None:
            current['endedAt'] = iso(now)
            self.history.append(current)
            del self.open[key]
            if recovered and notify:
                minutes = max(0, int((now - datetime.fromisoformat(current['startedAt']).timestamp()) / 60))
                self.enqueue('recovery' if event == 'offline' else event,
                             f'{label} • {recovered} Retorno em {local_time(now)}. Duração aproximada: {minutes} min.')

    def recover(self, camera, folder, memory, now):
        pending = memory.get('review', {})
        if not pending:
            return
        receipts = read_json(folder / 'uploaded.json')
        receipts = {k: v for k, v in receipts.items() if isinstance(v, dict) and v.get('id')}
        attempted = False
        for key, entry in list(pending.items()):
            if key not in receipts and (attempted or entry.get('next', 0) > now):
                continue
            record = folder / 'quarantine' / 'unplayable' / (key + '.json')
            try:
                item = read_json(record)
                if key not in receipts:
                    entry['next'] = now + 300
                    if item:
                        finish_isolation(folder, item)
                    elif entry['count'] >= 2:
                        attempted = True
                        item = isolate_block(folder, key, now)
                    else:
                        entry['next'] = now + 30
                if item:
                    sent = bool(receipts.get(key, {}).get('id'))
                    text = recovery_text(key, item, sent)
                    if sent or (not entry.get('announced') and f'{camera}/corrupt' in self.open):
                        self.enqueue('corrupt', f'{generic_camera(camera)} • {text}')
                    entry['announced'] = True
                    entry['message'] = text
                    if sent and len(pending) == 1 and f'{camera}/corrupt' in self.open:
                        self.open[f'{camera}/corrupt']['message'] = text
                    elif sent:
                        self.history.append(dict(camera=camera, type='corrupt', message=text,
                                                 startedAt=iso(entry['since']), endedAt=iso(now)))
                if key in receipts:
                    del pending[key]
                    if not pending:
                        memory.pop('corruptAt', None)
            except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError):
                entry['next'] = now + 300

    def observe(self, camera, folder, now):
        memory = self.cameras.setdefault(camera, {})
        service = recorder_state(self.data, camera, self.termux)
        if service != 'on':
            memory.pop('gapStart', None)
        events = list(log_events(self.data, camera, memory, self.termux, now))
        for at, message in events:
            if at > now + 15:
                continue
            closed = re.search(r'Segmento fechado: (\d{8}T\d{6}Z)$', message)
            if 'Segmento fechado:' in message and at >= memory.get('segment', 0):
                memory['segment'] = at
                if closed:
                    memory['lastClosed'] = closed[1]
                    start = stamp(closed[1])
                    if service == 'on' and now - 86400 <= start <= now and start >= memory.get('onSince', now):
                        prior = memory.get('gapStart', 0)
                        if start > prior:
                            memory['gapStart'] = start
                            if prior and start - prior > 70:
                                self.record_gap(camera, prior + 60, start, now)
            if at < self.state.get('since', now) or at < now - 86400:
                continue
            day = datetime.fromtimestamp(at, REPORT_ZONE).date().isoformat()
            counts = self.totals.setdefault(day, {}).setdefault(camera, {})
            if 'Segmento fechado:' in message:
                counts['segments'] = counts.get('segments', 0) + 1
                memory.pop('yooseeAuth', None)
            if 'Enviado ao Drive:' in message:
                counts['uploads'] = counts.get('uploads', 0) + 1
                memory.pop('googleAuth', None)
                size = re.search(r' Tamanho: (\d+) bytes$', message)
                if size:
                    counts['uploadBytes'] = counts.get('uploadBytes', 0) + int(size[1])
                    counts['uploadsSized'] = counts.get('uploadsSized', 0) + 1
            if 'Próxima origem:' in message:
                memory['retry'] = at
            if message.endswith('ALERTA_YOOSEE_SESSAO'):
                memory['yooseeAuth'] = at
            if re.search(r'Upload pendente:.*\binvalid_grant\b', message, re.I):
                memory['googleAuth'] = at
            if 'Segmento preservado para revisão:' in message:
                memory['corruptAt'] = at
                rejected = re.search(r'Segmento preservado para revisão: (\d{8}T\d{6}Z) ', message)
                if rejected and stamp(rejected[1]):
                    bucket = stamp(rejected[1]) // BUNDLE_SECONDS * BUNDLE_SECONDS
                    key = datetime.fromtimestamp(bucket, timezone.utc).strftime('%Y%m%dT%H%M%SZ')
                    entry = memory.setdefault('review', {}).setdefault(key, {'count': 0, 'since': at})
                    entry['count'] += 1
        counts = self.totals.setdefault(datetime.fromtimestamp(now, REPORT_ZONE).date().isoformat(), {}).setdefault(camera, {})
        previous = memory.get('observed', now)
        elapsed = now - previous if memory.get('wasOn') and service == 'on' else 0
        if not 0 <= elapsed <= 2 * TICK:
            elapsed = 0
        counts['observedSeconds'] = counts.get('observedSeconds', 0) + elapsed
        memory['observed'] = now
        memory['wasOn'] = service == 'on'
        if service == 'unknown':
            return
        if service == 'paused':
            memory.pop('onSince', None)
            memory['wasOffline'] = False
            for kind in ('offline', 'drive', 'yoosee-auth', 'google-auth', 'corrupt', 'stuck'):
                self.incident(camera, kind, kind, False, now, '', notify=False)
            return
        since = memory.setdefault('onSince', now)
        segment = memory.get('segment', 0)
        last = max(segment, since)
        threshold = self.settings['offlineMinutes'] * 60
        offline = now - last >= threshold
        message = 'Sem novos segmentos de gravação.'
        if offline and f'{camera}/offline' not in self.open:
            if memory.get('yooseeAuth', 0) > last:
                message += ' Sessão Yoosee indisponível.'
            elif memory.get('retry', 0) > last:
                message += ' O gravador está tentando reconectar.'
            else:
                message += ' O gravador não registrou novas tentativas.'
            if self.settings['enabled'] and self.settings['events']['offline']:
                if self.ntfy_reachable is None:
                    self.ntfy_reachable = self.connectivity()
                if not self.ntfy_reachable:
                    message += ' Sem acesso ao ntfy no momento da detecção. Confira a internet.'
        self.incident(camera, 'offline', 'offline', offline, now, message,
                      'Gravação retomada.', started=last)
        if offline:
            counts['offlineSeconds'] = counts.get('offlineSeconds', 0) + min(elapsed, max(0, now - last - threshold))
            current = self.open[f'{camera}/offline']
            interval = self.settings['reminderMinutes'] * 60
            if interval and now - last >= interval and now - current.get('reminderAt', last) >= interval:
                self.enqueue('offline', f'{generic_camera(camera)} • Gravação ainda interrompida. {local_time(now)}.', 4)
                current['reminderAt'] = now
        self.recover(camera, folder, memory, now)
        backlog = pending_buckets(folder, now, memory.get('lastClosed'))
        delayed = any(now >= bucket + BUNDLE_SECONDS + DRIVE_DELAY for bucket in backlog)
        drive_open = f'{camera}/drive' in self.open
        self.incident(camera, 'drive', 'drive', delayed or drive_open and bool(backlog), now, 'Envio ao Drive atrasado em pelo menos 20 minutos.',
                      'Fila de envio normalizada. Há blocos em revisão.' if memory.get('review')
                      else 'Blocos atrasados enviados ao Drive.')
        for kind, key, message in [
            ('yoosee-auth', 'yooseeAuth', 'Sessão Yoosee indisponível. Confira a autorização.'),
            ('google-auth', 'googleAuth', 'Autorização do Google recusada. Confira a conexão ao Drive.'),
        ]:
            at = memory.get(key, 0)
            self.incident(camera, kind, 'auth', bool(at), now, message, started=at)
        at = memory.get('corruptAt', 0)
        review = memory.get('review', {})
        detail = next((v['message'] for v in review.values() if 'message' in v), None)
        self.incident(camera, 'corrupt', 'corrupt', bool(review or at and now - at <= 600), now,
                      detail or 'Segmento preservado para revisão local.', started=at)
        if detail:
            self.open[f'{camera}/corrupt']['message'] = detail
        if offline and not memory.get('wasOffline'):
            counts['outages'] = counts.get('outages', 0) + 1
        memory['wasOffline'] = offline

    def record_gap(self, camera, start, end, now):
        # Segment names contain UTC start times, not exact frame boundaries.
        seconds = int(end - start)
        duration = f'{seconds // 60} min {seconds % 60} s' if seconds >= 60 else f'{seconds} s'
        message = f'Possível lacuna de {duration} entre os arquivos de gravação.'
        self.incident(camera, 'gap', 'gap', True, start, message, notify=False)
        self.incident(camera, 'gap', 'gap', False, end, '', notify=False)
        if now - end <= 180 and f'{camera}/offline' not in self.open:
            self.enqueue('gap', f'{generic_camera(camera)} • {message} Início em {local_time(start)}.')

    def observe_wifi(self, now):
        wifi = wifi_connected()
        if wifi is True:
            if self.state.get('wifi') is False:
                if self.queue:
                    self.state.update(retryAt=0, retryDelay=0)
                if 'unpluggedAt' in self.state:
                    # Refresh charger state before retrying an old warning.
                    self.state.pop('batteryAttempt', None)
            self.state['wifiSeen'] = now
        elif wifi is False and self.state.get('wifi') is True:
            if 0 <= now - self.state.get('wifiSeen', 0) <= 90:
                self.state['wifiLost'] = now
        self.state['wifi'] = wifi

    def supply(self, now, level, plugged, changed):
        state = self.state
        wifi = state.get('wifi')
        if changed and not plugged:
            state['unpluggedAt'] = now
            state.pop('outageEvidence', None)
            self.queue[:] = [a for a in self.queue if a['event'] != 'power']
            self.enqueue('power', f'Sentinela • Carregador desconectado. Bateria em {level}%. {local_time(now)}.')
        start = state.get('unpluggedAt')
        if plugged:
            current = self.open.get('/powerLoss')
            if current or changed or start is not None:
                self.queue[:] = [a for a in self.queue if a['event'] != 'power' and
                                 not (a['event'] == 'powerLoss' and not a.get('summary'))]
                if current and self.settings['events']['powerLoss']:
                    begin = datetime.fromisoformat(current['startedAt']).timestamp()
                    minutes = max(0, int((now-begin)/60))
                    text = (f"Sentinela • {current['message']} Início em {local_time(begin)}. "
                            f'Carregador reconectado em {local_time(now)}. Duração aproximada de {minutes} min.')
                    if self.settings['enabled']:
                        self.enqueue('powerLoss', text, 4)
                        summary = self.queue.pop()
                        summary['summary'] = True
                        self.queue.insert(0, summary)
                else:
                    interval = f' Fora da tomada desde {local_time(start)}.' if start is not None else ''
                    self.enqueue('power', f'Sentinela • Carregador conectado em {local_time(now)}.{interval} Bateria em {level}%.')
            self.incident('', 'powerLoss', 'powerLoss', False, now, '')
            state.pop('unpluggedAt', None)
            state.pop('outageEvidence', None)
            return
        if start is None or now < start:
            return
        # Compare the local recording clocks, independent of the configurable offline delay.
        active = [m.get('segment', 0) for m in self.cameras.values()
                  if m.get('wasOn') and m.get('observed') == now and m.get('onSince', now) <= start]
        stopped = [t for t in active if start-150 <= t <= start+90 and now-t >= 120]
        lost = state.get('wifiLost')
        if (wifi is False and lost is not None and abs(lost-start) <= 120 and
                len(stopped) >= 2 and max(stopped)-min(stopped) <= 120):
            state['outageEvidence'] = True
        if now-start < 300 or '/powerLoss' in self.open:
            return
        if state.get('outageEvidence'):
            message = 'Provável queda de energia. O Wi-Fi caiu e duas câmeras pararam de gravar.'
        elif wifi is True and len(active) >= 2 and all(0 <= now-t < 120 for t in active):
            message = 'Wi-Fi e gravações ativos. Verifique o cabo ou o carregador.'
        else:
            message = 'Possível falta de energia. Não há dados suficientes para confirmar a causa.'
        self.incident('', 'powerLoss', 'powerLoss', True, now, message, started=start, notify=False)
        if self.settings['events']['powerLoss']:
            self.queue[:] = [a for a in self.queue if a['event'] != 'power']
            self.enqueue('powerLoss', f'Sentinela • {message} Sem alimentação desde {local_time(start)}.', 4)

    def power_events(self, now, level, plugged, temperature):
        previous = self.state.get('battery')
        continuous = previous and 0 < now - previous['at'] <= 180
        if not continuous:
            self.state.pop('hotSince', None)
        self.supply(now, level, plugged, continuous and previous['plugged'] != plugged)

        if temperature is None or temperature < 45:
            self.state.pop('hotSince', None)
        elif now - self.state.setdefault('hotSince', now) >= 60:
            self.incident('', 'heat', 'heat', True, now,
                          f'Bateria a {temperature:g} °C. Verifique a ventilação do aparelho.')
        if temperature is not None and temperature <= 42:
            self.incident('', 'heat', 'heat', False, now, '')

        # A charging limit can leave the phone at 80% for hours. Only flag a measured loss.
        trend = self.state.setdefault('pluggedTrend', [])
        if not plugged or not continuous or not previous['plugged']:
            trend.clear()
        if plugged:
            trend.append([now, level])
            while trend and now - trend[0][0] > 900:
                trend.pop(0)
        if not plugged or (trend and level >= min(v for _, v in trend) + 2):
            self.incident('', 'drain', 'drain', False, now, '')
            if plugged:
                trend[:] = [[now, level]]
        elif trend and now - trend[0][0] >= 600:
            drop = trend[0][1] - level
            if drop >= 3:
                self.incident('', 'drain', 'drain', True, now,
                              f'Perda de {drop} pontos de carga mesmo na tomada. Verifique o carregador e o cabo.')
            elif drop <= 0:
                self.incident('', 'drain', 'drain', False, now, '')
        self.queue[:] = [a for a in self.queue if a['event'] not in ('drain', 'heat')
                         or '/' + a['event'] in self.open]

    def log_charge(self, now, level, plugged, temperature):
        self.samples = [s for s in self.samples[-1440:] if isinstance(s, list) and len(s) == 4
                        and type(s[0]) is int and now - 86400 < s[0] < now]
        self.samples.append([int(now), level, plugged, temperature])
        try:
            write_json(self.history_file, {'samples': self.samples})
        except OSError:
            pass  # A history write failure must not interrupt alarm delivery.

    def battery(self, now):
        local = datetime.fromtimestamp(now, REPORT_ZONE)
        today = local.date().isoformat()
        night_due = local.hour == 21 and self.state.get('nightCheck') != today
        last = self.state.get('batteryAttempt', 0)
        if 0 <= now - last < 60 and not (night_due and datetime.fromtimestamp(last, REPORT_ZONE).hour != 21):
            return
        self.state['batteryAttempt'] = now
        reading = battery_reading()
        if reading is None:
            self.state.pop('battery', None)
            self.queue[:] = [a for a in self.queue if a['event'] not in
                             ('battery', 'nightBattery', 'heat', 'drain')]
            return
        level, plugged, temperature = reading
        self.power_events(now, level, plugged, temperature)
        self.log_charge(now, level, plugged, temperature)
        rate = discharge_rate(self.state.setdefault('dischargeSamples', []), int(now), level, plugged)
        self.state['battery'] = {'percent': level, 'plugged': plugged, 'at': int(now), 'rate': rate, 'temperature': temperature}
        # Keep one warning per severity, even across monitor restarts.
        severity = 0 if plugged or level > 20 else 2 if level <= 10 else 1
        previous = self.state.get('batterySeverity', 0)
        if plugged or level >= 25:
            previous = 0
        if not severity or severity > previous:
            self.queue[:] = [a for a in self.queue if a['event'] != 'battery']
        if plugged or local.hour != 21:
            self.queue[:] = [a for a in self.queue if a['event'] != 'nightBattery']
        label = 'crítica' if severity == 2 else 'baixa'
        message = f'Bateria {label} em {level}%. Conecte o carregador.'
        self.incident('', 'battery', 'battery', bool(severity), now, message, notify=False)
        if severity:
            self.open['/battery']['message'] = message
        urgent = severity > previous and self.settings['events']['battery']
        if urgent:
            self.enqueue('battery', 'Sentinela • ' + message, 5 if severity == 2 else 4)
            if self.settings['enabled']:
                self.queue.insert(0, self.queue.pop())
        self.state['batterySeverity'] = max(previous, severity) if self.settings['enabled'] and self.settings['events']['battery'] else 0
        if night_due:
            self.state['nightCheck'] = today
            hours = 10 - local.minute / 60 - local.second / 3600
            risk = rate is not None and level - hours * rate < 10
            if not plugged and not urgent and (level < self.settings['nightPercent'] or risk):
                reason = ('O consumo recente indica menos de 10% de reserva até as 7h.'
                          if risk else f"Abaixo do limite de {self.settings['nightPercent']}% para a noite.")
                self.enqueue('nightBattery', f'Sentinela • Bateria em {level}%. {reason} Conecte o carregador.', 4)

    def daily(self, now, free):
        local = datetime.fromtimestamp(now, REPORT_ZONE)
        today = local.date().isoformat()
        if local.strftime('%H:%M') < self.settings['reportTime'] or self.state.get('lastReport') == today:
            return
        yesterday = (local.date() - timedelta(days=1)).isoformat()
        previous = self.totals.get(yesterday)
        if not previous:
            return
        parts = [f'Relatório de {yesterday[8:10]}/{yesterday[5:7]} • {free / 1024**3:.1f} GiB livres']
        for camera, counts in sorted(previous.items()):
            recorded = counts.get('segments', 0)
            uploads = counts.get('uploads', 0)
            outages = counts.get('outages', 0)
            observed = counts.get('observedSeconds', 0)
            availability = max(0, 100 * (1 - counts.get('offlineSeconds', 0) / observed)) if observed else None
            coverage = f'{availability:.1f}% de disponibilidade nas {observed / 3600:.1f} h monitoradas. ' if observed else ''
            size = f' {counts["uploadBytes"] / 1024**3:.2f} GiB enviados.' if uploads and counts.get('uploadsSized') == uploads else ''
            parts.append(f'{generic_camera(camera)}: {coverage}{recorded} segmentos, {uploads} envios, {outages} interrupções.{size}')
        self.enqueue('daily', '\n'.join(parts), 2)
        self.state['lastReport'] = today

    def deliver(self, now):
        if not self.settings['enabled'] or not self.queue or now < self.state.get('retryAt', 0):
            return
        while self.queue and not self.settings['events'].get(self.queue[0]['event'], False):
            self.queue.pop(0)
        if not self.queue:
            return
        alert = self.queue[0]
        try:
            self.sender(self.settings['topic'], alert['text'], alert['priority'])
        except (OSError, ValueError, TimeoutError) as error:
            # Router association can precede restoration of internet access.
            limit = 60 if any(a['event']=='powerLoss' for a in self.queue) else 900
            delay = min(limit, max(30, self.state.get('retryDelay', 0) * 2))
            self.state.update(retryAt=now + delay, retryDelay=delay,
                              lastError=f'ntfy respondeu HTTP {error.code}.' if isinstance(error, HTTPError)
                              else 'Falha temporária ao enviar ao ntfy.')
        else:
            self.queue.pop(0)
            self.state.update(retryAt=0, retryDelay=0, lastError='')

    def tick(self, now):
        self.settings = config(self.directory / 'config.json')
        self.ntfy_reachable = None
        self.state.setdefault('since', now)
        # Alterações do destino ou desativação descartam mensagens pendentes.
        dest = hashlib.sha256(self.settings['topic'].encode()).hexdigest()
        if self.state.get('destination') != dest or not self.settings['enabled']:
            self.queue.clear()
            self.state.update(destination=dest, retryAt=0, retryDelay=0, lastError='')
        folders = [(p.parent.name, p.parent) for p in (self.data / 'cameras').glob('*/source.json')
                   if CAMERA.fullmatch(p.parent.name) and p.parent.name != 'sala']
        if (self.data / 'source.json').exists():
            folders.insert(0, ('sala', self.data))
        names = {}
        for camera, folder in folders:
            source = read_json(folder / 'source.json')
            configured = source.get('name')
            names[camera] = ' '.join(configured.split())[:80] if isinstance(configured, str) and configured.strip() else generic_camera(camera)
            self.observe(camera, folder, now)
        if self.termux:
            cursors = self.state.setdefault('guardCursors', {})
            for at, line in scan_lines([self.data / 'guard.log'], cursors, datetime.now().astimezone().tzinfo):
                match = re.fullmatch(r'rec-([a-z][a-z0-9_-]{0,31}) auxiliar bloqueado encerrado \d+', line)
                if match and max(self.state['since'], now - 120) <= at <= now:
                    camera = match[1]
                    if (camera, self.data if camera == 'sala' else self.data / 'cameras' / camera) in folders:
                        self.incident(camera, 'stuck', 'stuck', True, at, 'Supervisor corrigiu um processo auxiliar travado.')
                        self.incident(camera, 'stuck', 'stuck', False, now, '')
        free = shutil.disk_usage(self.data).free
        self.incident('', 'storage', 'storage', free < STORAGE_LIMIT, now, 'Espaço livre no celular abaixo de 10 GiB.')
        if self.termux:
            self.observe_wifi(now)
            self.battery(now)
        self.daily(now, free)
        del self.history[:-100]
        for day in sorted(self.totals)[:-3]:
            del self.totals[day]
        write_json(self.directory / 'state.json', self.state)
        self.deliver(now)
        write_json(self.directory / 'state.json', self.state)
        incidents = sorted([*self.open.values(), *self.history], key=lambda i: i['startedAt'], reverse=True)
        write_json(self.directory / 'status.json', {
            'battery': self.state.get('battery') if self.termux else None,
            'updatedAt': iso(now), 'pending': len(self.queue), 'lastError': self.state.get('lastError', ''),
            'incidents': [{**incident, 'camera': names.get(incident['camera'], generic_camera(incident['camera']))
                           if incident['camera'] else ''} for incident in incidents[:100]],
        })


def main():
    parser = argparse.ArgumentParser()
    default = Path(__file__).resolve().parent
    parser.add_argument('--root', type=Path, default=default.parent.parent if default.name == 'termux' else default)
    args = parser.parse_args()
    os.umask(0o077)
    monitor = Monitor(args.root.resolve(), os.environ.get('SENTINELA_TERMUX') == '1')
    with (monitor.directory / 'monitor.lock').open('a') as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise SystemExit('Monitor de alertas já está em execução')
        while True:
            begin = time.monotonic()
            monitor.tick(time.time())
            time.sleep(max(1, TICK - (time.monotonic() - begin)))


if __name__ == '__main__':
    main()
