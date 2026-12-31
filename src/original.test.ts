import {test} from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import {Readable} from 'node:stream';
import {originalRoute,byteWindow} from './original.js';

test('intervalos simples, abertos, finais e inválidos',()=>{
  assert.deepEqual(byteWindow('bytes=-3',10),{start:7,end:9});
  assert.deepEqual(byteWindow('bytes=5-',10),{start:5,end:9});
  assert.deepEqual(byteWindow('bytes=0-99',10),{start:0,end:9});
  for(const bad of ['bytes=-0','bytes=-','bytes=10-','bytes=4-3','bytes=1-2,4-5'])
    assert.equal(byteWindow(bad,10),null);
});
test('original autenticado, com busca parcial e validação de manifesto',async()=>{
  const app=Fastify();
  app.addHook('onRequest',async(req,reply)=>{if(!req.headers.cookie)return reply.code(401).send()});
  let opens=0;
  originalRoute(app,async id=>({id,size:10,name:'x',start:'x',end:'y',clips:id==='bad'?[]:[{start:'x',offset:0,duration:1}]}),
    async(_,a,b)=>{opens++;return Readable.from([Buffer.from('0123456789'.slice(a,b+1))])});
  const url='/api/media/original/test_1.mkv',headers={cookie:'test=yes'};
  assert.equal((await app.inject({url})).statusCode,401);
  assert.equal((await app.inject({url:url.replace('test_1','bad'),headers})).statusCode,404);
  assert.equal((await app.inject({url,headers:{...headers,range:'bytes=11-'}})).statusCode,416);
  assert.equal(opens,0);
  const response=await app.inject({url,headers:{...headers,range:'bytes=2-5'}});
  assert.equal(response.statusCode,206);
  assert.equal(response.headers['content-range'],'bytes 2-5/10');
  assert.equal(response.body,'2345');
  assert.equal((await app.inject({url,headers})).body,'0123456789');
  await app.close();
});
