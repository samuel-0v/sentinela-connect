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

export async function serviceHealth(directory:string,ids:string[]){
  const manager=path.join(directory,'supervisor.pid');
  let supervision='unknown';
  try {
    const pid=fs.readFileSync(manager,'utf8').trim();
    if(/^\d+$/.test(pid)){
      const args=fs.readFileSync('/proc/'+pid+'/cmdline','utf8').split('\0');
      supervision=args.slice(0,2).some(a=>path.basename(a)==='runsvdir') &&
        ['services','web-supervision','web-recovery'].some(dir=>args.includes(path.join(directory,dir)))?'running':'missing';
    }
  }catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')supervision='missing'}
  const units=['web','guard','alerts',...ids.map(id=>'rec-'+cameraKey(id))];
  const rows=await Promise.all(units.map(async unit=>{
    const folder=path.join(directory,'services',unit);
    let status='unknown';
    if(!fs.existsSync(path.join(folder,'run')))status='missing';
    else try{
      const {stdout}=await exec('sv',['status',folder],{timeout:2000});
      if(stdout.startsWith('run:'))status='running';
      if(stdout.startsWith('down:'))status=fs.existsSync(path.join(folder,'down'))?'paused':'down';
    }catch(error){
      const result=error as {stdout?:string;stderr?:string};
      if([result.stdout,result.stderr].some(v=>v?.includes('runsv not running')))status='unsupervised';
    }
    return {unit,status};
  }));
  return [{unit:'manager',status:supervision},...rows];
}
