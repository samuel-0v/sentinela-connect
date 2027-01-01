import {serviceHealth,termux} from './termux.js';
import {playerRoutes,playerConfigured,ptzStatus} from './player-ptz.js';
import {ptzTarget} from './ptz.js';
import {archiveRoutes} from './archive.js';
import {originalRoute} from './original.js';
import {sharedEnabled} from './shared-live.js';
import {serveLan,lanAddress} from './lan.js';
import {recentFrame,systemSummary} from './dashboard.js';
import {demoApi,demoComplete} from './demo.js';
import { clearSetup, setupRoutes } from './setup.js';
import { profiles, profile, overview, control, pauseRecorders } from './panel.js';
import fs from 'node:fs';
import path from 'node:path';
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import send from '@fastify/send';
import { initDemo,changePassword,firstRun, createAdmin, checkLogin, loginUsername, sessionCookie, validSession } from './auth.js';
import { trial,cookieName,demo,panelDemo,cameraHost, dataDir, localDay, root, setupDirs } from './config.js';
import { alertsRoutes } from './alerts.js';
import { listDay } from './drive.js';
import {touchRtc} from "./rtc.js";
import { sharedHls, webRtc, liveFile, startLive, stopLive } from './live.js';
import { preparePreview, previewFile, previewStatus } from './media.js';
import { listMinutes, localStatus } from './recording.js';

const server = Fastify({ logger: { level: 'warn' }, bodyLimit: 16384 });
const port = Number(process.env.PORT || (demo||trial?8767:8766));

const attempts = new Map<string, { count: number; reset: number }>();
setupDirs();
initDemo();
await server.register(cookie);
// The panel only serves built assets. Keep MIME, range and conditional HTTP
// handling in Fastify's sender without a directory listing or glob expansion.
const assetRoot = path.join(root, 'dist', 'assets');
server.get<{Params:{'*':string}}>('/assets/*', async (request,reply) => {
  const name = request.params['*'];
  if (!name.split('/').every(part => /^[a-zA-Z0-9_@-][a-zA-Z0-9_@.-]*$/.test(part))) {
    return reply.callNotFound();
  }
  const result = await send(request.raw, name, {root:assetRoot, dotfiles:'deny', index:false});
  if (result.type === 'directory') return reply.callNotFound();
  return reply.code(result.statusCode).headers(result.headers).send(result.stream);
});

server.addHook('onRequest', async (request, reply) => {
  const lan = request.protocol === 'https';
  const hosts = lan ? [lanAddress + ':' + port] : ['127.0.0.1:' + port, 'localhost:' + port];
  if (!lan && process.env.npm_lifecycle_event === 'dev') hosts.push('127.0.0.1:5173');
  const origin = request.headers.origin;
  if (!hosts.includes(request.headers.host || '') ||
      (origin && !hosts.some(host => origin === request.protocol + '://' + host))) {
    return reply.code(403).send({ error: 'Origem não permitida' });
  }
  reply.header('Referrer-Policy','no-referrer').header('X-Content-Type-Options','nosniff');
  reply.header('X-Frame-Options','SAMEORIGIN').header('Content-Security-Policy',"frame-ancestors 'self'; object-src 'none'; base-uri 'self'");
  if(request.url.startsWith('/api/'))reply.header('Cache-Control','private, no-store');
  if(request.protocol==='https' && (firstRun() || request.url.startsWith('/setup/google') || request.url.startsWith('/api/setup/google'))){
    return reply.code(403).send({error:'Configure o acesso inicial e autorize o Google no próprio celular.'});
  }
  if (!request.routeOptions.url?.startsWith('/api/') || request.url === '/api/login' || request.url === '/api/health') return;
  if (!validSession(request.cookies[cookieName],request.protocol==='https')) return reply.code(401).send({ error: 'Faça login' });
  if(panelDemo&&request.routeOptions.url==='/api/password')return reply.code(403).send({error:'Senha fixa na demonstração.'});
  if(trial){
    const route=request.url.split('?')[0];
    if(route==='/api/cameras' && request.method==='GET'){
      return reply.send(profiles().map(id=>({id,name:profile(id).config.name || 'Sala',active:false})));
    }
    if(!['/api/logout','/api/password','/api/me','/api/setup'].includes(route) && !route.startsWith('/api/setup/'))
      return reply.code(403).send({error:'O teste permite apenas configurar as contas e câmeras.'});
  }

});
if(demo)server.addHook('preHandler',async(request,reply)=>{
  if(request.routeOptions.url?.startsWith('/api/') && !['/api/me','/api/logout','/api/password','/api/health','/api/login'].includes(request.url))
    return demoApi(request,reply);
});

