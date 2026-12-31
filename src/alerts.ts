import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance, FastifyRequest } from 'fastify';

const eventNames = ['offline', 'recovery', 'drive', 'auth', 'storage', 'stuck', 'corrupt', 'daily', 'battery', 'nightBattery', 'heat', 'power', 'powerLoss', 'drain', 'gap'] as const;
const topicPattern = /^sentinela-[a-f0-9]{48}$/;
const cooldownMs = 30_000;

type AlertConfig = {
  enabled: boolean;
  topic: string;
  offlineMinutes: number;
  reminderMinutes: 0 | 60;
  reportTime: string;
  nightPercent: number;
  events: Record<(typeof eventNames)[number], boolean>;
};

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function readJson(file: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

function saveConfig(directory: string, config: AlertConfig) {
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  fs.chmodSync(directory, 0o700);
  const temp = path.join(directory, '.config.' + randomBytes(16).toString('hex') + '.tmp');
  fs.writeFileSync(temp, JSON.stringify(config) + '\n', { mode: 0o600, flag: 'wx' });
  try {
    fs.renameSync(temp, path.join(directory, 'config.json'));
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

function validateConfig(value: unknown, topic: string): AlertConfig | undefined {
  const { enabled, topic: requestedTopic, offlineMinutes, reminderMinutes, reportTime, events } = object(value);
  const settings = {...object(events)};
  const {nightPercent=50}=object(value);
  for(const key of ['battery','nightBattery','heat','power','powerLoss','drain','gap'])if(!(key in settings))settings[key]=true;
  if (typeof enabled !== 'boolean' || requestedTopic !== topic || !topicPattern.test(topic) ||
      typeof offlineMinutes !== 'number' || !Number.isInteger(offlineMinutes) ||
      offlineMinutes < 1 || offlineMinutes > 60 ||
      (reminderMinutes !== 0 && reminderMinutes !== 60) ||
      typeof reportTime !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(reportTime) ||
      typeof nightPercent!=='number'||!Number.isInteger(nightPercent)||nightPercent<20||nightPercent>100||
      !eventNames.every(name => typeof settings[name] === 'boolean')) return undefined;

  return {
    enabled, topic, offlineMinutes, reminderMinutes, reportTime, nightPercent,
    events: Object.fromEntries(eventNames.map(name => [name, settings[name]])) as AlertConfig['events'],
  };
}

function loadConfig(directory: string): AlertConfig {
  const stored = readJson(path.join(directory, 'config.json'));
  if (stored !== undefined) {
    const topic = object(stored).topic;
    const config = typeof topic === 'string' ? validateConfig(stored, topic) : undefined;
    if (!config) throw new Error('Configuração de alertas inválida');
    return config;
  }

  const config: AlertConfig = {
    enabled: false,
    topic: 'sentinela-' + randomBytes(24).toString('hex'),
    offlineMinutes: 2,
    reminderMinutes: 0,
    reportTime: '08:00',nightPercent:50,
    events: Object.fromEntries(eventNames.map(name => [name, true])) as AlertConfig['events'],
  };
  saveConfig(directory, config);
  return config;
}

function readStatus(directory: string) {
  let raw: Record<string, unknown>;
  try {
    raw = object(readJson(path.join(directory, 'status.json')));
  } catch {
    raw = {};
  }
  const date = (value: unknown) => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? value : null;
  const text = (value: unknown, max: number) => typeof value === 'string' ? value.slice(0, max) : '';
  const incidents = (Array.isArray(raw.incidents) ? raw.incidents : []).slice(0, 100).flatMap(value => {
    const { camera, type, message, startedAt, endedAt } = object(value);
    const start = date(startedAt);
    if (!start) return [];
    return [{ camera: text(camera, 80), type: text(type, 40), message: text(message, 240), startedAt: start, endedAt: date(endedAt) }];
  });
  return {
    updatedAt: date(raw.updatedAt),
    pending: typeof raw.pending === 'number' && Number.isSafeInteger(raw.pending) ? Math.max(0, raw.pending) : 0,
    lastError: text(raw.lastError, 160),
    incidents,
  };
}

function sameOriginJson(request: FastifyRequest) {
  const origin = request.headers.origin;
  const contentType = request.headers['content-type']?.split(';', 1)[0].trim().toLowerCase();
  return !!request.headers.host && origin === request.protocol + '://' + request.headers.host &&
    contentType === 'application/json';
}

// The server's shared /api hook authenticates requests before these handlers.
export function alertsRoutes(server: FastifyInstance, dataDirectory: string, indexFile: string, publish = fetch) {
  const directory = path.join(dataDirectory, 'alerts');
  let lastTest = -Infinity;

  server.get('/notifications', async (_request, reply) => {
    return reply.header('Cache-Control', 'no-store').type('text/html').send(fs.createReadStream(indexFile));
  });

  server.get('/api/alerts', async (_request, reply) => {
    reply.header('Cache-Control', 'no-store');
    try {
      return { config: loadConfig(directory), status: readStatus(directory) };
    } catch {
      return reply.code(500).send({ error: 'Não foi possível ler as preferências de alertas.' });
    }
  });

  server.put('/api/alerts', async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    if (!sameOriginJson(request)) return reply.code(403).send({ error: 'Origem inválida' });
    try {
      const current = loadConfig(directory);
      const config = validateConfig(request.body, current.topic);
      if (!config) return reply.code(400).send({ error: 'Confira as preferências de alertas.' });
      saveConfig(directory, config);
      return { config, status: readStatus(directory) };
    } catch {
      return reply.code(500).send({ error: 'Não foi possível salvar as preferências de alertas.' });
    }
  });

  server.post('/api/alerts/test', async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    if (!sameOriginJson(request)) return reply.code(403).send({ error: 'Origem inválida' });
    if (!request.body || typeof request.body !== 'object' || Array.isArray(request.body) ||
        Object.keys(request.body).length !== 0) {
      return reply.code(400).send({ error: 'Pedido de teste inválido.' });
    }
    if (Date.now() - lastTest < cooldownMs) {
      return reply.header('Retry-After', '30').code(429).send({ error: 'Aguarde 30 segundos antes de testar novamente.' });
    }
    lastTest = Date.now();
    try {
      const config = loadConfig(directory);
      const response = await publish('https://ntfy.sh/' + config.topic, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
        headers: { 'Content-Type': 'text/plain; charset=utf-8', Title: 'Sentinela Connect' },
        body: 'Notificação de teste do Sentinela Connect.',
      });
      await response.body?.cancel();
      if (!response.ok) throw new Error('Publicação não confirmada');
      return { ok: true };
    } catch {
      return reply.code(502).send({ error: 'Não foi possível enviar o teste ao ntfy.' });
    }
  });
}
