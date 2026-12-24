import test from 'node:test';
import assert from 'node:assert/strict';
import {sameLan} from './lan.js';
test('o painel de rede aceita apenas IPv4 privado do mesmo /24',()=>{
  assert.ok(sameLan('192.168.1.106','192.168.1.35'));
  for(const ip of ['127.0.0.1','8.8.8.8','192.168.2.1','192.168.1.999','::1','::ffff:192.168.1.1'])
    assert.equal(sameLan('192.168.1.106',ip),false);
  assert.equal(sameLan('8.8.8.1','8.8.8.2'),false);
});