function targetFor(id:string,state:Awaited<ReturnType<typeof overview>>){
  return ptzTarget(id,state,profile(id).config,cameraHost,playerConfigured(dataDir));
}
if(!demo && !trial)playerRoutes(server,dataDir,async id=>profiles().includes(id)?targetFor(id,await overview(id)):null);
if(!demo)setupRoutes(server,port);
else {
  // Register only the simulator's endpoints so its authenticated preHandler runs.
  server.get('/api/setup',demoApi);
  server.get('/api/setup/drive',demoApi);
  for(const step of ['discover','save','cancel'])server.post('/api/setup/'+step,demoApi);
}
if (!demo && !trial) alertsRoutes(server, dataDir, path.join(root, 'dist', 'index.html'));
server.get('/api/health', async () => ({ ok: true,demo,panelDemo,trial,firstRun:firstRun() }));
server.post<{ Body: { username?: string; password?: string; create?: boolean } }>('/api/login', async (request, reply) => {
  const ip = request.ip;
  const state = attempts.get(ip) || { count: 0, reset: Date.now() + 60000 };
  if (Date.now() > state.reset) { state.count = 0; state.reset = Date.now() + 60000; }
  if (state.count >= 8) return reply.code(429).send({ error: 'Aguarde um minuto antes de tentar novamente' });
  const { username, password } = request.body || {};
  if(firstRun()){
    if(!request.body?.create || ![`http://127.0.0.1:${port}`,`http://localhost:${port}`].includes(request.headers.origin||''))
      return reply.code(403).send({error:'Crie a conta local neste computador.'});
    try{createAdmin(username||'',password||'');}
    catch{return reply.code(400).send({error:'Informe um usuário e uma senha com pelo menos 10 caracteres.'});}
  }
  if (typeof username !== 'string' || typeof password !== 'string' || !checkLogin(username, password,request.protocol==='https')) {
    state.count++; attempts.set(ip, state);
    return reply.code(401).send({ error: 'Usuário ou senha incorretos' });
  }
  attempts.delete(ip);
  reply.setCookie(cookieName, sessionCookie(request.protocol==='https'), { secure:request.protocol==='https',httpOnly: true, sameSite: 'strict', path: '/', maxAge: 43200 });
  return { ok: true, username };
});
server.post<{Body:{current:string;next:string}}>('/api/password',async(request,reply)=>{
  if(!request.headers.origin||!request.headers['content-type']?.startsWith('application/json'))
    return reply.code(403).send({error:'Origem inválida'});
  if(!changePassword(request.body?.current,request.body?.next,request.protocol==='https'))
    return reply.code(400).send({error:'Confira a senha atual e escolha uma senha diferente com 10 a 256 caracteres.'});
  clearSetup(request.cookies[cookieName]!);
  reply.setCookie(cookieName,sessionCookie(request.protocol==='https'),{secure:request.protocol==='https',httpOnly:true,sameSite:'strict',path:'/',maxAge:43200});
  return {ok:true};
});
server.post('/api/logout', async (_request, reply) => {
  clearSetup(_request.cookies[cookieName]!);
  reply.clearCookie(cookieName, { path: '/' });
  return { ok: true };
});
server.get('/api/me', async request => ({ username: loginUsername(request.protocol==='https'), needsSetup: trial || (demo?!demoComplete():!fs.existsSync(path.join(root,'data','source.json'))) }));
server.get('/api/dashboard', async (_request,reply)=>{
  reply.header('Cache-Control','private, no-store');
  const [summary,services]=await Promise.all([systemSummary(dataDir),termux?serviceHealth(dataDir,profiles()):undefined]);
  return {...summary,services};
});
server.get<{Params:{id:string}}>('/api/dashboard/:id/frame',async (request,reply)=>{
  reply.header('Cache-Control','private, no-store');
  const id=request.params.id;
  if(!profiles().includes(id))return reply.code(404).send();
  const frame=await recentFrame(path.join(profile(id).dir,'minutes'));
  if(!frame)return reply.code(204).send();
  return reply.type('image/jpeg').header('X-Frame-Time',String(frame.at)).send(frame.image);
});
server.get('/api/status', async () => ({ local: localStatus(), cameraHost: profile().config.host || cameraHost, driveConfigured: fs.existsSync(path.join(root, 'data', 'google-token.json')) }));

