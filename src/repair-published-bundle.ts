import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { google } from 'googleapis';
import { authClient, downloadBundle, findBundle } from './drive.js';
import { cacheDir, dataDir, stamp } from './config.js';
import { ensurePlayable, listMinutes, makeBundle } from './recording.js';

async function main() {
  const start = process.argv[2];
  if (!start || Number.isNaN(Date.parse(start))) throw new Error('Informe o início UTC do lote');
  const bundle = await findBundle(start);
  if (!bundle) throw new Error('Lote não encontrado no Drive');

  const local = new Map(listMinutes().map(clip => [clip.start, clip]));
  const clips = bundle.clips.map(clip => local.get(clip.start));
  if (clips.some(clip => !clip)) throw new Error('Faltam segmentos locais para reconstruir o lote');
  for (const clip of clips) if (!clip || !(await ensurePlayable(clip))) throw new Error('Segmento local irrecuperável');

  const rebuilt = await makeBundle(Date.parse(start), clips.filter(clip => clip !== undefined));
  if (rebuilt.manifest.some(clip => clip.duration > 90)) throw new Error('Duração inválida no novo manifesto');
  const newSize = fs.statSync(rebuilt.file).size;
  const localMd5 = createHash('md5').update(fs.readFileSync(rebuilt.file)).digest('hex');

  const backupDir = path.join(dataDir, 'quarantine');
  fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });
  const backup = path.join(backupDir, `${stamp(new Date(start))}.before-metadata-fix.mkv`);
  if (!fs.existsSync(backup)) fs.copyFileSync(await downloadBundle(bundle.id), backup);

  const drive = google.drive({ version: 'v3', auth: authClient() });
  await drive.files.update({ fileId: bundle.id,
    requestBody: { description: JSON.stringify({ version: 2, clips: rebuilt.manifest }) },
    media: { mimeType: 'video/x-matroska', body: fs.createReadStream(rebuilt.file) },
    fields: 'id,size,md5Checksum',
  });
  const updated = (await drive.files.get({ fileId: bundle.id, fields: 'size,md5Checksum,description' })).data;
  if (Number(updated.size) !== newSize || updated.md5Checksum !== localMd5 ||
      JSON.parse(updated.description || '{}').clips?.length !== rebuilt.manifest.length) {
    throw new Error('A validação do lote substituído falhou; a cópia anterior está preservada localmente');
  }

  for (const name of fs.readdirSync(cacheDir)) {
    if (name === `${bundle.id}.mkv` || (name.startsWith(`drive-${bundle.id}-`) && name.endsWith('.mp4'))) {
      fs.rmSync(path.join(cacheDir, name), { force: true });
    }
  }
  fs.rmSync(rebuilt.file, { force: true });
  console.log(`Lote corrigido no Drive: ${bundle.name}; ${rebuilt.manifest.length} segmentos; duração máxima ${Math.max(...rebuilt.manifest.map(x => x.duration)).toFixed(1)}s.`);
}

main().catch(error => { console.error(error); process.exitCode = 1; });
