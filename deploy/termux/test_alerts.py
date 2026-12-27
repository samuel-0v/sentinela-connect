import importlib.util
import json
from pathlib import Path
import tempfile
from datetime import datetime, timezone
import unittest
from unittest.mock import patch

# Also runnable through unittest discover from the repository root.
spec = importlib.util.spec_from_file_location('sentinela_alerts', Path(__file__).with_name('alerts.py'))
alerts = importlib.util.module_from_spec(spec)
spec.loader.exec_module(alerts)


class AlertsTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.now = 1_799_000_000
        self.sent = []
        self.fail = False
        self.connected = True
        self.checks = 0
        self.mon = alerts.Monitor(self.root, True, self.deliver, self.connectivity)
        self.cam = self.root / 'data' / 'cameras' / 'camera2'
        (self.cam / 'minutes').mkdir(parents=True)
        (self.cam / 'source.json').write_text('{}')
        self.log = self.root / 'data' / 'services' / 'rec-camera2' / 'log' / 'events' / 'current'
        self.log.parent.mkdir(parents=True)
        self.log.touch()
        self.doc = {'enabled': True, 'topic': 'sentinela-' + 'a' * 48}
        patcher = patch.object(alerts, 'recorder_state', lambda *_: self.mode)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.mode = 'on'
        patcher = patch.object(alerts.shutil, 'disk_usage', lambda _: type('Disk', (), {'free': 20 * 1024**3})())
        patcher.start()
        self.addCleanup(patcher.stop)

    def connectivity(self):
        self.checks += 1
        return self.connected

    def deliver(self, topic, message, priority):
        if self.fail:
            raise OSError('https://example.invalid/password')
        self.sent.append((topic, message, priority))

    def tick(self, delta=0):
        self.now += delta
        (self.mon.directory / 'config.json').write_text(json.dumps(self.doc))
        self.mon.tick(self.now)

    def event(self, at, message):
        utc = datetime.fromtimestamp(at, timezone.utc)
        with self.log.open('a') as stream:
            stream.write(utc.strftime('%F_%T') + '.10000 ' + message + '\n')

    def test_offline_dedup_recovery_and_restart(self):
        self.tick()
        self.event(self.now + 15, 'camera2 yoosee Segmento fechado: 20261225T120000Z')
        self.tick(15)
        self.tick(119)
        self.assertFalse(self.sent)
        self.tick(1)
        self.assertEqual(len(self.sent), 1)
        self.mon = alerts.Monitor(self.root, True, self.deliver, self.connectivity)
        self.tick(15)
        self.assertEqual(len(self.sent), 1)
        self.event(self.now + 15, 'camera2 yoosee Segmento fechado: 20261225T120100Z')
        self.tick(15)
        self.assertIn('retomada', self.sent[-1][1])
        self.assertEqual(len(self.sent), 2)
        self.assertEqual(len(self.mon.history), 1)

    def test_pause_disables_signaling(self):
        self.tick()
        self.mode = 'paused'
        self.tick(180)
        self.assertFalse(self.sent)
        self.mode = 'on'
        self.tick(15)
        self.assertFalse(self.sent)
        self.tick(120)
        self.assertEqual(len(self.sent), 1)
        self.mode = 'paused'
        self.tick(15)
        self.assertEqual(len(self.sent), 1)
        self.assertFalse(self.mon.open)

    def test_disabled_still_records_incidents(self):
        self.doc['enabled'] = False
        self.tick()
        self.tick(120)
        self.assertIn('camera2/offline', self.mon.open)
        self.assertFalse(self.sent or self.mon.queue)
        self.assertEqual(self.checks, 0)

    def test_retries_preserve_queue_and_scope(self):
        self.tick()
        self.fail = True
        self.tick(120)
        self.assertEqual(len(self.mon.queue), 1)
        self.assertNotIn('example.invalid', self.mon.state['lastError'])
        self.mon = alerts.Monitor(self.root, True, self.deliver, self.connectivity)
        self.fail = False
        self.tick(15)
        self.assertFalse(self.sent)
        self.tick(15)
        self.assertEqual(len(self.sent), 1)
        self.fail = True
        self.event(self.now + 15, 'Segmento fechado: 20261225T120000Z')
        self.tick(15)
        self.assertEqual(len(self.mon.queue), 1)
        self.doc['topic'] = 'sentinela-' + 'b' * 48
        self.fail = False
        self.tick(40)
        self.assertFalse(self.mon.queue)
        self.assertEqual(len(self.sent), 1)

    def test_log_rotation_and_partial_line(self):
        cursors = {}
        with self.log.open('a') as stream:
            stream.write('2026-12-25_12:00:00.00000 completo\n2026-12-25_12:00:15.00000 parcial')
        self.assertEqual([m for _, m in alerts.scan_lines([self.log], cursors)], ['completo'])
        with self.log.open('a') as stream:
            stream.write(' completo\n')
        rotated = self.log.with_name('@test.s')
        self.log.rename(rotated)
        self.log.touch()
        self.event(self.now, 'novo')
        self.assertEqual([m for _, m in alerts.scan_lines([rotated, self.log], cursors)],
                         ['parcial completo', 'novo'])

    def test_drive_recovery_after_backlog_is_empty(self):
        date = datetime.fromtimestamp(self.now - 3000, timezone.utc)
        key = date.strftime('%Y%m%dT%H%M%SZ')
        (self.cam / 'minutes' / (key + '.mkv')).touch()
        latest = datetime.fromtimestamp(self.now, timezone.utc).strftime('%Y%m%dT%H%M%SZ')
        (self.cam / 'minutes' / (latest + '.mkv')).touch()
        self.tick()
        self.assertIn('atrasado', self.sent[-1][1])
        bucket = date.timestamp() // 600 * 600
        completed = datetime.fromtimestamp(bucket, timezone.utc).strftime('%Y%m%dT%H%M%SZ')
        (self.cam / 'uploaded.json').write_text(json.dumps({completed: {'id': 'abc'}}))
        self.tick(15)
        self.assertIn('atrasados enviados', self.sent[-1][1])

    def test_missing_session_corruption_and_stale_messages(self):
        self.event(self.now - 90, 'camera2 ALERTA_YOOSEE_SESSAO')
        self.event(self.now - 90, 'Segmento preservado para revisão: segredo')
        self.tick()
        self.assertFalse(self.sent)
        self.event(self.now + 15, 'camera2 ALERTA_YOOSEE_SESSAO')
        self.event(self.now + 15, 'Upload pendente: invalid_grant conta@example.invalid')
        self.event(self.now + 15, 'Segmento preservado para revisão: segredo')
        self.tick(15)
        self.tick(15)
        self.tick(15)
        self.assertEqual(len(self.sent), 3)
        self.assertNotIn('segredo', str(self.sent))
        self.assertNotIn('example.invalid', str(self.sent))
        self.assertEqual({v['type'] for v in self.mon.open.values()}, {'google-auth', 'yoosee-auth', 'corrupt'})
        self.event(self.now + 15, 'camera2 yoosee Segmento fechado: 20261225T120000Z')
        self.event(self.now + 15, 'Enviado ao Drive: bloco.mkv id Tamanho: 1234 bytes')
        self.tick(15)
        self.assertNotIn('camera2/yoosee-auth', self.mon.open)
        self.assertNotIn('camera2/google-auth', self.mon.open)

    def test_guard_and_low_storage(self):
        self.tick()
        local = datetime.fromtimestamp(self.now + 15)
        guard = self.root / 'data' / 'guard.log'
        guard.write_text(local.strftime("%FT%T") + " rec-camera2 auxiliar bloqueado encerrado 123" + chr(10))
        with patch.object(alerts.shutil, 'disk_usage', lambda _: type('Disk', (), {'free': 512})()):
            self.tick(15)
            self.tick(15)
            self.assertIn('storage', self.mon.open['/storage']['type'])
        self.assertEqual(len(self.sent), 2)
        self.assertIn('processo auxiliar travado', self.sent[0][1])
        self.assertIn('Espaço livre', self.sent[1][1])
        self.assertEqual(sum(i['type'] == 'stuck' for i in self.mon.history), 1)

    def test_network_checked_once_and_hourly_reminder(self):
        self.doc['reminderMinutes'] = 60
        self.connected = False
        self.tick()
        self.event(self.now + 15, 'camera2 Próxima origem: yoosee em 2000 ms')
        self.tick(120)
        self.assertEqual(self.checks, 1)
        self.assertIn('Sem acesso ao ntfy', self.sent[-1][1])
        self.assertIn('tentando reconectar', self.sent[-1][1])
        self.tick(3600 - 120)
        self.tick(15)
        self.assertEqual(len(self.sent), 2)
        self.tick(3600)
        self.assertEqual(len(self.sent), 3)
        self.assertEqual(self.checks, 1)

    def test_daily_previous_day_once(self):
        self.doc['reportTime'] = '08:00'
        self.now = datetime(2026, 12, 26, 11, 0, tzinfo=timezone.utc).timestamp()
        self.mon.totals['2026-12-25'] = {'camera2': {
            'segments': 60, 'uploads': 6, 'outages': 1, 'observedSeconds': 3600,
            'offlineSeconds': 600, 'uploadBytes': 256 * 1024**2, 'uploadsSized': 6}}
        self.tick()
        self.assertIn('83.3%', self.sent[0][1])
        self.assertIn('0.25 GiB', self.sent[0][1])
        self.tick(15)
        self.assertEqual(len(self.sent), 1)


    def recovery_files(self):
        self.now = 1800000000
        self.tick()
        key = datetime.fromtimestamp(self.now - 2400, timezone.utc).strftime('%Y%m%dT%H%M%SZ')
        files = []
        for offset in (-2400, -2340, -1800):
            name = datetime.fromtimestamp(self.now + offset, timezone.utc).strftime('%Y%m%dT%H%M%SZ')
            f = self.cam / 'minutes' / (name + '.mkv')
            f.write_bytes(b'x' * 4096)
            alerts.os.utime(f, (self.now - 900,) * 2)
            files.append(f)
        return key, files

    def test_isolation_waits_for_receipt_after_restart(self):
        key, (good, bad, active) = self.recovery_files()
        with patch.object(alerts, 'inspect_minute', side_effect=[42, None]) as probe:
            for i in range(2):
                self.event(self.now + 30, 'Segmento preservado para revisão: ' + bad.stem + ' Vídeo sem quadros')
                self.tick(30)
            self.assertEqual(probe.call_count, 2)
        self.assertTrue(good.exists() and active.exists())
        self.assertFalse(bad.exists())
        self.assertEqual((self.cam / 'quarantine' / 'unplayable' / bad.name).read_bytes(), b'x' * 4096)
        self.mon = alerts.Monitor(self.root, True, self.deliver, self.connectivity)
        self.tick(700)
        self.assertIn('camera2/corrupt', self.mon.open)
        (self.cam / 'uploaded.json').write_text(json.dumps({key: {'id': 'ok'}}))
        self.tick(15)
        self.assertNotIn('camera2/corrupt', self.mon.open)
        self.assertNotIn('camera2/drive', self.mon.open)
        self.assertTrue(any('9min18s' in i['message'] and 'Enviado' in i['message'] for i in self.mon.history))

    def test_all_unusable_no_false_upload(self):
        key, (_, _, active) = self.recovery_files()
        with patch.object(alerts, 'inspect_minute', return_value=None):
            item = alerts.isolate_block(self.cam, key, self.now)
        self.assertIn('Sem vídeo recuperável', alerts.recovery_text(key, item, False))
        self.assertTrue(active.exists())
        self.assertFalse((self.cam / 'uploaded.json').exists())

    def test_no_drive_success_for_fully_quarantined_block(self):
        key, (_, bad, _) = self.recovery_files()
        with patch.object(alerts, 'inspect_minute', return_value=None):
            for _ in range(2):
                self.event(self.now + 30, 'Segmento preservado para revisão: ' + bad.stem + ' Vídeo sem quadros')
                self.tick(30)
            self.tick(15)
        self.assertIn('Sem vídeo recuperável', self.mon.open['camera2/corrupt']['message'])
        messages = [x[1] for x in self.sent] + [x['text'] for x in self.mon.queue]
        self.assertTrue(any('Fila de envio normalizada' in text for text in messages))
        self.assertFalse(any('enviados ao Drive' in text for text in messages))

    def test_ffprobe_read_error_is_not_missing_video(self):
        _, (good, _, _) = self.recovery_files()
        result = alerts.subprocess.CompletedProcess([], 0, b'{"streams":[]}', b'Input/output error')
        with patch.object(alerts.subprocess, 'run', return_value=result):
            with self.assertRaises(ValueError):
                alerts.inspect_minute(good)

    def test_transient_error_and_last_block_untouched(self):
        key, files = self.recovery_files()
        with patch.object(alerts, 'inspect_minute', side_effect=OSError('timeout')):
            with self.assertRaises(OSError):
                alerts.isolate_block(self.cam, key, self.now)
            self.assertIsNone(alerts.isolate_block(self.cam, files[-1].stem, self.now))
        self.assertTrue(all(p.exists() for p in files))

    def test_resume_never_moves_replacement(self):
        key, (_, bad, _) = self.recovery_files()
        with patch.object(alerts, 'inspect_minute', side_effect=[42, None]):
            item = alerts.isolate_block(self.cam, key, self.now)
        bad.write_bytes(b'new video')
        with self.assertRaises(ValueError):
            alerts.finish_isolation(self.cam, item)
        self.assertEqual(bad.read_bytes(), b'new video')

if __name__ == '__main__':
    unittest.main()
