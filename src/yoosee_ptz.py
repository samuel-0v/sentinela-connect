"""Opt-in, local-only control for verified type-2, lens-zero V1 cameras."""
import asyncio
import fcntl
import json
import os
import socket
import stat
import struct
import time
import uuid
from contextlib import asynccontextmanager

DIRECTIONS = ('left', 'right', 'up', 'down')
MAGIC = b'\xff\xff\xff\x88'


def packet(call, direction, seq):
    body = json.dumps({'type': 2, 'data': {'dir': DIRECTIONS.index(direction), 'touchType': 0}},
                      separators=(',', ':')).encode()
    message = struct.pack('<BBHI', 1, 255, 0, seq) + body
    frame = struct.pack('<4sBBH', MAGIC, 0, 2, len(message)) + message
    return struct.pack('<BBH', 2, 2, len(frame)+4) + call._key.encrypt_ecb(frame)


def matches(record, seq):
    kind, body = record
    if kind != 2 or len(body) < 16:
        return False
    magic, lens, variant, size = struct.unpack_from('<4sBBH', body)
    offset = {2: 8, 3: 28}.get(variant)
    return (magic == MAGIC and lens == 0 and offset is not None and size >= 8
            and len(body) == offset+size and body[offset:offset+2] == b'\x01\x00'
            and struct.unpack_from('<I',body,offset+4)[0] == seq)


class Broker:
    def __init__(self, session, main, data, factory, video):
        self.session, self.main, self.data = session, main, data
        self.factory, self.video = factory, video
        self.busy = False
        self.until = 0
        self.seen = {}
        self.presence = None
        self.refresh_at = time.monotonic() + 20

    async def refresh(self, protocol=None):
        """Refresh PTZ presence only. Never replace the recorder's session or device list."""
        s, p = self.session, self.main
        if (self.busy or time.monotonic() < self.refresh_at or not s.alive
                or s.calls.get(p.link_id) is not p or p._step != 'streaming'):
            return
        self.refresh_at = time.monotonic() + 60
        try:
            if protocol is None:
                from yoosee_cloud.gwell import iot as protocol
            if protocol.FT_INIT_INFO in s._pending:
                return
            seq = s._next_seq()
            request = protocol.build_init_info(s._session_id, s._key, seq)
            frame, peer = await s._request(request, [s._server], protocol.FT_INIT_INFO,
                                           seq, 4, resend=5)
            error, devices = protocol.parse_init_info_resp(frame.body)
            ids = {d.device_id for d in devices}
            if (error or peer != s._server or p.device_id not in ids or len(ids) != len(devices)
                    or self.busy or not s.alive or s.calls.get(p.link_id) is not p):
                return
            self.presence = devices
            if self.target('sala') and self.target('camera2'):
                self.refresh_at = time.monotonic() + 180
        except Exception:
            # A failed presence query must leave the live stream and socket intact.
            return

    def target(self, camera):
        if camera not in ('sala','camera2'):
            return None
        s, p = self.session, self.main
        if (not s.alive or s.calls.get(p.link_id) is not p or p._step != 'streaming'
                or p._failed.done() or p._purpose != 'live view'):
            return None
        cfg = json.loads((self.data/'ptz-local/enabled.json').read_text())
        ids = {name:int(json.loads((self.data/file).read_text())['deviceId'])
               for name,file in [('sala','source.json'),('camera2','cameras/camera2/source.json')]}
        if (ids['camera2'] != p.device_id or ids['sala'] == p.device_id
                or cfg.get(camera) != str(ids[camera]) or ids[camera] <= 0
                or not any(d.device_id == ids[camera] and d.online
                           for d in (s.devices if self.presence is None else self.presence))):
            return None
        return ids[camera]

    async def responder(self, req):
        if not isinstance(req,dict):
            return 'invalid'
        camera = req.get('camera')
        try:
            target = self.target(camera)
        except (OSError,ValueError,KeyError,TypeError,AttributeError):
            return 'offline'
        if target is None:
            return 'offline'
        if req.get('op') == 'status':
            return 'ready'
        if (set(req) != {'camera','direction','id','op','time'} or req['op']!='move'
                or req['direction'] not in DIRECTIONS or type(req['time']) is not int
                or abs(time.time()-req['time'])>5):
            return 'invalid'
        try:
            if str(uuid.UUID(req['id'])) != req['id']:
                return 'invalid'
        except (TypeError,ValueError,AttributeError):
            return 'invalid'
        now=time.monotonic()
        self.seen={k:v for k,v in self.seen.items() if v>now}
        if self.busy or now < self.until or req['id'] in self.seen:
            return 'busy'
        self.busy=True
        self.seen[req['id']]=now+300
        try:
            async with asyncio.timeout(16):
                return await self.move(camera,target,req['direction'])
        except Exception:
            return 'unknown'
        finally:
            self.busy=False
            self.until=time.monotonic()+2

    async def move(self,camera,target,direction):
        s,p=self.session,self.main
        if len(s.calls)!=1:
            return 'busy'
        if target==p.device_id:
            return await self.step(p,camera,target,direction)
        c=self.factory(s,target)
        if c.link_id in s.calls or c.device_id!=target:
            return 'invalid'
        before=p._received
        try:
            async with asyncio.timeout(10):
                await c.open()
                async for u in c.units():
                    if isinstance(u,self.video) and p._received>before:
                        break
                else:
                    return 'offline'
            return await self.step(c,camera,target,direction)
        finally:
            if s.calls.get(c.link_id) is c:
                await c.close()

    async def step(self,c,camera,target,direction):
        if (c.device_id!=target or self.session.calls.get(c.link_id) is not c
                or c._session is not self.session or c._purpose!='live view'
                or c._step!='streaming' or c._parser.version!=1 or c._failed.done()
                or c._control.dead or self.target(camera)!=target):
            return 'offline'
        seq=time.monotonic_ns() & 0x7fffffff or 1
        answer=asyncio.Event()
        original=c._on_records
        def observe(records):
            original(records)
            if any(matches(r,seq) for r in records):
                answer.set()
        c._on_records=observe
        try:
            c._control.send(packet(c,direction,seq))
            await asyncio.wait_for(answer.wait(),4)
            return 'answered'
        finally:
            if c._on_records is observe:
                c._on_records=original

