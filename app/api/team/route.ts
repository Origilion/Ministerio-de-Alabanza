import {env} from "cloudflare:workers";
import {db} from "@/server/runtime";
import {getActor,allMembers,json} from "@/lib/team-server";
import {type TeamView,canEdit,emailKey,isEmail,validateProfile,normalizePhone} from "@/lib/team";
export const dynamic="force-dynamic";
async function read():Promise<Response>{
 const actor=await getActor();if(!actor)return json({error:"Sign in required"},401);
 if(!actor.active)return json({error:"Access disabled"},403);
 const {userId,...safe}=actor;
 return json({actor:safe,members:canEdit(actor.role)?await allMembers():[]} satisfies TeamView);
}
export async function GET(){try{return await read()}catch(e){console.error(e);return json({error:"Team unavailable"},503)}}
export async function PUT(req:Request){
 try{
  if(req.headers.get("sec-fetch-site")==="cross-site")return json({error:"Forbidden"},403);
  const actor=await getActor();if(!actor)return json({error:"Sign in required"},401);if(!actor.active)return json({error:"Access disabled"},403);
  const raw=await req.text();if(raw.length>10000)return json({error:"Too large"},413);
  const p=JSON.parse(raw);
  if(p.action==="profile"){
   if(!validateProfile(p))return json({error:"Invalid profile"},400);
   if(normalizePhone(p.phone)!==actor.profile?.phone)return json({error:"Contact administrator to change login phone"},400);
   await env.DB!.prepare("INSERT INTO worship_members (email,name,phone,role,ministry_role,instrument,consent,active,updated_at) VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(email) DO UPDATE SET name=excluded.name,phone=excluded.phone,ministry_role=excluded.ministry_role,instrument=excluded.instrument,consent=excluded.consent,updated_at=excluded.updated_at").bind(actor.email,p.name.trim(),normalizePhone(p.phone),"member",p.ministryRole,p.ministryRole==="singer"?"":p.instrument.trim(),p.consent?1:0,1,new Date().toISOString()).run();
  }else if(p.action==="manage"){
   if(actor.role!=="owner")return json({error:"Owner only"},403);
   const {email:rawEmail,role,active}=p;
   if(!isEmail(rawEmail)||(role!=="member"&&role!=="admin")||typeof active!=="boolean"||!validateProfile(p))return json({error:"Invalid member"},400);
   const email=emailKey(rawEmail);
   if(email===emailKey(env.TMR_OWNER_EMAIL||""))return json({error:"Owner cannot be modified"},403);
   const existing=db.prepare("SELECT phone FROM tmr_credentials WHERE email=?").get(email) as {phone:string}|undefined;
   if(!existing||existing.phone!==normalizePhone(p.phone))return json({error:"Member must register first using this number"},400);
   // Only the recipient may authorize service notifications via their own profile.
   await env.DB!.prepare("INSERT INTO worship_members (email,name,phone,role,ministry_role,instrument,consent,active,updated_at) VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(email) DO UPDATE SET name=excluded.name,phone=excluded.phone,role=excluded.role,ministry_role=excluded.ministry_role,instrument=excluded.instrument,active=excluded.active,registration_status='approved',consent=CASE WHEN worship_members.phone<>excluded.phone THEN 0 ELSE worship_members.consent END,updated_at=excluded.updated_at").bind(email,p.name.trim(),normalizePhone(p.phone),role,p.ministryRole,p.ministryRole==="singer"?"":p.instrument.trim(),0,active?1:0,new Date().toISOString()).run();
  }else return json({error:"Invalid action"},400);
  return await read();
 }catch(e){console.error(e);return json({error:"Save failed"},500)}
}
