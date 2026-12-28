import { env } from "cloudflare:workers";
import {canAccess,canManage} from "@/lib/team-server";
import { initialWorkspace,validateWorkspace } from "@/lib/worship";
export const dynamic = "force-dynamic";
function response(data:unknown,status=200){return Response.json(data,{status,headers:{"Cache-Control":"no-store"}})}
export async function GET(){
 try{
  if(!env.DB)return response({error:"Database unavailable"},503);
  if(!await canAccess())return response({error:"Sign in required"},401);
  const row=await env.DB.prepare("SELECT revision,data FROM worship_workspace WHERE id = ?").bind("main").first<{revision:number,data:string}>();
  return response(row?{revision:row.revision,data:JSON.parse(row.data)}:{revision:0,data:initialWorkspace()});
 }catch(e){console.error(e);return response({error:"Database unavailable"},503)}
}
export async function PUT(req:Request){
 try{
  if(req.headers.get("sec-fetch-site")==="cross-site")return response({error:"Forbidden"},403);
  if(!env.DB)return response({error:"Database unavailable"},503);
  const actor=await canManage();if(!actor)return response({error:"Forbidden"},403);
  const raw=await req.text();if(raw.length>1900000)return response({error:"Workspace too large"},413);
  const {revision,data}=JSON.parse(raw);
  if(!Number.isSafeInteger(revision)||revision<0||!validateWorkspace(data))return response({error:"Invalid workspace"},400);
  if(actor.role==="admin"){
    const existing=await env.DB.prepare("SELECT data FROM worship_workspace WHERE id=?").bind("main").first<{data:string}>();
    const old=existing?JSON.parse(existing.data):initialWorkspace();
    if(old.songs.some((s:{id:string})=>!data.songs.some((v:{id:string})=>v.id===s.id))||old.services.some((s:{id:string})=>!data.services.some((v:{id:string})=>v.id===s.id)))return response({error:"Only the general administrator may delete records"},403);
  }
  const result=revision===0
   ?await env.DB.prepare("INSERT OR IGNORE INTO worship_workspace (id,revision,data) VALUES (?,1,?)").bind("main",JSON.stringify(data)).run()
   :await env.DB.prepare("UPDATE worship_workspace SET revision=revision+1,data=? WHERE id=? AND revision=?").bind(JSON.stringify(data),"main",revision).run();
  if(result.meta.changes!==1)return response({error:"Conflict"},409);
  return response({revision:revision+1,data});
 }catch(e){console.error(e);return response({error:"Save failed"},500)}
}
