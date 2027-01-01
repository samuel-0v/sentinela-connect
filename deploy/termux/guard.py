"""Guard stalled forks and restore missing web supervision without touching live services."""
import os
import fcntl
import shutil
import subprocess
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



def process_exists(proc):
    try:
        return (proc/'stat').read_text().rsplit(')', 1)[1].split()[0] != 'Z'
    except FileNotFoundError:
        return False


def manager_for(proc, root):
    try:
        args = (proc/'cmdline').read_bytes().rstrip(b'\0').split(b'\0')
        return any(os.path.basename(a) == b'runsvdir' for a in args[:2]) and any(
            os.fsencode(root/'data'/name) in args for name in ('services', 'web-supervision', 'web-recovery'))
    except OSError:
        return False


def service_locks_free(web):
    for folder in (web, web/'log'):
        lock = folder/'supervise/lock'
        if lock.exists():
            try:
                with lock.open('rb') as f:
                    fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                return False
    return True


def orphan(proc, folder, cwd, command, args):
    pid = int((folder/'supervise/pid').read_text())
    if pid <= 1:
        return None
    process = proc/str(pid)
    stat = (process/'stat').read_text().rsplit(')', 1)[1].split()
    argv = (process/'cmdline').read_bytes().rstrip(b'\0').split(b'\0')
    if (stat[1] != '1' or (process/'cwd').resolve() != cwd or
            len(argv)-len(args) not in (1, 2) or argv[-len(args):] != args or
            any(os.path.basename(a) != command for a in argv[:-len(args)])):
        return None
    return pid, stat[19]


def detached_web(root, proc):
    # A complete identity match is required twice before a graceful handoff.
    web = root/'data/services/web'
    if (web/'down').exists() or not service_locks_free(web):
        return None
    try:
        node = orphan(proc, web, root, b'node', [b'src/server.js'])
        logger = orphan(proc, web/'log', web/'log', b'svlogd', [b'-tt', b'events'])
        if node and logger:
            stream = os.readlink(proc/str(node[0])/'fd/1')
            if stream.startswith('pipe:[') and stream == os.readlink(proc/str(logger[0])/'fd/0'):
                return node
    except (OSError, ValueError, IndexError):
        pass
    return None


def can_start_web(root, proc):
    web = root/'data/services/web'
    if not (web/'run').is_file() or (web/'down').exists() or not service_locks_free(web):
        return False
    for folder in (web, web/'log'):
        pidfile = folder/'supervise/pid'
        if pidfile.exists():
            pid = pidfile.read_text().strip()
            if pid and (not pid.isdecimal() or process_exists(proc/pid)):
                return False
    # A missing runit pidfile alone does not establish that the panel exited.
    for p in proc.glob('[0-9]*'):
        try:
            argv = (p/'cmdline').read_bytes().rstrip(b'\0').split(b'\0')
            if any(os.path.basename(a) in (b'server.js', b'server.ts') for a in argv) and (p/'cwd').resolve() == root:
                return False
        except OSError:
            continue
    return True


class WebRecovery:
    """Replace a missing manager without claiming other runit services."""
    def __init__(self, root, proc):
        self.root, self.proc = root, proc
        self.missing = None
        self.detached = None
        self.cooldown = 0
        self.child = None

    def tick(self, now):
        data = self.root/'data'
        if self.child:
            if self.child.poll() is None:
                return
            self.child = None
        if now < self.cooldown:
            return
        pidfile = data/'supervisor.pid'
        if (data/'web-recovery.disabled').exists() or (data/'services/web/down').exists():
            self.missing = None
            return
        pid = pidfile.read_text().strip() if pidfile.is_file() else ''
        if pid.isdecimal() and manager_for(self.proc/pid, self.root):
            self.missing = None
            return
        if self.missing is None:
            self.detached = detached_web(self.root, self.proc)
            self.missing = now
            return
        if now - self.missing < 30:
            return
        self.cooldown = now + 60
        with (data/'web-recovery.lock').open('a') as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            for p in self.proc.glob('[0-9]*'):
                if manager_for(p, self.root):
                    pidfile.write_text(p.name+'\n')
                    self.missing = None
                    return
            web = data/'services/web'
            if not (web/'run').is_file() or not os.access(web/'run', os.X_OK) or (web/'down').exists() or web.is_symlink():
                return
            area = data/'web-recovery'
            area.mkdir(mode=0o700, exist_ok=True)
            if area.is_symlink() or any(p.name != 'web' for p in area.iterdir()):
                return
            link = area/'web'
            if not link.is_symlink():
                link.symlink_to(web, target_is_directory=True)
            if link.resolve() != web or web.is_symlink():
                return
            if not can_start_web(self.root, self.proc):
                # Never terminate a working runsv, a recorder, or an unknown process.
                found = detached_web(self.root, self.proc)
                if not found or self.detached != found:
                    self.detached = found
                    return
                if not all(shutil.which(name) for name in ('runsvdir', 'runsv', 'svlogd', 'node')):
                    return
                os.kill(found[0], signal.SIGTERM)
                self.detached = None
                self.cooldown = now + 5
                return
            with (data/'supervisor.log').open('ab') as output:
                self.child = subprocess.Popen(['runsvdir', str(area)], cwd=self.root,
                    env={**os.environ, 'SENTINELA_TERMUX':'1', 'PORT':os.getenv('PORT','8765')},
                    stdin=subprocess.DEVNULL, stdout=output, stderr=subprocess.STDOUT, start_new_session=True)
            tmp = data/'supervisor.pid.new'
            tmp.write_text(str(self.child.pid)+'\n')
            tmp.replace(pidfile)
            print(time.strftime('%FT%T'), 'supervisão web iniciada', flush=True)
            self.missing = None

def monitor():
    recovery = WebRecovery(ROOT, PROC)
    seen = {}
    while True:
        now = time.monotonic()
        try:
            recovery.tick(now)
        except (OSError, ValueError, IndexError, RuntimeError):
            pass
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
