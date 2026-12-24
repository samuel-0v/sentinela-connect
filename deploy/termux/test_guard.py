import os
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
os.environ.setdefault("PREFIX", "/usr")
import guard

class GuardTest(unittest.TestCase):
    def test_only_stuck_fork(self):
        with TemporaryDirectory() as d:
            guard.PROC=Path(d)
            parent,child=Path(d)/'41',Path(d)/'42'
            for proc,mode in [(parent,'00'),(child,'01')]:
                (proc/'fd').mkdir(parents=True)
                (proc/'fdinfo').mkdir()
                (proc/'fd/8').symlink_to('pipe:[11]')
                (proc/'fdinfo/8').write_text('flags: 020000'+mode)
                (proc/'exe').symlink_to(guard.NODE)
            (parent/'wchan').write_text('pipe_read')
            (parent/'cmdline').write_bytes(b'node\0src/recording.js\0')
            (parent/'cwd').symlink_to(guard.ROOT)
            (child/'status').write_text('PPid: 41\nThreads: 1')
            (child/'stat').write_text('1 '*22)
            (child/'wchan').write_text('futex_wait_queue')
            self.assertEqual(guard.stuck(41),(42,'1','pipe:[11]'))
            (child/'exe').unlink()
            (child/'exe').symlink_to('/usr/bin/ffmpeg')
            self.assertIsNone(guard.stuck(41))
            (child/'exe').unlink()
            (child/'exe').symlink_to(guard.NODE)
            (child/'fd/8').unlink()
            (child/'fd/8').symlink_to('pipe:[12]')
            self.assertIsNone(guard.stuck(41))
if __name__=='__main__':unittest.main()