server.get('/api/cameras', async (_request, reply) => {
  reply.header('Cache-Control','no-store');
  return Promise.all(profiles().map(async id=>{
    const state=await overview(id);
    return {...state,...await ptzStatus(dataDir,id,targetFor(id,state)),
      sharedLive:sharedEnabled ? {...sharedHls.stats(id),rtc:sharedHls.rtcEnabled(id)} : undefined};
  }));
});
server.post<{Params:{id:string};Body:{action:string;mode?:string;name?:string}}>('/api/cameras/:id', async (request,reply) => {
  if (!request.headers.origin || !request.headers['content-type']?.startsWith('application/json'))
    return reply.code(403).send({error:'Origem inválida'});
  try {
    if(request.params.id==='@all' && request.body?.action==='pause') await pauseRecorders();
    else await control(request.params.id,request.body?.action,request.body?.mode,request.body?.name);
    return {ok:true};
  } catch {return reply.code(400).send({error:'Não foi possível aplicar a alteração. Confira a configuração e o serviço da câmera.'});}
});

if(!demo && !trial)originalRoute(server);
if(!trial)archiveRoutes(server);
if(panelDemo)server.get('/api/media/original/:id.mkv',async(_req,reply)=>reply.code(404).send());
type PlaybackItem = { key: string; source: 'local' | 'drive'; id: string; index: number; offset?: number; start: string; end: string; size?: number };
server.get<{ Querystring: { day?: string; source?: string; camera?: string } }>('/api/playback', async (request, reply) => {
  const selected = request.query.camera || 'sala';
  if (!profiles().includes(selected)) return reply.code(400).send({error:'Câmera inválida'});
  const day = request.query.day || localDay(new Date());
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return reply.code(400).send({ error: 'Data inválida' });
  const source = request.query.source === 'local' ? 'local' : 'drive';
  let items: PlaybackItem[];
  if (source === 'local') {
    const cutoff = Date.now() - 3600000;
    items = listMinutes(path.join(profile(selected).dir,"minutes")).filter(x=>Date.now()-fs.statSync(x.path).mtimeMs>10000).filter(x => localDay(new Date(x.start)) === day && Date.parse(x.start) >= cutoff && x.size > 1024)
      .map(x => ({ key: x.id, source: 'local', id: x.id, index: 0, start: x.start, end: x.end, size: x.size }));
  } else {
    const bundles = await listDay(day,selected);
    items = bundles.flatMap(bundle => bundle.clips.map((clip, index) => ({ key: `${bundle.id}:${index}`, source: 'drive' as const,
      id: bundle.id, index, offset: clip.offset, start: clip.start, end: new Date(Date.parse(clip.start) + clip.duration * 1000).toISOString(), size: bundle.size })));
  }
  return { day, source, items: items.sort((a, b) => a.start.localeCompare(b.start)) };
});

server.post<{ Body: { source: string; id: string; index?: number } }>('/api/media/prepare', async (request, reply) => {
  try {
    const { source, id, index = 0 } = request.body || {};
    return reply.code(202).send(preparePreview(source, id, index));
  } catch (error) { return reply.code(400).send({ error: error instanceof Error ? error.message : 'Vídeo inválido' }); }
});
server.get<{ Querystring: { source: string; id: string; index?: string } }>('/api/media/status', async (request, reply) => {
  try { return previewStatus(request.query.source, request.query.id, Number(request.query.index || 0)); }
  catch { return reply.code(400).send({ error: 'Vídeo inválido' }); }
});
server.get<{ Params: { source: string; id: string; index: string } }>('/api/media/:source/:id/:index', async (request, reply) => {
  const { source, id, index: raw } = request.params;
  if (!/^\d+\.mp4$/.test(raw)) return reply.code(404).send();
  let file: string;
  try { file = previewFile(source, id, Number(raw.slice(0, -4))); }
  catch { return reply.code(404).send(); }
  if (!fs.existsSync(file)) return reply.code(404).send();
  const size = fs.statSync(file).size;
  const range = request.headers.range;
  reply.header('Content-Type', 'video/mp4').header('Accept-Ranges', 'bytes').header('Cache-Control', 'private, no-store');
  if (range) {
    const match = /^bytes=(\d+)-(\d*)$/.exec(range);
    if (!match) return reply.code(416).send();
    const start = Number(match[1]); const end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
    if (start >= size || end < start) return reply.code(416).send();
    reply.code(206).header('Content-Range', `bytes ${start}-${end}/${size}`).header('Content-Length', end - start + 1);
    return reply.send(fs.createReadStream(file, { start, end }));
  }
  reply.header('Content-Length', size);
  return reply.send(fs.createReadStream(file));
});

