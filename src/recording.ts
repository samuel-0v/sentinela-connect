import {Connection,diagnostic,progressArgs,watchProgress} from './connection.js';
import {sharedEnabled, publishFeed, teeOutput, watchRecorderErrors} from './shared-live.js';
import { camera, primary, Selection, settings } from './sources.js';
import { rtspFromProfile } from './rtsp.js';
import { firstAudioPacket, resetAudio, cameraAudio, rtspAudio, copyAudio, encodeAudio, hasAudio, rtspInput } from './audio.js';
import { createInterface } from 'node:readline';
import { frameClock, monotonicVideo, timing } from './timing.js';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import { liveDir, cacheDir, bundleDir, bundleSeconds, cameraHost, cameraDir, paths, root, minuteDir, minuteSeconds, parseStamp, setupDirs, stamp, localRetentionMs } from './config.js';
import { deleteExpired, type Clip, uploadBundle } from './drive.js';

export type LocalMinute = { id: string; start: string; end: string; size: number; path: string };
export type UploadedMap = Record<string, { id: string; at: string }>;
const uploadedPath = paths.receipts;
const maxSpoolBytes = Number(process.env.MAX_SPOOL_GB || 20) * 1024 ** 3;

export function listMinutes(dir = minuteDir): LocalMinute[] {
  setupDirs();
  if (!fs.existsSync(dir)) return [];
  const minutes = fs.readdirSync(dir).flatMap(name => {
    const match = /^(\d{8}T\d{6}Z)\.mkv$/.exec(name);
    const date = match && parseStamp(match[1]);
    if (!date) return [];
    const file = path.join(dir, name);
    const stat = fs.statSync(file, { throwIfNoEntry: false });
    if (!stat) return [];
    return [{ id: match[1], start: date.toISOString(), end: new Date(date.getTime() + minuteSeconds * 1000).toISOString(), size: stat.size, path: file }];
  }).sort((a, b) => a.start.localeCompare(b.start));
  return minutes.map((clip, index) => ({ ...clip, end: minutes[index + 1]?.start || clip.end }));
}

export function localStatus() {
  const clips = listMinutes();
  return { count: clips.length, bytes: clips.reduce((n, x) => n + x.size, 0),
    latest: clips.at(-1)?.start || null };
}

function readUploaded(): UploadedMap {
  try { return JSON.parse(fs.readFileSync(uploadedPath, 'utf8')) as UploadedMap; }
  catch { return {}; }
}

function saveUploaded(map: UploadedMap) {
  const temp = uploadedPath + '.tmp';
  fs.writeFileSync(temp, JSON.stringify(map), { mode: 0o600 });
  fs.renameSync(temp, uploadedPath);
}

function bucketStart(iso: string): number {
  const ms = bundleSeconds * 1000;
  return Math.floor(Date.parse(iso) / ms) * ms;
}

export function shouldDeleteLocal(clip: Pick<LocalMinute, 'start'>, now: number, uploaded: UploadedMap): boolean {
  return Date.parse(clip.start) < now - localRetentionMs && Boolean(uploaded[stamp(new Date(bucketStart(clip.start)))]);
}

function ffmpeg(args: string[], timeoutMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', ...args], { stdio: ['ignore', 'ignore', 'pipe'] });
    let error = '';
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error('FFmpeg excedeu o tempo')); }, timeoutMs);
    child.stderr.on('data', data => { error = (error + String(data)).slice(-2000); });
    child.on('error', err => { clearTimeout(timer); reject(err); });
    child.on('close', code => { clearTimeout(timer); code === 0 ? resolve() : reject(new Error(`FFmpeg saiu com código ${code}: ${error.slice(-300)}`)); });
  });
}

function duration(file: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', file]);
    let output = '';
    child.stdout.on('data', x => { output += String(x); });
    child.on('error', reject);
    child.on('close', code => {
      const value = Number(output.trim());
      code === 0 && Number.isFinite(value) && value > 0 ? resolve(value) : reject(new Error(`Segmento inválido: ${path.basename(file)}`));
    });
  });
}