@asynccontextmanager
async def servir(pasta, controle):
    pasta.mkdir(mode=0o700,exist_ok=True)
    st=pasta.lstat()
    if not stat.S_ISDIR(st.st_mode) or st.st_uid!=os.getuid() or st.st_mode & 0o077:
        raise PermissionError('Diretório PTZ deve ser privado')
    caminho=pasta/'player.sock'
    tarefas=set()
    async def cliente(r,w):
        tarefa=asyncio.current_task()
        tarefas.add(tarefa)
        try:
            if len(tarefas)>4:
                return
            sock=w.get_extra_info('socket')
            _,uid,_=struct.unpack('3i',sock.getsockopt(socket.SOL_SOCKET,socket.SO_PEERCRED,12))
            if uid!=os.getuid():
                return
            linha=await asyncio.wait_for(r.readuntil(b'\n'),1)
            resposta=await controle.responder(json.loads(linha))
            w.write(json.dumps(resposta).encode()+b'\n')
            await asyncio.wait_for(w.drain(),1)
        except (OSError,ValueError,asyncio.IncompleteReadError,asyncio.LimitOverrunError,TimeoutError):
            pass
        finally:
            w.close()
            tarefas.discard(tarefa)
    # Todos os gravadores participantes mantêm a trava durante a vida do socket.
    with (pasta/'player.lock').open('a') as trava, socket.socket(socket.AF_UNIX,socket.SOCK_STREAM) as sock:
        fcntl.flock(trava,fcntl.LOCK_EX|fcntl.LOCK_NB)
        if caminho.is_socket() and not caminho.is_symlink():
            with socket.socket(socket.AF_UNIX,socket.SOCK_STREAM) as probe:
                probe.setblocking(False)
                try:
                    probe.connect(str(caminho))
                except ConnectionRefusedError:
                    caminho.unlink()
                else:
                    raise FileExistsError('Canal em uso')
        sock.bind(str(caminho))
        ino=caminho.stat().st_ino
        try:
            caminho.chmod(0o600)
            async with await asyncio.start_unix_server(cliente,sock=sock,limit=384):
                yield caminho
        finally:
            for t in list(tarefas):
                t.cancel()
            await asyncio.gather(*list(tarefas),return_exceptions=True)
            if caminho.exists() and caminho.lstat().st_ino==ino:
                caminho.unlink()



async def supervise(session,main,data,factory,video):
    broker=Broker(session,main,data,factory,video)
    try:
        async with servir(data/'ptz-local',broker):
            while session.alive and session.calls.get(main.link_id) is main:
                await asyncio.sleep(1)
                await broker.refresh()
    except Exception:
        import sys
        print('Canal PTZ indisponível',file=sys.stderr)
