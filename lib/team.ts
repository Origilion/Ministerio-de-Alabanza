export type AccessRole="owner"|"admin"|"member";
export type MinistryRole="musician"|"singer"|"both";
export type MemberProfile={email:string;name:string;phone:string;role:AccessRole;ministryRole:MinistryRole;instrument:string;consent:boolean;active:boolean};
export type RegistrationStatus="new"|"pending"|"approved"|"rejected"|"disabled";
export type RegistrationRequest=Pick<MemberProfile,"email"|"name"|"phone"|"ministryRole"|"instrument"|"consent">&{submittedAt:string};
export type RegistrationView={status:RegistrationStatus;email:string;name:string;requests?:RegistrationRequest[]};
export function registrationStatus(owner:boolean,row:{active:number;registration_status:string}|null):RegistrationStatus{
 if(owner)return "approved";if(!row)return "new";if(row.registration_status==="pending"||row.registration_status==="rejected")return row.registration_status;return row.registration_status==="approved"&&row.active===1?"approved":"disabled";
}
export type Actor={registrationStatus:RegistrationStatus;email:string;name:string;userId:string;role:AccessRole;active:boolean;profile:MemberProfile|null};
export type TeamView={actor:Omit<Actor,"userId">;members:MemberProfile[]};
export type Assignment={email:string;name:string;role:MinistryRole;instrument:string;phone?:string;consent?:boolean;mine:boolean;active:boolean};
export type AssignmentView={assignments:Assignment[];candidates:MemberProfile[];canEdit:boolean};
export function normalizePhone(v:string) {
 const raw=v.trim(), digits=raw.replace(/\D/g,"");
 if(raw.startsWith("+")&&digits.length>=8&&digits.length<=15)return "+"+digits;
 if(digits.length===10)return "+1"+digits;
 if(digits.length===11&&digits[0]==="1")return "+"+digits;
 return "";
}
export function emailKey(v:string){return v.trim().toLowerCase()}
export function isEmail(v:unknown):v is string{return typeof v==="string"&&v.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)}
export function canEdit(role:AccessRole){return role==="owner"||role==="admin"}
export function isMinistryRole(v:unknown):v is MinistryRole{return v==="musician"||v==="singer"||v==="both"}
export function validateProfile(v:unknown):v is Pick<MemberProfile,"name"|"phone"|"ministryRole"|"instrument"|"consent">{
 if(!v||typeof v!=="object")return false;
 const p=v as MemberProfile;return typeof p.name==="string"&&p.name.trim().length>0&&p.name.trim().length<=100&&typeof p.phone==="string"&&p.phone.length<=40&&!!normalizePhone(p.phone)&&isMinistryRole(p.ministryRole)&&typeof p.instrument==="string"&&p.instrument.length<=120&&typeof p.consent==="boolean";
}
export function notificationText(service:{title:string;date:string;kind:string},name:string,role:MinistryRole,instrument:string,lang:"es"|"en",url:string){
 const roles={es:{musician:"músico",singer:"cantante",both:"músico y cantante"},en:{musician:"musician",singer:"singer",both:"musician and singer"}};
 const kinds={es:{friday:"Culto del viernes",sunday:"Culto del domingo",other:"Servicio especial"},en:{friday:"Friday service",sunday:"Sunday service",other:"Special service"}};
 const label=service.title||kinds[lang][service.kind as keyof typeof kinds.es]||"TMR Worship";
 const date=new Date(service.date+"T12:00:00").toLocaleDateString(lang==="es"?"es-US":"en-US",{weekday:"long",month:"long",day:"numeric",year:"numeric"});
 return lang==="es"?`Hola ${name}. Estás asignado/a a ${label} el ${date} como ${roles.es[role]}${instrument?" ("+instrument+")":""}. Por favor revisa el repertorio y confirma tu participación en TMR Worship: ${url}`:`Hi ${name}. You are assigned to ${label} on ${date} as a ${roles.en[role]}${instrument?" ("+instrument+")":""}. Please review the setlist and confirm your participation in TMR Worship: ${url}`;
}
