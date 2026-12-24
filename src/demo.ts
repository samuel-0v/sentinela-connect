import type {FastifyReply,FastifyRequest} from 'fastify';
import {readSecret,writePrivate,dataDir} from './config.js';
import fs from 'node:fs';
import path from 'node:path';

type Row={name:string;id:string;mode:string;host:string;deviceId:string};
export const demoComplete=()=>fs.existsSync(path.join(dataDir,'profiles.json'));
function rows():Row[]{
  return demoComplete()?JSON.parse(readSecret('profiles.json')):[{name:'Sala',id:'sala',mode:'rtsp',host:'',deviceId:''}];
}
// Only this allowlist is available in a simulation. Never call the recorder or providers.
export function demoApi(req:FastifyRequest,reply:FastifyReply){
  const route=req.method+' '+req.url.split('?')[0];
  reply.header('Cache-Control','no-store');
  switch(route){
    case 'GET /api/cameras':return reply.send(rows().map(r=>({...r,active:false,recording:false,
      modes:[r.mode],history:[],drive:demoComplete(),pending:0,unsent:0,autostart:false,retries:0})));
    case 'GET /api/setup':return reply.send({cameras:rows().map(r=>({...r,saved:!!r.host}))});
    case 'POST /api/setup/discover':return reply.send({devices:[{deviceId:'100001',online:true},{deviceId:'100002',online:true}]});
    case 'GET /api/setup/drive':return reply.send({available:true,connected:true,email:'demo@example.invalid',folder:'Sentinela',free:15e9});
    case 'POST /api/setup/cancel':return reply.send({ok:true});
    case 'POST /api/setup/save':{
      const input=(req.body as {cameras:Row[]})?.cameras;
      if(!Array.isArray(input)||!input.length)return reply.code(400).send({error:'Adicione uma câmera.'});
      const clean=input.map(({id,name,host,mode,deviceId})=>({id,name,host,mode,deviceId}));
      writePrivate('profiles.json',JSON.stringify(clean));
      return reply.send({ok:true});
    }
    case 'GET /api/playback':return reply.send({items:[]});
    default:return reply.code(403).send({error:'Esta ação não está disponível na simulação.'});
  }
}
