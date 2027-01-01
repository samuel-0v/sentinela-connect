import type {FastifyReply,FastifyRequest} from 'fastify';
import {cameraName} from './panel.js';
import {sendMkv} from './archive.js';
import {readSecret,writePrivate,dataDir,panelDemo,localDay,stamp} from './config.js';
import fs from 'node:fs';
import path from 'node:path';

type Row={name:string;id:string;mode:string;host:string;deviceId:string};
const hasProfiles=()=>fs.existsSync(path.join(dataDir,'profiles.json'));
export const demoComplete=()=>panelDemo||hasProfiles();
function rows():Row[]{
  if(hasProfiles())return JSON.parse(readSecret('profiles.json'));
  if(panelDemo)return [
    {id:'sala',name:'Entrada',mode:'rtsp',host:'',deviceId:''},
    {id:'camera2',name:'Pátio',mode:'yoosee',host:'',deviceId:''}
  ];
  return [{name:'Sala',id:'sala',mode:'rtsp',host:'',deviceId:''}];
}
const outageStart=Date.now();
const changes=new Map<string,{active?:boolean;autostart?:boolean;name?:string;mode?:string}>();
const panelRows=()=>rows().map(({id,name,mode},i)=>({
  id,name,mode,modes:i===0?['auto','rtsp','yoosee']:[mode],active:true,autostart:true,...changes.get(id)
}));
// Only this allowlist is available in a simulation. Never call the recorder or providers.
export function demoApi(req:FastifyRequest,reply:FastifyReply){
  const route=req.method+' '+req.url.split('?')[0];
  reply.header('Cache-Control','no-store');
  if(panelDemo){
    const now=Date.now(),minute=Math.floor(now/60000)*60000;
    const sampleTime=Math.floor(minute/1800000)*1800000;
    const iso=(time:number)=>new Date(time).toISOString();
    const sample=(file:string,mime:string)=>{
      const asset=path.join(dataDir,'fixtures',file);
      if(!fs.existsSync(asset))return reply.code(404).send();
      return reply.type(mime).send(fs.createReadStream(asset));
    };
    const elapsed=(now-outageStart)%120000;
    const offline=process.env.SENTINELA_DEMO_OUTAGE==='1'&&elapsed<60000;
    if(route==='GET /api/dashboard')return reply.send({services:['manager','web','guard','alerts','rec-sala','rec-camera2'].map(unit=>({
      unit,status:panelRows().some(d=>unit==='rec-'+d.id&&!d.active)?'paused':'running'
    })),android:true,uptime:184320,battery:{percent:62,plugged:false,rate:5.6,at:now,temperature:33.2},batteryHistory:Array.from({length:289},(_,i)=>{
      const h=i/12;
      const percent=h<8?78-h*5:h<12?38+(h-8)*10:h<21?78:(78-(h-21)*16/3);
      return {at:now-(288-i)*300000,percent:Math.round(percent),plugged:h>=8&&h<21,temperature:Math.round((33.2+Math.sin(h*Math.PI/3)*1.8+(h>=8&&h<12?4:0))*10)/10};
    }),
      storage:{free:42*2**30,total:128*2**30},memory:{free:1.6*2**30,total:4*2**30}});
    if(route==='GET /api/cameras')return reply.send(panelRows().map((camera,i)=>({
      ...camera,recording:camera.active&&!(offline&&i===1),observedAt:now,
      connection:{last:offline&&i===1?now-elapsed-65000:now-2000,reason:offline&&i===1?'session':'unknown',
        ...(offline&&i===1?{next:'yoosee',retryAt:now-elapsed+60000}:{}),
        gaps:[...(process.env.SENTINELA_DEMO_OUTAGE==='1'&&i===1&&camera.active?
          [{start:now-elapsed-65000,source:'yoosee',reason:'session',...(offline?{}:{end:now-elapsed+60000,returned:'yoosee'})}]:[]),
          {start:sampleTime-390000,end:sampleTime-310000,source:'rtsp',returned:'yoosee',reason:'camera'}]},
      drive:true,source:camera.mode,pending:0,unsent:i===1?2:0,
      latest:camera.active?now-3000:null,lastUpload:iso(minute-(i+2)*60000),retries:0,
      history:[{type:'upload',at:minute-(i+2)*60000}],simulated:true
    })));
    if(route.startsWith('POST /api/cameras/')){
      if(!req.headers.origin||req.headers['content-type']?.split(';')[0]!=='application/json')return reply.code(403).send({error:'Origem inválida'});
      const {id}=req.params as {id:string};
      const {action,name,mode}=(req.body||{}) as {action:string;name:string;mode:string};
      const cameras=panelRows(),target=cameras.find(c=>c.id===id);
      const state={...changes.get(id)};
      if(id==='@all'&&action==='pause'){
        for(const c of cameras)changes.set(c.id,{...changes.get(c.id),active:false});
        return reply.send({ok:true});
      }
      if(!target)return reply.code(404).send({error:'Câmera desconhecida.'});
      if(action==='rename'){
        try{state.name=cameraName(name)}catch{return reply.code(400).send({error:'Nome inválido.'})}
      }else if(action==='mode'&&target.modes.includes(mode))state.mode=mode;
      else if(action==='enable'||action==='disable')state.autostart=action==='enable';
      else if(['start','restart','stop'].includes(action))state.active=action!=='stop';
      else return reply.code(400).send({error:'Ação inválida.'});
      changes.set(id,state);
      return reply.send({ok:true});
    }
    if(route.startsWith('GET /api/dashboard/')&&route.endsWith('/frame')){
      const index=rows().findIndex(r=>r.id===(req.params as {id:string}).id);
      if(index<0)return reply.code(404).send();
      reply.header('X-Frame-Time',String(minute-60000));
      return sample(index%2?'entardecer.webp':'patio.webp','image/webp');
    }
    if(route==='GET /api/alerts')return reply.send({config:{enabled:false,topic:'',offlineMinutes:5,reminderMinutes:0,reportTime:'08:00',nightPercent:50,events:{battery:true,nightBattery:true,heat:true,power:true,powerLoss:true,drain:true,gap:true,
      offline:true,recovery:true,drive:true,auth:true,storage:true,stuck:true,corrupt:true,daily:true}},
      status:{updatedAt:iso(now),pending:0,lastError:'',incidents:[
        {camera:panelRows()[1]?.name||'',type:'drive',message:'Dois trechos aguardam envio. A gravação local continua.',startedAt:iso(sampleTime-315000),endedAt:null},
        {camera:panelRows()[0]?.name||'',type:'offline',message:'A conexão foi restabelecida após três minutos.',startedAt:iso(sampleTime-5400000),endedAt:iso(sampleTime-5220000)},
        {camera:panelRows()[1]?.name||'',type:'gap',message:'Possível lacuna de 1 min 12 s entre os arquivos de gravação.',startedAt:iso(sampleTime-7200000),endedAt:iso(sampleTime-7128000)},
        {camera:'',type:'powerLoss',message:'Provável queda de energia. O Wi-Fi caiu e duas câmeras pararam de gravar.',startedAt:iso(sampleTime-9000000),endedAt:iso(sampleTime-8280000)},
        {camera:'',type:'storage',message:'O espaço livre voltou ao nível esperado.',startedAt:iso(sampleTime-9600000),endedAt:iso(sampleTime-9000000)}
      ]}});
    if(route==='GET /api/demo-video')return sample('demonstracao.mp4','video/mp4');
    if(route==='GET /api/archive'){
      const {source,day,camera}=req.query as {source:string;day?:string;camera:string};
      if(!rows().some(r=>r.id===camera))return reply.code(400).send();
      const local=source==='local',step=local?60000:600000;
      const fixture=path.join(dataDir,'fixtures',local?'minute.mkv':'drive.mkv');
      const size=fs.statSync(fixture,{throwIfNoEntry:false})?.size;
      const anchor=Math.floor(now/step)*step;
      const times=Array.from({length:local?60:144},(_,i)=>anchor-(i+1)*step).reverse();
      if(!day)return reply.send({days:[...new Set(times.map(t=>localDay(new Date(t))))]});
      return reply.send({files:size?times.filter(t=>localDay(new Date(t))===day).map(start=>({
        id:stamp(new Date(start)),start,end:start+step,size
      })):[]});
    }
    if(route.startsWith('GET /api/media/original/')||route.startsWith('GET /api/archive/local/')){
      const {id}=req.params as {id:string};
      if(!/^\d{8}T\d{6}Z$/.test(id))return reply.code(404).send();
      return sendMkv(req,reply,path.join(dataDir,'fixtures',route.includes('/local/')?'minute.mkv':'drive.mkv'));
    }
    if(route==='GET /api/playback'){
      const {source,day}=req.query as {source:string;day:string};
      const first=source==='local'?minute-180000:Date.parse(day+'T12:00:00-03:00');
      if(!Number.isFinite(first))return reply.send({items:[]});
      return reply.send({source,day,items:Array.from({length:3},(_,i)=>({
        key:'demo-'+i,source,id:'demo',index:i,start:iso(first+i*60000),end:iso(first+i*60000+12000)
      }))});
    }
    if(route==='POST /api/media/prepare')return reply.send({state:'ready',url:'/api/demo-video'});
  }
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
      if(!panelDemo)writePrivate('profiles.json',JSON.stringify(clean));
      return reply.send({ok:true});
    }
    case 'GET /api/playback':return reply.send({items:[]});
    default:return reply.code(403).send({error:'Esta ação não está disponível na simulação.'});
  }
}