export async function makeBundle(startMs: number, clips: LocalMinute[], outputDir = bundleDir): Promise<{ file: string; manifest: Clip[] }> {
  const startName = stamp(new Date(startMs));
  const endName = stamp(new Date(startMs + bundleSeconds * 1000));
  const file = path.join(outputDir, `${startName}--${endName}.mkv`);
  const manifest: Clip[] = [];
  let offset = 0;
  for (const clip of clips) {
    const seconds = await duration(clip.path);
    manifest.push({ start: clip.start, duration: seconds, offset });
    offset += seconds;
  }
  const audio: boolean[] = [];
  for (const clip of clips) audio.push(await hasAudio(clip.path));
  const withSound = audio.some(Boolean);
  if (fs.existsSync(file) && await hasAudio(file) === withSound && Math.abs((await duration(file).catch(() => NaN)) - offset) < 0.5) return { file, manifest };
  const listFile = path.join(outputDir, `${startName}.txt`);
  const temp = file + '.part';
  const padded: string[] = [];
  try {
    // concat uses the first file's track layout. Add silence only to missing tracks in mixed blocks.
    const inputs = clips.map(clip => clip.path);
    for (let i = 0; withSound && i < clips.length; i++) {
      if (audio[i]) continue;
      const target = temp + i + '.mkv';
      padded.push(target);
      await ffmpeg(['-i', inputs[i], '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono',
        '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', ...encodeAudio,
        '-t', String(manifest[i].duration), '-y', target], 120000);
      inputs[i] = target;
    }
    fs.writeFileSync(listFile, inputs.map(x => `file '${x.replace(/'/g, "'\\''")}'`).join('\n') + '\n', { mode: 0o600 });
    await ffmpeg(['-f', 'concat', '-safe', '0', '-i', listFile, '-map', '0:v:0', '-c:v', 'copy', ...copyAudio, '-f', 'matroska', '-y', temp], 120000);
    if (Math.abs((await duration(temp)) - offset) > 2) throw new Error('Bundle vazio');
    if (await hasAudio(temp) !== withSound) throw new Error("Faixa de áudio ausente");
    fs.renameSync(temp, file);
  } finally {
    for (const file of padded) fs.rmSync(file, { force: true });
    fs.rmSync(listFile, { force: true });
    fs.rmSync(temp, { force: true });
  }
  return { file, manifest };
}

const checks = new Map<string, Promise<boolean>>();
export function ensurePlayable(clip: Pick<LocalMinute, 'id' | 'path'>): Promise<boolean> {
  const existing = checks.get(clip.path);
  if (existing) return existing;
  const task = validateMinute(clip).finally(() => checks.delete(clip.path));
  checks.set(clip.path, task);
  return task;
}

async function validateMinute(clip: Pick<LocalMinute, 'id' | 'path'>): Promise<boolean> {
  const repaired = path.join(bundleDir, clip.id + '.' + process.pid + '.repaired.mkv');
  try {
    const original = fs.statSync(clip.path);
    const before = await timing(clip.path);
    if (!primary) return before.frames > 0 && Number.isFinite(before.seconds) && before.seconds > 0;
    const offset = await firstAudioPacket(clip.path);
    const shifted = offset > 0.5 && before.seconds - offset > 0 && before.seconds - offset < 75;
    if (!before.broken && !shifted) return true;
    await ffmpeg(['-i', clip.path, '-map', '0:v:0', '-c:v', 'copy',
      ...(before.broken && !shifted ? ['-bsf:v', frameClock] : []), ...copyAudio,
      ...(shifted ? resetAudio : []), '-f', 'matroska', '-y', repaired], 120000);
    const after = await timing(repaired);
    if (shifted && Math.abs(await firstAudioPacket(repaired)) > 0.1) throw new Error("Áudio desalinhado");
    if (after.broken || after.frames !== before.frames) throw new Error('Falha na verificação dos quadros');
    const current = fs.statSync(clip.path);
    if (original.ino !== current.ino || original.mtimeMs !== current.mtimeMs || original.size !== current.size)
      return !(await timing(clip.path)).broken;
    const quarantine = path.join(cameraDir, 'quarantine');
    fs.mkdirSync(quarantine, { recursive: true, mode: 0o700 });
    fs.linkSync(clip.path, path.join(quarantine, clip.id + '.' + Date.now() + '.original'));
    fs.renameSync(repaired, clip.path);
    fs.rmSync(path.join(cacheDir, 'local-' + clip.id + '.mp4'), { force: true });
    console.log('Segmento recuperado:', clip.id, after.frames, after.seconds);
    return true;
  } catch (error) {
    console.error('Segmento preservado para revisão:', clip.id, error instanceof Error ? error.message : error);
    return false;
  } finally { fs.rmSync(repaired, { force: true }); }
}