server.post<{ Body: { quality?: 'sub' | 'main'; camera?: string; offer?:string } }>('/api/live/start', async (request, reply) => {
  const quality = request.body?.quality === 'main' ? 'main' : 'sub';
  const id = request.body?.camera || 'sala';
  if (!profiles().includes(id)) return reply.code(400).send({error:'Câmera inválida'});
  const status = await overview(id);
  const remote = status.mode === 'yoosee' || status.source === 'yoosee';
  if(sharedEnabled && !status.active) return reply.code(409).send({error:'Inicie a gravação para assistir ao vivo.'});
  if(typeof request.body?.offer==='string'){
    if(sharedEnabled ? !sharedHls.rtcEnabled(id) : request.protocol==='https')return reply.code(409).send({error:'Use HLS na rede local'});
    reply.header('Cache-Control','no-store');
    const controller=new AbortController();
    reply.raw.once('close',()=>{if(!reply.raw.writableEnded)controller.abort()});
    try{return reply.code(201).send(await webRtc(quality,profile(id),remote,request.body.offer,controller.signal))}
    catch(e){request.log.warn({reason:e instanceof Error?e.message:'RTC'},'WebRTC indisponível');return reply.code(503).send({error:'WebRTC indisponível'})}
  }
  return reply.code(201).send(startLive(quality,profile(id),remote));
});
server.post<{Params:{id:string}}>('/api/live/:id/keep',async req=>({active:sharedEnabled?sharedHls.keep(req.params.id):touchRtc(req.params.id)}));
server.delete<{ Params: { id: string } }>('/api/live/:id', async (request) => ({ stopped: stopLive(request.params.id) }));
server.get<{ Params: { id: string; name: string } }>('/api/live/:id/:name', async (request, reply) => {
  const { id, name } = request.params;
  const file = liveFile(id, name);
  if (!file) return reply.code(404).send();
  reply.header('Cache-Control', 'no-store').header('Content-Type', name.endsWith('.m3u8') ? 'application/vnd.apple.mpegurl' : 'video/mp2t');
  return reply.send(fs.createReadStream(file));
});

server.get('/connect-sw.js', async (_request, reply) =>
  reply.header('Cache-Control','no-cache').type('application/javascript')
    .send(fs.createReadStream(path.join(root,'dist','connect-sw.js'))));
server.get('/', async (_request, reply) => reply.type('text/html').send(fs.createReadStream(path.join(root, 'dist', 'index.html'))));
if(panelDemo){
  server.get('/notifications',async (_request,reply)=>reply.type('text/html').send(fs.createReadStream(path.join(root,'dist','index.html'))));
  server.get('/api/alerts',async()=>({}));
  server.get('/api/demo-video',async()=>({}));
}
server.get('/live', async (_request, reply) => reply.type('text/html').send(fs.createReadStream(path.join(root, 'dist', 'index.html'))));
server.get('/setup', async (_request, reply) => reply.type('text/html').send(fs.createReadStream(path.join(root, 'dist', 'index.html'))));
server.get('/cameras', async (_request, reply) => reply.type('text/html').send(fs.createReadStream(path.join(root, 'dist', 'index.html'))));
server.get('/recordings', async (_request, reply) => reply.type('text/html').send(fs.createReadStream(path.join(root, 'dist', 'index.html'))));

if(sharedEnabled)for(const signal of ['SIGTERM','SIGINT'] as const){
  process.once(signal,()=>{sharedHls.close();process.exit(0)});
}
await server.listen({ host: '127.0.0.1', port });

serveLan(server,port);
