import test from 'node:test';
import assert from 'node:assert/strict';
import { shouldDeleteLocal } from './recording.js';

test('a última hora local é mantida e falhas de upload não apagam minutos', () => {
  const start = '2026-11-17T13:40:10Z';
  const bucket = '20261117T134000Z';
  const uploaded = { [bucket]: { id: 'drive-id', at: '2026-11-17T13:51:00Z' } };
  assert.equal(shouldDeleteLocal({ start }, Date.parse('2026-11-17T14:39:00Z'), uploaded), false);
  assert.equal(shouldDeleteLocal({ start }, Date.parse('2026-11-17T14:41:00Z'), {}), false);
  assert.equal(shouldDeleteLocal({ start }, Date.parse('2026-11-17T14:41:00Z'), uploaded), true);
});
