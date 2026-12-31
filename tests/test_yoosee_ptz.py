import asyncio,json,struct,sys,tempfile,time,uuid
from pathlib import Path
from types import SimpleNamespace as NS
from unittest import IsolatedAsyncioTestCase
from unittest.mock import Mock

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'src'))
import yoosee_ptz as ptz

class Control(IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        d=self.d=Path(tmp.name)
        (d/'ptz-local').mkdir(mode=0o700)
        (d/'cameras/camera2').mkdir(parents=True)
        (d/'source.json').write_text('{"deviceId":"11"}')
        (d/'cameras/camera2/source.json').write_text('{"deviceId":"22"}')
        (d/'ptz-local/enabled.json').write_text('{"sala":"11","camera2":"22"}')
        self.s=NS(alive=True,calls={},devices=[NS(device_id=i,online=True) for i in (11,22)])
        self.p=self.call(self.s,22)
        self.s.calls[22]=self.p
        self.b=ptz.Broker(self.s,self.p,d,self.call,int)

    def call(self,s,id):
        async def start():s.calls[id]=c
        async def close():del s.calls[id]
        async def units():
            self.p._received+=1
            yield 1
        def send(wire):
            self.sent=id
            self.data=json.loads(wire[20:])
            body=struct.pack('<4sBBH',ptz.MAGIC,0,2,10)+bytes([1,0,0,0])+wire[16:20]+bytes(2)
            c._on_records([(2,body)])
        c=NS(_session=s,_parser=NS(version=1),_step='streaming',_purpose='live view',
             _key=NS(encrypt_ecb=lambda x:x),_failed=asyncio.Future(),_received=1,
             _on_records=Mock(),_control=NS(dead=False,send=send),link_id=id,device_id=id,
             open=start,close=close,units=units)
        return c

    def req(self,cam='sala',direction='up'):
        return dict(camera=cam,id=str(uuid.uuid4()),time=int(time.time()),op='move',direction=direction)

    async def test_local(self):
        r=self.req()
        self.assertEqual(await self.b.responder(r),'answered')
        self.assertEqual(self.sent,11)
        self.assertAlmostEqual(self.b.until-time.monotonic(),2,delta=0.2)
        self.assertEqual(self.data['data']['dir'],2)
        self.assertEqual(list(self.s.calls),[22])
        self.b.until=0
        self.assertEqual(await self.b.responder(r),'busy')

    async def test_single_step_while_waiting_for_reply(self):
        # The temporary player must not repeat a step when a reply is delayed.
        temp=self.call(self.s,11)
        self.b.factory=Mock(return_value=temp)
        sent=asyncio.Event()
        original=temp._control.send
        temp._control.send=Mock(side_effect=lambda wire:sent.set())
        req=self.req(direction='down')
        task=asyncio.create_task(self.b.responder(req))
        await asyncio.wait_for(sent.wait(),1)
        await asyncio.sleep(0.45)
        self.assertEqual(await self.b.responder(self.req(direction='down')),'busy')
        temp._control.send.assert_called_once()
        wire=temp._control.send.call_args.args[0]
        self.assertEqual(json.loads(wire[20:]),{'data':{'dir':3,'touchType':0},'type':2})
        original(wire)
        self.assertEqual(await task,'answered')
        self.assertEqual(await self.b.responder(req),'busy')
        temp._control.send.assert_called_once()
        self.assertEqual(list(self.s.calls),[22])

    async def test_no_retry_after_missing_reply(self):
        temp=self.call(self.s,11)
        self.b.factory=Mock(return_value=temp)
        temp._control.send=Mock()
        req=self.req(direction='down')
        self.assertEqual(await self.b.responder(req),'unknown')
        self.assertEqual(await self.b.responder(req),'busy')
        temp._control.send.assert_called_once()
        self.assertEqual(list(self.s.calls),[22])

    async def test_remote(self):
        old=self.p._on_records
        self.b.factory=None
        self.assertEqual(await self.b.responder(self.req('camera2','right')),'answered')
        self.assertEqual(self.sent,22)
        self.assertIs(self.p._on_records,old)
        self.assertEqual(await self.b.responder(self.req()),'busy')

    async def test_reject(self):
        for r in (self.req('unknown'),self.req(direction='bad'),dict(self.req(),time=0)):
            self.assertIn(await self.b.responder(r),('invalid','offline'))
        (self.d/'source.json').write_text('{"deviceId":"22"}')
        self.assertEqual(await self.b.responder(self.req()),'offline')
        self.assertFalse(hasattr(self,'sent'))

    async def test_failure(self):
        self.p._control.send=Mock(side_effect=OSError())
        old=self.p._on_records
        self.assertEqual(await self.b.responder(self.req('camera2')),'unknown')
        self.assertIs(self.p._on_records,old)
        self.p._control.send.assert_called_once()

    async def test_unrelated(self):
        for b in (b'',b'123',bytes(16)):
            self.assertFalse(ptz.matches((2,b),1))

    def presence_fixture(self):
        from unittest.mock import AsyncMock
        s=self.s
        s._server=('localhost',123)
        s._pending={}
        s._next_seq=lambda:7
        s._session_id=1
        s._key=object()
        s._request=AsyncMock(return_value=(NS(body=b''),s._server))
        self.b.refresh_at=0
        return NS(FT_INIT_INFO=8,build_init_info=Mock(return_value=b''),
                  parse_init_info_resp=Mock(return_value=(0,[NS(device_id=i,online=True) for i in (11,22)])))

    async def test_presence_recovers_without_relogin(self):
        model=self.presence_fixture()
        self.s.devices[0].online=False
        self.assertIsNone(self.b.target('sala'))
        await self.b.refresh(model)
        await self.b.refresh(model)
        self.s._request.assert_awaited_once()
        self.assertEqual(self.b.target('sala'),11)
        self.assertFalse(self.s.devices[0].online)
        self.assertFalse(hasattr(self,'sent'))
        self.b.refresh_at=0
        model.parse_init_info_resp.return_value=(0,[self.s.devices[1]])
        await self.b.refresh(model)
        self.assertIsNone(self.b.target('sala'))

    async def test_presence_error(self):
        model=self.presence_fixture()
        for response in [(1,[]),(0,[]),(0,[self.s.devices[1]]*2)]:
            self.b.refresh_at=0
            model.parse_init_info_resp.return_value=response
            await self.b.refresh(model)
            self.assertIsNone(self.b.presence)
        self.b.refresh_at=0
        self.s._request.side_effect=TimeoutError()
        await self.b.refresh(model)
        self.assertEqual(self.b.target('camera2'),22)

    async def test_presence_deferred_during_control(self):
        model=self.presence_fixture()
        self.b.busy=True
        await self.b.refresh(model)
        self.b.busy=False
        self.s._pending[8]=True
        await self.b.refresh(model)
        self.s._request.assert_not_awaited()
