import { google, type drive_v3 } from 'googleapis';
import { authClient, folderFor } from './drive.js';
import { localDay, localParts } from './config.js';

const drive = google.drive({ version: 'v3', auth: authClient() });

async function allBundles(): Promise<drive_v3.Schema$File[]> {
  const files: drive_v3.Schema$File[] = [];
  let pageToken: string | undefined;
  do {
    const response = await drive.files.list({
      q: "appProperties has { key='camera_version' and value='2' } and trashed = false",
      fields: 'nextPageToken,files(id,name,parents,appProperties)', pageSize: 1000, pageToken,
    });
    files.push(...(response.data.files || []));
    pageToken = response.data.nextPageToken || undefined;
  } while (pageToken);
  return files;
}

async function migrate() {
  let moved = 0;
  const oldFolders = new Set<string>();
  for (const file of await allBundles()) {
    const start = file.appProperties?.camera_bundle_start;
    const date = start && new Date(start);
    const oldParent = file.parents?.[0];
    if (!file.id || !date || Number.isNaN(date.getTime()) || !oldParent) continue;

    const legacyName = `${localDay(date)}_${localParts(date).hour}`;
    const parent = (await drive.files.get({ fileId: oldParent, fields: 'id,name' })).data;
    if (parent.name !== legacyName) continue;

    const newParent = await folderFor(date);
    await drive.files.update({ fileId: file.id, addParents: newParent, removeParents: oldParent, fields: 'id,parents' });
    const verified = (await drive.files.get({ fileId: file.id, fields: 'parents' })).data;
    if (!verified.parents?.includes(newParent) || verified.parents.includes(oldParent)) {
      throw new Error(`Pasta não confirmada para ${file.name}`);
    }
    oldFolders.add(oldParent);
    moved++;
    console.log(`Movido: ${file.name} → ${localDay(date)} / ${localParts(date).hour}`);
  }

  let removed = 0;
  for (const folder of oldFolders) {
    const contents = await drive.files.list({ q: `'${folder}' in parents and trashed = false`, fields: 'files(id)', pageSize: 1 });
    if ((contents.data.files || []).length === 0) {
      await drive.files.delete({ fileId: folder });
      removed++;
    }
  }
  console.log(`Concluído: ${moved} arquivo(s) movido(s), ${removed} pasta(s) antigas vazias removida(s).`);
}

migrate().catch(error => { console.error(error); process.exitCode = 1; });
