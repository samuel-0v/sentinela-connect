import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import Fastify from 'fastify';
import { alertsRoutes } from './alerts.js';

const headers = { host: 'localhost:8766', origin: 'http://localhost:8766' };

function fixture(t: TestContext, publish?: typeof fetch) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'sentinela-alerts-'));
  const server = Fastify();
  alertsRoutes(server, directory, path.join(directory, 'index.html'), publish);
  t.after(async () => {
    await server.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });
  return { server, directory };
}

test('mantém o tópico privado no disco e impede sua substituição', async t => {
  const { server, directory } = fixture(t);
  const first = await server.inject({ url: '/api/alerts' });
  const { config } = first.json();
  assert.equal(first.statusCode, 200);
  assert.equal(first.headers['cache-control'], 'no-store');
  assert.equal(config.enabled, false);
  assert.match(config.topic, /^sentinela-[a-f0-9]{48}$/);
  assert.equal(fs.statSync(path.join(directory, 'alerts')).mode & 0o777, 0o700);
  assert.equal(fs.statSync(path.join(directory, 'alerts', 'config.json')).mode & 0o777, 0o600);
  const otherTopic = { ...config, topic: 'sentinela-' + 'f'.repeat(48) };
  assert.equal((await server.inject({ method: 'PUT', url: '/api/alerts', headers, payload: otherTopic })).statusCode, 400);
  const changed = await server.inject({ method: 'PUT', url: '/api/alerts', headers, payload: { ...config, enabled: true } });
  assert.equal(changed.statusCode, 200);
  assert.deepEqual(changed.json().config, { ...config, enabled: true });
  assert.deepEqual((await server.inject({ url: '/api/alerts' })).json(), changed.json());
});

test('rejeita alterações de outra origem, corpo inválido e valores fora dos limites', async t => {
  const { server } = fixture(t);
  const { config } = (await server.inject({ url: '/api/alerts' })).json();
  for (const origin of ['https://outro.example', 'http://localhost:8767', '']) {
    const response = await server.inject({ method: 'PUT', url: '/api/alerts', headers: { ...headers, origin }, payload: config });
    assert.equal(response.statusCode, 403);
  }
  for (const selection of [{ enabled: 1 }, { offlineMinutes: 0 }, { offlineMinutes: 61 }, { reminderMinutes: 5 },
    { reportTime: '24:00' }, { events: {} }]) {
    const response = await server.inject({ method: 'PUT', url: '/api/alerts', headers, payload: { ...config, ...selection } });
    assert.equal(response.statusCode, 400);
  }
});

test('teste usa o tópico salvo, omite detalhes privados e aplica intervalo mínimo', async t => {
  const sends: { destination: string; options?: RequestInit }[] = [];
  const publish: typeof fetch = async (destination, options) => {
    sends.push({ destination: String(destination), options });
    return new Response('{}');
  };
  const { server } = fixture(t, publish);
  const { config } = (await server.inject({ url: '/api/alerts' })).json();
  const url = '/api/alerts/test';
  assert.equal((await server.inject({ method: 'POST', url, payload: {} })).statusCode, 403);
  assert.equal((await server.inject({ method: 'POST', url, headers, payload: { topic: 'outro' } })).statusCode, 400);
  assert.equal((await server.inject({ method: 'POST', url, headers, payload: {} })).statusCode, 200);
  assert.equal((await server.inject({ method: 'POST', url, headers, payload: {} })).statusCode, 429);
  assert.equal(sends.length, 1);
  assert.equal(sends[0].destination, 'https://ntfy.sh/' + config.topic);
  assert.equal(sends[0].options?.redirect, 'error');
  assert.equal(sends[0].options?.body, 'Notificação de teste do Sentinela Connect.');
});

test('falha de publicação não inclui o tópico na resposta', async t => {
  const { server } = fixture(t, async () => { throw new Error('detalhe privado'); });
  const response = await server.inject({ method: 'POST', url: '/api/alerts/test', headers, payload: {} });
  assert.equal(response.statusCode, 502);
  assert.doesNotMatch(response.body, /detalhe privado|sentinela-/i);
});

test('preferências antigas recebem alertas de bateria sem trocar o tópico',async t=>{
  const {server,directory}=fixture(t);
  const {config}= (await server.inject({url:'/api/alerts'})).json();
  for(const name of ['battery','nightBattery','heat','power','powerLoss','drain','gap'])delete config.events[name];
  delete config.nightPercent;
  fs.writeFileSync(path.join(directory,'alerts','config.json'),JSON.stringify(config));
  const updated=(await server.inject({url:'/api/alerts'})).json().config;
  assert.equal(updated.topic,config.topic);
  assert.equal(updated.nightPercent,50);
  for(const name of ['battery','nightBattery','heat','power','powerLoss','drain','gap'])assert.equal(updated.events[name],true);
  updated.events.powerLoss=false;
  for(const nightPercent of [19,101,50.3,'50']){
    assert.equal((await server.inject({method:'PUT',url:'/api/alerts',headers,payload:{...updated,nightPercent}})).statusCode,400);
  }
  const response=await server.inject({method:'PUT',url:'/api/alerts',headers,payload:{...updated,nightPercent:65}});
  assert.equal(response.json().config.nightPercent,65);
  assert.equal(response.json().config.events.powerLoss,false);
});
