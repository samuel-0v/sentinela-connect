import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { isIPv4 } from 'node:net';
import type { FastifyInstance } from 'fastify';
import { trial, cookieName, cameraHost, cameraPaths, dataDir, root, validCameraKey, writePrivate } from './config.js';
import {cameraName, overview, profile, profiles} from './panel.js';
import {beginDrive,cancelDrive,driveCallback,driveDetails,saveDrive} from './setup-drive.js';
import { buildRtspUrl, normalizeRtspOptions } from './rtsp.js';
import { rtspInput } from './audio.js';

type Device={deviceId:string;online:boolean;yooseeName?:string};
const known=new Map<string,Set<string>>();
export function clearSetup(owner:string){
  known.delete(owner);
  cancelDrive(owner);
}
function discover(input:object):Promise<{devices?:Device[];error?:string}>{
  return new Promise((resolve,reject)=>{
    const child=execFile('python3',['-B',path.join(root,'src/discover.py')],{timeout:60000,env:{...process.env,SENTINELA_TRIAL:trial?'1':'0'}},(err,out)=>{
      if(err)return reject(Error('Yoosee indisponível'));
      try{resolve(JSON.parse(out));}catch{reject(Error('Resposta inválida'));}
    });
    child.stdin?.on('error',()=>{});
    child.stdin?.end(JSON.stringify(input));
  });
}
export function privateHost(value:string){
  return isIPv4(value) && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(value);
}
function existing(){
  const legacy=path.join(dataDir,'yoosee-test/sala-id.txt');
  return profiles().map(id=>{
    const {config}=profile(id);
    const saved=fs.existsSync(cameraPaths(id).password);
    const retentionDays = config.retentionDays === undefined ? (fs.existsSync(cameraPaths(id).file) ? 30 : 0) : Number(config.retentionDays);
    return {id,customName:!!config.name,name:config.name || (id==='sala'?'Sala':id==='camera2'?'Câmera 2':id),
      deviceId:String(config.deviceId || (id==='sala' && fs.existsSync(legacy)?fs.readFileSync(legacy,'utf8').trim():'')),
      host:config.host || (id==='sala' && saved?cameraHost:''),
      username:String(config.username || 'admin'), port:Number(config.port || 554), streamPath:String(config.streamPath || 'onvif1'),
      saved,mode:config.mode || 'rtsp',retentionDays};
  });
}
function yooseeAvailable(){
  // The remote library is deliberately kept outside the source tree and is
  // shared by trial/production sessions, matching src/yoosee.py.
  const base=path.join(root,'data','yoosee-test');
  return fs.existsSync(path.join(base,'yoosee_cloud','app_keys.json')) && fs.existsSync(path.join(base,'yoosee_cloud','gwell'));
}
type Draft=Omit<ReturnType<typeof existing>[number],"customName"|"username"|"port"|"streamPath"|"retentionDays">&{password?:string;username?:string;port?:number|string;streamPath?:string;retentionDays?:number|string};
export function planProfiles(rows:Draft[],current:Draft[],allowed:Set<string>){
  if(!Array.isArray(rows)||!rows.length||rows.length>32)throw Error();
  const seen=new Set<string>(),devices=new Set<string>();
  return rows.map(row=>{
    if(!validCameraKey(row.id)||seen.has(row.id))throw Error();
    seen.add(row.id);
    const prior=current.find(c=>c.id===row.id);
    if(!prior && !/^camera[1-9]\d*$/.test(row.id))throw Error();
    const name=cameraName(row.name);
    const {deviceId,host,mode,password}=row;
    if(typeof deviceId!=='string'||typeof host!=='string'||(host&&!privateHost(host)))throw Error();
    if(deviceId){
      if(!/^\d+$/.test(deviceId)||devices.has(deviceId)|| (prior?.deviceId!==deviceId&&!allowed.has(deviceId)))throw Error();
      devices.add(deviceId);
    }
    if(prior?.deviceId && deviceId!==prior.deviceId)throw Error();
    if(password!==undefined && (typeof password!=='string'||password.length>256||/[\r\n]/.test(password)))throw Error();
    if(!['rtsp','auto','yoosee'].includes(mode)|| (mode!=='rtsp'&&!deviceId))throw Error();
    if(mode!=='yoosee'&&!host)throw Error();
    const username=String(row.username || 'admin').trim();
    const port=row.port === undefined || row.port === '' ? 554 : Number(row.port);
    const streamPath=String(row.streamPath || 'onvif1').trim().replace(/^\/+/, '');
    const retentionDays=Number(row.retentionDays ?? (prior?.retentionDays ?? 0));
    if (retentionDays !== 0 && ![7,15,30,60,90].includes(retentionDays)) throw Error();
    if (row.id !== 'sala' && retentionDays !== (prior?.retentionDays ?? 0)) throw Error();
    normalizeRtspOptions({host:host || '127.0.0.1',username,port,streamPath});
    const changed=!!prior && (prior.host!==host || Number(prior.port || 554)!==port || String(prior.username || 'admin')!==username || String(prior.streamPath || 'onvif1')!==streamPath);
    if(host && (!(prior?.saved && !changed) || changed) && !password?.trim())throw Error();
    if(!host && password)throw Error();
    const paths=cameraPaths(row.id);
    return {paths,password,config:{name,mode,host:host||undefined,username,port,streamPath,retentionDays:row.id==='sala'?retentionDays:undefined,deviceId:deviceId||undefined}};
  });
}

