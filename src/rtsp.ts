import fs from 'node:fs';
import path from 'node:path';

export const DEFAULT_RTSP_USERNAME = 'admin';
export const DEFAULT_RTSP_PORT = 554;
export const DEFAULT_RTSP_STREAM_PATH = 'onvif1';

export type RtspOptions = {
  host?: string;
  username?: string;
  password?: string;
  port?: number | string;
  streamPath?: string;
};

export function normalizeRtspOptions(value: RtspOptions = {}): Required<RtspOptions> {
  const host = String(value.host || '').trim();
  const username = String(value.username || DEFAULT_RTSP_USERNAME).trim();
  const password = String(value.password || '');
  const port = value.port === undefined || value.port === '' ? DEFAULT_RTSP_PORT : Number(value.port);
  const streamPath = String(value.streamPath || DEFAULT_RTSP_STREAM_PATH).trim().replace(/^\/+/, '');
  if (!host || !/^[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?$/.test(host) || host.includes('..') || !username || username.length > 128 || /[\r\n]/.test(username)) throw Error('Host/usuário RTSP inválido');
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Porta RTSP inválida');
  if (!streamPath || streamPath.length > 255 || /[\r\n]/.test(streamPath) || streamPath.split('/').includes('..')) throw Error('Caminho RTSP inválido');
  return { host, username, password, port, streamPath };
}

export function buildRtspUrl(options: RtspOptions): string {
  const rtsp = normalizeRtspOptions(options);
  return `rtsp://${encodeURIComponent(rtsp.username)}:${encodeURIComponent(rtsp.password)}@${rtsp.host}:${rtsp.port}/${rtsp.streamPath}`;
}

export function rtspFromProfile(dir: string, config: RtspOptions, fallbackHost = ''): string {
  const password = fs.readFileSync(path.join(dir, 'camera-password.txt'), 'utf8').trim();
  return buildRtspUrl({ ...config, host: config.host || fallbackHost, password });
}
