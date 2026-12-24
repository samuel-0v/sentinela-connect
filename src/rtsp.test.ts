import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildRtspUrl, normalizeRtspOptions } from './rtsp.js';
import { execFile } from 'node:child_process';

test('RTSP usa defaults e faz encode seguro de usuário e senha', () => {
  assert.deepEqual(normalizeRtspOptions({ host: '192.168.1.20' }), {
    host: '192.168.1.20', username: 'admin', password: '', port: 554, streamPath: 'onvif1'
  });
  assert.equal(buildRtspUrl({host:'192.168.1.20', username:'cam user', password:'p@ss:word', streamPath:'/live/main'}),
    'rtsp://cam%20user:p%40ss%3Aword@192.168.1.20:554/live/main');
});

test('RTSP rejeita porta, caminho e campos com injeção', () => {
  assert.throws(() => normalizeRtspOptions({host:'camera.local:554'}));
  assert.throws(() => normalizeRtspOptions({host:'cam/path'}));
  assert.throws(() => normalizeRtspOptions({host:'cam@evil'}));
  assert.throws(() => normalizeRtspOptions({host:'cam', port:0}));
  assert.throws(() => normalizeRtspOptions({host:'cam', port:65536}));
  assert.throws(() => normalizeRtspOptions({host:'cam', streamPath:'a/../b'}));
  assert.throws(() => normalizeRtspOptions({host:'cam', username:'a\n b'}));
});

test('probe RTSP fechado não falha por parsing do transporte', async () => {
  const result = await new Promise<{stderr:string}>((resolve) => execFile('ffprobe', ['-v','error','-rtsp_transport','udp+tcp','-i','rtsp://127.0.0.1:1/onvif1'], {timeout:3000}, (_err,_out,stderr) => resolve({stderr:String(stderr)})));
  assert.doesNotMatch(result.stderr, /Invalid chars|Invalid argument.*tcp/);
});
