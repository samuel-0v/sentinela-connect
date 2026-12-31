import {test} from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import {randomUUID} from 'node:crypto';
import {playerRoutes,queryPlayer} from './player-ptz.js';

test('PTZ do player exige origem igual, alvo, direção e identificador explícitos', async()=>{
 const app=Fastify();
 playerRoutes(app,'/dev/null',async()=>null);
 const payload={camera:'camera2',direction:'left',id:randomUUID()};
 const options={method:'POST' as const,url:'/api/ptz/player',headers:{host:'localhost',origin:'http://localhost'},payload};
 try{
   assert.equal((await app.inject({...options,headers:{host:'localhost'}})).statusCode,403);
   assert.equal((await app.inject({...options,headers:{host:'localhost',origin:'http://other'}})).statusCode,403);
   for(const patch of [{camera:''},{direction:'constructor'},{id:'x'},{camera:'unknown'}]){
     assert.equal((await app.inject({...options,payload:{...payload,...patch}})).statusCode,400);
   }
   assert.equal((await app.inject(options)).statusCode,409);
   assert.equal(await queryPlayer('/dev/null','sala'),'offline');
 } finally {await app.close()}
});

test('Um clique antigo não troca de protocolo quando a fonte muda',async()=>{
 const app=Fastify();
 playerRoutes(app,'/dev/null',async id=>id==='sala'?{kind:'onvif',host:'local'}:{kind:'yoosee'});
 try{
   for(const [camera,url] of [['sala','/api/ptz/player'],['camera2','/api/ptz']]){
     const res=await app.inject({method:'POST',url,headers:{host:'localhost',origin:'http://localhost'},
       payload:{camera,direction:'left',id:randomUUID()}});
     assert.equal(res.statusCode,409);
     assert.match(res.json().error,/Fonte/);
   }
 }finally{await app.close()}
});

test('Níveis só são aceitos no ONVIF e não permitem duração arbitrária',async()=>{
 const app=Fastify();
 playerRoutes(app,'/dev/null',async()=>null);
 try{
   for(const [url,level] of [['/api/ptz',90000],['/api/ptz','constructor'],['/api/ptz',null],['/api/ptz/player','fine']]){
     const res=await app.inject({method:'POST',url:String(url),headers:{host:'localhost',origin:'http://localhost'},
       payload:{camera:'sala',direction:'left',id:randomUUID(),level}});
     assert.equal(res.statusCode,400);
   }
 }finally{await app.close()}
});

import {ptzStatus} from './player-ptz.js';
test('TV descobre o protocolo e só ONVIF tem nível',async()=>{
 const local=await ptzStatus('/dev/null','sala',{kind:'onvif',host:'local'});
 assert.equal(local.ptz?.defaultLevel,'wide');
 assert.equal(local.ptz?.endpoint,'/api/ptz');
 const remote=await ptzStatus('/dev/null','camera2',{kind:'yoosee'});
 assert.equal(remote.ptz?.ready,false);
 assert.equal(remote.ptz?.cooldownMs,2000);
 assert.equal(remote.ptz?.endpoint,'/api/ptz/player');
 assert.equal(remote.ptz?.levels,undefined);
 assert.equal((await ptzStatus('/dev/null','sala',null)).ptz,null);
});

test('TV e navegador compartilham a trava antes da resolução da fonte e após a parada',async t=>{
 const app=Fastify();
 const calls:string[]=[];
 t.mock.method(globalThis,'fetch',async (_url:unknown,init:RequestInit)=>{
   calls.push(String(init.body));
   return new Response(calls.length===1?'<ContinuousMoveResponse/>':'<StopResponse/>');
 });
 let release!:()=>void;
 const gate=new Promise<void>(r=>release=r);
 let started!:()=>void;
 const ready=new Promise<void>(r=>started=r);
 playerRoutes(app,'/dev/null',async()=>{started();await gate;return {kind:'onvif',host:'local'}});
 const send=(id:string=randomUUID(),url='/api/ptz')=>app.inject({method:'POST',url,headers:{host:'localhost',origin:'http://localhost'},payload:{camera:'sala',direction:'left',id}});
 try{
   const id=randomUUID();
   const first=send(id).then(r=>r);
   await ready;
   assert.equal((await send()).statusCode,429);
   assert.equal((await send(randomUUID(),'/api/ptz/player')).statusCode,429);
   release();
   assert.equal((await first).statusCode,200);
   assert.equal((await send()).statusCode,429);
   await new Promise(r=>setTimeout(r,550));
   assert.equal((await send(id)).statusCode,429);
   assert.equal(calls.length,2);
   assert.match(calls[0],/PT0.8S/);
   assert.match(calls[1],/<t:Stop>/);
 }finally{release();await app.close()}
});
