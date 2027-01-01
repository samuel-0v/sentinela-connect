import os
import signal
import shutil
import subprocess
import tempfile
import time
import unittest
from unittest.mock import patch
from pathlib import Path

os.environ.setdefault('PREFIX','/usr')
import guard


class RecoveryTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.proc = self.root/'proc'
        self.data = self.root/'data'
        self.web = self.data/'services/web'
        self.web.mkdir(parents=True)
        (self.web/'run').write_text('#!/bin/sh\nexec sleep 120\n')
        (self.web/'run').chmod(0o700)
        self.w = guard.WebRecovery(self.root, self.proc)

    @patch('guard.subprocess.Popen')
    def test_manager_without_pidfile(self, start):
        p = self.proc/'31'
        p.mkdir(parents=True)
        (p/'cmdline').write_bytes(b'runsvdir\0'+bytes(self.data/'services')+b'\0')
        self.w.tick(0)
        self.w.tick(31)
        start.assert_not_called()
        self.assertEqual((self.data/'supervisor.pid').read_text().strip(),'31')

    @patch('guard.subprocess.Popen')
    def test_disabled_down_or_locked(self, start):
        for f in (self.data/'web-recovery.disabled',self.web/'down'):
            f.touch()
            self.w.tick(0)
            self.w.tick(35)
            f.unlink()
        (self.web/'supervise').mkdir()
        with (self.web/'supervise/lock').open('w') as lock:
            guard.fcntl.flock(lock,guard.fcntl.LOCK_EX)
            self.w.tick(40)
            self.w.tick(75)
        start.assert_not_called()

    @patch('guard.shutil.which',return_value='/test')
    @patch('guard.os.kill')
    @patch('guard.subprocess.Popen')
    def test_orphan_identity(self, start, kill, which):
        for pid, folder, cwd, args, fd in (
            (42,self.web,self.root,b'node\0src/server.js\0','1'),
            (43,self.web/'log',self.web/'log',b'svlogd\0-tt\0events\0','0')):
            (folder/'supervise').mkdir(parents=True)
            (folder/'supervise/pid').write_text(str(pid))
            p = self.proc/str(pid)
            (p/'fd').mkdir(parents=True)
            (p/'fd'/fd).symlink_to('pipe:[11]')
            (p/'cwd').symlink_to(cwd)
            (p/'cmdline').write_bytes(args)
            (p/'stat').write_text(str(pid)+' (test) S 1 '+'0 '*18)
        self.w.tick(0)
        self.w.tick(29)
        kill.assert_not_called()
        (self.proc/'42/cmdline').write_bytes(b'node\0src/recording.js\0')
        self.w.tick(31)
        kill.assert_not_called()
        (self.proc/'42/cmdline').write_bytes(b'node\0src/server.js\0')
        self.w.tick(92)
        kill.assert_not_called()
        self.w.tick(153)
        kill.assert_called_once_with(42,signal.SIGTERM)
        start.assert_not_called()

    @unittest.skipUnless(all(shutil.which(c) for c in ('runsvdir','runsv','sv')), 'runit unavailable')
    def test_real_runit(self):
        w = guard.WebRecovery(self.root,Path('/proc'))
        (self.data/'supervisor.pid').write_text('99999999')
        w.tick(0)
        w.tick(29)
        self.assertIsNone(w.child)
        w.tick(31)
        try:
            for _ in range(60):
                status = subprocess.run(['sv','status',str(self.web)],capture_output=True,timeout=2)
                if status.stdout.startswith(b'run:'):
                    break
                time.sleep(.1)
            self.assertTrue(status.stdout.startswith(b'run:'),status)
            pid = w.child.pid
            w.tick(100)
            self.assertEqual(w.child.pid,pid)
            self.assertTrue(guard.manager_for(Path('/proc')/str(pid),self.root))
            self.assertFalse(guard.can_start_web(self.root,Path('/proc')))
        finally:
            subprocess.run(['sv','-w','4','down',str(self.web)],capture_output=True)
            w.child.send_signal(signal.SIGHUP)
            w.child.wait(timeout=5)
