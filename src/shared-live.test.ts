import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {once} from 'node:events';
import {spawn,execFileSync} from 'node:child_process';
import {setTimeout as wait} from 'node:timers/promises';
import {SharedHls,teeOutput,publishFeed} from './shared-live.js';

test('WebRTC restrito à câmera habilitada rejeita ofertas antes de abrir o socket',async()=>{
  const pool=new SharedHls(os.tmpdir(),250,'127.0.0.1',new Set(['sala']));
  assert.ok(pool.rtcEnabled('sala'));
  assert.equal(pool.rtcEnabled('camera2'),false);
  await assert.rejects(pool.offer('camera2','sub','v=0',new AbortController().signal));
  assert.deepEqual(pool.stats('camera2'),{viewers:0,encoders:0});
  pool.close();
});

test('HLS compartilha por qualidade, isola sessões e mantém o arquivo original', {timeout:35000},async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'hls-'));
  const pool=new SharedHls(dir,250);
  const child=spawn('ffmpeg',['-v','error','-re','-f','lavfi','-i','testsrc2=size=320x180:rate=10',
    '-f','lavfi','-i','sine=frequency=440:sample_rate=48000','-t','24','-map','0:v','-map','1:a',
    '-flags:v','+global_header','-c:v','libx264','-threads','1','-g','10','-preset','ultrafast','-c:a','aac',...teeOutput(60)],
    {cwd:dir,stdio:['pipe','pipe','pipe','pipe']});
  const closed=once(child,'close');
  const tap=child.stdio[3];
  assert.ok(tap && 'readable' in tap);
  const stop=publishFeed(dir,'camera2',tap);
  child.stderr.on('data',x=>console.log(String(x).slice(0,250)));
  const files:string[]=[];
  child.stdout.on('data',data=>files.push(...String(data).trim().split('\n')));
  t.after(async()=>{
    pool.close();stop();
    if(child.exitCode===null) child.kill('SIGKILL');
    await closed;
    fs.rmSync(dir,{recursive:true,force:true});
  });
  const views=Array.from({length:5},()=>pool.start('camera2','sub'));
  const high=pool.start('camera2','main');
  assert.equal(new Set(views.map(v=>v.id)).size,5);
  assert.deepEqual(pool.stats('camera2'),{viewers:6,encoders:2});
  assert.deepEqual(pool.stats('sala'),{viewers:0,encoders:0});
  for(let i=0;i<150;i++){
    if(pool.file(views[0].id,'index.m3u8') && pool.file(high.id,'index.m3u8')) break;
    await wait(100);
  }
  const file=pool.file(views[0].id,'index.m3u8');
  assert.ok(file);
  const main=pool.file(high.id,'index.m3u8');
  assert.ok(main);
  assert.notEqual(file,main);
  const seg=fs.readFileSync(file,'utf8').trim().split('\n').at(-1)!;
  assert.match(seg,/^seg\d+\.ts$/);
  for(const v of views){
    assert.equal(pool.file(v.id,'index.m3u8'),file);
    assert.ok(pool.file(v.id,seg));
    assert.equal(pool.file(v.id,'../index.m3u8'),null);
  }
  for(const v of views) pool.stop(v.id);
  assert.equal(pool.file(views[0].id,seg),null);
  const fresh=pool.start('camera2','sub');
  await wait(350);
  assert.equal(pool.file(fresh.id,'index.m3u8'),file);
  pool.expire(Date.now()+46000);
  await wait(350);
  assert.deepEqual(pool.stats('camera2'),{viewers:0,encoders:0});
  assert.equal(child.exitCode,null);
  child.stdin.end('q');
  assert.equal((await closed)[0],0);
  assert.ok(files.length);
  for(const f of files) {
    const codecs=execFileSync('ffprobe',['-v','error','-show_entries','stream=codec_name','-of','csv=p=0',path.join(dir,f)]).toString();
    assert.match(codecs,/h264/);
    assert.match(codecs,/aac/);
  }
});

test('falha de disco aciona contingência uma vez, mesmo com log fragmentado', async () => {
  const {PassThrough}=await import('node:stream');
  const {watchRecorderErrors}=await import('./shared-live.js');
  const stream=new PassThrough();
  let failures=0;
  watchRecorderErrors(stream,()=>{failures++},()=>{});
  stream.write('[tee] Slave muxer #1 failed: Broken pipe, continuing with 1/2 slaves.\n');
  assert.equal(failures,0);
  stream.write('[tee] Slave mux');
  stream.write('er #0 failed: Invalid argument, continuing with 1/2 slaves.\n');
  stream.end('[tee] Slave muxer #0 failed: No space left on device\n');
  await once(stream,'end');
  assert.equal(failures,1);
});

test('gravação persiste se o destino MPEG-TS não abre', async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'tee-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const args=teeOutput(60);
  args[args.length-1]=args.at(-1)!.replace('pipe:3','missing/out.ts');
  const child=spawn('ffmpeg',['-nostdin','-v','error','-f','lavfi','-i',
    'testsrc2=size=128x72:rate=10:duration=2','-flags:v','+global_header',
    '-c:v','libx264','-threads','1','-map','0:v:0',...args],{cwd:dir});
  let errors='';
  child.stderr.on('data',b=>{errors+=b});
  assert.equal((await once(child,'close'))[0],0);
  assert.match(errors,/missing|Slave muxer #1/);
  const file=fs.readdirSync(dir).find(name=>name.endsWith('.mkv'))!;
  assert.ok(file);
  const frames=execFileSync('ffprobe',['-v','error','-count_packets','-select_streams','v',
    '-show_entries','stream=nb_read_packets','-of','csv=p=0',path.join(dir,file)]);
  assert.equal(Number(frames),20);
});
