import {ptzVector,isStepLevel,onvifStep,type PtzTarget} from './ptz.js';
import {createConnection} from 'node:net';
import path from 'node:path';
import fs from 'node:fs';
import type {FastifyInstance} from 'fastify';

export function playerConfigured(dir:string) {
  return fs.existsSync(path.join(dir,'ptz-local','enabled.json'));
}
export function queryPlayer(dir:string, camera:string, step?:{direction:string;id:string}):Promise<string>{
  if(!['sala','camera2'].includes(camera)) return Promise.resolve('offline');
  return new Promise(resolve=>{
    const socket=createConnection(path.join(dir,'ptz-local','player.sock'));
    let data='';
    const done=(value:string)=>{socket.destroy();resolve(value)};
    socket.setTimeout(step?19000:1000,()=>done('offline'));
    socket.on('error',()=>done('offline'));
    socket.on('close',()=>resolve('offline'));
    socket.on('connect',()=>socket.write(JSON.stringify(step?
      {camera,op:'move',...step,time:Math.floor(Date.now()/1000)}:{camera,op:'status'})+'\n'));
    socket.on('data',chunk=>{
      data+=chunk;
      if(data.length>256)return done('offline');
      if(data.includes('\n')){
        try{done(JSON.parse(data))}catch{done('offline')}
      }
    });
  });
}
const cooldown={onvif:500,yoosee:2000};
const endpoints={onvif:'/api/ptz',yoosee:'/api/ptz/player'};

export async function ptzStatus(dir:string,camera:string,target:PtzTarget){
  const playerPtz=target?.kind==='yoosee'?await queryPlayer(dir,camera):undefined;
  const ptz=target ? {
    provider:target.kind, endpoint:endpoints[target.kind],
    ready:target.kind==='onvif'||playerPtz==='ready',
    cooldownMs:cooldown[target.kind],
    ...(target.kind==='onvif'?{defaultLevel:'wide',levels:['fine','normal','wide']}:{}),
  } : null;
  return {localPtz:target?.kind==='onvif',playerPtz,ptz};
}

export function playerRoutes(server:FastifyInstance,dir:string,resolve:(id:string)=>Promise<PtzTarget>){
  const recent=new Map<string,number>();
  const locked=new Set<string>();
  for(const kind of ['onvif','yoosee'] as const){
    server.post<{Body:{camera?:string;direction?:string;id?:string;level?:unknown}}>(endpoints[kind],async(req,reply)=>{
      if(!req.headers.origin || req.headers.origin!==req.protocol+'://'+req.headers.host ||
          !req.headers['content-type']?.startsWith('application/json'))
        return reply.code(403).send({error:'Origem inválida'});
      const {camera,direction,id,level='wide'}=req.body??{};
      if(!isStepLevel(level)||(kind==='yoosee' && req.body?.level!==undefined))
        return reply.code(400).send({error:'Nível de movimento inválido'});
      if(typeof camera!=='string'||!['sala','camera2'].includes(camera)||
         typeof direction!=='string'||!['left','right','up','down'].includes(direction)||
         typeof id!=='string'||!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id))
        return reply.code(400).send({error:'Comando inválido'});
      // Reserve before the async lookup so simultaneous clients never queue a second step.
      const now=performance.now();
      for(const [key,until] of recent)if(until<=now)recent.delete(key);
      if(locked.has(camera)||recent.has(id)||recent.has(camera))
        return reply.code(429).send({error:'Movimento em andamento ou repetido. Aguarde antes de tocar novamente.'});
      locked.add(camera);
      let sent=false;
      try{
        const target=await resolve(camera);
        if(!target||target.kind!==kind)return reply.code(409).send({error:'Fonte indisponível ou alterada. Aguarde a atualização do painel.'});
        if(target.kind==='yoosee'&&!playerConfigured(dir))return reply.code(409).send({error:'Controle desativado'});
        recent.set(id,performance.now()+300000);
        sent=true;
        const cooldownMs=cooldown[kind];
        if(target.kind==='onvif'){
          if(await onvifStep(target.host,ptzVector(direction)!,level))return {ok:true,cooldownMs};
          return reply.code(202).send({ok:false,unconfirmed:true,cooldownMs});
        }
        const result=await queryPlayer(dir,camera,{direction,id});
        if(result==='answered')return {ok:true,cooldownMs};
        if(result==='busy')return reply.code(429).send({error:'Aguarde alguns segundos antes de mover novamente.'});
        return reply.code(503).send({error:'Sem confirmação. Confira a imagem antes de tentar novamente.'});
      }finally{
        if(sent)recent.set(camera,performance.now()+cooldown[kind]);
        locked.delete(camera);
      }
    });
  }
}
