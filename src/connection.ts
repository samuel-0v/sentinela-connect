import {createInterface} from 'node:readline';
import type {Readable} from 'node:stream';
import fs from 'node:fs';
import path from 'node:path';
import type {Source} from './sources.js';

type Reason='camera'|'network'|'session'|'storage'|'unknown';
type Gap={paused?:boolean;start:number;end?:number;source:Source;returned?:Source;reason:Reason};
type State={last?:number;source?:Source;next?:Source;retryAt?:number;reason:Reason;gaps:Gap[];started:number;stopped?:boolean};
const silent=45000;
const filename=(dir:string)=>path.join(dir,'connection.json');
const source=(s:unknown):s is Source=>s==='rtsp'||s==='yoosee';
const time=(t:unknown):t is number=>typeof t==='number'&&Number.isSafeInteger(t)&&t>0;
const reason=(r:unknown):Reason=>r==='camera'||r==='network'||r==='session'||r==='storage'?r:'unknown';

// Only normalized diagnostics are persisted or returned to the client.
export function readConnection(dir:string):State|undefined {
  try {
    const s=JSON.parse(fs.readFileSync(filename(dir),'utf8'));
    if(!time(s.started)||!Array.isArray(s.gaps))return;
    return {started:s.started,stopped:s.stopped===true,last:time(s.last)?s.last:undefined,
      source:source(s.source)?s.source:undefined,next:source(s.next)?s.next:undefined,
      retryAt:time(s.retryAt)?s.retryAt:undefined,reason:reason(s.reason),
      gaps:s.gaps.slice(0,30).filter((g:Gap)=>time(g.start)&&source(g.source)).map((g:Gap)=>({
        start:g.start,paused:g.paused===true||undefined,end:time(g.end)?g.end:undefined,source:g.source,
        returned:source(g.returned)?g.returned:undefined,reason:reason(g.reason)
      }))};
  }catch{return}
}

export function diagnostic(line:string,from:Source):Reason {
  if(/No space left on device|Read-only file system/i.test(line))return 'storage';
  if(from==='yoosee'&&line==='ALERTA_YOOSEE_SESSAO')return 'session';
  if(from==='yoosee'&&line==='ALERTA_YOOSEE_REDE')return 'network';
  if(from==='yoosee'&&line==='ALERTA_YOOSEE_CAMERA')return 'camera';
  if(/Network is unreachable|Network is down|ENETUNREACH/i.test(line))return 'network';
  if(from==='rtsp'&&/Connection refused|No route to host|DESCRIBE failed: 404/i.test(line))return 'camera';
  return 'unknown';
}

export class Connection {
  private data:State;
  private written=0;
  constructor(private dir:string,now=Date.now()){
    const saved=readConnection(dir);
    this.data={started:now,reason:'unknown',gaps:saved?.gaps??[],last:saved?.last,source:saved?.source};
    if(saved?.stopped)this.data.last=undefined;
  }
  private save(now:number){
    const file=filename(this.dir);
    try {
      fs.writeFileSync(file+'.tmp',JSON.stringify(this.data),{mode:0o600});
      fs.renameSync(file+'.tmp',file);
      this.written=now;
    } catch { /* Losing diagnostics must never interrupt capture. */ }
  }
  private gap(now:number){
    const s=this.data;
    if(s.gaps[0]&&!s.gaps[0].end)return false;
    if(!s.source||now-(s.last??s.started)<silent)return false;
    s.gaps.unshift({start:s.last??s.started,source:s.source,reason:s.reason});
    s.gaps.length=Math.min(30,s.gaps.length);
    return true;
  }
  attempt(from:Source,now=Date.now()){
    const s=this.data;
    if(!s.last)s.source=from;
    s.next=from;s.retryAt=undefined;
    this.gap(now);this.save(now);
  }
  failure(cause:Reason){
    const s=this.data;
    if(cause==='unknown'||(s.reason==='session'&&cause!=='storage'))return;
    if(s.reason===cause)return;
    s.reason=cause;
    if(s.gaps[0]&&!s.gaps[0].end)s.gaps[0].reason=cause;
    this.save(Date.now());
  }
  retry(next:Source,until:number,now=Date.now()){
    this.data.retryAt=until;this.data.next=next;
    this.gap(now);this.save(now);
  }
  tick(now=Date.now()){if(this.gap(now))this.save(now)}
  frame(from:Source,now=Date.now()){
    const s=this.data;
    this.gap(now);
    const gap=s.gaps[0];
    const changed=!s.last||s.source!==from||s.next!==undefined||s.reason!=='unknown';
    if(gap&&!gap.end){gap.end=now;gap.returned=from}
    s.last=now;s.source=from;s.next=undefined;s.retryAt=undefined;s.reason='unknown';
    if(changed||now-this.written>=15000)this.save(now);
  }
  stop(now=Date.now()){
    const gap=this.data.gaps[0];
    if(gap&&!gap.end){gap.paused=true;gap.end=now}
    this.data.stopped=true;
    this.data.next=undefined;this.data.retryAt=undefined;
    this.save(now);
  }
}

export const progressArgs=['-stats_period','2','-progress','pipe:4'];
export function watchProgress(input:Readable,onFrame:()=>void){
  let frames=0;
  createInterface({input}).on('line',line=>{
    if(!line.startsWith('frame='))return;
    const count=Number(line.slice(6));
    if(count>frames){frames=count;onFrame()}
  });
}
