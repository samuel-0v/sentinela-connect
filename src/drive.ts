import {cameraLabel,driveLayout,recordingProperties} from './drive-layout.js';
import { camera, primary, cameraKey, readProfile } from './sources.js';
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { drive_v3 } from 'googleapis/build/src/apis/drive/v3.js';
import { OAuth2Client } from 'google-auth-library';
import { dataDir, cameraPaths, localDay, readSecret, setupDirs, writePrivate } from './config.js';

type LegacyToken = { token?: string; refresh_token: string; client_id: string; client_secret: string; expiry?: string; scopes?: string[] };
export type Clip = { start: string; duration: number; offset: number };
export type BundleDescription = { version: 2; clips: Clip[] };
export type BundleInfo = { id: string; name: string; size: number; start: string; end: string; clips: Clip[] };

let client: OAuth2Client | undefined;
export function resetDrive() { client = undefined; }

export function authClient(): OAuth2Client {
  if (client) return client;
  const json = JSON.parse(readSecret('google-token.json')) as LegacyToken;
  if (!json.scopes?.includes('https://www.googleapis.com/auth/drive.file')) throw new Error('Token sem escopo drive.file');
  client = new OAuth2Client(json.client_id, json.client_secret);
  client.setCredentials({ access_token: json.token, refresh_token: json.refresh_token,
    expiry_date: json.expiry ? Date.parse(json.expiry) : undefined, scope: json.scopes.join(' ') });
  client.on('tokens', tokens => {
    const current = JSON.parse(readSecret('google-token.json')) as LegacyToken;
    if (current.refresh_token !== json.refresh_token) return;
    if (tokens.access_token) current.token = tokens.access_token;
    if (tokens.refresh_token) current.refresh_token = tokens.refresh_token;
    if (tokens.expiry_date) current.expiry = new Date(tokens.expiry_date).toISOString();
    writePrivate('google-token.json', JSON.stringify(current));
  });
  return client;
}

function api(): drive_v3.Drive { return new drive_v3.Drive({ auth: authClient() }); }

