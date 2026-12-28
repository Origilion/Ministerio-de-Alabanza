import {createHash,randomBytes,randomUUID,scrypt,timingSafeEqual} from "node:crypto";
import {promisify} from "node:util";
import {db,request,transaction,ownerEmail} from "./runtime";
import {emailKey,isEmail,normalizePhone,validateProfile} from "@/lib/team";

const derive=promisify(scrypt) as (password:string,salt:Buffer,len:number,opts:{N:number;r:number;p:number;maxmem:number})=>Promise<Buffer>;
const SCRYPT={N:32768,r:8,p:1,maxmem:64*1024*1024};
const SESSION_SECONDS=14*24*60*60;
const secure=process.env.NODE_ENV==="production";
const cookieName=secure?"__Host-tmr_session":"tmr_session";
const cookieOptions="Path=/; HttpOnly; SameSite=Lax"+(secure?"; Secure":"");
type Credential={email:string;phone:string;password_salt:string;password_hash:string;user_id:string};

export function validPassword(p:unknown):p is string{return typeof p==="string"&&p.length>=12&&p.length<=128}
function hashToken(t:string){return createHash("sha256").update(t).digest("hex")}
async function passwordRecord(password:string){
 const salt=randomBytes(16);
 return {salt:salt.toString("hex"),hash:(await derive(password,salt,32,SCRYPT)).toString("hex")};
}
export async function matchPassword(password:string,row:Credential|undefined){
 const salt=row?Buffer.from(row.password_salt,"hex"):Buffer.alloc(16,83);
 const stored=row?Buffer.from(row.password_hash,"hex"):Buffer.alloc(32,7);
 const actual=await derive(password,salt,32,SCRYPT);
 return !!row&&stored.length===actual.length&&timingSafeEqual(stored,actual);
}
function token(req:Request|undefined){
 const raw=req?.headers.get("cookie")?.split(";").map(s=>s.trim()).find(s=>s.startsWith(cookieName+"="))?.split("=")[1];
 return raw&&/^[a-f0-9]{64}$/.test(raw)?raw:"";
}
export async function localIdentity(){
 const t=token(request());if(!t)return null;
 const row=db.prepare("SELECT c.email,c.user_id,m.name FROM tmr_sessions s JOIN tmr_credentials c ON c.email=s.email JOIN worship_members m ON m.email=c.email WHERE s.token_hash=? AND s.expires_at>?").get(hashToken(t),Date.now()) as {email:string;user_id:string;name:string}|undefined;
 return row?{email:row.email,userId:row.user_id,fullName:row.name}:null;
}
function session(email:string){
 const value=randomBytes(32).toString("hex");
 db.prepare("DELETE FROM tmr_sessions WHERE expires_at<=?").run(Date.now());
 db.prepare("INSERT INTO tmr_sessions(token_hash,email,expires_at) VALUES(?,?,?)").run(hashToken(value),email,Date.now()+SESSION_SECONDS*1000);
 return cookieName+"="+value+"; "+cookieOptions+"; Max-Age="+SESSION_SECONDS;
}
function reply(body:unknown,status=200,cookie?:string){
 return Response.json(body,{status,headers:{"Cache-Control":"no-store",...(cookie?{"Set-Cookie":cookie}:{})}});
}
function rate(bucket:string,max:number,windowMs:number){
 const now=Date.now();
 return transaction(()=>{
  const r=db.prepare("SELECT until_at,count FROM tmr_attempts WHERE bucket=?").get(bucket) as {until_at:number;count:number}|undefined;
  if(!r||r.until_at<=now){db.prepare("INSERT INTO tmr_attempts VALUES(?,?,1) ON CONFLICT(bucket) DO UPDATE SET until_at=excluded.until_at,count=1").run(bucket,now+windowMs);return true}
  if(r.count>=max)return false;
  db.prepare("UPDATE tmr_attempts SET count=count+1 WHERE bucket=?").run(bucket);return true;
 });
}
const generic="No se pudo completar la operación. Verifica tus datos o consulta al administrador.";
export async function auth(req:Request,path:string,clientIP:string){
 if(req.method!=="POST")return reply({error:"Método no permitido"},405);
 if(path==="/api/auth/logout"){
  const t=token(req);if(t)db.prepare("DELETE FROM tmr_sessions WHERE token_hash=?").run(hashToken(t));
  return reply({ok:true},200,cookieName+"=; "+cookieOptions+"; Max-Age=0");
 }
 if(path!=="/api/auth/login"&&path!=="/api/auth/register"&&path!=="/api/auth/password")return reply({error:"No encontrado"},404);
 if(!rate("ip:"+hashToken(clientIP),80,15*60*1000))return reply({error:"Espera unos minutos antes de reintentar."},429);
 let p:any;try{p=await req.json()}catch{return reply({error:generic},400)}
 if(!p||typeof p!=="object")return reply({error:generic},400);
 if(path==="/api/auth/password"){
  const actor=await localIdentity();
  if(!actor)return reply({error:"Inicia sesión."},401);
  if(!validPassword(p.newPassword)||typeof p.password!=="string"||p.password.length>128)return reply({error:"Usa una contraseña nueva de al menos 12 caracteres."},400);
  if(!rate("password:"+actor.email,6,15*60*1000))return reply({error:"Espera antes de reintentar."},429);
  const c=db.prepare("SELECT * FROM tmr_credentials WHERE email=?").get(actor.email) as Credential|undefined;
  if(!await matchPassword(p.password,c))return reply({error:"Contraseña incorrecta."},401);
  const record=await passwordRecord(p.newPassword);
  const next=transaction(()=>{
   db.prepare("UPDATE tmr_credentials SET password_salt=?,password_hash=? WHERE email=?").run(record.salt,record.hash,actor.email);
   db.prepare("DELETE FROM tmr_sessions WHERE email=?").run(actor.email);
   return session(actor.email);
  });
  return reply({ok:true},200,next);
 }
 const phone=typeof p.phone==="string"&&p.phone.length<=40?normalizePhone(p.phone):"";
 if(!phone||typeof p.password!=="string"||p.password.length>128)return reply({error:generic},400);
 if(!rate("phone:"+phone,8,15*60*1000))return reply({error:"Demasiados intentos. Espera 15 minutos."},429);
 if(path==="/api/auth/login"){
  const credential=db.prepare("SELECT * FROM tmr_credentials WHERE phone=?").get(phone) as Credential|undefined;
  if(!await matchPassword(p.password,credential))return reply({error:"Número o contraseña incorrectos."},401);
  return reply({ok:true},200,session(credential!.email));
 }
 const registrationPassword=p.password,registrationEmail=p.email;
 if(!validPassword(registrationPassword)||!isEmail(registrationEmail)||!validateProfile(p))return reply({error:"Completa tus datos. La contraseña debe tener entre 12 y 128 caracteres."},400);
 const email=emailKey(registrationEmail);
 const record=await passwordRecord(registrationPassword);
 try{
  const next=transaction(()=>{
   // All self-registration starts pending, even if an applicant submits an owner/admin role.
   db.prepare("INSERT INTO tmr_credentials(email,phone,password_salt,password_hash,user_id) VALUES(?,?,?,?,?)").run(email,phone,record.salt,record.hash,randomUUID());
   db.prepare("INSERT INTO worship_members(email,name,phone,role,ministry_role,instrument,consent,active,registration_status,updated_at) VALUES(?,?,?,'member',?,?,?,0,'pending',?)").run(email,p.name.trim(),phone,p.ministryRole,p.ministryRole==="singer"?"":p.instrument.trim(),p.consent?1:0,new Date().toISOString());
   return session(email);
  });
  return reply({ok:true,status:"pending"},201,next);
 }catch(e){return reply({error:"No se pudo crear la cuenta. Si ya solicitaste acceso, inicia sesión o consulta al administrador."},409)}
}
export async function setupOwner(input:{email:string;phone:string;name:string;password:string}){
 if(!isEmail(input.email)||!normalizePhone(input.phone)||!input.name.trim()||!validPassword(input.password))throw Error("El administrador requiere correo, teléfono, nombre y contraseña de 12 caracteres o más.");
 if(ownerEmail())throw Error("Ya existe un administrador general. Usa reset-password para recuperar su acceso.");
 const email=emailKey(input.email),phone=normalizePhone(input.phone),record=await passwordRecord(input.password);
 transaction(()=>{
  db.prepare("INSERT INTO tmr_credentials(email,phone,password_salt,password_hash,user_id) VALUES(?,?,?,?,?)").run(email,phone,record.salt,record.hash,randomUUID());
  db.prepare("INSERT INTO worship_members(email,name,phone,role,ministry_role,instrument,consent,active,registration_status,updated_at) VALUES(?,?,?,'owner','both','',0,1,'approved',?)").run(email,input.name.trim(),phone,new Date().toISOString());
 });
}
export async function resetPassword(phoneInput:string,password:string){
 const phone=normalizePhone(phoneInput);
 if(!phone||!validPassword(password))throw Error("Teléfono o contraseña no válidos.");
 const c=db.prepare("SELECT email FROM tmr_credentials WHERE phone=?").get(phone) as {email:string}|undefined;
 if(!c)throw Error("Cuenta no encontrada.");
 const record=await passwordRecord(password);
 transaction(()=>{db.prepare("UPDATE tmr_credentials SET password_salt=?,password_hash=? WHERE email=?").run(record.salt,record.hash,c.email);db.prepare("DELETE FROM tmr_sessions WHERE email=?").run(c.email)});
}
