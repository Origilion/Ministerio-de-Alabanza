"use client";
import React,{useState,useEffect,useRef} from "react";
import { Users, CheckCircle2, XCircle, Music2, Mic, RefreshCw, Check, Save, X } from "lucide-react";
import {attendanceCounts,type AttendanceView,type AttendanceRole,type AttendanceStatus} from "@/lib/attendance";
import type {Service} from "@/lib/worship";
const labels={
 es:{title:"Confirmar participación",date:"Culto",my:"Mi participación",name:"Nombre",role:"Participaré como",musician:"Músico",singer:"Cantante",both:"Músico y cantante",instrument:"Instrumento (opcional)",instrumentPlaceholder:"Piano, guitarra, batería…",confirmed:"Confirmo mi asistencia",unavailable:"No podré asistir",save:"Guardar confirmación",update:"Actualizar confirmación",remove:"Retirar mi respuesta",saved:"Respuesta guardada",removed:"Respuesta retirada",team:"Confirmaciones del equipo",count:"Confirmados",musicians:"Músicos",singers:"Cantantes",notGoing:"No asistirán",empty:"Todavía no hay confirmaciones para este servicio.",you:"Tú",required:"Escribe tu nombre.",auth:"Inicia sesión con tu cuenta de TMR Worship para confirmar tu participación.",loading:"Cargando confirmaciones…",error:"No se pudo cargar o guardar la confirmación. Inténtalo de nuevo.",retry:"Reintentar",close:"Cerrar",signIn:"Iniciar sesión",friday:"Viernes",sunday:"Domingo",other:"Servicio especial",statusConfirmed:"Confirmado",statusUnavailable:"No asistirá",cancel:"Cancelar"},
 en:{title:"Confirm participation",date:"Service",my:"My participation",name:"Name",role:"I will participate as",musician:"Musician",singer:"Singer",both:"Musician and singer",instrument:"Instrument (optional)",instrumentPlaceholder:"Piano, guitar, drums…",confirmed:"I confirm my attendance",unavailable:"I cannot attend",save:"Save confirmation",update:"Update confirmation",remove:"Withdraw my response",saved:"Response saved",removed:"Response withdrawn",team:"Team confirmations",count:"Confirmed",musicians:"Musicians",singers:"Singers",notGoing:"Unavailable",empty:"No confirmations for this service yet.",you:"You",required:"Enter your name.",auth:"Sign in with your TMR Worship account to confirm your participation.",loading:"Loading confirmations…",error:"Could not load or save the confirmation. Please try again.",retry:"Retry",close:"Close",signIn:"Sign in",friday:"Friday",sunday:"Sunday",other:"Special service",statusConfirmed:"Confirmed",statusUnavailable:"Unavailable",cancel:"Cancel"}
};
export function AttendancePanel({service,lang,onClose}:{service:Service;lang:"es"|"en";onClose:()=>void}){
 const t=labels[lang], [view,setView]=useState<AttendanceView|null>(null),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
 const [name,setName]=useState(""),[role,setRole]=useState<AttendanceRole>("musician"),[instrument,setInstrument]=useState(""),[status,setStatus]=useState<AttendanceStatus>("confirmed");
 const close=useRef(onClose);close.current=onClose;const dialog=useRef<HTMLDivElement>(null);
 const url="/api/attendance?serviceId="+encodeURIComponent(service.id);
 const formatDate=new Date(service.date+"T12:00:00").toLocaleDateString(lang==="es"?"es-US":"en-US",{weekday:"long",month:"long",day:"numeric",year:"numeric"});
 function fill(result:AttendanceView){
   setView(result);const mine=result.entries.find(e=>e.mine);setName(mine?.displayName||result.displayName||"");setRole(mine?.role||"musician");setInstrument(mine?.instrument||"");setStatus(mine?.status||"confirmed")
 }
 async function load(){
   setLoading(true);setError("");try{const res=await fetch(url,{cache:"no-store"});if(!res.ok)throw new Error();fill(await res.json() as AttendanceView)}catch{setError(t.error)}finally{setLoading(false)}
 }
 useEffect(()=>{let previous=document.activeElement as HTMLElement|null;dialog.current?.focus();load();const handler=(e:KeyboardEvent)=>{if(e.key==="Escape")close.current()};document.addEventListener("keydown",handler);return()=>{document.removeEventListener("keydown",handler);previous?.focus()}},[service.id]);
 async function submit(e:React.FormEvent){
   e.preventDefault();if(!name.trim()){setError(t.required);return}
   setBusy(true);setError("");setNotice("");
   try{const res=await fetch("/api/attendance",{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({serviceId:service.id,displayName:name.trim(),role,instrument:role==="singer"?"":instrument,status})});if(!res.ok)throw new Error();fill(await res.json() as AttendanceView);setNotice(t.saved)}catch{setError(t.error)}finally{setBusy(false)}
 }
 async function withdraw(){
   setBusy(true);setError("");setNotice("");
   try{const res=await fetch(url,{method:"DELETE"});if(!res.ok)throw new Error();fill(await res.json() as AttendanceView);setNotice(t.removed)}catch{setError(t.error)}finally{setBusy(false)}
 }
 const entries=view?.entries??[],mine=entries.find(e=>e.mine),counts=attendanceCounts(entries);
 return <div className="overlay" onMouseDown={e=>{if(e.target===e.currentTarget&&!busy)onClose()}}><div className="modal wide attendance-modal" role="dialog" aria-modal="true" aria-label={t.title} tabIndex={-1} ref={dialog}>
  <div className="modal-top"><div><h2>{t.title}</h2><p>{service.title||t[service.kind]} · {formatDate}</p></div><button className="icon-button" onClick={onClose} disabled={busy} aria-label={t.close}><X size={22}/></button></div>
  <div className="attendance-content">
   {loading?<div className="empty-state"><RefreshCw className="spin" size={27}/><p>{t.loading}</p></div>:<>
   {error&&<div className="notice" role="alert"><span>{error}</span>{!view&&<button onClick={load}>{t.retry}</button>}</div>}
   {notice&&<div className="notice success" role="status"><CheckCircle2 size={19}/><span>{notice}</span></div>}
   {view&&<>
    <section className="attendance-form-box"><div className="attendance-heading"><div className="stat-icon emerald"><Users size={21}/></div><h3>{t.my}</h3>{mine&&<span className={"pill "+(mine.status==="confirmed"?"green":"")}>{mine.status==="confirmed"?t.statusConfirmed:t.statusUnavailable}</span>}</div>
    {!view.authenticated?<div className="auth-message"><p>{t.auth}</p><a className="primary" href="/" target="_top">{t.signIn}</a></div>:!view.canRespond?<div className="auth-message"><p>{lang==="es"?"Completa tu perfil y espera a que el administrador te asigne a este culto.":"Complete your profile and wait for an administrator to assign you to this service."}</p></div>:
    <form className="attendance-form" onSubmit={submit}><div className="form-grid"><label>{t.name}<input value={name} maxLength={120} required readOnly/></label><label>{t.role}<select value={role} onChange={e=>setRole(e.target.value as AttendanceRole)}>{(["musician","singer","both"] as const).map(r=><option value={r} key={r}>{t[r]}</option>)}</select></label></div>
    {role!=="singer"&&<label>{t.instrument}<input value={instrument} maxLength={120} onChange={e=>setInstrument(e.target.value)} placeholder={t.instrumentPlaceholder}/></label>}
    <div className="attendance-choice" role="group" aria-label={t.my}><button type="button" className={"respond "+(status==="confirmed"?"selected":"")} aria-pressed={status==="confirmed"} onClick={()=>setStatus("confirmed")}><CheckCircle2 size={20}/>{t.confirmed}</button><button type="button" className={"respond unavailable "+(status==="unavailable"?"selected":"")} aria-pressed={status==="unavailable"} onClick={()=>setStatus("unavailable")}><XCircle size={20}/>{t.unavailable}</button></div>
    <div className="attendance-submit"><button className="primary" type="submit" disabled={busy||!name.trim()}><Save size={17}/>{mine?t.update:t.save}</button>{mine&&<button className="secondary" type="button" disabled={busy} onClick={withdraw}>{t.remove}</button>}</div></form>}</section>
    <section className="attendance-team"><h3>{t.team}</h3><div className="attendance-counts"><div><strong>{counts.confirmed}</strong><span>{t.count}</span></div><div><strong>{counts.musicians}</strong><span>{t.musicians}</span></div><div><strong>{counts.singers}</strong><span>{t.singers}</span></div><div><strong>{counts.unavailable}</strong><span>{t.notGoing}</span></div></div>
    {entries.length===0?<p className="attendance-empty">{t.empty}</p>:<div className="attendance-list">{entries.map((e,i)=><div className="attendance-person" key={i}><div className="song-icon">{e.role==="singer"?<Mic size={18}/>:<Music2 size={18}/>}</div><div className="attendance-person-name"><strong>{e.displayName}{e.mine&&<small className="you"> · {t.you}</small>}</strong><span>{t[e.role]}{e.instrument?" · "+e.instrument:""}</span></div><span className={"pill "+(e.status==="confirmed"?"green":"")}>{e.status==="confirmed"?t.statusConfirmed:t.statusUnavailable}</span></div>)}</div>}
   </section></>}
   </>}
  </div>
 </div></div>
}
