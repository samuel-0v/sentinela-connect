import {spawn, type ChildProcess} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import fs from 'node:fs';
import {request,type ClientRequest} from 'node:http';
import {createServer} from 'node:net';
import path from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {root} from './config.js';

const local='127.0.0.1';
function port(host:string){
  return new Promise<number>((resolve,reject)=>{
    const server=createServer();
    server.once('error',reject).listen(0,host,()=>{
      const addr=server.address();
      server.close();
      if(addr && typeof addr!=='string')resolve(addr.port);
      else reject(Error('Porta indisponível'));
    });
  });
}

// go2rtc 1.11 cannot revoke individual WHEP consumers. Isolate ICE per viewer.
export class Gateway {
  private child?:ChildProcess;
  private feed?:ClientRequest;
  private closed=false;
  private ready:Promise<string>;
  private password=randomBytes(24).toString('hex');
  private headers={Authorization:'Basic '+Buffer.from('live:'+this.password).toString('base64')};

  constructor(dir:string,host:string,private failed:()=>void){
    this.ready=this.open(dir,host);
    void this.ready.catch(()=>this.close());
  }
  private async open(dir:string,host:string){
    const [http,ice]=await Promise.all([port(local),port(host)]);
    if(this.closed)throw Error('Cancelado');
    const base='http://'+local+':'+http+'/api/';
    const work=fs.mkdtempSync(path.join(dir,'rtc-'));
    const config=path.join(work,'go2rtc.yaml');
    try{
      fs.writeFileSync(config,JSON.stringify({
        app:{modules:['api','mpeg','webrtc']},
        rtsp:{listen:''},
        api:{listen:local+':'+http,username:'live',password:this.password,local_auth:true},
        streams:{live:[]},
        webrtc:{listen:host+':'+ice,ice_servers:[],filters:{loopback:host===local,ips:[host],candidates:[host]}}
      }),{mode:0o600,flag:'wx'});
      this.child=spawn(path.join(root,'bin/go2rtc'),[],{cwd:work,stdio:'ignore'});
      this.child.once('error',()=>this.close()).once('close',()=>this.close());
      const deadline=Date.now()+12000;
      while(!this.closed && Date.now()<deadline){
        const res=await fetch(base+'streams?src=live',{headers:this.headers,redirect:'error',signal:AbortSignal.timeout(800)}).catch(()=>null);
        if(res?.ok){
          const info=await res.json() as {producers?:{medias?:string[]}[]};
          if(this.closed)break;
          if(!this.feed){
            this.feed=request(base+'stream.ts?dst=live',{method:'POST',headers:this.headers});
            this.feed.once('error',()=>this.close()).once('close',()=>this.close());
          }
          if(info.producers?.some(p=>p.medias?.some(m=>m.includes('H264'))))return base;
        }
        await wait(100);
      }
      throw Error('WebRTC sem mídia');
    }finally{fs.rmSync(work,{recursive:true,force:true})}
  }
  write(chunk:Buffer){
    if(!this.feed || this.closed)return;
    if(this.feed.writableLength>256*1024)this.close();
    else this.feed.write(chunk);
  }
  async answer(offer:string,signal:AbortSignal){
    const base=await this.ready;
    signal.throwIfAborted();
    if(this.closed)throw Error('WebRTC encerrado');
    const res=await fetch(base+'webrtc?src=live',{method:'POST',redirect:'error',
      headers:{...this.headers,'Content-Type':'application/sdp'},body:offer,
      signal:AbortSignal.any([signal,AbortSignal.timeout(5000)])});
    const sdp=await res.text();
    if(this.closed || !res.ok || !sdp.startsWith('v=0'))throw Error('Resposta WebRTC inválida');
    return sdp;
  }
  close(){
    if(this.closed)return;
    this.closed=true;
    this.feed?.destroy();
    this.child?.kill('SIGKILL');
    this.failed();
  }
}
