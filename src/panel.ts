import {readConnection} from './connection.js';
import {termux,termuxState,termuxControl} from './termux.js';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { dataDir, parseStamp, stamp, bundleSeconds } from './config.js';
import { readProfile } from './sources.js';
import { cameraPaths, camerasDir as extra, validCameraKey } from './config.js';

const exec = promisify(execFile);

export function profiles() {
  return ['sala', ...(fs.existsSync(extra) ? fs.readdirSync(extra, {withFileTypes:true})
    .filter(d => d.isDirectory() && d.name !== 'sala' && validCameraKey(d.name) &&
      fs.existsSync(cameraPaths(d.name).file)).map(d=>d.name).sort() : [])];
}
export function profile(id = 'sala') {
  if (typeof id !== 'string' || !profiles().includes(id)) throw Error('Câmera inválida');
  const main = id === 'sala';
  const { dir, file, unit, password } = cameraPaths(id);
  const config = readProfile(file);
  const rtsp = Boolean((main || config.host) && fs.existsSync(password));
  const remote = Boolean(config.deviceId || (main && fs.existsSync(path.join(dataDir,'yoosee-test/sala-id.txt'))));
  const modes = [...(rtsp && remote ? ['auto'] : []), ...(rtsp ? ['rtsp'] : []), ...(remote ? ['yoosee'] : [])];
  return { id,dir,file,config,unit,modes };
}

export function events(raw: string) {
  return raw.trim().split('\n').flatMap(line => {
    if (!line) return [];
    const row = JSON.parse(line);
    const text = String(row.MESSAGE);
    const source = text.match(/\b(rtsp|yoosee)\b/)?.[1];
    const type = text.includes('Próxima origem:') ? 'retry' : text.includes('Conectando:') ? 'connect' :
      text.includes('Segmento fechado:') ? 'record' : text.includes('Enviado ao Drive:') ? 'upload' :
      text.includes('Upload pendente:') ? 'pending' : null;
    return type ? [{type,source,at:Number(row.__REALTIME_TIMESTAMP)/1000}] : [];
  }).reverse();
}

export async function overview(id: string) {
  const {dir,unit,config,modes} = profile(id);
  const [state,log,boot] = termux ? await termuxState(id) : await Promise.all([
    exec('systemctl',['--user','show',unit,'-p','ActiveState','--value'],{timeout:5000}),
    exec('journalctl',['--user','-u',unit,'--since','1 hour ago','-n','500','-o','json','--output-fields=MESSAGE','--no-pager'],{timeout:5000}).catch(()=>null),
    exec('systemctl',['--user','show',unit,'-p','UnitFileState','--value'],{timeout:5000})
  ]);
  const active = ['active','activating'].includes(state.stdout.trim());
  const history = events(log?.stdout || '');
  const last = history.find(e=>e.type==='record'||e.type==='connect'||e.type==='retry');
  const {minutes, receipts: receipt} = cameraPaths(id);
  const files = (fs.existsSync(minutes) ? fs.readdirSync(minutes) : []).filter(f=>/^\d{8}T\d{6}Z\.mkv$/.test(f)).sort();
  const newest = files.at(-1);
  const modified = newest && fs.statSync(path.join(minutes,newest),{throwIfNoEntry:false})?.mtimeMs;
  const connection=readConnection(dir);
  const tracked=active&&connection&&!connection.stopped;
  const recording=tracked ? !!connection.last&&!connection.next&&Date.now()-connection.last<45000&&!!modified&&Date.now()-modified<45000 : active && !!modified && Date.now()-modified < 45000 && last?.type!=='retry';
  const uploads: Record<string,{at:string}> = fs.existsSync(receipt) ? JSON.parse(fs.readFileSync(receipt,'utf8')) : {};
  const lastUpload = Object.values(uploads).map(x=>x.at).sort().at(-1);
  const pending = new Set<number>();
  let unsent=0;
  const width = bundleSeconds*1000;
  for(const f of files){
    if ((fs.statSync(path.join(minutes,f),{throwIfNoEntry:false})?.size ?? 0)<1024) continue;
    const time = parseStamp(f.slice(0,-4))!.getTime();
    const block = Math.floor(time/width)*width;
    if (!uploads[stamp(new Date(block))]) {
      unsent++;
      if (!active || Date.now()>block+width+30000) pending.add(block);
    }
  }
  return {id,connection,observedAt:Date.now(),unsent,autostart:boot.stdout.trim()==="enabled",name:config.name || (id==='sala'?'Sala':id==='camera2'?'Câmera 2':id),active,recording,mode:config.mode,modes,
    source:tracked&&recording?connection.source:active && last?.type!=='retry'? last?.source:null, latest:modified || null, lastUpload, pending:pending.size,
    drive:fs.existsSync(path.join(dataDir,'google-token.json')), retries:log?history.filter(e=>e.type==='retry').length:null,
    history:history.filter(e=>e.type!=='record').slice(0,6)};
}

const busy=new Set<string>();
export function cameraName(value:unknown) {
  if (typeof value!=='string' || !value.trim() || value.trim().length>32 || /[\x00-\x1f\x7f]/.test(value))
    throw Error('Nome inválido');
  return value.trim();
}
export async function pauseRecorders(){
  const ids=profiles();
  if(ids.some(id=>busy.has(id))) throw Error('Operação em andamento');
  ids.forEach(id=>busy.add(id));
  try {
    if(termux)await Promise.all(ids.map(id=>termuxControl(id,'stop')));
    else await exec('systemctl',['--user','stop',...ids.map(id=>cameraPaths(id).unit)],{timeout:45000});
  } finally {ids.forEach(id=>busy.delete(id));}
}
export async function control(id:string, action:string, mode?:string, name?:string) {
  const p=profile(id);
  if (!['start','stop','restart','mode','rename','enable','disable'].includes(action) || (action==='mode' && (!mode || !p.modes.includes(mode)))) throw Error('Ação inválida');
  if(busy.has(id)) throw Error('Aguarde a operação atual');
  busy.add(id);
  const run=(verb:string)=>termux?termuxControl(id,verb):exec('systemctl',['--user',verb,p.unit],{timeout:35000});
  const save=(cfg:object)=>{
    fs.writeFileSync(p.file+'.tmp',JSON.stringify(cfg)+'\n',{mode:0o600});
    fs.renameSync(p.file+'.tmp',p.file);
  };
  try {
    if(action==='rename') {
      save({...p.config,name:cameraName(name)});
    } else if(action==='mode'){
      if(mode===p.config.mode) return;
      save({...p.config,mode});
      try { await run('try-restart'); }
      catch(e){save(p.config); await run('try-restart').catch(()=>{}); throw e;}
    } else await run(action);
  } finally {busy.delete(id);}
}
