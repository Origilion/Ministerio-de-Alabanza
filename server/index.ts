import {createServer,IncomingMessage,ServerResponse} from "node:http";
import {readFileSync,existsSync} from "node:fs";
import {dirname,join} from "node:path";
import {fileURLToPath} from "node:url";
import {requestContext,ownerEmail,db} from "./runtime";
import {auth,setupOwner,resetPassword} from "./auth";
import * as team from "@/app/api/team/route";
import * as registration from "@/app/api/registration/route";
import * as workspace from "@/app/api/workspace/route";
import * as assignments from "@/app/api/assignments/route";
import * as attendance from "@/app/api/attendance/route";
import * as audioUpload from "@/app/api/audio/route";
import * as audioDownload from "@/app/api/audio/[id]/route";
const assets=join(dirname(fileURLToPath(import.meta.url)),"public");
const config={
 email:process.env.TMR_OWNER_EMAIL||"",
 phone:process.env.TMR_OWNER_PHONE||"",
 name:process.env.TMR_OWNER_NAME||"Administrador general",
 password:process.env.TMR_OWNER_PASSWORD||""
};
if(process.argv[2]==="setup-owner"){await setupOwner(config);console.log("Administrador general configurado.");db.close();process.exit(0)}
if(process.argv[2]==="reset-password"){
 await resetPassword(process.env.TMR_RESET_PHONE||"",process.env.TMR_RESET_PASSWORD||"");
 console.log("Contraseña restablecida. Las sesiones anteriores se cerraron.");db.close();process.exit(0)
}
if(!ownerEmail()&&config.password)await setupOwner(config);
if(!ownerEmail())throw Error("Configura el administrador general con TMR_OWNER_EMAIL, TMR_OWNER_PHONE y TMR_OWNER_PASSWORD antes de iniciar.");
delete process.env.TMR_OWNER_PASSWORD;
const routes:Record<string,Record<string,any>>={
 "/api/team":team,"/api/registration":registration,"/api/workspace":workspace,
 "/api/assignments":assignments,"/api/attendance":attendance,"/api/audio":audioUpload
};
const types:Record<string,string>={"/":"text/html;charset=utf-8","/client.js":"text/javascript;charset=utf-8","/client.css":"text/css;charset=utf-8","/tmr-logo.webp":"image/webp","/favicon.svg":"image/svg+xml"};
const security={
 "X-Content-Type-Options":"nosniff","X-Frame-Options":"DENY","Referrer-Policy":"no-referrer",
 "X-Robots-Tag":"noindex, nofollow",
 "Content-Security-Policy":"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"
};
function response(body:unknown,status=200){return Response.json(body,{status,headers:{"Cache-Control":"no-store"}})}
async function body(req:IncomingMessage,limit:number):Promise<Buffer>{
 const chunks:Buffer[]=[];let len=0;
 for await(const part of req){len+=part.length;if(len>limit)throw Error("TOO_LARGE");chunks.push(Buffer.from(part))}
 return Buffer.concat(chunks);
}
async function handle(req:IncomingMessage):Promise<Response>{
 const method=req.method||"GET";
 const origin=process.env.TMR_PUBLIC_ORIGIN||((process.env.NODE_ENV==="production"?"https":"http")+"://"+req.headers.host);
 const url=new URL(req.url||"/",origin);
 if(url.origin!==new URL(origin).origin)return response({error:"Invalid request"},400);
 if(url.pathname==="/health")return response({ok:true});
 const change=!(method==="GET"||method==="HEAD");
 if(change&&(req.headers["sec-fetch-site"]==="cross-site"||(req.headers.origin&&req.headers.origin!==new URL(origin).origin)))return response({error:"Forbidden"},403);
 if(url.pathname.startsWith("/api/")){
  const headers=new Headers();
  for(const [k,v] of Object.entries(req.headers))if(typeof v==="string")headers.set(k,v);
  const bytes=change?await body(req,url.pathname==="/api/audio"?20*1024*1024: url.pathname==="/api/workspace"?2_000_000:16_000):undefined;
  const webReq=new Request(url,{method,headers,body:bytes?.length?new Uint8Array(bytes):undefined});
  return await requestContext.run(webReq,async()=>{
   if(url.pathname.startsWith("/api/auth/"))return auth(webReq,url.pathname,req.socket.remoteAddress||"unknown");
   const match=url.pathname.match(/^\/api\/audio\/([a-f0-9-]{36})$/);
   if(match&&method==="GET")return audioDownload.GET(webReq,{params:Promise.resolve({id:match[1]})});
   const fn=routes[url.pathname]?.[method];
   if(typeof fn!=="function")return response({error:"Not found"},404);
   return await fn(webReq);
  });
 }
 if(change||!types[url.pathname])return new Response("Not found",{status:404});
 const file=join(assets,url.pathname==="/"?"index.html":url.pathname.slice(1));
 if(!existsSync(file))return new Response("Not found",{status:404});
 return new Response(method==="HEAD"?null:readFileSync(file),{headers:{"Content-Type":types[url.pathname],"Cache-Control":url.pathname==="/"?"no-store":"public, max-age=3600"}});
}
async function send(req:IncomingMessage,res:ServerResponse){
 let result:Response;
 try{result=await handle(req)}catch(e){result=response({error:e instanceof Error&&e.message==="TOO_LARGE"?"Archivo o solicitud demasiado grande":"Error interno"},e instanceof Error&&e.message==="TOO_LARGE"?413:500)}
 const headers:Record<string,string>={...security};
 result.headers.forEach((v,k)=>{headers[k]=v});
 res.writeHead(result.status,headers);
 res.end(Buffer.from(await result.arrayBuffer()));
}
const port=Number(process.env.PORT||8080);
createServer((req,res)=>{void send(req,res)}).listen(port,process.env.HOST||"0.0.0.0",()=>console.log("TMR Worship disponible en puerto "+port));
