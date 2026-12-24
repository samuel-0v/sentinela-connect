import fs from 'node:fs';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {cameraKey,root,dataDir} from './config.js';

export const termux = process.env.SENTINELA_TERMUX==='1';
const exec=promisify(execFile);

function service(id:string){
  const dir=path.join(dataDir,'services','rec-'+cameraKey(id));
  const prefix=process.env.PREFIX;
  if(!prefix || !path.isAbsolute(prefix))throw Error('PREFIX ausente');
  const write=(name:string,body:string,mode=0o600)=>fs.writeFileSync(path.join(dir,name),body,{mode});
  if(!fs.existsSync(dir)){
    const staging=fs.mkdtempSync(path.join(dataDir,'setup-rec-'));
    fs.mkdirSync(path.join(staging,'log','events'),{recursive:true});
    fs.writeFileSync(path.join(staging,'down'),'');
    fs.writeFileSync(path.join(staging,'log/events/config'),'s250000\nn3\n');
    fs.writeFileSync(path.join(staging,'run'),`#!${prefix}/bin/sh
exec 2>&1
cd ../../..
export SENTINELA_CAMERA=${id}
exec node src/recording.js
`,{mode:0o700});
    fs.writeFileSync(path.join(staging,'log/run'),`#!${prefix}/bin/sh
exec svlogd -tt events
`,{mode:0o700});
    fs.mkdirSync(path.dirname(dir),{recursive:true});
    fs.renameSync(staging,dir);
  }
  return {dir,write,down:path.join(dir,'down')};
}

export async function termuxState(id:string){
  const {dir,down}=service(id);
  const result=await exec('sv',['status',dir],{timeout:3000}).catch(()=>null);
  const active=result?.stdout.startsWith('run:');
  const file=path.join(dir,'log/events/current');
  const rows=fs.existsSync(file)?fs.readFileSync(file,'utf8').split('\n').slice(-500):[];
  const log=rows.flatMap(line=>{
    const at=Date.parse(line.slice(0,25).replace(/[ _]/,'T')+'Z');
    return at>Date.now()-3600000?[JSON.stringify({MESSAGE:line.slice(26),__REALTIME_TIMESTAMP:at*1000})]:[];
  });
  return [{stdout:active?'active':'inactive'},{stdout:log.join('\n')},{stdout:fs.existsSync(down)?'disabled':'enabled'}];
}

export async function termuxControl(id:string,action:string){
  const {dir,down,write}=service(id);
  if(action==='enable'){fs.rmSync(down,{force:true});return}
  if(action==='disable'){write('down','');return}
  if(action==='try-restart'){
    if((await termuxState(id))[0].stdout!=='active')return;
    action='restart';
  }
  if(!['start','stop','restart'].includes(action))throw Error('Comando inválido');
  for(let i=0;i<65&&!fs.existsSync(path.join(dir,'supervise/ok'));i++)
    await new Promise(resolve=>setTimeout(resolve,100));
  await exec('sv',['-w','30',action,dir],{timeout:35000});
}
