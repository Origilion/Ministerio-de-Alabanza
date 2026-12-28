import {env} from "cloudflare:workers";
import {canAccess,allMembers,checkService,json} from "@/lib/team-server";
import {canEdit,isEmail,emailKey,isMinistryRole,type Actor,type AssignmentView,type MinistryRole} from "@/lib/team";
import {isServiceId} from "@/lib/attendance";
export const dynamic="force-dynamic";
type Row={member_email:string;role:MinistryRole;instrument:string;name:string;phone:string;consent:number;active:number};
async function view(id:string,actor:Actor){
 const edit=canEdit(actor.role);
 const r=await env.DB!.prepare("SELECT a.member_email,a.role,a.instrument,m.name,m.phone,m.consent,m.active FROM worship_assignments a JOIN worship_members m ON m.email=a.member_email WHERE a.service_id=? ORDER BY m.name COLLATE NOCASE").bind(id).all<Row>();
 return json({canEdit:edit,assignments:r.results.map(a=>({email:edit?a.member_email:"",name:a.name,role:a.role,instrument:a.instrument,mine:a.member_email===actor.email,active:!!a.active,...(edit?{phone:a.phone,consent:!!a.consent}:{})})),candidates:edit?(await allMembers()).filter(m=>m.active):[]} satisfies AssignmentView);
}
export async function GET(req:Request){
 try{const actor=await canAccess();if(!actor)return json({error:"Forbidden"},403);const id=new URL(req.url).searchParams.get("serviceId");if(!isServiceId(id)||!await checkService(id))return json({error:"Service not found"},404);return await view(id,actor)}catch(e){console.error(e);return json({error:"Assignments unavailable"},503)}
}
export async function PUT(req:Request){
 try{
  if(req.headers.get("sec-fetch-site")==="cross-site")return json({error:"Forbidden"},403);
  const actor=await canAccess();if(!actor||!canEdit(actor.role))return json({error:"Forbidden"},403);
  const raw=await req.text();if(raw.length>10000)return json({error:"Too large"},413);
  const p=JSON.parse(raw);if(!isServiceId(p.serviceId)||!await checkService(p.serviceId)||!isEmail(p.email))return json({error:"Invalid assignment"},400);
  const email=emailKey(p.email);
  if(p.action==="remove")await env.DB!.prepare("DELETE FROM worship_assignments WHERE service_id=? AND member_email=?").bind(p.serviceId,email).run();
  else{
   if(!isMinistryRole(p.role)||typeof p.instrument!=="string"||p.instrument.length>120)return json({error:"Invalid assignment"},400);
   const member=await env.DB!.prepare("SELECT active FROM worship_members WHERE email=? AND registration_status='approved'").bind(email).first<{active:number}>();
   if(!member?.active)return json({error:"Member unavailable"},404);
   await env.DB!.prepare("INSERT INTO worship_assignments(service_id,member_email,role,instrument) VALUES(?,?,?,?) ON CONFLICT(service_id,member_email) DO UPDATE SET role=excluded.role,instrument=excluded.instrument").bind(p.serviceId,email,p.role,p.role==="singer"?"":p.instrument.trim()).run();
  }
  return await view(p.serviceId,actor);
 }catch(e){console.error(e);return json({error:"Save failed"},500)}
}
