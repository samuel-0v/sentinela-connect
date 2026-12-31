import {test} from 'node:test';
import assert from 'node:assert/strict';
import {cameraLabel,driveLayout,recordingProperties} from './drive-layout.js';

test('pastas e nomes usam horário de Brasília inclusive na virada do ano',()=>{
  assert.deepEqual(driveLayout(new Date('2027-01-01T02:50:00Z'),new Date('2027-01-01T03:00:00Z')),{
    folders:['2026','12','2026-12-31','23h'], filename:'23h50-00h00.mkv'
  });
  assert.equal(cameraLabel('sala','entrada'),'Entrada');
  assert.equal(cameraLabel('camera2','fundos'),'Fundos');
});
test('identificadores e índices anteriores sobrevivem à troca de nome',()=>{
  const start='2026-12-23T22:00:00.000Z',end='2026-12-23T22:10:00.000Z';
  assert.equal(driveLayout(new Date(start),new Date(end)).filename,'19h00-19h10.mkv');
  for(const id of ['sala','camera2','camera3']){
    const props=recordingProperties(id,start,end);
    assert.equal(props.source_camera,id);
    assert.equal(props.camera_day,'2026-12-23');
    assert.equal(props[id==='sala'?'camera_bundle_start':'bundle_'+id],start);
    assert.equal(props.camera_bundle_end,end);
  }
});
