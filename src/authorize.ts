import fs from 'node:fs';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { OAuth2Client } from 'google-auth-library';
import { writePrivate } from './config.js';

const clientFile = process.env.GOOGLE_CLIENT_FILE;
if (!clientFile) throw new Error('Defina GOOGLE_CLIENT_FILE com o JSON Desktop app do Google');
const data = JSON.parse(fs.readFileSync(clientFile, 'utf8')) as { installed?: { client_id: string; client_secret: string } };
const installed = data.installed;
if (!installed) throw new Error('Use credenciais do tipo Desktop app');
const port = 9876;
const redirect = `http://127.0.0.1:${port}/oauth/callback`;
const auth = new OAuth2Client(installed.client_id, installed.client_secret, redirect);
const state = crypto.randomBytes(20).toString('hex');
const url = auth.generateAuthUrl({ access_type: 'offline', prompt: 'consent', state, scope: ['https://www.googleapis.com/auth/drive.file'] });

const server = http.createServer(async (request, response) => {
  const incoming = new URL(request.url || '/', redirect);
  if (incoming.pathname !== '/oauth/callback') { response.writeHead(404).end(); return; }
  try {
    if (incoming.searchParams.get('state') !== state) throw new Error('Estado OAuth inválido');
    const code = incoming.searchParams.get('code');
    if (!code) throw new Error('O Google não retornou o código de autorização');
    const result = await auth.getToken(code);
    if (!result.tokens.refresh_token) throw new Error('O Google não retornou refresh token');
    const token = { token: result.tokens.access_token, refresh_token: result.tokens.refresh_token,
      token_uri: 'https://oauth2.googleapis.com/token', client_id: installed.client_id, client_secret: installed.client_secret,
      scopes: ['https://www.googleapis.com/auth/drive.file'], expiry: new Date(result.tokens.expiry_date || Date.now() + 3500000).toISOString() };
    writePrivate('google-token.json', JSON.stringify(token));
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end('<h1>Drive autorizado</h1><p>Pode fechar esta janela.</p>');
    console.log('Autorização do Drive salva com escopo drive.file.');
  } catch (error) {
    response.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Falha na autorização. Consulte o terminal.');
    console.error(error instanceof Error ? error.message : error);
  } finally { server.close(); }
});
server.listen(port, '127.0.0.1', () => {
  console.log('Abra esta URL para autorizar o Drive:', url);
  const browser = spawn('xdg-open', [url], { stdio: 'ignore', detached: true });
  browser.unref();
});
