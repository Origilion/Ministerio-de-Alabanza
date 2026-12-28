import {canAccess} from "@/lib/team-server";
import { env } from "cloudflare:workers";
export const dynamic="force-dynamic";
export async function GET(req:Request,{params}:{params:Promise<{id:string}>}){
 if(!await canAccess())return new Response("Forbidden",{status:403});
 const {id}=await params;
 if(!/^[a-f0-9-]{36}$/.test(id)||!env.BUCKET)return new Response("Not found",{status:404});
 const object=await env.BUCKET.get("audio/"+id);
 if(!object)return new Response("Not found",{status:404});
 const headers=new Headers({"Content-Type":object.httpMetadata?.contentType||"application/octet-stream","X-Content-Type-Options":"nosniff","Cache-Control":"private, no-store","Content-Length":String(object.size)});
 return new Response(new Uint8Array(object.body),{headers});
}
