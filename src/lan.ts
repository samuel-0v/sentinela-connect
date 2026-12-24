import fs from 'node:fs';
import path from 'node:path';
import https from 'node:https';
import {isIPv4} from 'node:net';
import type {FastifyInstance} from 'fastify';
import {dataDir,demo,trial} from './config.js';

const dir=path.join(dataDir,'lan');
const read=(name:string)=>fs.readFileSync(path.join(dir,name),'utf8').trim();
export const lanAddress=!demo&&!trial&&process.env.SENTINELA_TERMUX==='1'&&fs.existsSync(path.join(dir,'address')) ? read('address') : '';
export function sameLan(host:string,client:string){
  return isIPv4(host)&&isIPv4(client)&&/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)
    && host.split('.').slice(0,3).join('.')===client.split('.').slice(0,3).join('.');
}

export function serveLan(app:FastifyInstance,port:number){
  if(!sameLan(lanAddress,lanAddress))return;
  if (!fs.existsSync(path.join(dir,'auth.json'))) {
    app.log.warn('HTTPS local desativado por falta de credenciais da rede');
    return;
  }
  try{
    const server=https.createServer({key:read('key.pem'),cert:read('cert.pem'),minVersion:'TLSv1.2'},(req,res)=>{
      const host=lanAddress+':'+port;
      if(!sameLan(lanAddress,req.socket.remoteAddress||'')||req.headers.host!==host||
        (req.headers.origin && req.headers.origin!=='https://'+host)){
        res.writeHead(403).end();return;
      }
      res.setHeader('X-Frame-Options','SAMEORIGIN');
      app.routing(req,res);
    });
    const listen=()=>server.listen(port,lanAddress);
    server.on('error',(err:NodeJS.ErrnoException)=>{
      app.log.warn({code:err.code},'HTTPS local indisponível');
      if(err.code==='EADDRNOTAVAIL'||err.code==='EADDRINUSE')setTimeout(listen,15000).unref();
    });
    listen();
  }catch{app.log.warn('Verifique o certificado da rede local')}
}
