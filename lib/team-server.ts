import {env} from "cloudflare:workers";
import {localIdentity} from "@/server/auth";
import {type Actor,type MemberProfile,type MinistryRole,emailKey,canEdit,registrationStatus} from "@/lib/team";
type Row={email:string;name:string;phone:string;role:string;ministry_role:MinistryRole;instrument:string;consent:number;active:number;registration_status:string};
function ownerEmail(){return emailKey(env.TMR_OWNER_EMAIL||"")}
export function memberProfile(r:Row):MemberProfile{
 return {email:r.email,name:r.name,phone:r.phone,role:r.email===ownerEmail()?"owner":r.role==="admin"?"admin":"member",ministryRole:r.ministry_role,instrument:r.instrument,consent:!!r.consent,active:r.email===ownerEmail()?true:!!r.active}
}
export async function getActor():Promise<Actor|null>{
 const identity=await localIdentity(); if(!identity||!env.DB)return null;
 const email=emailKey(identity.email);
 const row=await env.DB.prepare("SELECT * FROM worship_members WHERE email=?").bind(email).first<Row>();
 const owner=!!ownerEmail()&&ownerEmail()===email;
 const status=registrationStatus(owner,row);
 const p=status==="approved"&&row?memberProfile(row):null;
 return {email,userId:identity.userId,name:p?.name||identity.fullName||"",role:owner?"owner":p?.role==="admin"?"admin":"member",active:status==="approved",registrationStatus:status,profile:p};
}
export async function allMembers():Promise<MemberProfile[]>{
 if(!env.DB)return [];
 const r=await env.DB.prepare("SELECT * FROM worship_members WHERE registration_status='approved' ORDER BY name COLLATE NOCASE").all<Row>();return r.results.map(memberProfile);
}
export async function canAccess():Promise<Actor|null>{const actor=await getActor();return actor?.active?actor:null}
export async function canManage():Promise<Actor|null>{const actor=await canAccess();return actor&&canEdit(actor.role)?actor:null}
export async function checkService(id:string){
 const row=await env.DB!.prepare("SELECT data FROM worship_workspace WHERE id = 'main'").first<{data:string}>();
 return !!row&&JSON.parse(row.data).services.some((s:{id:string})=>s.id===id)
}
export const json=(value:unknown,status=200)=>Response.json(value,{status,headers:{"Cache-Control":"no-store"}});