let uploadTask: Promise<void> | null = null;
export function uploadClosedBuckets(): Promise<void> {
  if (uploadTask) return uploadTask;
  uploadTask = uploadClosedBucketsInner().finally(() => { uploadTask = null; });
  return uploadTask;
}

async function uploadClosedBucketsInner(): Promise<void> {
  const now = Date.now();
  const clips = listMinutes();
  const uploaded = readUploaded();
  const latest = clips.at(-1)?.id;
  const groups = new Map<number, LocalMinute[]>();
  for (const clip of clips) {
    const start = bucketStart(clip.start);
    if (clip.size < 1024 || uploaded[stamp(new Date(start))] || now < start + bundleSeconds * 1000 + 30000 || (clip.id === latest && capture)) continue;
    const group = groups.get(start) || [];
    group.push(clip);
    groups.set(start, group);
  }
  for (const [start, group] of [...groups].sort((a, b) => a[0] - b[0])) {
    if (stopping) return;
    const valid: LocalMinute[] = [];
    for (const clip of group) if (await ensurePlayable(clip)) valid.push(clip);
    if (valid.length !== group.length) continue;
    const { file, manifest } = await makeBundle(start, valid);
    const info = await uploadBundle(file, new Date(start).toISOString(), new Date(start + bundleSeconds * 1000).toISOString(), manifest);
    uploaded[stamp(new Date(start))] = { id: info.id, at: new Date().toISOString() };
    saveUploaded(uploaded);
    fs.rmSync(file, { force: true });
    console.log('Enviado ao Drive:', path.basename(file), info.id, 'Tamanho:', info.size, 'bytes');
  }
  for (const clip of clips) {
    if (shouldDeleteLocal(clip, now, uploaded)) fs.rmSync(clip.path, { force: true });
  }
  const quarantine = path.join(cameraDir, 'quarantine');
  if (fs.existsSync(quarantine)) for (const name of fs.readdirSync(quarantine)) {
    const match = /^(\d{8}T\d{6}Z)\.\d+\.original$/.exec(name);
    const date = match && parseStamp(match[1]);
    if (date && date.getTime() < now - localRetentionMs && uploaded[stamp(new Date(bucketStart(date.toISOString())))]) {
      fs.rmSync(path.join(quarantine, name), { force: true });
    }
  }
}

function rtspUrl(): string {
  const host = settings().host || cameraHost;
  if (!host) throw Error('Configure o IP local da câmera para usar RTSP');
  return rtspFromProfile(paths.dir, settings(), host);
}

let capture: ChildProcess | undefined;
let stopping = false;
// On failure retry the same source once without the optional distribution
// branch. Keep the recorder-only path until the next natural reconnect.
let recordingOnly = false;
let endSource: (() => void) | undefined;

