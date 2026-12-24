import { profile } from './panel.js';
import { copyAudio } from './audio.js';
import { ensurePlayable, listMinutes } from './recording.js';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { cacheDir, minuteDir, setupDirs } from './config.js';
import { downloadBundle, getBundle } from './drive.js';

type State = { state: 'ready' | 'preparing' | 'error'; url?: string; error?: string };
const jobs = new Map<string, Promise<void>>();
const errors = new Map<string, string>();

function key(source: string, id: string, index = 0): string {
  if (/^local(-[a-z][a-z0-9_-]{0,31})?$/.test(source) && /^\d{8}T\d{6}Z$/.test(id)) return `${source}-${id}`;
  if (source === 'drive' && /^[\w-]+$/.test(id) && Number.isInteger(index) && index >= 0 && index < 100) return `drive-${id}-${index}`;
  throw new Error('Vídeo inválido');
}

export function previewFile(source: string, id: string, index = 0): string {
  return path.join(cacheDir, `${key(source, id, index)}.mp4`);
}

export function transcode(source: string, output: string, offset: number, duration: number): Promise<void> {
  const temp = output + '.part';
  return new Promise((resolve, reject) => {
    const args = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-ss', String(offset), '-i', source,
      '-t', String(Math.min(duration, 70)), '-map', '0:v:0', ...copyAudio, '-vf', 'fps=12,scale=960:-2',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '30', '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
      '-f', 'mp4', '-y', temp];
    const child = spawn('ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let error = '';
    child.stderr.on('data', x => { error = (error + String(x)).slice(-1000); });
    child.on('error', reject);
    child.on('close', code => {
      if (code === 0 && fs.existsSync(temp) && fs.statSync(temp).size > 1024) { fs.renameSync(temp, output); resolve(); }
      else { fs.rmSync(temp, { force: true }); reject(new Error(`Prévia falhou: ${error.slice(-250)}`)); }
    });
  });
}

function trimCache() {
  const files = fs.readdirSync(cacheDir).filter(x => x.endsWith('.mp4')).map(name => {
    const file = path.join(cacheDir, name); const stat = fs.statSync(file);
    return { file, size: stat.size, mtime: stat.mtimeMs };
  }).sort((a, b) => a.mtime - b.mtime);
  let total = files.reduce((n, f) => n + f.size, 0);
  for (const file of files) {
    if (total <= 2 * 1024 ** 3) break;
    fs.rmSync(file.file, { force: true }); total -= file.size;
  }
}

export function previewStatus(source: string, id: string, index = 0): State {
  const name = key(source, id, index);
  const stat = fs.statSync(previewFile(source, id, index), { throwIfNoEntry: false });
  if (stat) return { state: 'ready', url: `/api/media/${source}/${id}/${index}.mp4?v=${stat.mtimeMs}` };
  if (jobs.has(name)) return { state: 'preparing' };
  if (errors.has(name)) return { state: 'error', error: errors.get(name) };
  return { state: 'preparing' };
}

export function preparePreview(source: string, id: string, index = 0): State {
  setupDirs();
  const name = key(source, id, index);
  const target = previewFile(source, id, index);
  if (fs.existsSync(target)) return previewStatus(source, id, index);
  if (!jobs.has(name)) {
    errors.delete(name);
    const job = (async () => {
      if (source.startsWith('local')) {
        const dir = source === 'local' ? minuteDir : path.join(profile(source.slice(6)).dir,'minutes');
        const input = path.join(dir, `${id}.mkv`);
        const clip = listMinutes(dir).find(item => item.id === id);
        if (!clip || Date.now()-fs.statSync(input).mtimeMs<4000) throw new Error('Minuto local indisponível ou em gravação');
        if (source === 'local' && !(await ensurePlayable(clip))) throw new Error('Falha ao validar o vídeo local');
        await transcode(input, target, 0, 70);
      } else {
        const bundle = await getBundle(id);
        const clip = bundle.clips[index];
        if (!clip) throw new Error('Minuto não encontrado no Drive');
        const input = await downloadBundle(id);
        await transcode(input, target, clip.offset, clip.duration);
      }
      trimCache();
    })();
    jobs.set(name, job);
    job.catch(error => { errors.set(name, error instanceof Error ? error.message : String(error)); })
      .finally(() => { jobs.delete(name); });
  }
  return { state: 'preparing' };
}
