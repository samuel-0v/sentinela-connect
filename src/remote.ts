import fs from 'node:fs';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { bundleSeconds, minuteSeconds, root, dataDir, localRetentionMs } from './config.js';
import { uploadBundle, uploadYooseeTrial, verifyRemoteUpload } from './drive.js';
import { makeBundle, type LocalMinute } from './recording.js';
import { timing } from './timing.js';


const base = path.join(dataDir, 'remote');
const exec = promisify(execFile);

export function closedMinutes(dir: string): LocalMinute[] {
  const csv = path.join(dir, 'clips.csv');
  if (!fs.existsSync(csv)) return [];
  const epoch = Number(fs.readFileSync(path.join(dir, 'start'), 'utf8'));
  if (!Number.isSafeInteger(epoch) || epoch <= 0) throw new Error('Início inválido');
  // FFmpeg appends one line only after closing a segment. Ignore a partial final line.
  const rows = fs.readFileSync(csv, 'utf8').split('\n').slice(0, -1);
  if (rows.length % 10) rows.splice(rows.length - rows.length % 10);
  return rows.map((line, i) => {
    const [name, a, b] = line.trim().split(',');
    const begin = Number(a), end = Number(b);
    if (name !== String(i).padStart(2, '0') + '.mkv' || !Number.isFinite(begin + end) ||
        Math.abs(begin - i * 60) > 4 || Math.abs(end - (i + 1) * 60) > 4)
      throw new Error('Sequência remota incompleta no segmento ' + i);
    const file = path.join(dir, name);
    return { id: name.slice(0, -4), path: file, size: fs.statSync(file, { throwIfNoEntry: false })?.size ?? 0,
      start: new Date(epoch + Math.round(begin * 1000)).toISOString(),
      end: new Date(epoch + Math.round(end * 1000)).toISOString() };
  });
}

// Check both tracks because container duration alone can hide a truncated video.
async function verifyTracks(file: string) {
  const { stdout } = await exec('ffprobe', ['-v', 'error', '-show_entries',
    'stream=codec_type,start_time:stream_tags=DURATION', '-of', 'json', file], { timeout: 30000 });
  const tracks = JSON.parse(stdout).streams as Array<{ codec_type: string, start_time: string, tags?: { DURATION?: string } }>;
  const ends = ['video', 'audio'].map(kind => {
    const track = tracks.find(t => t.codec_type === kind);
    const parts = track?.tags?.DURATION?.split(':').map(Number);
    if (!track || !parts || parts.length !== 3 || !Number.isFinite(Number(track.start_time)) ||
        Math.abs(Number(track.start_time)) > 1) throw new Error('Início de pista inválido: ' + kind);
    return parts[0] * 3600 + parts[1] * 60 + parts[2];
  });
  if (!ends.every(Number.isFinite) || Math.abs(ends[0] - ends[1]) > 1)
    throw new Error('Áudio e vídeo com finais divergentes');
}

export async function publish(dir: string, trial: boolean) {
  const clips = closedMinutes(dir);
  for (let i = 0; i + 10 <= clips.length; i += 10) {
    const group = clips.slice(i, i + 10);
    const receipt = path.join(dir, 'sent-' + i + '.json');
    if (fs.existsSync(receipt)) {
      if (!trial && Date.now() - Date.parse(group[9].end) > localRetentionMs)
        for (const clip of group) fs.rmSync(clip.path, { force: true });
      continue;
    }
    let frames = 0;
    for (const clip of group) {
      const check = await timing(clip.path);
      frames += check.frames;
      await verifyTracks(clip.path);
      if (check.broken || Math.abs(check.seconds - 60) > 5)
        throw new Error('Minuto inválido: ' + clip.id);
    }
    const start = group[0].start;
    const { file, manifest } = await makeBundle(Date.parse(start), group, dir);
    const info = await timing(file);
    await verifyTracks(file);
    if (info.frames !== frames || info.broken || Math.abs(info.seconds - 600) > 5) throw new Error('Duração do bloco inválida');
    await exec('ffmpeg', ['-nostdin', '-v', 'error', '-xerror', '-i', file, '-map', '0:v:0',
      '-map', '0:a:0', '-f', 'null', '-'], { timeout: 240000 });
    console.log('Bloco validado:', info.seconds, 's,', info.frames, 'quadros');
    const id = trial ? await uploadYooseeTrial(file, start, manifest)
      : (await uploadBundle(file, start, group[9].end, manifest)).id;
    const result = await verifyRemoteUpload(id, file);
    fs.writeFileSync(receipt + '.tmp', JSON.stringify(result), { mode: 0o600 });
    fs.renameSync(receipt + '.tmp', receipt);
    console.log('Drive confirmado por tamanho e SHA-256:', result.name, result.size);
    if (!trial) fs.rmSync(file, { force: true });
  }
}

async function main() {
  process.umask(0o077);
  if (minuteSeconds !== 60 || bundleSeconds !== 600) throw new Error('Yoosee requer 60 e 600 segundos');
  fs.mkdirSync(base, { recursive: true, mode: 0o700 });
  const args = process.argv.slice(2);
  const trial = args.includes('--test');
  const resume = args.find(a => a.startsWith('--resume='))?.slice(9);
  if (resume) {
    if (!/^[A-Za-z0-9_-]+$/.test(resume)) throw new Error('Diretório inválido');
    if (trial !== resume.startsWith('test')) throw new Error('Modo de envio incompatível com a captura');
    const dir = path.join(base, resume);
    if (closedMinutes(dir).length < 10) throw new Error('Faltam minutos fechados');
    await publish(dir, trial);
    return;
  }
  const dir = fs.mkdtempSync(path.join(base, trial ? 'test-' : 'sala-'));
  console.log('Captura Yoosee:', path.basename(dir));
  const child = spawn('python3', ['-B', path.join(root, 'src/yoosee.py'), dir, ...(trial ? [] : ['--continuous'])],
    { stdio: 'inherit' });
  let running = true;
  let failed = false;
  child.on('error', () => { running = false; failed = true; });
  child.on('close', code => { running = false; failed = code !== 0; });
  const stop = () => { if (running) child.kill('SIGINT'); };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    while (running) {
      await delay(5000);
      if (!trial && running) {
        try { await publish(dir, false); }
        catch { console.error('Envio pendente. Nova tentativa em 30 segundos.'); await delay(30000); }
      }
      const disk = fs.statfsSync(dir);
      if (disk.bavail * disk.bsize < 1024 ** 3) throw new Error('Pouco espaço livre');
    }
    if (failed) throw new Error('Captura Yoosee interrompida');
    await publish(dir, trial);
    if (trial && !fs.existsSync(path.join(dir, 'sent-0.json'))) throw new Error('Teste incompleto');
  } finally { stop(); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  main().catch(error => { console.error(error instanceof Error ? error.message : 'Erro remoto'); process.exitCode = 1; });
