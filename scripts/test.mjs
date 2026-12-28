import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import net from "node:net";
import {DatabaseSync} from "node:sqlite";
const dir=await mkdtemp(join(tmpdir(),"tmr-test-"));
const port=await new Promise(resolve=>{const s=net.createServer();s.listen(0,"127.0.0.1",()=>{const p=s.address().port;s.close(()=>resolve(p))})});
const url="http://127.0.0.1:"+port;
const testPassword="TestOwner-Only-2026!",memberPassword="TestMember-Only-2026!",newPassword="TestMember-Changed-2026!";
const env={...process.env,NODE_ENV:"development",PORT:String(port),HOST:"127.0.0.1",TMR_DATA_DIR:dir,TMR_OWNER_EMAIL:"owner@example.test",TMR_OWNER_PHONE:"+13525550100",TMR_OWNER_NAME:"Administrador de prueba",TMR_OWNER_PASSWORD:testPassword};
let child=spawn(process.execPath,["dist/server.mjs"],{env,stdio:["ignore","pipe","pipe"]});
let logs="";child.stdout.on("data",b=>logs+=b);child.stderr.on("data",b=>logs+=b);
let cookies={};
async function call(path,{method="GET",body,session,expect=200,origin,headers={}}={}){
 const r=await fetch(url+path,{method,headers:{...headers,...(body?{"Content-Type":"application/json"}:{}),...(session&&cookies[session]?{Cookie:cookies[session]}:{}),...(origin?{Origin:origin}:{})},body:body?JSON.stringify(body):undefined});
 const type=r.headers.get("content-type")||"";
 const result=type.includes("json")?await r.json():await r.text();
 assert.equal(r.status,expect,path+" "+JSON.stringify(result));
 const cookie=r.headers.get("set-cookie");if(cookie&&session)cookies[session]=cookie.split(";")[0];
 return result;
}
try {
 for(let i=0;i<100;i++){try{if((await fetch(url+"/health")).ok)break}catch{}if(i===99)throw Error("Server did not start: "+logs);await new Promise(r=>setTimeout(r,30))}
 const page=await call("/");assert.match(page,/TMR Worship/);
 await call("/api/team",{expect:401});
 await call("/api/workspace",{expect:401});
 const profile={email:"member@example.test",name:"Piano de prueba",phone:"+13525550101",password:memberPassword,ministryRole:"both",instrument:"Piano",consent:true,role:"owner"};
 await call("/api/auth/register",{method:"POST",body:profile,session:"member",expect:201});
 await call("/api/auth/register",{method:"POST",body:profile,expect:409});
 assert.equal((await call("/api/registration",{session:"member"})).status,"pending");
 await call("/api/team",{session:"member",expect:403});
 await call("/api/workspace",{session:"member",expect:401});
 await call("/api/registration",{method:"PUT",body:{action:"approve",email:profile.email},session:"member",expect:403});
 await call("/api/auth/login",{method:"POST",body:{phone:env.TMR_OWNER_PHONE,password:testPassword},session:"owner"});
 assert.equal((await call("/api/team",{session:"owner"})).actor.role,"owner");
 const pending=await call("/api/registration",{session:"owner"});assert.equal(pending.requests.length,1);
 await call("/api/registration",{method:"PUT",body:{action:"approve",email:profile.email},session:"owner",origin:"https://evil.example",expect:403});
 await call("/api/registration",{method:"PUT",body:{action:"approve",email:profile.email},session:"owner"});
 const member=await call("/api/team",{session:"member"});assert.equal(member.actor.role,"member");assert.equal(member.actor.email,profile.email);assert.equal(member.members.length,0);
 const workspace=await call("/api/workspace",{session:"owner"});
 const service={id:"test-service",date:"2027-01-01",kind:"friday",status:"ready",title:"Ensayo de prueba",notes:"",songs:[]};
 await call("/api/workspace",{method:"PUT",body:{revision:workspace.revision,data:{...workspace.data,services:[service]}},session:"member",expect:403});
 await call("/api/workspace",{method:"PUT",body:{revision:workspace.revision,data:{...workspace.data,services:[service]}},session:"owner"});
 await call("/api/assignments",{method:"PUT",body:{serviceId:service.id,email:profile.email,role:"both",instrument:"Piano"},session:"owner"});
 const assigned=await call("/api/assignments?serviceId="+service.id,{session:"member"});assert.equal(assigned.assignments[0].email,"");assert.equal(assigned.assignments[0].phone,undefined);
 await call("/api/attendance",{method:"PUT",body:{serviceId:service.id,displayName:profile.name,role:"both",instrument:"Piano",status:"confirmed"},session:"member"});
 const confirmation=await call("/api/attendance?serviceId="+service.id,{session:"owner"});assert.equal(confirmation.entries[0].status,"confirmed");
 await call("/api/team",{method:"PUT",body:{action:"manage",...member.actor.profile,role:"admin",active:true},session:"owner"});
 assert.equal((await call("/api/team",{session:"member"})).actor.role,"admin");
 await call("/api/auth/password",{method:"POST",body:{password:memberPassword,newPassword},session:"member"});
 await call("/api/auth/logout",{method:"POST",session:"member"});
 await call("/api/team",{session:"member",expect:401});
 await call("/api/auth/login",{method:"POST",body:{phone:profile.phone,password:memberPassword},expect:401});
 await call("/api/auth/login",{method:"POST",body:{phone:profile.phone,password:newPassword},session:"member"});
 await call("/api/team",{method:"PUT",body:{action:"manage",...member.actor.profile,role:"member",active:false},session:"owner"});
 await call("/api/workspace",{session:"member",expect:401});
 const read=new DatabaseSync(join(dir,"worship.sqlite"),{readOnly:true});
 const records=read.prepare("SELECT password_salt,password_hash FROM tmr_credentials").all();
 assert.equal(records.length,2);assert.ok(records.every(r=>r.password_salt.length===32&&r.password_hash.length===64&&!r.password_hash.includes(testPassword)));
 read.close();
 console.log("PASS: HTTP signup, login, pending approval, owner/administrator permissions, assignment, attendance, password change, logout, disable, salted password storage and cross-origin protection.");
}finally{
 child.kill();await new Promise(r=>child.once("exit",r));await rm(dir,{recursive:true,force:true});
}
