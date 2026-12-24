import test from 'node:test';
import assert from 'node:assert/strict';
import { cameraKey, Selection } from './sources.js';

test('automático prioriza RTSP, alterna nas falhas e volta quando o teste local recebe vídeo', () => {
  const s = new Selection('auto');
  assert.equal(s.source, 'rtsp');
  assert.equal(s.retry(), 2000);
  assert.equal(s.source, 'yoosee');
  assert.equal(s.retry(), 4000);
  assert.equal(s.source, 'rtsp');
  s.healthy();
  assert.equal(s.retry(), 2000);
  assert.equal(s.retry(true), 0);
  assert.equal(s.source, 'rtsp');
});
test('modos fixos reconectam na mesma origem e limitam espera', () => {
  for (const mode of ['rtsp', 'yoosee'] as const) {
    const s = new Selection(mode);
    for (let i=0; i<12; i++) assert.ok(s.retry() <= 60000);
    assert.equal(s.source, mode);
    s.healthy();
    assert.equal(s.retry(), 2000);
  }
});
test('diretórios de câmera rejeitam caminhos externos', () => {
  assert.equal(cameraKey('entrada-2'), 'entrada-2');
  for (const key of ['../sala', 'a/b', '', 'SALA']) assert.throws(() => cameraKey(key));
});
