import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { dataDir, readSecret, writePrivate, demo } from './config.js';

const authFile=path.join(dataDir,'web-auth.json');
export function firstRun(){return !fs.existsSync(authFile);}
export function createAdmin(username:string,password:string){
  if(!firstRun() || typeof username!=='string' || !username.trim() || username.length>64 ||
    typeof password!=='string' || password.length<10 || password.length>256)throw Error('Dados de acesso inválidos');
  fs.writeFileSync(authFile,credentials(username.trim(),password),{mode:0o600,flag:'wx'});
}
export function credentials(username:string,password:string){
  const salt=crypto.randomBytes(16);
  const hash=crypto.scryptSync(password,salt,64,{N:2**14,r:8,p:1});
  return JSON.stringify({username,salt:salt.toString('hex'),hash:hash.toString('hex'),session_key:crypto.randomBytes(32).toString('hex')});
}
export function initDemo(){
  if(demo && firstRun())fs.writeFileSync(authFile,credentials('admin','admin'),{mode:0o600,flag:'wx'});
}
export function changePassword(current:string,next:string,lan=false){
  if(typeof current!=='string'||typeof next!=='string'||next.length<10||next.length>256||next===current)return false;
  const username=loginUsername(lan);
  if(!checkLogin(username,current,lan))return false;
  writePrivate(lan?'lan/auth.json':'web-auth.json',credentials(username,next));
  return true;
}

type WebAuth = { username: string; salt: string; hash: string; session_key: string };
function config(lan=false): WebAuth { return JSON.parse(readSecret(lan?'lan/auth.json':'web-auth.json')) as WebAuth; }
export function loginUsername(lan=false): string { return config(lan).username; }

export function checkLogin(username: string, password: string,lan=false): boolean {
  const auth = config(lan);
  const supplied = crypto.scryptSync(password, Buffer.from(auth.salt, 'hex'), 64, { N: 2 ** 14, r: 8, p: 1 });
  const expected = Buffer.from(auth.hash, 'hex');
  const namesMatch = crypto.timingSafeEqual(Buffer.from(crypto.createHash('sha256').update(username).digest()),
    Buffer.from(crypto.createHash('sha256').update(auth.username).digest()));
  return supplied.length === expected.length && crypto.timingSafeEqual(supplied, expected) && namesMatch;
}

export function sessionCookie(lan=false): string {
  const expires = String(Math.floor(Date.now() / 1000) + 12 * 3600);
  const signature = crypto.createHmac('sha256', Buffer.from(config(lan).session_key, 'hex')).update(expires).digest('hex');
  return `${expires}.${signature}`;
}

export function validSession(value?: string,lan=false): boolean {
  if (!value || firstRun()) return false;
  const [expires, signature] = value.split('.');
  if (!/^\d+$/.test(expires || '') || !/^[a-f0-9]{64}$/.test(signature || '') || Number(expires) < Date.now() / 1000) return false;
  const expected = crypto.createHmac('sha256', Buffer.from(config(lan).session_key, 'hex')).update(expires).digest();
  return crypto.timingSafeEqual(Buffer.from(signature, 'hex'), expected);
}