export function startCapture(selection: Selection, connection?:Connection): Promise<boolean> {
  const distribute = sharedEnabled && !recordingOnly;
  recordingOnly = false;
  const remote = selection.source === 'yoosee';
  const cfg = settings();
  const input = remote ? ['-i', 'pipe:0'] : [...rtspInput, '-i', rtspUrl()];
  const output = path.join(minuteDir, '%Y%m%dT%H%M%SZ.mkv');
  const args = ['-hide_banner', '-loglevel', 'error', ...progressArgs, ...input,
    '-map', '0:v:0', '-c:v', 'copy',
    ...(remote ? cameraAudio : sharedEnabled
      ? [...rtspAudio, '-bsf:v', monotonicVideo]
      : [...cameraAudio, '-bsf:a', 'setts=pts=N*1024:dts=N*1024']),
    ...(distribute ? teeOutput(minuteSeconds) : ['-segment_list', 'pipe:1', '-segment_list_type', 'flat',
    '-f', 'segment', '-segment_time', String(minuteSeconds), '-segment_atclocktime', '1', '-reset_timestamps', '1',
    '-strftime', '1', '-segment_format', 'matroska', '-n', output])];
  return new Promise((resolve, reject) => {
    const env = { ...process.env, TZ: 'UTC' };
    const child = spawn('ffmpeg', args, { stdio: ['pipe','pipe','pipe','pipe','pipe'], env,
      cwd: distribute ? minuteDir : root });
    if (!child.stdin || !child.stdout || !child.stderr) throw Error('FFmpeg sem canais de controle');
    const progress=child.stdio[4];
    const from=selection.source;
    if(progress&&'readable' in progress)watchProgress(progress,()=>connection?.frame(from));
    const tap = child.stdio[3];
    const closeFeed = distribute && tap && 'readable' in tap ? publishFeed(liveDir,camera,tap) : undefined;
    capture = child;
    const feed = remote ? spawn('python3', ['-B', path.join(root, 'src/yoosee.py'), '--stream'],
      { stdio: ['ignore','pipe','pipe'], env: { ...env, YOOSEE_DEVICE_ID: cfg.deviceId } }) : undefined;
    child.stdin.on('error', () => {});
    // Forward only the fixed marker. Cloud library and camera diagnostics may contain secrets.
    if (feed?.stderr) {
      createInterface({ input: feed.stderr }).on('line', line => {
        if (['ALERTA_YOOSEE_SESSAO','ALERTA_YOOSEE_REDE','ALERTA_YOOSEE_CAMERA'].includes(line)) {
          connection?.failure(diagnostic(line,from));
          console.error(camera,line);
        }
      });
    }
    feed?.on('error', () => child.kill('SIGTERM'));
    feed?.stdout.pipe(child.stdin);
    let restored = false;
    let probe: ChildProcess | undefined;
    let deadline = Date.now() + Math.max(remote ? 160000 : 90000, (minuteSeconds + 30)*1000);
    let ending = false;
    const finish = () => {
      if (ending) return;
      ending = true;
      closeFeed?.();
      if (feed) feed.kill('SIGTERM');
      else if (child.stdin?.writable) child.stdin.end('q');
      else child.kill('SIGTERM');
      setTimeout(() => { if (capture === child) child.kill('SIGKILL'); }, 6000).unref();
    };
    const failRecording = () => {
      if (ending || stopping || !distribute) return;
      recordingOnly = true;
      console.error(camera, 'Falha na saída de gravação. Reiniciando sem HLS.');
      finish();
    };
    watchRecorderErrors(child.stderr,failRecording,line=>{
      connection?.failure(diagnostic(line,from));
      if (line.includes('unknown timestamp')) console.error(camera, 'Pacote sem timestamp');
      if (process.env.SENTINELA_TERMUX==='1' && line && !line.includes('://') && !line.includes('@'))
        console.error(camera,'FFmpeg',line.slice(0,180));
    });
    endSource = finish;
    const watchdog = setInterval(() => {
      if (Date.now() > deadline) { if (distribute) failRecording(); else finish(); }
    }, 5000);
    const checkLocal = () => {
      if (probe || restored || stopping || !remote || selection.mode !== 'auto') return;
      let url;
      try { url = rtspUrl(); } catch { return; }
      const check = spawn('ffmpeg', ['-nostdin','-v','error', ...rtspInput,'-i',url,
        '-map','0:v:0','-frames:v','1','-f','null','-'], { stdio: 'ignore', timeout: 12000, killSignal: 'SIGKILL' });
      probe = check;
      check.on('error', () => {});
      check.on('close', code => {
        probe = undefined;
        if (code === 0 && capture === child && !stopping) restored = true;
      });
    };
    console.log(camera, 'Conectando:', selection.source);
    createInterface({ input: child.stdout }).on('line', name => {
      const id = path.basename(name, '.mkv');
      if (!/^\d{8}T\d{6}Z$/.test(id)) return;
      if (distribute) {
        try {
          if (!fs.statSync(path.join(minuteDir, id + '.mkv')).size) return failRecording();
        } catch { return failRecording(); }
      }
      deadline = Date.now() + Math.max(90000, (minuteSeconds + 30)*1000);
      selection.healthy();
      console.log(camera, selection.source, 'Segmento fechado:', id);
      void ensurePlayable({ id, path: path.join(minuteDir, id + '.mkv') });
      if (restored) finish();
      else checkLocal();
    });
    child.on('error', reject);
    child.on('close', (code,signal) => {
      if(!stopping)console.error(camera,'FFmpeg encerrado',code,signal);
      clearInterval(watchdog);
      probe?.kill('SIGKILL');
      feed?.kill('SIGTERM');
      capture = undefined;
      endSource = undefined;
      resolve(restored);
    });
  });
}
export async function runRecorder() {
  process.umask(0o077);
  setupDirs();
  const stop = () => {
    if (stopping) return;
    stopping = true;
    endSource?.();
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
  const selection = new Selection(settings().mode);
  const connection=new Connection(cameraDir);
  const heartbeat=setInterval(()=>connection.tick(),5000);
  let lastRetention = 0;
  const uploadTimer = setInterval(async () => {
    try {
      await uploadClosedBuckets();
      if (primary && Date.now() - lastRetention > 3600000) {
        const retention = Number((settings() as { retentionDays?: number }).retentionDays ?? 30);
        if (retention > 0) console.log('Retenção Drive:', await deleteExpired(retention));
        lastRetention = Date.now();
      }
    } catch (error) { console.error('Upload pendente:', error instanceof Error ? error.message : error); }
  }, 20000);
  const capacityTimer = setInterval(() => {
    if (localStatus().bytes > maxSpoolBytes) {
      console.error('Fila local cheia; captura pausada até o upload liberar espaço');
      capture?.kill('SIGTERM');
    }
  }, 30000);
  try {
    while (!stopping) {
      if (localStatus().bytes > maxSpoolBytes) {
        connection.failure('storage');
        connection.retry(selection.source,Date.now()+30000);
        await new Promise(r=>setTimeout(r,30000));
        continue;
      }
      let restored = false;
      connection.attempt(selection.source);
      try { restored = await startCapture(selection,connection); }
      catch (error) { console.error(error instanceof Error ? error.message : error); }
      if (!stopping) {
        const wait = recordingOnly ? 2000 : selection.retry(restored);
        console.log(camera, 'Próxima origem:', selection.source, 'em', wait, 'ms');
        await new Promise<void>(resolve => {
          const timer = setInterval(() => {
            if (stopping || Date.now() >= until) { clearInterval(timer); resolve(); }
          }, 250);
          const until = Date.now() + wait;
          connection.retry(selection.source,until);
        });
      }
    }
    // Finish the current group only. Remaining uploads resume on restart.
    if (uploadTask) await uploadTask;
  } finally { clearInterval(heartbeat); connection.stop(); clearInterval(uploadTimer); clearInterval(capacityTimer); }
}

// The panel-only build imports the reader without the recorder entry point.
declare const PANEL_ONLY: boolean;
if (typeof PANEL_ONLY === "undefined" && process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  runRecorder().then(() => process.exit(0)).catch(error => { console.error(error); process.exit(1); });
}
