import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { closedMinutes, publish } from './remote.js';

test('Yoosee agrupa apenas dez minutos fechados e aceita a variação de quadro-chave', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sentinela-remote-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const csv = path.join(dir, 'clips.csv');
  fs.writeFileSync(path.join(dir, 'start'), '1798057600919');
  const lines = Array.from({ length: 10 }, (_, i) =>
    `0${i}.mkv,${i * 60 + (i ? 0.33 : 0)},${(i + 1) * 60 + 0.33}\n`).join('');
  fs.writeFileSync(csv, lines.slice(0,-1));
  assert.equal(closedMinutes(dir).length, 0);
  fs.writeFileSync(csv, lines + '10.mkv,600.33,605\n');
  const group = closedMinutes(dir);
  assert.equal(group.length, 10);
  assert.equal(Date.parse(group[9].end) - Date.parse(group[0].start), 600330);
  await assert.rejects(publish(dir, true)); // missing media must not initiate an upload
  fs.writeFileSync(csv, lines.replace('05.mkv', '06.mkv'));
  assert.throws(() => closedMinutes(dir), /Sequência/);
  fs.writeFileSync(csv, lines.replace('600.33', '541'));
  assert.throws(() => closedMinutes(dir), /Sequência/);
});
