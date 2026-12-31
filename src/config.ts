import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const demo = process.argv.includes('--demo');
export const panelDemo = demo && process.argv.includes('--panel-demo');
export const trial = process.argv.includes('--trial');
if (trial && demo) throw Error('Escolha um único ambiente');
export const cookieName = trial ? 'connect_trial' : panelDemo ? 'connect_panel_demo' : demo ? 'connect_simulation' : 'casa_session';
export const dataDir = trial ? path.join(root,'data','trial') : panelDemo ? path.join(root,'data','panel-demo') : demo ? path.join(root,'data','simulation') : path.join(root,'data');
export function validCameraKey(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z][a-z0-9_-]{0,31}$/.test(value);
}
export function cameraKey(value = 'sala') {
  if (!validCameraKey(value)) throw new Error('Identificador de câmera inválido');
  return value;
}
export const camera = cameraKey(process.env.SENTINELA_CAMERA);
export const primary = camera === 'sala';
export const camerasDir = path.join(dataDir, 'cameras');
export function cameraPaths(id: string) {
  const main = cameraKey(id) === 'sala';
  const dir = main ? dataDir : path.join(camerasDir, id);
  return {
    dir,
    file: path.join(dir, 'source.json'),
    unit: main ? 'camera-app-recorder.service' : 'sentinela-camera@' + id + '.service',
    minutes: path.join(dir, 'minutes'),
    bundles: path.join(dir, 'bundles'),
    cache: path.join(dir, 'cache'),
    receipts: path.join(dir, 'uploaded.json'),
    password: path.join(dir, 'camera-password.txt'),
  };
}
export const paths = cameraPaths(camera);
export const { dir: cameraDir, minutes: minuteDir, bundles: bundleDir, cache: cacheDir } = paths;
export const liveDir = path.join(dataDir, 'live');
export const cameraHost = process.env.CAMERA_HOST || '';
export const timezone = process.env.CAMERA_TIMEZONE || 'America/Sao_Paulo';
export const minuteSeconds = Number(process.env.SEGMENT_SECONDS || 60);
export const bundleSeconds = Number(process.env.BUNDLE_SECONDS || 600);
export const localRetentionMs = 60 * 60 * 1000;

export function setupDirs() {
  for (const dir of [dataDir, minuteDir, bundleDir, cacheDir, liveDir]) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
  fs.chmodSync(dataDir, 0o700);
}

export function readSecret(name: string): string {
  return fs.readFileSync(path.join(dataDir, name), 'utf8').trim();
}

export function writePrivate(name: string, value: string) {
  setupDirs();
  const target = path.join(dataDir, name);
  const temp = target + '.' + process.pid + '.tmp';
  fs.writeFileSync(temp, value, { mode: 0o600 });
  fs.renameSync(temp, target);
  fs.chmodSync(target, 0o600);
}

export function stamp(date: Date): string {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

export function parseStamp(value: string): Date | null {
  const match = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(value);
  if (!match) return null;
  const date = new Date(`${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${match[6]}Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function localParts(date: Date): Record<string, string> {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  return Object.fromEntries(parts.map(({ type, value }) => [type, value]));
}

export function localDay(date: Date): string {
  const p = localParts(date);
  return `${p.year}-${p.month}-${p.day}`;
}

export function isoWeek(day: string): string {
  const d = new Date(`${day}T12:00:00Z`);
  const weekday = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - weekday + 3);
  const firstThursday = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
  const firstWeekday = (firstThursday.getUTCDay() + 6) % 7;
  firstThursday.setUTCDate(firstThursday.getUTCDate() - firstWeekday + 3);
  return String(1 + Math.round((d.getTime() - firstThursday.getTime()) / 604800000)).padStart(2, '0');
}
