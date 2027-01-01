// Isolated notebook test. No panel, camera configuration, recorder or upload client.
import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import {once} from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {progressArgs,watchProgress} from '../src/connection.js';
import {chromium} from 'playwright';
import {SharedHls,teeOutput,publishFeed,type Quality} from '../src/shared-live.js';

const browser=await chromium.launch({args:['--autoplay-policy=no-user-gesture-required','--mute-audio']});
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'rtc-'));
const pool=new SharedHls(dir,500,'127.0.0.1');
// Stamp a binary frame counter into the top row at 10 fps.
const stamp=Array.from({length:10},(_,i)=>
  "drawbox=x="+32*i+":y=0:w=32:h=32:color=white:t=fill:enable='mod(floor(n/"+2**i+"),2)'");
const epoch=Date.now();
const source=spawn('ffmpeg',['-v','error',...progressArgs,'-re','-f','lavfi','-i',
  ['testsrc2=size=320x180:rate=10','drawbox=x=0:y=0:w=320:h=32:color=black:t=fill',...stamp].join(','),
  '-f','lavfi','-i','sine=frequency=440:sample_rate=48000','-t','120','-map','0:v','-map','1:a',
  '-flags:v','+global_header','-c:v','libx265','-x265-params','pools=1:bframes=0:log-level=error',
  // Round source timestamps to milliseconds as in a Matroska replay.
  '-g','10','-preset','ultrafast','-tune','zerolatency','-af','asettb=1/1000','-c:a','aac',...teeOutput(60)],
  {cwd:dir,stdio:['pipe','ignore','inherit','pipe','pipe']});
