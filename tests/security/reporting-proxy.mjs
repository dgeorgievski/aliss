// Optional isolated-runtime harness. Keeps reviewed public origins intact when
// the shared demo occupies 8080. Only loopback8080 can reach loopback18080.
// Start: node tests/security/reporting-proxy.mjs
// Run checks: REPORT_PROXY=http://127.0.0.1:18082 COMPOSE_PROJECT_NAME=aliss31-rehearsal-20261001 node tests/security/reporting-api.mjs
import http from 'node:http';
import net from 'node:net';
const allowed = target => target.protocol === 'http:' && ['localhost','127.0.0.1'].includes(target.hostname) && target.port === '8080';
const server=http.createServer((request,response)=>{
 let target;
 try {target=new URL(request.url.startsWith('http')?request.url:'http://'+request.headers.host+request.url);} catch {response.writeHead(400).end();return;}
 if(!allowed(target)){response.writeHead(403).end();return;}
 const forwarded=http.request({hostname:'127.0.0.1',port:18080,method:request.method,path:target.pathname+target.search,headers:{...request.headers,host:target.host}},reply=>{response.writeHead(reply.statusCode,reply.headers);reply.pipe(response);});
 forwarded.on('error',()=>response.writeHead(502).end());request.pipe(forwarded);
});
// Playwright APIRequestContext tunnels even HTTP. Restrict its tunnel to the
// same exact two reviewed host:port pairs and fixed dedicated target.
server.on('connect',(request,socket,head)=>{
 if(!['localhost:8080','127.0.0.1:8080'].includes(request.url)){socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');return;}
 const upstream=net.connect(18080,'127.0.0.1',()=>{socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');if(head.length)upstream.write(head);socket.pipe(upstream);upstream.pipe(socket);});
 upstream.on('error',()=>socket.destroy());socket.on('error',()=>upstream.destroy());socket.on('close',()=>upstream.destroy());
});
server.listen(18082,'127.0.0.1',()=>process.stdout.write('Dedicated reporting proxy ready: loopback18082 -> loopback18080 only\n'));
