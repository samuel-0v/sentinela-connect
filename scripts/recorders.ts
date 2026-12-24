import { profiles, overview, pauseRecorders } from '../src/panel.js';

const ids = profiles();
const command = process.argv[2];
if (command === 'pause') {
  await pauseRecorders();
} else if (command !== 'status') {
  throw Error('Use status ou pause');
}
for (const id of ids) {
  const info = await overview(id);
  const status = !info.active ? 'Parado' : info.recording ? 'Gravando' : 'Conectando';
  const upload = info.lastUpload ? new Date(info.lastUpload).toLocaleString('pt-BR') : 'Sem envio';
  console.log([info.name, status, info.mode, 'Último envio ' + upload, 'Blocos pendentes ' + info.pending].join(' | '));
  if (command === 'pause' && info.active) process.exitCode = 1;
}
