import {spawn,type ChildProcess} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {createServer} from 'node:net';
import {setTimeout as wait} from 'node:timers/promises';
import fs from 'node:fs';
import path from 'node:path';
import {root,liveDir} from './config.js';

const local='127.0.0.1';
const sessions=new Map<string,{children:ChildProcess[],last:number}>();
export function stopRtc(id:string){
  const s=sessions.get(id);
  if(!s)return false;
  sessions.delete(id);
  for(const child of s.children)if(child.exitCode===null&&!child.signalCode){
    child.kill();
    setTimeout(()=>{if(child.exitCode===null&&!child.signalCode)child.kill('SIGKILL')},2000).unref();
  }
  return true;
}
export function touchRtc(id:string){
  const s=sessions.get(id);
  if(!s)return false;
  s.last=Date.now();return true;
}
setInterval(()=>{for(const [id,s] of sessions)if(Date.now()-s.last>45000)stopRtc(id)},5000).unref();

function port(){
  return new Promise<number>((resolve,reject)=>{
    const server=createServer();
    server.on('error',reject).listen(0,local,()=>{
      const address=server.address();
      server.close();
      if(address && typeof address!=='string')resolve(address.port);
      else reject(Error('Porta indisponível'));
    });
  });
}

export async function startRtc(input:string[],device:string|undefined,width:number,offer:string,signal:AbortSignal){
  if(sessions.size>=6 || !offer.startsWith('v=0'))throw Error('Oferta inválida');
  const id=randomBytes(16).toString('hex');
  const children:ChildProcess[]=[];
  sessions.set(id,{children,last:Date.now()});
  const cleanup=()=>stopRtc(id);
  signal.addEventListener('abort',cleanup,{once:true});
  function watch(child:ChildProcess){
    children.push(child);
    child.once('error',cleanup).once('close',cleanup);
  }
  const work=path.join(liveDir,id+'-rtc');
  const config=path.join(work,'go2rtc.yaml');
  try{
    const [http,rtsp,ice]=await Promise.all([port(),port(),port()]);
    if(signal.aborted)throw Error('Cancelado');
    const password=randomBytes(24).toString('hex');
    const headers={Authorization:'Basic '+Buffer.from('live:'+password).toString('base64')};
    const base='http://'+local+':'+http+'/api/';
    fs.mkdirSync(work,{mode:0o700});
    fs.writeFileSync(config,JSON.stringify({
      modules:['api','rtsp','webrtc','streams'],
      api:{listen:local+':'+http,username:'live',password,local_auth:true},
      rtsp:{listen:local+':'+rtsp},streams:{[id]:[]},
      webrtc:{listen:local+':'+ice,ice_servers:[],candidates:[local+':'+ice],filters:{loopback:true,ips:[local]}}
    }),{mode:0o600,flag:'wx'});
    const gateway=spawn(path.join(root,'bin/go2rtc'),[],{cwd:work,stdio:'ignore'});
    watch(gateway);
    gateway.once('close',()=>fs.rmSync(work,{recursive:true,force:true}));
    async function ready(media:boolean){
      const deadline=Date.now()+(media?24000:10000);
      while(sessions.has(id)&&Date.now()<deadline){
        const res=await fetch(base+'streams?src='+id,{headers,signal:AbortSignal.timeout(1000)}).catch(()=>null);
        if(res?.ok){
          const info=await res.json() as {producers?:{medias?:string[]}[]};
          if(!media||info.producers?.some(p=>p.medias?.length))return;
        }
        await wait(150);
      }
      throw Error(media?'Fonte sem mídia':'Servidor indisponível');
    }
    await ready(false);
    if(!sessions.has(id))throw Error('Cancelado');
    const encoder=spawn('ffmpeg',['-hide_banner','-loglevel','error','-nostdin','-analyzeduration','600000','-probesize','524288',...input,
      '-map','0:v:0','-map','0:a:0?','-vf','fps=15,scale='+width+':-2','-c:v','libx264','-preset','ultrafast','-tune','zerolatency',
      '-profile:v','baseline','-pix_fmt','yuv420p','-crf','24','-g','12','-bf','0','-threads','2',
      '-c:a','libopus','-ar','48000','-ac','1','-b:a','32k','-af','aresample=async=1000',
      '-f','rtsp','-muxdelay','0.05','-rtsp_transport','tcp','rtsp://'+local+':'+rtsp+'/'+id],{stdio:['pipe','ignore','ignore']});
    watch(encoder);
    encoder.stdin.on('error',cleanup);
    if(device){
      const relay=spawn('python3',['-B',path.join(root,'src/yoosee.py'),'--stream'],{
        env:{...process.env,YOOSEE_DEVICE_ID:device},stdio:['ignore','pipe','ignore']});
      watch(relay);relay.stdout.pipe(encoder.stdin);
    }
    await ready(true);
    if(!sessions.has(id))throw Error('Cancelado');
    const res=await fetch(base+'webrtc?src='+id,{method:'POST',headers:{...headers,'Content-Type':'application/sdp'},
      body:offer,signal:AbortSignal.timeout(6000)});
    const sdp=await res.text();
    if(!res.ok||!sdp.startsWith('v=0')||!touchRtc(id))throw Error('Resposta inválida '+res.status);
    return {id,sdp};
  }catch(error){cleanup();throw error}
  finally{signal.removeEventListener('abort',cleanup);fs.rmSync(config,{force:true});if(!children.length)fs.rmSync(work,{recursive:true,force:true})}
}
