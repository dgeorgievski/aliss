// Fixed issue33 loopback routing. Never tunnels or falls back to canonical 8080.
import http from 'node:http';
import {pathToFileURL} from 'node:url';
export function createProxy(port) {
  if (![18090,18091].includes(port)) throw new Error('target-port-refused');
  const server=http.createServer((req,res)=>{
    let u;
    try { u=new URL(req.url); } catch { res.writeHead(400).end(); return; }
    const hosts=['127.0.0.1:8080','localhost:8080'];
    if(u.protocol!=='http:' || !hosts.includes(u.host) || req.headers.host!==u.host || u.username || u.password || u.hash || req.rawHeaders.filter((h,i)=>i%2===0&&h.toLowerCase()==='host').length!==1) {
      res.writeHead(403).end(); return;
    }
    const upstream=http.request({hostname:'127.0.0.1',port,method:req.method,path:u.pathname+u.search,headers:{...req.headers,host:u.host}},reply=>{
      res.writeHead(reply.statusCode,reply.headers); reply.pipe(res);
    });
    upstream.setTimeout(150000,()=>upstream.destroy());
    upstream.on('error',()=>{if(!res.headersSent)res.writeHead(502);res.end();});
    req.on('aborted',()=>upstream.destroy()); req.pipe(upstream);
  });
  server.on('connect',(_,socket)=>socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'));
  server.on('upgrade',(_,socket)=>socket.destroy());
  server.on('clientError',(_,socket)=>socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n'));
  return server;
}
if(import.meta.url===pathToFileURL(process.argv[1]).href){
 const port=Number(process.argv[2]);
 const server=createProxy(port);
 server.listen(port+2,'127.0.0.1',()=>console.log('issue33 fixed proxy ready'));
}
