import test from 'node:test';
import assert from 'node:assert/strict';
import { isoWeek, localDay, parseStamp, stamp } from './config.js';

test('nomes UTC de segmentos preservam o instante', () => {
  const date = new Date('2026-11-17T13:40:00Z');
  assert.equal(stamp(date), '20261117T134000Z');
  assert.equal(parseStamp(stamp(date))?.toISOString(), date.toISOString());
});

test('semana ISO funciona na virada do ano', () => {
  assert.equal(isoWeek('2026-11-17'), '47');
  assert.equal(isoWeek('2020-12-31'), '53');
  assert.equal(isoWeek('2021-01-04'), '01');
});

test('dia de navegação segue o fuso local', () => {
  assert.equal(localDay(new Date('2026-11-17T02:30:00Z')), '2026-11-16');
});

test('o painel e os gravadores usam os mesmos caminhos e serviços, sem migrar a Sala', async () => {
  const {cameraPaths,dataDir} = await import('./config.js');
  const sala = cameraPaths('sala');
  const second = cameraPaths('camera2');
  assert.equal(sala.dir,dataDir);
  assert.equal(sala.unit,'camera-app-recorder.service');
  assert.equal(second.unit,'sentinela-camera@camera2.service');
  for(const field of ['minutes','bundles','receipts','cache','password','file'] as const)
    assert.notEqual(sala[field],second[field]);
  assert.throws(()=>cameraPaths('../sala'));
});
