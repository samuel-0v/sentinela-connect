import {test} from 'node:test';
import assert from 'node:assert/strict';
import {privateHost,planProfiles} from './setup.js';
import {driveCallback} from './setup-drive.js';

const base={id:'sala',name:'Sala',host:'192.168.1.5',mode:'auto',saved:true,deviceId:'100'};
test('mantém a senha atual sem devolvê-la na configuração',()=>{
  const [item]=planProfiles([base],[base],new Set());
  assert.equal(item.password,undefined);
  assert.equal(item.config.mode,'auto');
  assert.equal('password' in item.config,false);
});
test('trocar o endereço RTSP exige senha nova e endereço privado',()=>{
  for(const host of ['localhost','127.0.0.1','192.168.1.999','8.8.8.8','192.168.1.1/path','172.32.1.2'])
    assert.equal(privateHost(host),false);
  assert.throws(()=>planProfiles([{...base,host:'10.0.0.1'}],[base],new Set()));
  assert.equal(planProfiles([{...base,host:'10.0.0.1',password:'sample'}],[base],new Set())[0].config.host,'10.0.0.1');
});
test('trocar porta, usuário ou caminho RTSP também exige senha nova',()=>{
  assert.throws(()=>planProfiles([{...base,port:8554}],[base],new Set()));
  assert.throws(()=>planProfiles([{...base,username:'viewer'}],[base],new Set()));
  assert.throws(()=>planProfiles([{...base,streamPath:'live/main'}],[base],new Set()));
  const saved=planProfiles([{...base,port:8554,username:'viewer',streamPath:'live/main',password:'secret'}],[base],new Set())[0];
  assert.equal(saved.config.port,8554);
  assert.equal(saved.config.streamPath,'live/main');
});
test('retenção aceita zero e opções oficiais, rejeita valores arbitrários',()=>{
  assert.equal(planProfiles([{...base,retentionDays:0}],[base],new Set())[0].config.retentionDays,0);
  for(const days of [7,15,30,60,90]) assert.equal(planProfiles([{...base,retentionDays:days}],[base],new Set())[0].config.retentionDays,days);
  for(const days of [1,6,31,120,-1]) assert.throws(()=>planProfiles([{...base,retentionDays:days}],[base],new Set()));
});
test('câmera remota dispensa RTSP e exige descoberta; ids não podem ser duplicados',()=>{
  const extra={...base,id:'camera2',host:'',mode:'yoosee',deviceId:'222'};
  assert.throws(()=>planProfiles([base,extra],[base],new Set()));
  assert.equal(planProfiles([base,extra],[base],new Set(['222'])).length,2);
  assert.throws(()=>planProfiles([base,base],[base],new Set()));
  assert.throws(()=>planProfiles([{...base,id:'../data'}],[base],new Set()));
});
test('uma resposta Google sem autorização iniciada é rejeitada',async()=>{
  assert.equal(await driveCallback('desconhecido','inválido'),false);
});
test('aceita apenas a identificação e o segredo do aplicativo Desktop, sem URLs fornecidas pelo arquivo',async()=>{
  const {desktopCredentials}=await import('./setup-drive.js');
  const client={client_id:'abc.apps.googleusercontent.com',client_secret:'test'};
  assert.throws(()=>desktopCredentials({web:client}));
  assert.deepEqual(desktopCredentials({installed:{...client,token_uri:'https://example.invalid'}}),client);
});
