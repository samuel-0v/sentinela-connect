import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {readFile,readdir, lstat, statfs} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {parseStamp} from './config.js';

export async function batterySummary(directory:string,now=Date.now()){
  try{
    const {battery}=JSON.parse(await readFile(path.join(directory,'alerts','status.json'),'utf8'));
    const {percent,plugged,at,rate}=battery;
    if(!Number.isInteger(percent)||percent<0||percent>100||typeof plugged!=='boolean'||
       !Number.isInteger(at)||at*1000>now||now-at*1000>180000)return null;
    return {percent,plugged,at:at*1000,temperature:validTemp(battery.temperature),rate:!plugged&&Number.isFinite(rate)&&rate>0&&rate<=100?rate:null};
  }catch{return null}
}

function validTemp(value:unknown){
  return typeof value==='number'&&Number.isFinite(value)&&value>=-40&&value<=100?value:null;
}
export async function batteryHistory(directory:string,now=Date.now()){
  try{
    const {samples}=JSON.parse(await readFile(path.join(directory,'alerts','battery-history.json'),'utf8'));
    if(!Array.isArray(samples))return [];
    const points:{at:number;percent:number;plugged:boolean;temperature:number|null}[]=[];
    for(const item of samples.slice(-1441)){
      if(!Array.isArray(item))continue;
      const [at,percent,plugged,temperature]=item;
      if(!Number.isInteger(at)||at*1000<=now-86400000||at*1000>now||at*1000<=(points.at(-1)?.at??0)||
        !Number.isInteger(percent)||percent<0||percent>100||typeof plugged!=='boolean')continue;
      points.push({at:at*1000,percent,plugged,temperature:validTemp(temperature)});
    }
    return points;
  }catch{return []}
}

export async function systemSummary(directory:string){
  let storage=null,memory=null;
  try{
    const fs=await statfs(directory);
    if(fs.blocks>0)storage={free:fs.bavail*fs.bsize,total:fs.blocks*fs.bsize};
  }catch{/* Android may restrict filesystem statistics. */}
  try{
    const total=os.totalmem(),free=os.freemem();
    if(total>0&&free>=0&&free<=total)memory={total,free};
  }catch{/* The recorder can run without access to system memory counters. */}
  const android=process.env.SENTINELA_TERMUX==='1';
  const [battery,history]=android?await Promise.all([batterySummary(directory),batteryHistory(directory)]):[null,[]];
  return {storage,memory,battery,batteryHistory:history,uptime:Math.floor(process.uptime()),android};
}

const run=promisify(execFile);
type Frame={at:number;image:Buffer};
const cache=new Map<string,{expires:number;task:Promise<Frame|null>}>();
let queue=Promise.resolve();
async function readFrame(dir:string):Promise<Frame|null>{
  const names=(await readdir(dir)).filter(name=>/^\d{8}T\d{6}Z\.mkv$/.test(name)).sort().reverse();
  for(const name of names.slice(0,3)){
    const at=parseStamp(name.slice(0,-4))?.getTime();
    if(!at||at>Date.now()||Date.now()-at>3600000)continue;
    const file=path.join(dir,name);
    const stat=await lstat(file).catch(()=>null);
    if(!stat?.isFile()||stat.size<1024||Date.now()-stat.mtimeMs<10000)continue;
    const {stdout}=await run('ffmpeg',['-nostdin','-v','error','-protocol_whitelist','file','-f','matroska',
      '-threads','1','-i',file,'-map','0:v:0','-frames:v','1','-vf','scale=720:-2','-threads','1',
      '-c:v','mjpeg','-q:v','5','-f','image2pipe','pipe:1'],{encoding:'buffer',timeout:6000,maxBuffer:1024*1024});
    if(stdout.length)return {at,image:stdout};
  }
  return null;
}

// One decoder at a time. Reuse the same job across tabs and never open a live feed.
export function recentFrame(dir:string){
  const previous=cache.get(dir);
  if(previous&&previous.expires>Date.now())return previous.task;
  const task=queue.then(()=>readFrame(dir)).catch(()=>null);
  queue=task.then(()=>{});
  cache.set(dir,{task,expires:Date.now()+60000});
  for(const [key,item] of cache)if(item.expires<=Date.now())cache.delete(key);
  return task;
}
