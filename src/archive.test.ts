import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,symlink,utimes,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import Fastify from 'fastify';
import {eligibleMinute,minuteIndex,sendMkv} from './archive.js';
import {stamp} from './config.js';

test('o arquivo local precisa estar na janela da última hora',()=>{
  const now=Date.now();
  for(const id of ['../arquivo',stamp(new Date(now+10000)),stamp(new Date(now-3601000))])
    assert.equal(eligibleMinute(id,now),null);
});

test('índice e leitura parcial ignoram links e arquivos em escrita',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'archive-test-'));
  const server=Fastify();
  t.after(async()=>{await server.close();await rm(dir,{recursive:true,force:true})});
  const now=Date.now(),date=new Date(now-20000);
  const names=[150,100,75,60].map(s=>stamp(new Date(now-s*1000)));
  const paths=names.map(id=>join(dir,id+'.mkv'));
  for(const path of paths.slice(0,3))await writeFile(path,Buffer.alloc(2048,7));
  for(const path of paths.slice(0,2))await utimes(path,date,date);
  await symlink(paths[0],paths[3]);
  const rows=await minuteIndex(dir,now);
  assert.deepEqual(rows.map(row=>row.id),names.slice(0,2));
  assert.equal(rows[0].end,rows[1].start);
  assert.equal(rows[1].end-rows[1].start,60000);
  paths.forEach((path,i)=>server.get('/'+i,(req,reply)=>sendMkv(req,reply,path,true)));
  const result=await server.inject({url:'/0',headers:{range:'bytes=10-19'}});
  assert.equal(result.statusCode,206);
  assert.equal(result.headers['content-range'],'bytes 10-19/2048');
  assert.deepEqual(result.rawPayload,Buffer.alloc(10,7));
  assert.equal((await server.inject({url:'/0',headers:{range:'bytes=2048-'}})).statusCode,416);
  for(const url of ['/2','/3'])assert.equal((await server.inject({url})).statusCode,404);
});
