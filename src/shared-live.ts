import {Gateway} from './shared-rtc.js';
import { createInterface } from 'node:readline';
import { randomBytes, createHash } from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createServer, createConnection, type Socket } from 'node:net';
import type { Readable } from 'node:stream';

export const sharedEnabled = process.env.SENTINELA_SHARED_HLS === '1';
export type Quality = 'main' | 'sub';
const token = () => randomBytes(16).toString('hex');
const endpoint = (dir:string, camera:string) =>
  path.join(dir, createHash('sha256').update(camera).digest('hex').slice(0,16)+'.sock');

// The segment muxer remains synchronous. Only the optional TS copy may drop packets.
export function teeOutput(seconds:number) {
  const recording = '[onfail=abort:f=segment:segment_time='+seconds+
    ':segment_atclocktime=1:reset_timestamps=1:strftime=1:segment_format=matroska:segment_list=pipe\\\\:1:segment_list_type=flat]%Y%m%dT%H%M%SZ.mkv';
  return ['-n','-f','tee',recording+'|[onfail=ignore:f=mpegts:use_fifo=1:fifo_options=drop_pkts_on_overflow=1]pipe:3'];
}

// Some FFmpeg versions keep the TS output running when the first slave
// fails. Read complete lines, never treat a viewer failure as a disk fault.
export function watchRecorderErrors(stderr:Readable, failed:()=>void, log:(line:string)=>void) {
  let notified=false;
  createInterface({input:stderr}).on('line',line=>{
    if (!notified && /Slave (?:muxer #0 failed|'.*segment_format=matroska.*': error)|Error writing trailer of .*\.mkv/i.test(line)) {
      notified=true;
      failed();
    }
    log(line);
  });
}

// The recorder exclusively owns the socket inside the private data directory.
// Never pause the recorder's pipe for a slow or crashed consumer.
export function publishFeed(dir:string, camera:string, stream:Readable) {
  const socketPath = endpoint(dir,camera);
  const peers = new Set<Socket>();
  const server = createServer(peer => {
    if (peers.size >= 2) { peer.destroy(); return; }
    peers.add(peer);
    peer.on('error', () => peer.destroy());
    peer.on('close', () => peers.delete(peer));
  });
  stream.on('data', (chunk:Buffer) => {
    for (const peer of peers) {
      if (peer.writableLength > 256*1024) peer.destroy();
      else if (!peer.destroyed) peer.write(chunk);
    }
  });
  const stop = () => {
    for (const peer of peers) peer.destroy();
    if (server.listening) server.close();
  };
  stream.once('error', stop);
  stream.once('close', stop);
  server.on('error', () => console.warn('Distribuição local indisponível',camera));
  try {
    if (fs.lstatSync(socketPath,{throwIfNoEntry:false})?.isSocket()) fs.unlinkSync(socketPath);
    server.listen(socketPath, () => { if (stream.destroyed) stop(); });
  } catch { console.warn('Falha no canal local',camera); }
  return stop;
}

// WebRTC alone needs Opus. Copy the existing H.264 stream without decoding it.
function startOpus(out:Output) {
  const proc=spawn('ffmpeg',[
    '-nostdin','-v','error','-threads','1','-analyzeduration','500000','-probesize','500000',
    '-f','mpegts','-i','pipe:0','-map','0:v:0','-map','0:a:0?',
    '-c:v','copy','-c:a','libopus','-ar','48000','-ac','1','-b:a','32k',
    '-af','aresample=48000,asetpts=STARTPTS+N/SR/TB',
    '-f','mpegts','-pes_payload_size','0','-flush_packets','1','pipe:1'
  ],{cwd:out.dir,stdio:['pipe','pipe','ignore']});
  const failed=()=>{
    if(out.opus===proc) closeRtc(out);
  };
  proc.once('error',failed).once('close',failed);
  proc.stdin.on('error',failed);
  proc.stdout.on('error',failed).on('data',chunk=>{
    if(out.opus===proc) for(const gateway of out.rtc.values()) gateway.write(chunk);
  });
  return proc;
}

function closeRtc(out:Output){
  const proc=out.opus;
  out.opus=undefined;
  proc?.kill('SIGKILL');
  for(const gateway of out.rtc.values()) gateway.close();
}

type Output = {
  camera:string; quality:Quality; dir:string; viewers:Set<string>;
  child?:ChildProcess; idle?:NodeJS.Timeout; retry?:NodeJS.Timeout;
  opus?:ChildProcess; rtc:Map<string,Gateway>; hlsOnly?:boolean;
  failures:number; closed:boolean;
};
export class SharedHls {
  private outputs = new Map<string, Output>();
  private viewers = new Map<string,{output:Output; last:number}>();
  constructor(private dir:string, private grace=30000, private iceHost?:string,
    private rtcCameras?:ReadonlySet<string>) {}

  rtcEnabled(camera:string) {
    return !!this.iceHost && (!this.rtcCameras || this.rtcCameras.has(camera));
  }

  start(camera:string, quality:Quality) {
    const key = camera+'/'+quality;
    let out = this.outputs.get(key);
    if (!out) {
      const dir = path.join(this.dir,'hls-'+token());
      fs.mkdirSync(dir,{recursive:true,mode:0o700});
      out = {camera,quality,dir,rtc:new Map(),viewers:new Set(),failures:0,closed:false};
      this.outputs.set(key,out);
      this.encode(out);
    }
    clearTimeout(out.idle);
    const id = token();
    out.viewers.add(id);
    this.viewers.set(id,{output:out,last:Date.now()});
    return {id,playlist:'/api/live/'+id+'/index.m3u8'};
  }

  private encode(out:Output) {
    if (out.closed) return;
    const socket = createConnection(endpoint(this.dir,out.camera));
    const rtc=this.rtcEnabled(out.camera) && !out.hlsOnly;
    const hls='hls_time=2:hls_list_size=6:hls_start_number_source=epoch:hls_flags=delete_segments+append_list+omit_endlist+independent_segments+temp_file:hls_segment_filename=seg%d.ts';
    const child = spawn('ffmpeg',[
      '-nostdin','-v','error','-threads','2','-filter_threads','1','-analyzeduration','1000000',
      '-probesize','1000000','-f','mpegts','-i','pipe:0','-map','0:v:0','-map','0:a:0?',
      '-c:a:0','copy','-vf','fps=10,scale='+(out.quality==='main'?960:640)+':-2',
      '-c:v','libx264','-threads','2','-preset','ultrafast','-crf','30','-pix_fmt','yuv420p',
      '-g',rtc?'10':'20','-keyint_min',rtc?'10':'20','-sc_threshold','0',
      ...(rtc ? [
        '-tune','zerolatency','-profile:v','baseline','-f','tee',
        "[f=hls:"+hls+"]index.m3u8|[f=mpegts:onfail=ignore:pes_payload_size=0:flush_packets=1]pipe:1"
      ] : ['-f','hls','-hls_time','2','-hls_list_size','6','-hls_start_number_source','epoch',
        '-hls_flags','delete_segments+append_list+omit_endlist+independent_segments+temp_file',
        '-hls_segment_filename','seg%d.ts','index.m3u8'])
    ],{cwd:out.dir,stdio:['pipe','pipe','ignore']});
    // Always drain stdout, even during gateway startup or failure.
    child.stdout.on('data',chunk=>{
      const input=out.opus?.stdin;
      if(!input || input.destroyed)return;
      if(input.writableLength>256*1024)closeRtc(out);
      else input.write(chunk);
    });
    out.child = child;
    const terminate = () => {
      socket.destroy();
      child.kill('SIGTERM');
      setTimeout(()=>{if(child.exitCode===null && !child.signalCode) child.kill('SIGKILL');},2000).unref();
    };
    socket.setTimeout(20000,terminate);
    socket.on('error',()=>socket.destroy());
    socket.once('close',()=>child.stdin.end());
    child.stdin.on('error',()=>socket.destroy());
    child.on('error',()=>socket.destroy());
    socket.pipe(child.stdin);
    const started = Date.now();
    const watchdog=setInterval(()=>{
      const last=fs.statSync(path.join(out.dir,'index.m3u8'),{throwIfNoEntry:false})?.mtimeMs || 0;
      if(Date.now()-Math.max(started,last)>30000) terminate();
    },5000);
    child.once('close',()=>{
      clearInterval(watchdog);
      socket.destroy();
      out.child=undefined;
      closeRtc(out);
      if(rtc && !fs.existsSync(path.join(out.dir,'index.m3u8')))out.hlsOnly=true;
      if(out.closed) { this.clean(out); return; }
      out.failures=Date.now()-started>30000?0:out.failures+1;
      out.retry=setTimeout(()=>this.encode(out),Math.min(5000,500*2**Math.min(out.failures,4)));
    });
  }

  async offer(camera:string,quality:Quality,offer:string,signal:AbortSignal){
    signal.throwIfAborted();
    if(!this.iceHost || !this.rtcEnabled(camera) || !offer.startsWith('v=0') || offer.length>16384)throw Error('Oferta inválida');
    // Bound gateway memory across cameras and qualities, including pending offers.
    let peers=0;
    for(const output of this.outputs.values())peers+=output.rtc.size;
    if(peers>=10)throw Error('Limite WebRTC atingido');
    const {id}=this.start(camera,quality);
    const out=this.viewers.get(id)!.output;
    const cancel=()=>this.stop(id);
    signal.addEventListener('abort',cancel,{once:true});
    try{
      if(out.hlsOnly || !out.child)throw Error('WebRTC indisponível');
      const gateway=new Gateway(out.dir,this.iceHost,cancel);
      out.rtc.set(id,gateway);
      out.opus??=startOpus(out);
      const sdp=await gateway.answer(offer,signal);
      if(!this.keep(id))throw Error('Sessão encerrada');
      return {id,sdp};
    }catch(error){cancel();throw error}
    finally{signal.removeEventListener('abort',cancel)}
  }
  keep(id:string){
    const viewer=this.viewers.get(id);
    if(!viewer?.output.rtc.has(id))return false;
    viewer.last=Date.now();
    return true;
  }
  file(id:string,name:string) {
    const viewer=this.viewers.get(id);
    if(!viewer || viewer.output.rtc.has(id) || !/^(index\.m3u8|seg\d+\.ts)$/.test(name)) return null;
    viewer.last=Date.now();
    const file=path.join(viewer.output.dir,name);
    return fs.existsSync(file)?file:null;
  }
  stop(id:string) {
    const viewer=this.viewers.get(id);
    if(!viewer) return false;
    this.viewers.delete(id);
    const out=viewer.output;
    out.viewers.delete(id);
    const gateway=out.rtc.get(id);
    if(gateway){
      out.rtc.delete(id);
      gateway.close();
      if(!out.rtc.size)closeRtc(out);
    }
    if(!out.closed && !out.viewers.size) out.idle=setTimeout(()=>this.dispose(out),this.grace);
    return true;
  }
  expire(now=Date.now()) {
    for(const [id,v] of this.viewers) if(now-v.last>45000) this.stop(id);
  }
  stats(camera:string) {
    const outputs=[...this.outputs.values()].filter(x=>x.camera===camera);
    return {viewers:outputs.reduce((n,o)=>n+o.viewers.size,0),encoders:outputs.filter(o=>o.child?.pid).length};
  }
  private clean(out:Output) {
    fs.rm(out.dir,{recursive:true,force:true},()=>{});
  }
  private dispose(out:Output) {
    out.closed=true;
    closeRtc(out);
    clearTimeout(out.idle);
    clearTimeout(out.retry);
    this.outputs.delete(out.camera+'/'+out.quality);
    if(out.child) out.child.kill('SIGKILL');
    else this.clean(out);
  }
  close() {
    for(const out of this.outputs.values()) this.dispose(out);
    this.viewers.clear();
  }
}