let saving=false;
export function setupRoutes(server:FastifyInstance,port:number){
  server.get('/setup/google',async(req,reply)=>{
    const {state,code}=req.query as {state:string;code:string};
    const ok=await driveCallback(state,code).catch(()=>false);
    return reply.header('Cache-Control','no-store').header('Referrer-Policy','no-referrer').type('text/html').send(
      '<!doctype html><meta charset="utf-8"><title>Sentinela Connect</title><h1>Sentinela Connect</h1><p>'+
      (ok?'Conta autorizada. Volte ao assistente para revisar e salvar.':'Autorização cancelada ou expirada. Volte ao assistente e tente novamente.')+'</p>');
  });
  server.get('/api/setup',async(_req,reply)=>{const cameras=existing(); return reply.header('Cache-Control','no-store').send({cameras,retentionDays:cameras.find(c=>c.id==='sala')?.retentionDays ?? 0,yooseeAvailable:yooseeAvailable()});});
  server.get('/api/setup/drive',async(req,reply)=>{
    reply.header('Cache-Control','no-store');
    try{return await driveDetails(req.cookies[cookieName]!);}
    catch{return reply.code(502).send({error:'Não foi possível consultar o Drive. Tente novamente ou autorize a conta.'});}
  });
  server.post<{Params:{step:string}}>('/api/setup/:step',async(req,reply)=>{
    reply.header('Cache-Control','no-store');
    if(!req.headers.origin||!req.headers['content-type']?.startsWith('application/json'))return reply.code(403).send({error:'Origem inválida'});
    const owner=req.cookies[cookieName]!;
    const body=(req.body||{}) as {email:string;password:string;region:string;cameras:Draft[];folder:string;changed:boolean;credentials?:unknown;retentionDays?:number|string};
    const fail=(error:string)=>reply.code(400).send({error});
    switch(req.params.step){
      case 'discover':{
        if(!yooseeAvailable())return fail('Yoosee remoto não está instalado neste computador.');
        const {email,password,region}=body;
        if(email && (typeof email!=='string'||!email.includes('@')||typeof password!=='string'||!password||!/^[A-Z]{2}$/.test(region)))return fail('Confira as credenciais do Yoosee.');
        const result=await discover(email?{email,password,region}:{}).catch(()=>null);
        if(!result?.devices)return fail(result?.error||'Não foi possível consultar o Yoosee neste computador.');
        known.set(owner,new Set(result.devices.map(d=>d.deviceId)));
        return result;
      }
      case 'probe': {
        const probe=req.body as Partial<Draft>;
        let password=typeof probe.password==='string' ? probe.password : '';
        if(!password && typeof probe.id==='string' && validCameraKey(probe.id)) {
          const current=existing().find(x=>x.id===probe.id);
          const same=current && current.host===probe.host && Number(current.port||554)===(probe.port===undefined?554:Number(probe.port)) && String(current.username||'admin')===String(probe.username||'admin') && String(current.streamPath||'onvif1')===String(probe.streamPath||'onvif1');
          if(same)try{password=fs.readFileSync(cameraPaths(probe.id).password,'utf8').trim();}catch{}
        }
        if(typeof probe.host!=='string' || !privateHost(probe.host) || !password || /[\r\n]/.test(password)) return fail('Informe o endereço privado e a senha RTSP.');
        try {
          const rtsp=buildRtspUrl({host:probe.host,username:String(probe.username || 'admin'),password,port:probe.port,streamPath:probe.streamPath});
          const probeTransport=(transport:string[])=>new Promise<{video:boolean;audio:boolean}>((resolve,reject)=>execFile('ffprobe',['-v','error',...transport,'-show_entries','stream=codec_type','-of','csv=p=0','-i',rtsp],{timeout:15000,maxBuffer:16384},(err,out)=>{
            if(err)return reject(Error('Câmera indisponível'));
            const types=String(out).split(/\r?\n/).map(x=>x.trim()); resolve({video:types.includes('video'),audio:types.includes('audio')});
          }));
          const result=await probeTransport(rtspInput);
          if(!result.video)return fail('O fluxo RTSP não contém vídeo.');
          return {ok:true,...result};
        } catch { return reply.code(502).send({error:'Não foi possível testar o fluxo RTSP.'}); }
      }
      case 'google':
        try{return {url:await beginDrive(owner,port,body.credentials)};}
        catch{return fail('Configure o cliente OAuth Desktop do Google neste computador.');}
      case 'cancel-google':cancelDrive(owner);return {ok:true};
      case 'cancel':clearSetup(owner);return {ok:true};
      case 'save':{
        if(saving)return fail('Aguarde a conclusão do salvamento.');
        saving=true;
        try{
          const current=existing();
          const retentionDays=Number(body.retentionDays ?? current.find(c=>c.id==='sala')?.retentionDays ?? 0);
          if (![0,7,15,30,60,90].includes(retentionDays)) return fail('Retenção inválida.');
          const cameraRows=body.cameras.map(row=>row.id==='sala'?{...row,retentionDays}:row);
          const plan=planProfiles(cameraRows,current,known.get(owner)||new Set());
          const states=trial?[]:await Promise.all(profiles().map(overview));
          if(states.some(d=>d.active))return fail('Pause os gravadores antes de salvar as configurações.');
          if(typeof body.folder!=='string'||!body.folder.trim()||body.folder.length>80||/[\\/'\x00-\x1f]/.test(body.folder))return fail('Escolha um nome de pasta simples, sem barras ou aspas simples.');
          try{await saveDrive(owner,body.folder.trim(),body.email,body.changed);}
          catch{return fail('Verifique a autorização e escolha uma pasta privada com nome único no Meu Drive.');}
          for(const item of plan){
            fs.mkdirSync(item.paths.dir,{recursive:true,mode:0o700});
            if(item.password)writePrivate(path.relative(dataDir,item.paths.password),item.password);
            const old=fs.existsSync(item.paths.file)?JSON.parse(fs.readFileSync(item.paths.file,'utf8')):{};
            writePrivate(path.relative(dataDir,item.paths.file),JSON.stringify({...old,...item.config}));
          }
          known.delete(owner);
          return {ok:true};
        }catch{return fail('Confira os nomes, os dispositivos e os dados de RTSP. Atualize a busca se a sessão expirou.');}
        finally{saving=false;}
      }
      default:return fail('Etapa inválida');
    }
  });
}