const done=once(source,'close');
const progress=source.stdio[4];
assert.ok(progress && 'readable' in progress);
let advances=0;
watchProgress(progress,()=>advances++);
const tap=source.stdio[3];
assert.ok(tap && 'readable' in tap);
const stop=publishFeed(dir,'test',tap);
async function join(quality:Quality){
  const page=await browser.newPage();
  const start=Date.now();
  const offer=await page.evaluate(async()=>{
    const pc=new RTCPeerConnection({iceServers:[]});
    const video=document.createElement('video');
    document.body.append(video);
    const media=new MediaStream();
    video.srcObject=media;
    video.muted=false;
    video.autoplay=true;
    Object.assign(window,{pc});
    pc.ontrack=e=>{
      media.addTrack(e.track);
      if('jitterBufferTarget' in e.receiver)e.receiver.jitterBufferTarget=0;
    };
    for(const kind of ['video','audio'])pc.addTransceiver(kind,{direction:'recvonly'});
    const offer=await pc.createOffer();
    await pc.setLocalDescription(offer);
    return offer.sdp!;
  });
  const {id,sdp}=await pool.offer('test',quality,offer,new AbortController().signal);
  assert.match(sdp,/a=candidate:.* 127\.0\.0\.1 /);
  assert.match(sdp,/opus/i);
  assert.match(sdp,/H264/i);
  await page.evaluate(async sdp=>{
    await (window as any).pc.setRemoteDescription({type:'answer',sdp});
  },sdp);
  await page.waitForFunction(()=>document.querySelector('video')!.readyState>=2,null,{timeout:8000});
  const first=Date.now()-start;
  await wait(1100);
  const sample=await page.evaluate(async epoch=>{
    const stats=await (window as any).pc.getStats();
    const audio=[...stats.values()].find(r=>r.type==='inbound-rtp' && r.kind==='audio');
    const v=document.querySelector('video')!;
    const canvas=document.createElement('canvas');
    canvas.width=320;canvas.height=180;
    const ctx=canvas.getContext('2d')!;
    ctx.drawImage(v,0,0,320,180);
    let frame=0;
    for(let i=0;i<10;i++)if(ctx.getImageData(i*32+16,16,1,1).data[0]>127)frame+=2**i;
    return {width:v.videoWidth,packets:audio?.packetsReceived,decoded:audio?.totalSamplesReceived,audio:audio?.totalAudioEnergy,delay:Date.now()-epoch-frame*100};
  },epoch);
  console.log({first,...sample});
  assert.equal(sample.width,quality==='main'?960:640);
  assert.ok(sample.audio>0);
  assert.ok(pool.keep(id));
  assert.equal(pool.file(id,'index.m3u8'),null);
  return {page,id};
}
function workers(playlist:string){
  return execFileSync('ps',['--ppid',String(process.pid),'-o','pid=,comm=']).toString()
    .trim().split('\n').map(line=>line.trim().split(/\s+/))
    .filter(([pid,comm])=>comm==='ffmpeg' && Number(pid)!==source.pid &&
      fs.readlinkSync('/proc/'+pid+'/cwd')===path.dirname(playlist))
    .map(([pid])=>({pid:Number(pid),audio:fs.readFileSync('/proc/'+pid+'/cmdline','utf8').includes('libopus')}));
}
async function checkFallback(playlist:string,killAudio:boolean){
  const page=await browser.newPage();
  // Exercise the built player with local API fixtures, without starting the panel.
  await page.route('**/*',async route=>{
    const req=route.request();
    const {origin,pathname:url}=new URL(req.url());
    if(origin!=='https://test.invalid')return route.abort();
    if(url==='/live')return route.fulfill({path:'dist/index.html'});
    if(/^\/assets\/(?:beiral\/)?[\w.-]+$/.test(url))return route.fulfill({path:'dist'+url});
    if(url==='/api/health')return route.fulfill({json:{ok:true,firstRun:false}});
    if(url==='/api/me')return route.fulfill({json:{username:'test'}});
    if(url==='/api/cameras')return route.fulfill({json:[{id:'test',name:'Test',active:true,recording:true,
      sharedLive:{...pool.stats('test'),rtc:true}}]});
    if(url==='/api/live/start'){
      const {quality,offer}=req.postDataJSON();
      const json=offer?await pool.offer('test',quality,offer,new AbortController().signal):pool.start('test',quality);
      return route.fulfill({json});
    }
    const [,,,id,name]=url.split('/');
    if(req.method()==='DELETE')return route.fulfill({json:{stopped:pool.stop(id)}});
    if(name==='keep')return route.fulfill({json:{active:pool.keep(id)}});
    const file=pool.file(id,name);
    return file?route.fulfill({path:file}):route.fulfill({status:404});
  });
  await page.goto('https://test.invalid/live');
  await page.getByRole('button',{name:'Iniciar ao vivo',exact:true}).click();
  const status=page.locator('.primary-feed .feed-meta');
  await status.filter({hasText:'WebRTC'}).waitFor({timeout:15000});
  // Only the test's child FFmpeg inside this temporary rendition directory.
  const pids=workers(playlist);
  assert.equal(pids.length,2);
  const worker=pids.find(proc=>proc.audio===killAudio);
  assert.ok(worker);
  process.kill(worker.pid,'SIGKILL');
  await status.filter({hasText:'HLS'}).waitFor({timeout:30000});
  await page.waitForFunction(()=>document.querySelector('video')!.currentTime>0);
  console.log('WebRTC → HLS OK');
  await page.getByRole('button',{name:'Encerrar ao vivo'}).click();
  await wait(200);
  await page.close();
}
try{
  const peers=[await join('sub')];
  for(const n of [1,3,5]){
    if(n>1)peers.push(...await Promise.all([join('sub'),join('sub')]));
    assert.deepEqual(pool.stats('test'),{viewers:n,encoders:1});
    console.log(n,execFileSync('ps',['--ppid',String(process.pid),'-o','pid,comm,rss,pcpu']).toString());
  }
  // Energy alone can hide continuous packet loss concealment and rising delay.
  const concealment=await peers[0].page.evaluate(async()=>{
    const stats=await (window as any).pc.getStats();
    const audio=[...stats.values()].find(r=>r.type==='inbound-rtp' && r.kind==='audio');
    return audio.concealedSamples/audio.totalSamplesReceived;
  });
  console.log({concealment});
  assert.ok(concealment<0.1);
  const hls=pool.start('test','sub');
  const playlist=pool.file(hls.id,'index.m3u8')!;
  const seg=fs.readFileSync(playlist,'utf8').trim().split('\n').at(-1)!;
  const probe=(file:string)=>execFileSync('ffprobe',['-v','error','-count_packets','-show_entries',
    'stream=codec_name,nb_read_packets','-of','csv=p=0',file]).toString();
  const codecs=probe(pool.file(hls.id,seg)!);
  assert.match(codecs,/h264/);assert.match(codecs,/aac/);
  const lost=peers.pop()!;
  // Server-side revocation must work even if the browser keeps its peer open.
  assert.ok(pool.stop(lost.id));
  assert.equal(pool.keep(lost.id),false);
  const frames=(page:typeof lost.page)=>page.evaluate(()=>document.querySelector('video')!.getVideoPlaybackQuality().totalVideoFrames);
  await wait(700);
  const frozen=await frames(lost.page), playing=await frames(peers[0].page);
  await wait(1300);
  assert.equal(await frames(lost.page),frozen);
  assert.ok(await frames(peers[0].page)>playing);
  await lost.page.close();
  const high=await join('main');
  assert.deepEqual(pool.stats('test'),{viewers:6,encoders:2});
  for(const peer of [...peers,high]){
    assert.ok(pool.keep(peer.id));
    await peer.page.close();pool.stop(peer.id);
  }
  await wait(400);
  assert.deepEqual(workers(playlist).map(proc=>proc.audio),[false]);
  await checkFallback(playlist,true);
  await checkFallback(playlist,false);
  pool.stop(hls.id);
  await wait(800);
  assert.deepEqual(pool.stats('test'),{viewers:0,encoders:0});
  assert.equal(source.exitCode,null);
  source.stdin!.end('q');
  assert.equal((await done)[0],0);
  const files=fs.readdirSync(dir).filter(f=>f.endsWith('.mkv'));
  assert.ok(files.length);
  assert.ok(advances>=2,'FFmpeg deve informar avanço real dos quadros');
  for(const file of files){
    const streams=probe(path.join(dir,file));
    console.log(streams);
    assert.match(streams,/hevc/);assert.match(streams,/aac/);
  }
}finally{
  pool.close();stop();
  if(source.exitCode===null)source.kill('SIGKILL');
  await done;
  await browser.close();
  fs.rmSync(dir,{recursive:true,force:true});
}
