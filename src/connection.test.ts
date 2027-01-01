import test from 'node:test';
import {strict as assert} from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {Connection,diagnostic,readConnection} from './connection.js';

function fixture(t:{after:(fn:()=>void)=>void}){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'connect-gap-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  return {dir,c:new Connection(dir,1000),read:()=>readConnection(dir)!};
}
test('a troca rápida de origem não cria uma queda e mantém o prazo real',t=>{
  const {c,read}=fixture(t);
  c.attempt('rtsp',1000);c.frame('rtsp',2000);c.retry('yoosee',7000,5000);
  assert.equal(read().retryAt,7000);
  c.attempt('yoosee',7000);c.frame('yoosee',8000);
  assert.equal(read().retryAt,undefined);assert.equal(read().source,'yoosee');
  assert.deepEqual(read().gaps,[]);
});
test('interrupção sobrevive ao reinício e fecha com o retorno da imagem',t=>{
  const {dir,c,read}=fixture(t);
  c.attempt('rtsp',1000);c.frame('rtsp',2000);c.failure('camera');
  c.retry('yoosee',63000,3000);c.tick(47000);c.tick(50000);
  assert.equal(read().gaps.length,1);assert.equal(read().gaps[0].reason,'camera');
  const next=new Connection(dir,51000);
  next.attempt('yoosee',52000);next.frame('yoosee',53000);
  const gap=read().gaps[0];
  assert.equal(gap.end!-gap.start,51000);assert.equal(gap.source,'rtsp');assert.equal(gap.returned,'yoosee');
});
test('pausa manual não adiciona queda e o histórico tem limite',t=>{
  const {dir,c,read}=fixture(t);
  c.attempt('rtsp',1000);c.frame('rtsp',3000);c.stop(4000);
  const next=new Connection(dir,100000);
  next.attempt('rtsp',100001);next.frame('rtsp',100003);
  assert.equal(read().gaps.length,0);
  for(let i=2;i<36;i++)next.frame('rtsp',i*100000);
  assert.equal(read().gaps.length,30);
  assert.equal(fs.statSync(path.join(dir,'connection.json')).mode&0o777,0o600);
});
test('causas requerem evidência e dados sensíveis não saem do diagnóstico',t=>{
  const {dir,c,read}=fixture(t);
  assert.equal(diagnostic('Connection refused','rtsp'),'camera');
  assert.equal(diagnostic('ALERTA_YOOSEE_SESSAO','yoosee'),'session');
  assert.equal(diagnostic('ALERTA_YOOSEE_REDE','yoosee'),'network');
  assert.equal(diagnostic('timeout','yoosee'),'unknown');
  c.attempt('rtsp',1000);c.tick(48000);
  const raw=read();
  fs.writeFileSync(path.join(dir,'connection.json'),JSON.stringify({...raw,secret:'private',reason:'private',next:'private'}));
  assert(!JSON.stringify(read()).includes('private'));
  assert.doesNotThrow(()=>new Connection(path.join(dir,'no-directory')).attempt('rtsp'));
});
