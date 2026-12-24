import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { drive_v3 } from 'googleapis/build/src/apis/drive/v3.js';
import { OAuth2Client, CodeChallengeMethod } from 'google-auth-library';
import { dataDir, readSecret, writePrivate } from './config.js';
import { authClient, resetDrive } from './drive.js';

const scope = 'https://www.googleapis.com/auth/drive.file';
const tokenFile = path.join(dataDir,'google-token.json');
const folderFile = path.join(dataDir,'google-folder-id.txt');
function desktop() {
  const file = process.env.GOOGLE_CLIENT_FILE || path.join(dataDir,'google-client.json');
  const client = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file,'utf8')).installed :
    fs.existsSync(tokenFile) ? JSON.parse(readSecret('google-token.json')) : null;
  if(!client?.client_id || !client?.client_secret) return null;
  return {client_id:client.client_id as string, client_secret:client.client_secret as string};
}
export function desktopCredentials(input:unknown){
  const client=(input as {installed?:{client_id?:string;client_secret?:string}})?.installed;
  if(typeof client?.client_id!=='string'||!/^[a-zA-Z0-9_-]+\.apps\.googleusercontent\.com$/.test(client.client_id)||
    typeof client.client_secret!=='string'||!client.client_secret||client.client_secret.length>512)
    throw Error('Use credenciais de aplicativo Desktop.');
  return {client_id:client.client_id,client_secret:client.client_secret};
}
type Pending = {client:ReturnType<typeof desktopCredentials>;state:string; verifier:string; auth:OAuth2Client; owner:string; expires:number; token?:string};
let pending:Pending|undefined;
export function cancelDrive(owner:string) {
  if (pending?.owner===owner) pending=undefined;
}
export async function beginDrive(owner:string,port:number,credentials?:unknown) {
  const client=desktop() || desktopCredentials(credentials);
  if(!client) throw Error('Credenciais de aplicativo Google ausentes.');
  const auth=new OAuth2Client(client.client_id,client.client_secret,`http://127.0.0.1:${port}/setup/google`);
  const {codeVerifier,codeChallenge}=await auth.generateCodeVerifierAsync();
  const state=randomBytes(32).toString('hex');
  pending={client,owner,auth,state,verifier:codeVerifier,expires:Date.now()+600000};
  return auth.generateAuthUrl({state,access_type:'offline',scope:[scope],prompt:'select_account consent',
    code_challenge:codeChallenge,code_challenge_method:CodeChallengeMethod.S256});
}
export async function driveCallback(state:string,code:string) {
  const tx=pending;
  if(!tx || !state || tx.state!==state || Date.now()>tx.expires || !code) return false;
  tx.state='';
  const {tokens}=await tx.auth.getToken({code,codeVerifier:tx.verifier});
  if(!tokens.refresh_token || !tokens.access_token || tx!==pending) return false;
  tx.auth.setCredentials(tokens);
  tx.token=JSON.stringify({...tx.client,refresh_token:tokens.refresh_token,token:tokens.access_token,
    scopes:[scope],expiry:new Date(tokens.expiry_date || Date.now()+3500000).toISOString()});
  return true;
}
function candidate(owner:string) {
  if(pending && pending.expires<Date.now()) pending=undefined;
  return pending?.owner===owner && pending.token ? pending : undefined;
}
export async function driveDetails(owner:string) {
  const tx=candidate(owner);
  const available=!!tx || !!desktop();
  if(!tx && !fs.existsSync(tokenFile))return {available,connected:false};
  const api=new drive_v3.Drive({auth:tx?.auth || authClient()});
  const {data}=await api.about.get({fields:'user(emailAddress),storageQuota(limit,usage)'},{timeout:12000});
  const quota=data.storageQuota;
  let folder='';
  if(!tx && fs.existsSync(folderFile)){
    const info=await api.files.get({fileId:readSecret('google-folder-id.txt'),fields:'name,trashed,capabilities(canAddChildren)'},{timeout:10000}).catch(()=>null);
    if(info?.data.capabilities?.canAddChildren && !info.data.trashed)folder=info.data.name||'';
  }
  return {available,connected:true,email:data.user?.emailAddress,folder,pending:!!tx,
    free:quota?.limit ? Math.max(0,Number(quota.limit)-Number(quota.usage||0)):null};
}
export async function saveDrive(owner:string,folder:string,email:string,changed:boolean) {
  const tx=candidate(owner);
  if(changed!==!!tx) throw Error('Autorização alterada ou expirada.');
  const info=await driveDetails(owner);
  if(!info.connected || !email || info.email!==email)throw Error('Conta alterada.');
  if(!tx && info.folder===folder)return;
  const api=new drive_v3.Drive({auth:tx?.auth || authClient()});
  const mimeType='application/vnd.google-apps.folder';
  const response=await api.files.list({q:`trashed = false and 'root' in parents and 'me' in owners and mimeType = '${mimeType}' and name = '${folder}'`,
    fields:'files(id,shared)',pageSize:2});
  const matches=response.data.files||[];
  if(matches.length>1 || matches[0]?.shared)throw Error('Pasta duplicada ou compartilhada.');
  const id=matches[0]?.id || (await api.files.create({requestBody:{name:folder,mimeType,parents:['root']},fields:'id'})).data.id;
  if(!id)throw Error('Pasta indisponível');
  if(tx?.token){writePrivate('google-token.json',tx.token);resetDrive();}
  writePrivate('google-folder-id.txt',id);
  cancelDrive(owner);
}
