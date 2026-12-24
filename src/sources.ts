import fs from 'node:fs';
import { paths, primary } from './config.js';
export { cameraKey, camera, primary } from './config.js';

export type Mode = 'auto' | 'rtsp' | 'yoosee';
export type Source = Exclude<Mode, 'auto'>;
export function readProfile(file: string) {
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { mode: 'rtsp' };
}
export function settings() {
  const cfg = readProfile(paths.file);
  const mode: Mode = cfg.mode ?? 'rtsp';
  if (!['rtsp','auto','yoosee'].includes(mode)) throw new Error('Modo de câmera inválido');
  if (!primary && mode !== 'yoosee' && !cfg.host) throw new Error('Host RTSP ausente');
  if (cfg.host && !/^[a-zA-Z0-9.-]+$/.test(cfg.host)) throw new Error('Host inválido');
  const port = cfg.port === undefined || cfg.port === '' ? 554 : Number(cfg.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Porta RTSP inválida');
  const username = String(cfg.username || 'admin');
  const streamPath = String(cfg.streamPath || 'onvif1').replace(/^\/+/, '');
  if (!username || username.length > 128 || /[\r\n]/.test(username) || !streamPath || streamPath.length > 255 || /[\r\n]/.test(streamPath) || streamPath.split('/').includes('..')) throw new Error('Configuração RTSP inválida');
  if (mode !== 'rtsp' && !primary && !/^\d+$/.test(String(cfg.deviceId ?? '')))
    throw new Error('ID Yoosee ausente');
  const retentionDays = cfg.retentionDays === undefined ? (fs.existsSync(paths.file) ? 30 : 0) : Number(cfg.retentionDays);
  if (![0,7,15,30,60,90].includes(retentionDays)) throw new Error('Retenção inválida');
  return { mode, host: cfg.host as string | undefined, deviceId: String(cfg.deviceId ?? ''), username, port, streamPath, retentionDays };
}

export class Selection {
  source: Source;
  failures = 0;
  constructor(readonly mode: Mode) { this.source = mode === 'yoosee' ? 'yoosee' : 'rtsp'; }
  healthy() { this.failures = 0; }
  retry(restored = false) {
    if (this.mode === 'auto') this.source = this.source === 'rtsp' ? 'yoosee' : 'rtsp';
    if (restored) { this.healthy(); return 0; }
    return Math.min(60000, 2000 * 2 ** Math.min(5, this.failures++));
  }
}
