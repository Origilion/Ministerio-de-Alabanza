import {env} from "cloudflare:workers";
import {getActor,json} from "@/lib/team-server";
import {type Actor,type RegistrationView,type RegistrationRequest,type MinistryRole,emailKey,isEmail,validateProfile,normalizePhone} from "@/lib/team";
export const dynamic="force-dynamic";
type Row={email:string;name:string;phone:string;ministry_role:MinistryRole;instrument:string;consent:number;updated_at:string};
async function view(actor:Actor){
 const data:RegistrationView={status:actor.registrationStatus,email:actor.email,name:actor.name};
 if(actor.role==="owner"&&actor.active){
  const r=await env.DB!.prepare("SELECT email,name,phone,ministry_role,instrument,consent,updated_at FROM worship_members WHERE registration_status='pending' ORDER BY updated_at ASC").all<Row>();
  data.requests=r.results.map((x):RegistrationRequest=>({email:x.email,name:x.name,phone:x.phone,ministryRole:x.ministry_role,instrument:x.instrument,consent:!!x.consent,submittedAt:x.updated_at}));
 }
 return json(data);
}
export async function GET(){
 try{const actor=await getActor();if(!actor)return json({error:"Sign in required"},401);return await view(actor)}catch(e){console.error(e);return json({error:"Registration unavailable"},503)}
}
export async function PUT(req:Request){
 try{
  if(req.headers.get("sec-fetch-site")==="cross-site")return json({error:"Forbidden"},403);
  const actor=await getActor();if(!actor)return json({error:"Sign in required"},401);
  const raw=await req.text();if(raw.length>10000)return json({error:"Too large"},413);
  let p:unknown;try{p=JSON.parse(raw)}catch{return json({error:"Invalid request"},400)}
  if(!p||typeof p!=="object"||!("action" in p))return json({error:"Invalid request"},400);
  if(p.action==="request"){
   return json({error:"Register using phone and password"},400);
  }else if(p.action==="approve"||p.action==="reject"){
   if(actor.role!=="owner"||!actor.active)return json({error:"Owner only"},403);
   if(!("email" in p)||!isEmail(p.email))return json({error:"Invalid email"},400);
   const email=emailKey(p.email);
   if(email===actor.email)return json({error:"Owner cannot be modified"},403);
   const approve=p.action==="approve";
   // Never grant administrator rights via an application. Rejecting clears unnecessary contact details.
   const r=approve
    ?await env.DB!.prepare("UPDATE worship_members SET registration_status='approved',active=1,role='member',updated_at=? WHERE email=? AND registration_status='pending'").bind(new Date().toISOString(),email).run()
    :await env.DB!.prepare("UPDATE worship_members SET registration_status='rejected',active=0,role='member',name='',phone='',instrument='',consent=0,updated_at=? WHERE email=? AND registration_status='pending'").bind(new Date().toISOString(),email).run();
   if(r.meta.changes!==1)return json({error:"Request no longer pending"},409);
  }else return json({error:"Invalid action"},400);
  const fresh=await getActor();if(!fresh)return json({error:"Sign in required"},401);return await view(fresh)
 }catch(e){console.error(e);return json({error:"Registration unavailable"},503)}
}
