import {env} from "cloudflare:workers";
import {canAccess} from "@/lib/team-server";
import type {Actor} from "@/lib/team";
import {isServiceId,validateAttendance,type AttendanceView,type AttendanceRole,type AttendanceStatus} from "@/lib/attendance";
import type {Workspace} from "@/lib/worship";
export const dynamic="force-dynamic";
type Row={user_id:string;display_name:string;role:AttendanceRole;instrument:string;status:AttendanceStatus;updated_at:string};
const json=(data:unknown,status=200)=>Response.json(data,{status,headers:{"Cache-Control":"no-store"}});
async function serviceExists(id:string){
 if(!env.DB)return false;
 const row=await env.DB.prepare("SELECT data FROM worship_workspace WHERE id = ?").bind("main").first<{data:string}>();
 return !!row && (JSON.parse(row.data) as Workspace).services.some(s=>s.id===id);
}
async function readAttendance(id:string,user:Actor):Promise<AttendanceView>{
 const result=await env.DB!.prepare("SELECT user_id, display_name, role, instrument, status, updated_at FROM worship_attendance WHERE service_id = ? ORDER BY display_name COLLATE NOCASE").bind(id).all<Row>();
 const assigned=await env.DB!.prepare("SELECT member_email FROM worship_assignments WHERE service_id = ?").bind(id).all<{member_email:string}>();
 const canRespond=!!user.profile && (assigned.results.length===0||assigned.results.some(a=>a.member_email===user.email));
 return {authenticated:true,canRespond,displayName:user.profile?.name||user.name,entries:result.results.map(r=>({displayName:r.display_name,role:r.role,instrument:r.instrument,status:r.status,updatedAt:r.updated_at,mine:r.user_id===user?.userId}))}
}
export async function GET(req:Request){
 try{
  if(!env.DB)return json({error:"Database unavailable"},503);
  const id=new URL(req.url).searchParams.get("serviceId");
  if(!isServiceId(id))return json({error:"Invalid service"},400);
  const user=await canAccess();
  if(!user)return json({error:"Sign in required"},401);
  if(!await serviceExists(id))return json({error:"Service not found"},404);
  return json(await readAttendance(id,user));
 }catch(e){console.error(e);return json({error:"Attendance unavailable"},503)}
}
export async function PUT(req:Request){
 try{
  if(req.headers.get("sec-fetch-site")==="cross-site")return json({error:"Forbidden"},403);
  const user=await canAccess();
  if(!user)return json({error:"Sign in required"},401);
  if(!env.DB)return json({error:"Database unavailable"},503);
  const raw=await req.text();if(raw.length>4096)return json({error:"Too large"},413);
  const p=JSON.parse(raw);
  if(!validateAttendance(p))return json({error:"Invalid confirmation"},400);
  if(!await serviceExists(p.serviceId))return json({error:"Service not found"},404);
  const assigned=await env.DB.prepare("SELECT member_email FROM worship_assignments WHERE service_id=?").bind(p.serviceId).all<{member_email:string}>();
  if(!user.profile||(assigned.results.length&&!assigned.results.some(a=>a.member_email===user.email)))return json({error:"Not assigned or profile incomplete"},403);
  await env.DB.prepare("INSERT INTO worship_attendance (service_id,user_id,display_name,role,instrument,status,updated_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT (service_id,user_id) DO UPDATE SET display_name=excluded.display_name,role=excluded.role,instrument=excluded.instrument,status=excluded.status,updated_at=excluded.updated_at").bind(p.serviceId,user.userId,user.profile.name,p.role,p.role==="singer"?"":p.instrument.trim(),p.status,new Date().toISOString()).run();
  return json(await readAttendance(p.serviceId,user));
 }catch(e){console.error(e);return json({error:"Save failed"},500)}
}
export async function DELETE(req:Request){
 try{
  if(req.headers.get("sec-fetch-site")==="cross-site")return json({error:"Forbidden"},403);
  const user=await canAccess();
  if(!user)return json({error:"Sign in required"},401);
  if(!env.DB)return json({error:"Database unavailable"},503);
  const id=new URL(req.url).searchParams.get("serviceId");
  if(!isServiceId(id)||!await serviceExists(id))return json({error:"Service not found"},404);
  await env.DB.prepare("DELETE FROM worship_attendance WHERE service_id = ? AND user_id = ?").bind(id,user.userId).run();
  return json(await readAttendance(id,user));
 }catch(e){console.error(e);return json({error:"Save failed"},500)}
}
