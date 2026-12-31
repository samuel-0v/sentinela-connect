import test from 'node:test';
import assert from 'node:assert/strict';
import {openFeed,type FeedOptions,type FeedStatus} from '../client/src/liveFeed.js';

const options:FeedOptions={camera:'sala',quality:'sub',shared:true,rtc:false,simulated:false};
function fakeVideo(){
  return Object.assign(new EventTarget(),{
    muted:false,src:'',loop:false,paused:true,load(){},removeAttribute(){this.src=''},
    async play(){this.paused=false},pause(){this.paused=true}
  }) as unknown as HTMLVideoElement;
}

test('a demonstração inicia duas câmeras silenciosas e as encerra separadamente sem usar a rede',async t=>{
  const fetchMock=t.mock.method(globalThis,'fetch',async()=>{throw Error('Rede inesperada')});
  const a=fakeVideo(),b=fakeVideo(),events:FeedStatus[]=[];
  const stopA=openFeed(a,{...options,simulated:true},event=>events.push(event));
  const stopB=openFeed(b,{...options,camera:'camera2',simulated:true},event=>events.push(event));
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(events.filter(e=>e.state==='ready').length,2);
  assert.ok(a.muted&&b.muted&&!a.paused&&!b.paused);
  stopA();assert.ok(a.paused&&!b.paused);stopB();
  assert.equal(fetchMock.mock.callCount(),0);
});

test('uma sessão HLS que chega depois de sair é liberada sem tocar no novo vídeo',async t=>{
  const calls:string[]=[],events:FeedStatus[]=[];
  let deliver!:(response:Response)=>void;
  const response=new Promise<Response>(resolve=>{deliver=resolve});
  t.mock.method(globalThis,'fetch',async(url:string,init:RequestInit)=>{
    calls.push(init.method+' '+url);
    return init.method==='DELETE'?new Response():response;
  });
  const video=fakeVideo();
  const stop=openFeed(video,options,event=>events.push(event));
  stop();video.src='novo';
  deliver(Response.json({id:'test-session',playlist:'/example.m3u8'}));
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(calls,['POST /api/live/start','DELETE /api/live/test-session']);
  assert.equal(video.src,'novo');
  assert.deepEqual(events.map(e=>e.state),['loading']);
});

test('falha ao iniciar uma câmera não encerra a outra',async t=>{
  t.mock.method(globalThis,'fetch',async()=>Response.json({error:'Indisponível'},{status:503}));
  const events:FeedStatus[]=[],a=fakeVideo(),b=fakeVideo();
  const stopA=openFeed(a,options,event=>events.push(event));
  const stopB=openFeed(b,{...options,simulated:true},()=>{});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(events.at(-1)?.state,'failed');
  assert.equal(b.paused,false);
  stopA();stopB();
});
