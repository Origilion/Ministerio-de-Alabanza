import {canManage} from "@/lib/team-server";
import { env } from "cloudflare:workers";
export const dynamic="force-dynamic";
export async function POST(req:Request){
 if(req.headers.get("sec-fetch-site")==="cross-site")return new Response("Forbidden",{status:403});
 if(!await canManage())return Response.json({error:"Forbidden"},{status:403});
 if(!env.BUCKET)return Response.json({error:"Storage unavailable"},{status:503});
 const contentType=req.headers.get("content-type")?.split(";")[0]||"";
 if(!["audio/mpeg","audio/mp3","audio/wav","audio/x-wav","audio/mp4","audio/aac","audio/ogg","audio/webm","audio/flac","audio/x-m4a","audio/m4a"].includes(contentType))return Response.json({error:"Unsupported audio format"},{status:415});
 const limit=20*1024*1024;
 if(Number(req.headers.get("content-length")||0)>limit)return Response.json({error:"20 MB maximum"},{status:413});
 const bytes=await req.arrayBuffer();
 if(bytes.byteLength===0||bytes.byteLength>limit)return Response.json({error:"20 MB maximum"},{status:413});
 const id=crypto.randomUUID();
 await env.BUCKET.put("audio/"+id,bytes,{httpMetadata:{contentType}});
 return Response.json({id});
}
