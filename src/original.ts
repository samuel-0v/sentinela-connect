import fs from 'node:fs';
import path from 'node:path';
import type { Readable } from 'node:stream';
import type { FastifyInstance } from 'fastify';
import { authClient, getBundle } from './drive.js';
import { dataDir } from './config.js';

export function byteWindow(header:string|undefined,size:number){
  if(!header)return {start:0,end:size-1};
  const match=/^bytes=(\d*)-(\d*)$/.exec(header);
  if(!match||(!match[1]&&!match[2]))return null;
  const start=match[1]?Number(match[1]):Math.max(0,size-Number(match[2]));
  const end=match[1]&&match[2]?Math.min(size-1,Number(match[2])):size-1;
  return start<=end&&start<size?{start,end}:null;
}

async function openOriginal(id:string,start:number,end:number,size:number,signal:AbortSignal){
  const cached=path.join(dataDir,'cache',id+'.mkv');
  if(fs.statSync(cached,{throwIfNoEntry:false})?.size===size)
    return fs.createReadStream(cached,{start,end,signal});
  const result=await authClient().request<Readable>({
    url:'https://www.googleapis.com/drive/v3/files/'+id+'?alt=media',
    responseType:'stream',signal,headers:{Range:'bytes='+start+'-'+end,'Accept-Encoding':'identity'}
  });
  if(result.status!==206||result.headers.get('content-range')!=='bytes '+start+'-'+end+'/'+size){
    result.data.destroy();
    throw Error('Intervalo inesperado');
  }
  return result.data;
}

// Register after the panel authentication hook. Never return Drive URLs or tokens.
export function originalRoute(server:FastifyInstance,lookup=getBundle,open=openOriginal){
  server.get<{Params:{id:string}}>('/api/media/original/:id.mkv',async(req,reply)=>{
    const id=req.params.id;
    if(!/^[\w-]{1,200}$/.test(id))return reply.code(404).send();
    const controller=new AbortController();
    reply.raw.once('close',()=>controller.abort());
    try{
      const bundle=await lookup(id);
      const size=bundle.size;
      if(bundle.id!==id||!bundle.clips.length||!Number.isSafeInteger(size)||size<1)
        return reply.code(404).send();
      const range=req.headers.range;
      const window=byteWindow(range,size);
      if(!window)return reply.code(416).header('Content-Range','bytes */'+size).send();
      const {start,end}=window;
      controller.signal.throwIfAborted();
      const input=req.method==='HEAD'?null:await open(id,start,end,size,controller.signal);
      if(controller.signal.aborted){input?.destroy();return}
      reply.header('Accept-Ranges','bytes').header('Cache-Control','private, no-store')
        .type('video/x-matroska').header('Content-Length',String(end-start+1));
      if(range)reply.code(206).header('Content-Range','bytes '+start+'-'+end+'/'+size);
      return reply.send(input||undefined);
    }catch{
      if(!reply.sent&&!controller.signal.aborted)return reply.code(502).send({error:'Original indisponível'});
    }
  });
}
