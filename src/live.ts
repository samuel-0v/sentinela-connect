import {SharedHls,sharedEnabled} from './shared-live.js';
import {startRtc,stopRtc} from './rtc.js';
import {profile} from './panel.js';
import { cameraAudio, rtspInput } from './audio.js';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import { cameraHost, liveDir, root, setupDirs } from './config.js';
import { rtspFromProfile } from './rtsp.js';

import {lanAddress,sameLan} from './lan.js';
const sharedRtcEnabled=sharedEnabled && process.env.SENTINELA_SHARED_RTC==='1'
  && (!lanAddress || sameLan(lanAddress,lanAddress));
const rtcCameras=new Set((process.env.SENTINELA_SHARED_RTC_CAMERAS ?? 'sala').split(',').map(id=>id.trim()));
export const sharedHls = new SharedHls(liveDir,30000,sharedRtcEnabled ? lanAddress || '127.0.0.1' : undefined,rtcCameras);

type LiveSession = { process: ChildProcess; dir: string; lastAccess: number };
const sessions = new Map<string, LiveSession>();

function input(camera:ReturnType<typeof profile>,remote:boolean) {
  if(remote)return ['-i','pipe:0'];
  const host = camera.config.host || cameraHost;
  if (!host) throw Error('Configure o IP local da câmera para usar RTSP');
  const rtsp = rtspFromProfile(camera.dir, camera.config, host);
  return [...rtspInput,'-i',rtsp];
}

export function webRtc(quality:string,camera:ReturnType<typeof profile>,remote:boolean,offer:string,signal:AbortSignal){
  if(sharedEnabled)return sharedHls.offer(camera.id,quality==='main'?'main':'sub',offer,signal);
  return startRtc(input(camera,remote),remote?String(camera.config.deviceId || ''):undefined,quality==='main'?960:640,offer,signal);
}

export function startLive(quality: 'sub' | 'main' = 'sub', camera = profile(), remote = false) {
  setupDirs();
  if(sharedEnabled) return sharedHls.start(camera.id,quality);
  const id = crypto.randomBytes(16).toString('hex');
  const dir = path.join(liveDir, id);
  fs.mkdirSync(dir, { mode: 0o700 });
  const width = quality === 'main' ? 960 : 640;
  const args = ['-nostdin', '-hide_banner', '-loglevel', 'error', ...input(camera,remote),
    '-map', '0:v:0', ...cameraAudio, '-vf', `fps=10,scale=${width}:-2`, '-c:v', 'libx264', '-preset', 'ultrafast',
    '-crf', '30', '-pix_fmt', 'yuv420p', '-g', '20', '-keyint_min', '20', '-sc_threshold', '0',
    '-f', 'hls', '-hls_time', '2', '-hls_list_size', '6', '-hls_flags', 'delete_segments+append_list+omit_endlist+independent_segments',
    '-hls_segment_filename', path.join(dir, 'seg%05d.ts'), path.join(dir, 'index.m3u8')];
  const child = spawn('ffmpeg', args, { stdio: ['pipe','ignore','ignore'] });
  if(remote){
    const relay = spawn('python3',['-B',path.join(root,'src/yoosee.py'),'--stream'],{
      env:{...process.env,YOOSEE_DEVICE_ID:String(camera.config.deviceId || '')},stdio:['ignore','pipe','ignore']});
    child.stdin.on('error',()=>{});
    relay.stdout.pipe(child.stdin);
    relay.on('error',()=>child.kill());
    child.on('close',()=>relay.kill());
  }
  child.on('error',()=>sessions.delete(id));
  const session = { process:child, dir, lastAccess: Date.now() };
  sessions.set(id, session);
  child.on('close', () => { sessions.delete(id); setTimeout(() => fs.rmSync(dir, { recursive: true, force: true }), 60000); });
  return { id, playlist: `/api/live/${id}/index.m3u8` };
}

export function liveFile(id: string, name: string): string | null {
  if(sharedEnabled) return sharedHls.file(id,name);
  if (!/^[a-f0-9]{32}$/.test(id) || !/^(index\.m3u8|seg\d{5}\.ts)$/.test(name)) return null;
  const session = sessions.get(id);
  if (!session) return null;
  session.lastAccess = Date.now();
  const file = path.join(session.dir, name);
  return fs.existsSync(file) ? file : null;
}

export function stopLive(id: string): boolean {
  const session = sessions.get(id);
  if(sharedEnabled) return sharedHls.stop(id);
  if (!session) return stopRtc(id);
  session.process.kill('SIGTERM');
  sessions.delete(id);
  return true;
}

setInterval(() => {
  if(sharedEnabled) sharedHls.expire();
  for (const [id, session] of sessions) if (Date.now() - session.lastAccess > 45000) stopLive(id);
}, 15000).unref();
