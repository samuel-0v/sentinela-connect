"""Recover only a recorder's stuck fork before exec, never its running FFmpeg."""
import os
from pathlib import Path
import signal
import time

ROOT = Path(__file__).resolve().parent
PROC = Path('/proc')
NODE = (Path(os.environ['PREFIX']) / 'bin/node').resolve()


def pipes(proc, mode):
    for fd in (proc/'fd').iterdir():
        link = os.readlink(fd)
        if not link.startswith('pipe:['):
            continue
        for line in (proc/'fdinfo'/fd.name).read_text().splitlines():
            if line.startswith('flags:') and int(line.split()[1], 8) & 3 == mode:
                yield link


def stuck(pid):
    parent = PROC / str(pid)
    if (parent/'wchan').read_text().strip() != 'pipe_read':
        return
    if (parent/'exe').resolve() != NODE or (parent/'cwd').resolve() != ROOT:
        return
    if b'src/recording.js' not in (parent/'cmdline').read_bytes().split(b'\0'):
        return
    reading = set(pipes(parent, os.O_RDONLY))
    for child in PROC.glob('[0-9]*'):
        try:
            meta = dict(line.split(':', 1) for line in (child/'status').read_text().splitlines() if ':' in line)
            if int(meta['PPid']) != pid or int(meta['Threads']) != 1:
                continue
            if (child/'exe').resolve() != NODE or (child/'wchan').read_text().strip() not in ('futex_wait_queue','futex_wait_queue_me'):
                continue
            # The blocked fork owns the write end of the parent's exec notification pipe.
            common = reading.intersection(pipes(child, os.O_WRONLY))
            if len(common)==1:
                return int(child.name), (child/'stat').read_text().split()[21], common.pop()
        except (OSError,KeyError,ValueError,IndexError):
            continue


def monitor():
    seen = {}
    while True:
        now = time.monotonic()
        current = {}
        for service in (ROOT/'data/services').glob('rec-*'):
            try:
                pid = int((service/'supervise/pid').read_text())
                if pid<=1:
                    continue
                fork = stuck(pid)
                if not fork:
                    continue
                key = (pid, fork)
                current[key] = seen.get(key, now)
                if now-current[key] >= 45 and stuck(pid)==fork:
                    os.kill(fork[0], signal.SIGKILL)
                    print(time.strftime('%FT%T'),service.name,'auxiliar bloqueado encerrado',fork[0],flush=True)
            except (OSError,ValueError,IndexError):
                continue
        seen = current
        time.sleep(5)


if __name__=='__main__':
    monitor()
