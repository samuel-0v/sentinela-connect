import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { hasAudio, cameraAudio } from './audio.js';
import { makeBundle } from './recording.js';
import { transcode } from './media.js';

test('bloco misto mantém o tom após o minuto sem som, inclusive na prévia', async t => {
  const dir = mkdtempSync(path.join(tmpdir(), 'sentinela-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const source = path.join(dir, 'source.mkv');
  execFileSync('ffmpeg', ['-v','error','-f','lavfi','-i','color=s=160x90:r=15:d=2',
    '-f','lavfi','-i','sine=frequency=440:sample_rate=16000:duration=2',
    '-c:v','mpeg4','-c:a','pcm_alaw',source]);
  const clips = [false, true].map((sound, i) => {
    const file = path.join(dir, i + '.mkv');
    execFileSync('ffmpeg', ['-v','error','-i',source,'-map','0:v','-c:v','copy',
      ...(sound ? cameraAudio : ['-an']), file]);
    return { id: String(i), start: new Date(i * 2000).toISOString(), end: '', size: 0, path: file };
  });
  const { file, manifest } = await makeBundle(0, clips, dir);
  assert.ok(await hasAudio(file));
  for (const [i, part] of manifest.entries()) {
    const output = path.join(dir, i + '.mp4');
    await transcode(file, output, part.offset, part.duration);
    const samples = execFileSync('ffmpeg', ['-v','error','-ss','0.5','-i',output,'-t','1','-f','s16le','-']);
    assert.ok(samples.length > 80000);
    assert.equal(samples.some(x => x !== 0), i === 1);
  }
  const legacy = await makeBundle(600000, [clips[0]], dir);
  assert.equal(await hasAudio(legacy.file), false);
});

test('remove atraso acumulado no primeiro pacote AAC sem perder amostras', async t => {
  const { firstAudioPacket, resetAudio } = await import('./audio.js');
  const dir = mkdtempSync(path.join(tmpdir(), 'sentinela-aac-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const source = path.join(dir, 'delayed.mkv'), fixed = path.join(dir, 'fixed.mkv');
  execFileSync('ffmpeg', ['-v','error','-f','lavfi','-i','color=s=64x64:r=15:d=2',
    '-itsoffset','8','-f','lavfi','-i','sine=frequency=440:sample_rate=48000:duration=2',
    '-c:v','mpeg4','-c:a','aac',source]);
  assert.ok(await firstAudioPacket(source) > 7);
  execFileSync('ffmpeg', ['-v','error','-i',source,'-map','0','-c','copy',...resetAudio,fixed]);
  assert.equal(await firstAudioPacket(fixed), 0);
  const samples = (file: string) => execFileSync('ffmpeg',['-v','error','-i',file,'-map','0:a','-f','s16le','-']);
  assert.deepEqual(samples(fixed),samples(source));
});

test('RTSP não injeta silêncio desde zero quando recebe áudio com tempo inicial alto', async()=>{
  const {rtspAudio}=await import('./audio.js');
  const file=execFileSync('ffmpeg',['-v','error','-f','lavfi','-i',
    'sine=frequency=440:sample_rate=48000:duration=2,asetpts=PTS+5/TB',
    '-copyts',...rtspAudio,'-f','matroska','pipe:1']);
  const pts=execFileSync('ffprobe',['-v','error','-select_streams','a','-show_entries',
    'packet=pts_time','-of','csv=p=0','pipe:0'],{input:file}).toString().trim().split('\n').map(Number);
  assert.ok(pts.length>90 && pts.length<100);
  assert.equal(pts[0],0);
  assert.ok(Math.abs(pts.at(-1)!-2)<0.04);
  assert.ok(pts.slice(1).every((v,i)=>v>pts[i]));
});
