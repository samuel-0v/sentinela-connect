import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,rm,utimes,writeFile,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {stamp} from './config.js';
import {batteryHistory,batterySummary,recentFrame,systemSummary} from './dashboard.js';

test('resumo do aparelho não revela diretórios e tolera disco indisponível',async()=>{
  const data=await systemSummary(tmpdir());
  assert.ok(data.storage&&data.storage.total>=data.storage.free);
  assert.ok(data.uptime>=0);
  assert.equal((await systemSummary(join(tmpdir(),'sentinela-missing-'+process.pid))).storage,null);
  assert.deepEqual(Object.keys(data).sort(),['android','battery','batteryHistory','memory','storage','uptime']);
});
test('prévia reaproveita a leitura, ignora links e arquivos recentes, vencidos ou inválidos',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'sc30-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const filename=(age:number)=>join(dir,stamp(new Date(Date.now()-age*1000))+'.mkv');
  const file=filename(120);
  await promisify(execFile)('ffmpeg',['-v','error','-f','lavfi','-i','testsrc2=size=320x180:rate=5:duration=1','-c:v','mpeg4',file]);
  const previous=new Date(Date.now()-60000);
  await utimes(file,previous,previous);
  await symlink(file,filename(100));
  await writeFile(filename(60),Buffer.alloc(3000));
  const one=recentFrame(dir);
  assert.equal(one,recentFrame(dir));
  const frame=await one;
  assert.ok(frame&&frame.at<=Date.now()-120000);
  assert.equal(frame.image.readUInt16BE(0),0xffd8);
  const absent=join(dir,'no-files');
  assert.equal(await recentFrame(absent),null);
});

test('bateria descarta leituras antigas, inválidas e dados privados',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'battery-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  await mkdir(join(dir,'alerts'));
  const save=async(battery:object)=>writeFile(join(dir,'alerts','status.json'),JSON.stringify({battery,incidents:['privado']}));
  const reading={percent:45,plugged:false,rate:5,at:1000};
  await save({...reading,extra:true});
  assert.deepEqual(await batterySummary(dir,1010000),{...reading,temperature:null,at:1000000});
  assert.equal(await batterySummary(dir,1200000),null);
  await save({...reading,percent:101});
  assert.equal(await batterySummary(dir,1010000),null);
});

test('histórico limita a janela e não expõe dados extras',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'history-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  await mkdir(join(dir,'alerts'));
  const samples=[[1,90,false,30],[99990,50,true,35,'privado'],[99991,300,true,40],[100001,9,false,20]];
  await writeFile(join(dir,'alerts','battery-history.json'),JSON.stringify({samples}));
  assert.deepEqual(await batteryHistory(dir,100000000),[{at:99990000,percent:50,plugged:true,temperature:35}]);
});
