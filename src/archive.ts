import {open,readdir,lstat} from 'node:fs/promises';
import {constants} from 'node:fs';
import {join} from 'node:path';
import type {FastifyInstance,FastifyReply,FastifyRequest} from 'fastify';
import {cameraPaths,localDay,localRetentionMs,minuteSeconds,parseStamp} from './config.js';
import {byteWindow} from './original.js';
import {listDay,recordingDays} from './drive.js';
import {profiles} from './panel.js';

export function eligibleMinute(id:string,now:number){
  const at=parseStamp(id)?.getTime();
  return at!=null&&at>=now-localRetentionMs&&at<=now-10000?at:null;
}
export async function minuteIndex(dir:string,now=Date.now()){
  const names=await readdir(dir).catch((e:NodeJS.ErrnoException)=>{if(e.code==='ENOENT')return [];throw e});
  const rows:{id:string;start:number;end:number;size:number}[]=[];
  for(const name of names.sort()){
    if(!name.endsWith('.mkv'))continue;
    const id=name.slice(0,-4),start=eligibleMinute(id,now);
    if(start===null)continue;
    const stat=await lstat(join(dir,name)).catch(()=>null);
    if(!stat?.isFile()||stat.size<=1024||now-stat.mtimeMs<10000)continue;
    rows.push({id,start,size:stat.size,end:start+minuteSeconds*1000});
  }
  return rows.map((row,i)=>({...row,end:Math.min(row.end,rows[i+1]?.start??row.end)}));
}

export async function sendMkv(req:FastifyRequest,reply:FastifyReply,file:string,local=false){
  const handle=await open(file,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK).catch(()=>null);
  if(!handle)return reply.code(404).send();
  let owned=true;
  try{
    const stat=await handle.stat();
    if(!stat.isFile()||stat.size<=1024||local&&Date.now()-stat.mtimeMs<10000)return reply.code(404).send();
    const window=byteWindow(req.headers.range,stat.size);
    reply.header('Cache-Control','private, no-store').header('Accept-Ranges','bytes');
    if(!window)return reply.code(416).header('Content-Range','bytes */'+stat.size).send();
    const {start,end}=window;
    reply.type('video/x-matroska').header('Content-Length',String(end-start+1));
    if(req.headers.range)reply.code(206).header('Content-Range','bytes '+start+'-'+end+'/'+stat.size);
    if(req.method==='HEAD')return reply.send();
    const stream=handle.createReadStream({start,end});
    owned=false;return reply.send(stream);
  }finally{if(owned)await handle.close()}
}

export function archiveRoutes(server:FastifyInstance){
  server.get<{Querystring:{camera?:string;source?:string;day?:string}}>('/api/archive',async(req,reply)=>{
    const {camera,source,day}=req.query;
    reply.header('Cache-Control','private, no-store');
    if(!camera||!profiles().includes(camera)||!['drive','local'].includes(source||'')||
      (day!==undefined&&!/^\d{4}-\d\d-\d\d$/.test(day)))return reply.code(400).send();
    try{
      if(source==='local'){
        const files=await minuteIndex(cameraPaths(camera).minutes);
        if(!day)return {days:[...new Set(files.map(f=>localDay(new Date(f.start))))]};
        return {files:files.filter(f=>localDay(new Date(f.start))===day)};
      }
      if(!day)return {days:await recordingDays(camera)};
      const bundles=await listDay(day,camera,true);
      return {files:bundles.map(({id,start,end,size,clips})=>({id,start:Date.parse(start),end:Date.parse(end),size,
        clips:clips.map(({start,offset,duration})=>({start,offset,duration}))}))};
    }catch{return reply.code(502).send({error:'Gravações indisponíveis.'})}
  });
  server.get<{Params:{camera:string;id:string}}>('/api/archive/local/:camera/:id.mkv',async(req,reply)=>{
    const {camera,id}=req.params;
    if(!profiles().includes(camera)||eligibleMinute(id,Date.now())===null)return reply.code(404).send();
    return sendMkv(req,reply,join(cameraPaths(camera).minutes,id+'.mkv'),true);
  });
}
