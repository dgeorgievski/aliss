import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import {createProxy} from '../../scripts/recovery-proxy.mjs';
test('fixed proxy rejects authority confusion and CONNECT',async()=>{
 const server=createProxy(18091);await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const port=server.address().port;
 const get=(path,host)=>new Promise((resolve,reject)=>{const r=http.request({hostname:'127.0.0.1',port,path,headers:{Host:host}},s=>{s.resume();s.on('end',()=>resolve(s.statusCode));});r.on('error',reject);r.end();});
 try{
  for(const [path,host] of [['http://localhost:8080/','127.0.0.1:8080'],['http://127.0.0.1:8081/','127.0.0.1:8081'],['https://localhost:8080/','localhost:8080'],['http://user@localhost:8080/','localhost:8080'],['http://example.invalid/','example.invalid']])assert.equal(await get(path,host),403);
  assert.equal(await get('/','localhost:8080'),400);
  const tunnel=await new Promise((resolve,reject)=>{const s=net.connect(port,'127.0.0.1',()=>s.write('CONNECT localhost:8080 HTTP/1.1\r\nHost: localhost:8080\r\n\r\n'));let response='';s.on('data',b=>response+=b);s.on('end',()=>resolve(response));s.on('error',reject);});
  assert.match(tunnel,/403 Forbidden/);
 }finally{await new Promise(r=>server.close(r));}
});
