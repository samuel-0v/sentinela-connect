import test from 'node:test';
import assert from 'node:assert/strict';
import {startRtc,stopRtc,touchRtc} from './rtc.js';

test('WebRTC recusa sessão desconhecida e oferta inválida antes de iniciar a captura',async()=>{
  assert.equal(touchRtc('desconhecida'),false);
  assert.equal(stopRtc('desconhecida'),false);
  await assert.rejects(startRtc([],undefined,640,'inválida',new AbortController().signal),/Oferta inválida/);
});
test('uma solicitação WebRTC já cancelada não abre a câmera',async()=>{
  await assert.rejects(startRtc([],undefined,640,'v=0',AbortSignal.abort()),/Cancelado/);
});
