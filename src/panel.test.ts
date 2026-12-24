import test from 'node:test';
import assert from 'node:assert/strict';
import {control,events,profile} from './panel.js';
import {previewFile} from './media.js';

test('o histórico filtra conteúdo privado e mostra primeiro os eventos recentes',()=>{
  const messages=['sala Conectando: rtsp','sala rtsp Segmento fechado: 123',
    'sala Próxima origem: yoosee em 2000 ms','Enviado ao Drive: arquivo.mkv privado','texto qualquer'];
  const result=events(messages.map((MESSAGE,i)=>JSON.stringify({MESSAGE,__REALTIME_TIMESTAMP:i*1000})).join('\n'));
  assert.deepEqual(result.map(e=>e.type),['upload','retry','record','connect']);
  assert.equal(result[1].source,'yoosee');
  assert.equal(result[0].at,3);
  assert.ok(!JSON.stringify(result).includes('privado'));
});
test('rejeita serviço, ação e modo desconhecidos antes de alterar a gravação',async()=>{
  assert.throws(()=>profile('../sala'));
  await assert.rejects(control('sala','unknown'));
  await assert.rejects(control('sala','mode','desconhecido'));
});
test('dois minutos simultâneos não compartilham a mesma prévia',()=>{
  const id='20261223T210000Z';
  assert.notEqual(previewFile('local',id),previewFile('local-camera2',id));
  assert.throws(()=>previewFile('local-../../',id));
});

test('nomes locais ficam separados do identificador usado nas pastas',async()=>{
  const {cameraName}=await import('./panel.js');
  assert.equal(cameraName('  Câmera da sala  '),'Câmera da sala');
  for(const value of ['  ', 'a'.repeat(33), 'a\nb', undefined]) assert.throws(()=>cameraName(value));
});
