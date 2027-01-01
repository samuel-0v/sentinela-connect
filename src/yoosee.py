"""Recebe a Sala por relay público em segmentos locais privados."""
import asyncio, errno, socket, ipaddress, logging, os, sys, time, types
from pathlib import Path

os.umask(0o077)
root = Path(__file__).resolve().parents[1] / "data" / "yoosee-test"
sys.path.insert(0, str(root))
package = types.ModuleType("yoosee_cloud")
package.__path__ = [str(root / "yoosee_cloud")]
sys.modules["yoosee_cloud"] = package
import sd_session
from yoosee_cloud.gwell.iot_session import IotAuthError, IotSession
from yoosee_cloud.gwell.iot_call import IotCall
from yoosee_cloud.gwell.av import VideoUnit
from yoosee_cloud.gwell.playback import units_fmp4

logging.disable(logging.CRITICAL)

async def record(folder, continuous=False, stream=False):
    account = sd_session.load()
    if not account:
        print("ALERTA_YOOSEE_SESSAO", file=sys.stderr, flush=True)
        raise RuntimeError("Sessão ausente")
    session = IotSession(account)
    try:
        try:
            await asyncio.wait_for(session.start(), 40)
        except IotAuthError:
            print("ALERTA_YOOSEE_SESSAO", file=sys.stderr, flush=True)
            raise
        device_id = int(os.getenv("YOOSEE_DEVICE_ID") or (root / "sala-id.txt").read_text().strip())
        camera = next((d for d in session.devices if d.device_id == device_id), None)
        if camera is not None and not camera.online:
            print("ALERTA_YOOSEE_CAMERA", file=sys.stderr, flush=True)
        if camera is None or not camera.online:
            raise RuntimeError("Câmera indisponível no Yoosee")
        ptz_task = None
        call = IotCall(session, camera.device_id)
        try:
            await asyncio.wait_for(call.open(), 45)
            addr, relay = call._path.result()
            if not relay or not ipaddress.ip_address(addr[0]).is_global:
                raise RuntimeError("Rota externa indisponível")
            print("Conectada por relay público", file=sys.stderr, flush=True)
            if stream and os.getenv("SENTINELA_CAMERA") == "camera2" and (root.parent/"ptz-local/enabled.json").exists():
                try:
                    from yoosee_ptz import supervise
                    ptz_task = asyncio.create_task(supervise(session,call,root.parent,IotCall,VideoUnit))
                except ImportError:
                    print("Canal PTZ indisponível",file=sys.stderr)
            async def packets():
                first = None
                async for item in call.units():
                    if isinstance(item, VideoUnit):
                        if first is None:
                            if not item.keyframe:
                                continue
                            first = item.pts
                            if not stream:
                                (folder / "start").write_text(str(int(time.time()*1000)))
                        if not continuous and item.pts - first >= 605000000:
                            break
                    if first is not None:
                        yield item
            if stream:
                async for chunk in units_fmp4(packets(), 0, "ffmpeg"):
                    sys.stdout.buffer.write(chunk)
                    sys.stdout.buffer.flush()
                return
            proc = await asyncio.create_subprocess_exec(
                "ffmpeg","-nostdin","-v","error","-xerror","-i","pipe:0",
                "-map","0:v:0","-map","0:a:0","-c","copy","-f","segment",
                "-segment_time","60","-reset_timestamps","1","-segment_list","clips.csv",
                "-segment_list_type","csv","%02d.mkv",cwd=folder,stdin=asyncio.subprocess.PIPE)
            try:
                async with asyncio.timeout(None if continuous else 680):
                    async for chunk in units_fmp4(packets(),0,"ffmpeg"):
                        proc.stdin.write(chunk)
                        await proc.stdin.drain()
            finally:
                proc.stdin.close()
                await proc.wait()
            if proc.returncode:
                raise RuntimeError("Falha do FFmpeg")
        finally:
            if ptz_task is not None:
                ptz_task.cancel()
                await asyncio.gather(ptz_task, return_exceptions=True)
            await call.close()
    finally:
        session.close()

if __name__ == "__main__":
    if sys.argv[1] == "--stream":
        try:
            asyncio.run(record(None, continuous=True, stream=True))
        except OSError as error:
            if isinstance(error, socket.gaierror) or error.errno in (errno.ENETDOWN, errno.ENETUNREACH):
                print("ALERTA_YOOSEE_REDE", file=sys.stderr, flush=True)
            raise
    else:
        asyncio.run(record(Path(sys.argv[1]).resolve(), "--continuous" in sys.argv))