function escapeQuery(value: string) { return value.replace(/\\/g, "\\\\").replace(/'/g, "\\'"); }

async function findFolder(parent: string, name: string): Promise<string | null> {
  const response = await api().files.list({ q: `'${escapeQuery(parent)}' in parents and name = '${escapeQuery(name)}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`,
    fields: 'files(id,name,ownedByMe,shared)', pageSize: 10 });
  const matches = response.data.files || [];
  if (matches.length > 1 || (matches.length && (!matches[0].ownedByMe || matches[0].shared)))
    throw Error('A pasta de gravações precisa ser privada e única.');
  return matches[0]?.id || null;
}

async function ensureFolder(parent: string, name: string): Promise<string> {
  const existing = await findFolder(parent, name);
  if (existing) return existing;
  const response = await api().files.create({ requestBody: { name, mimeType: 'application/vnd.google-apps.folder', parents: [parent] }, fields: 'id' });
  if (!response.data.id) throw new Error('Drive não retornou o ID da pasta');
  return response.data.id;
}

export async function cameraFolder(id = camera): Promise<string> {
  const root = readSecret('google-folder-id.txt');
  const files = api().files;
  const parent = (await files.get({fileId:root,fields:'trashed,shared,ownedByMe'})).data;
  if (parent.trashed || parent.shared || !parent.ownedByMe) throw Error('Pasta raiz indisponível ou compartilhada.');
  const name = cameraLabel(id,readProfile(cameraPaths(id).file).name);
  const appProperties = {sentinela_camera:cameraKey(id),sentinela_kind:'camera'};
  const filter = "appProperties has { key='sentinela_camera' and value='"+id+"' }";
  const {data} = await files.list({
    q:"'"+escapeQuery(root)+"' in parents and trashed = false and mimeType = 'application/vnd.google-apps.folder' and "+filter,
    fields:'files(id,name,ownedByMe,shared)',pageSize:10
  });
  const current = data.files?.[0];
  if ((data.files?.length || 0)>1 || (current && (!current.ownedByMe || current.shared || !current.id)))
    throw Error('Pasta de câmera duplicada ou compartilhada.');
  if (current?.id) {
    if (current.name !== name) await files.update({fileId:current.id,requestBody:{name},fields:'id'});
    return current.id;
  }
  const created = await files.create({requestBody:{name,parents:[root],mimeType:'application/vnd.google-apps.folder',appProperties},fields:'id'});
  if (!created.data.id) throw Error('Drive não retornou a pasta da câmera.');
  return created.data.id;
}

export async function folderFor(date: Date): Promise<string> {
  let parent = await cameraFolder();
  for (const name of driveLayout(date,date).folders) parent = await ensureFolder(parent, name);
  return parent;
}

export async function findBundle(start: string): Promise<BundleInfo | null> {
  const key = primary ? 'camera_bundle_start' : 'bundle_' + camera;
  const q = `appProperties has { key='${key}' and value='${escapeQuery(start)}' } and trashed = false`;
  const result = await api().files.list({ q, fields: 'files(id,name,size,description,appProperties)', pageSize: 10 });
  const item = result.data.files?.[0];
  return item ? parseBundle(item) : null;
}

function parseBundle(item: drive_v3.Schema$File): BundleInfo {
  if (!item.id || !item.name) throw new Error('Metadados incompletos do Drive');
  const description = JSON.parse(item.description || '{}') as BundleDescription;
  if (description.version !== 2 || !Array.isArray(description.clips)) throw new Error('Manifesto de gravação inválido');
  return { id: item.id, name: item.name, size: Number(item.size || 0),
    start: item.appProperties?.camera_bundle_start || item.appProperties?.['bundle_' + (item.appProperties?.source_camera || camera)] || '', end: item.appProperties?.camera_bundle_end || '', clips: description.clips };
}

export async function uploadBundle(file: string, start: string, end: string, clips: Clip[]): Promise<BundleInfo> {
  const existing = await findBundle(start);
  if (existing) {
    if (existing.size !== fs.statSync(file).size) throw new Error('Bundle existente no Drive tem tamanho diferente');
    return existing;
  }
  const date = new Date(start);
  const folder = await folderFor(date);
  const result = await api().files.create({
    requestBody: { name: driveLayout(date,new Date(end)).filename, parents: [folder], description: JSON.stringify({ version: 2, clips }),
      appProperties: recordingProperties(camera,start,end) },
    media: { mimeType: 'video/x-matroska', body: fs.createReadStream(file) },
    fields: 'id,name,size,description,appProperties',
  });
  const info = parseBundle(result.data);
  if (info.size !== fs.statSync(file).size) throw new Error('Tamanho enviado ao Drive não confere');
  return info;
}

export async function recordingDays(selected:string){
  const days=new Set<string>();
  const filter=selected==='sala'?"key='camera_version' and value='2'":
    "key='source_camera' and value='"+cameraKey(selected)+"'";
  let pageToken:string|undefined;
  do{
    const response=await api().files.list({q:"trashed = false and 'me' in owners and appProperties has { "+filter+" }",
      fields:'nextPageToken,files(appProperties,shared,ownedByMe)',pageSize:1000,pageToken});
    for(const file of response.data.files||[]){
      const p=file.appProperties;
      if(!file.ownedByMe||file.shared||p?.camera_version!=='2'||(p.source_camera||'sala')!==selected)continue;
      const t=Date.parse(p.camera_bundle_start||p['bundle_'+selected]);
      if(Number.isFinite(t)&&Date.parse(p.camera_bundle_end)>t)days.add(localDay(new Date(t)));
    }
    pageToken=response.data.nextPageToken||undefined;
  }while(pageToken);
  return [...days];
}

export async function listDay(day: string, selected = camera, privateOnly=false): Promise<BundleInfo[]> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error('Data inválida');
  const q = selected !== 'sala'
    ? `appProperties has { key='source_camera' and value='${cameraKey(selected)}' } and trashed = false`
    : `appProperties has { key='camera_day' and value='${day}' } and trashed = false`;
  const files: BundleInfo[] = [];
  let pageToken: string | undefined;
  do {
    const response = await api().files.list({ q, fields: 'nextPageToken,files(id,name,size,description,appProperties,shared,ownedByMe)', pageSize: 1000, pageToken });
    for (const item of response.data.files || []) {
      if(privateOnly&&(!item.ownedByMe||item.shared))continue;
      if (item.appProperties?.camera_version !== '2' || (item.appProperties.source_camera || 'sala') !== selected) continue;
      const parsed = parseBundle(item);
      if (parsed.start && localDay(new Date(parsed.start)) === day) files.push(parsed);
    }
    pageToken = response.data.nextPageToken || undefined;
  } while (pageToken);
  return files.sort((a, b) => a.start.localeCompare(b.start));
}

export async function getBundle(id: string): Promise<BundleInfo> {
  if (!/^[\w-]+$/.test(id)) throw new Error('ID inválido');
  const item = (await api().files.get({ fileId: id, fields: 'id,name,size,parents,description,appProperties,ownedByMe,shared,trashed' })).data;
  if (!item.ownedByMe || item.shared || item.trashed || item.appProperties?.camera_version !== '2' || !parseBundle(item).start) throw new Error('Arquivo fora da plataforma');
  return parseBundle(item);
}

export async function downloadBundle(id: string): Promise<string> {
  setupDirs();
  const info = await getBundle(id);
  const target = path.join(dataDir, 'cache', `${id}.mkv`);
  if (fs.existsSync(target) && fs.statSync(target).size === info.size) return target;
  const temp = target + '.part';
  const response = await api().files.get({ fileId: id, alt: 'media' }, { responseType: 'stream' });
  await pipeline(response.data as NodeJS.ReadableStream, fs.createWriteStream(temp, { mode: 0o600 }));
  if (fs.statSync(temp).size !== info.size) throw new Error('Download incompleto do Drive');
  fs.renameSync(temp, target);
  const cached = fs.readdirSync(path.join(dataDir, 'cache')).filter(name => name.endsWith('.mkv')).map(name => {
    const file = path.join(dataDir, 'cache', name); const stat = fs.statSync(file);
    return { file, size: stat.size, mtime: stat.mtimeMs };
  }).sort((a, b) => a.mtime - b.mtime);
  let total = cached.reduce((sum, item) => sum + item.size, 0);
  for (const item of cached) {
    if (total <= 2 * 1024 ** 3) break;
    if (item.file === target) continue;
    fs.rmSync(item.file, { force: true }); total -= item.size;
  }
  return target;
}

export async function deleteExpired(days = 30): Promise<number> {
  const cutoff = Date.now() - days * 86400000;
  const q = "appProperties has { key='camera_version' and value='2' } and trashed = false";
  let pageToken: string | undefined;
  let deleted = 0;
  do {
    const result = await api().files.list({ q, fields: 'nextPageToken,files(id,appProperties)', pageSize: 1000, pageToken });
    for (const item of result.data.files || []) {
      const props = item.appProperties;
      const start = Date.parse(props?.camera_bundle_start || (props?.source_camera ? props['bundle_' + props.source_camera] : '') || '');
      if (item.id && Number.isFinite(start) && start < cutoff) { await api().files.delete({ fileId: item.id }); deleted++; }
    }
    pageToken = result.data.nextPageToken || undefined;
  } while (pageToken);
  return deleted;
}

export async function deleteLegacyRecordings(): Promise<number> {
  const rootId = readSecret('google-folder-id.txt');
  const q = `'${escapeQuery(rootId)}' in parents and trashed = false`;
  let pageToken: string | undefined;
  let deleted = 0;
  do {
    const result = await api().files.list({ q, fields: 'nextPageToken,files(id,mimeType,appProperties)', pageSize: 1000, pageToken });
    for (const item of result.data.files || []) {
      if (item.id && item.mimeType !== 'application/vnd.google-apps.folder' && item.appProperties?.camera_segment_id) {
        await api().files.delete({ fileId: item.id }); deleted++;
      }
    }
    pageToken = result.data.nextPageToken || undefined;
  } while (pageToken);
  return deleted;
}

// Keep parallel trials out of the production timeline and its retention job.
export async function uploadYooseeTrial(file: string, start: string, clips: Clip[]) {
  const parent = await ensureFolder(readSecret('google-folder-id.txt'), 'Testes Yoosee');
  const q = `'${escapeQuery(parent)}' in parents and appProperties has { key='yoosee_trial' and value='${escapeQuery(start)}' } and trashed = false`;
  const existing = await api().files.list({ q, fields: 'files(id)' });
  const id = existing.data.files?.[0]?.id;
  if (id) return id;
  const response = await api().files.create({
    requestBody: { name: 'Sala-' + path.basename(file), parents: [parent],
      description: JSON.stringify({ version: 2, clips }), appProperties: { yoosee_trial: start } },
    media: { mimeType: 'video/x-matroska', body: fs.createReadStream(file) },
    fields: 'id',
  });
  if (!response.data.id) throw new Error('Envio sem identificação do Drive');
  return response.data.id;
}

export async function verifyRemoteUpload(id: string, file: string) {
  const { createHash } = await import('node:crypto');
  const hash = createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  const response = await api().files.get({ fileId: id, fields: 'name,size,sha256Checksum,trashed,webViewLink' });
  const item = response.data;
  if (item.trashed || Number(item.size) !== fs.statSync(file).size || item.sha256Checksum !== hash.digest('hex'))
    throw new Error('Integridade do arquivo no Drive não confirmada');
  return { id, name: item.name, size: item.size, url: item.webViewLink };
}
