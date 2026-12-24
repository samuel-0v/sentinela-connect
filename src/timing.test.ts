import test from 'node:test';
import assert from 'node:assert/strict';
import { wrongClock, frameClock } from './timing.js';
import { execFileSync } from 'node:child_process';

test('detecta relógio comprimido, ausente ou estendido', () => {
  for (const seconds of [0.966, 3.518, 45.224, NaN, 26307]) assert.ok(wrongClock(900, seconds));
  for (const [frames, seconds] of [[900, 60], [897, 60.134], [823, 54.866], [15, 1]]) {
    assert.equal(wrongClock(frames, seconds), false);
  }
});

test('FFmpeg reconstrói os tempos de 45 quadros sem perder pacotes', () => {
  const data = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i',
    'color=size=64x64:rate=15:duration=3', '-c:v', 'mpeg4', '-bsf:v', frameClock,
    '-f', 'matroska', 'pipe:1']);
  const times = execFileSync('ffprobe', ['-v', 'quiet', '-show_entries', 'packet=pts_time',
    '-of', 'csv=p=0', 'pipe:0'], { input: data }).toString().trim().split('\n');
  assert.equal(times.length, 45);
  assert.ok(Math.abs(Number(times.at(-1)) - 44 / 15) < 0.002);
});
