import test from 'node:test';
import assert from 'node:assert/strict';
import {localPtzHost,ptzVector} from './ptz.js';

test('PTZ não redireciona comandos de outra câmera para a principal',()=>{
  for(const id of [null,undefined,'','camera2','outra',['sala']]){
    assert.equal(localPtzHost(id,{host:'local',mode:'auto'},'padrao'),null);
  }
  assert.equal(localPtzHost('sala',{mode:'yoosee'},'padrao'),null);
  assert.equal(localPtzHost('sala',{host:'local/path'},'padrao'),null);
  assert.equal(localPtzHost('sala',{mode:'auto',host:'local'},'padrao'),'local');
  assert.equal(localPtzHost('sala',{mode:'rtsp'},'padrao'),'padrao');
});
test('PTZ só aceita as quatro direções explícitas',()=>{
  for(const d of ['constructor','toString','updown','',null,undefined,['left']])assert.equal(ptzVector(d),null);
  assert.deepEqual(['left','right','up','down'].map(ptzVector),[[-0.2,0],[0.2,0],[0,0.2],[0,-0.2]]);
});

import {ptzTarget,onvifStep} from './ptz.js';
test('A fonte ativa determina o controle, inclusive quando o modo automático muda',()=>{
  const pick=(source:string|null,id='sala',recording=true,cloud=true)=>ptzTarget(id,{source,recording},{mode:'auto',host:'local'},'',cloud);
  assert.deepEqual(pick('rtsp'),{kind:'onvif',host:'local'});
  assert.deepEqual(pick('yoosee'),{kind:'yoosee'});
  assert.deepEqual(pick('yoosee','camera2'),{kind:'yoosee'});
  assert.equal(pick('rtsp','camera2'),null);
  assert.equal(pick(null),null);
  assert.equal(pick('rtsp','sala',false),null);
  assert.equal(pick('yoosee','sala',true,false),null);
});
test('ONVIF envia parada mesmo se a resposta do movimento falhar',async()=>{
  const calls:string[]=[];
  const result=await onvifStep('local',[-0.2,0],'normal',async(url,init)=>{
    assert.equal(url,'http://local:5000/onvif/ptz_service');
    calls.push(String(init?.body));
    if(calls.length===1)throw Error('timeout');
    return new Response('<t:StopResponse/>');
  });
  assert.equal(result,false);
  assert.equal(calls.length,2);
  assert.match(calls[0],/PT0.4S/);
  assert.match(calls[1],/<t:Stop>/);
});
for(const [level,ms] of [['fine',200],['normal',400],['wide',800]] as const){
  test('ONVIF envia um movimento e uma parada no nível '+level,async()=>{
    const calls:string[]=[];
    const start=performance.now();
    assert.equal(await onvifStep('local',[0,0.2],level,async(_,init)=>{
      calls.push(String(init?.body));
      return new Response(calls.length===1?'<t:ContinuousMoveResponse/>':'<t:StopResponse/>');
    }),true);
    assert.ok(performance.now()-start>=ms-10);
    assert.equal(calls.length,2);
    assert.ok(calls[0].includes('<t:Timeout>PT'+ms/1000+'S</t:Timeout>'));
    assert.match(calls[1],/<t:Stop>/);
  });
}
