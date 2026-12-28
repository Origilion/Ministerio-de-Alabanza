export type Song = { id: string; title: string; artist: string; key: string; bpm: string; type: string; chart: string; notes: string; link: string; audio: string; audioName: string };
export type Entry = { songId: string; key: string; leader: string; notes: string };
export type Service = { id: string; date: string; kind: "friday"|"sunday"|"other"; status: "draft"|"ready"; title: string; notes: string; songs: Entry[] };
export type Workspace = { songs: Song[]; services: Service[] };
export const keys = ["C","C#","D","Eb","E","F","F#","G","Ab","A","Bb","B","Cm","C#m","Dm","Ebm","Em","Fm","F#m","Gm","Abm","Am","Bbm","Bm"];
export const emptySong = ():Song => ({id:crypto.randomUUID(), title:"",artist:"",key:"C",bpm:"",type:"worship",chart:"",notes:"",link:"",audio:"",audioName:""});
export function initialWorkspace():Workspace {
 return {songs:[
  ["not-finished","Not Finished","F"],["el-gozo","El Gozo","D"],["a-el-la-gloria","A Él la Gloria","F#"],["la-sunamita","La Sunamita","Ab"]
 ].map(([id,title,key])=>({id,title,key,artist:"",bpm:"",type:"",chart:"",notes:"",link:"",audio:"",audioName:""})),services:[]};
}
const pitch:Record<string,number>={C:0,"C#":1,Db:1,D:2,"D#":3,Eb:3,E:4,F:5,"F#":6,Gb:6,G:7,"G#":8,Ab:8,A:9,"A#":10,Bb:10,B:11,Cb:11};
const chromatic = ["C","C#","D","Eb","E","F","F#","G","Ab","A","Bb","B"];
export function transposeChord(chord:string, steps:number):string {
 return chord.replace(/(^|\/)([A-G](?:#|b)?)/g,(_,sep:string,root:string)=>sep+(pitch[root]===undefined?root:chromatic[(pitch[root]+steps+120)%12]));
}
export function transposeChart(chart:string, original:string,target:string):string {
 const a=pitch[original.replace(/m$/,"")],b=pitch[target.replace(/m$/,"")];
 if(a===undefined||b===undefined||a===b)return chart;
 return chart.replace(/\[([^\]\n]+)\]/g,(whole,inner:string)=>{
   if(!/^[A-G](?:#|b)?(?:m|maj|min|sus|add|dim|aug|M|\d|\+|-|\([^)]*\)|#[0-9]+|b[0-9]+)*(?:\/[A-G](?:#|b)?)?$/.test(inner.trim()))return whole;
   return "["+transposeChord(inner.trim(),b-a)+"]";
 });
}
export function nextDate(day:number, from=new Date()):string {
 const d=new Date(from);d.setDate(d.getDate()+((day-d.getDay()+7)%7));
 return [d.getFullYear(),String(d.getMonth()+1).padStart(2,"0"),String(d.getDate()).padStart(2,"0")].join("-");
}
export function validateWorkspace(data:unknown):data is Workspace {
 if(!data || typeof data!=="object")return false;
 const w=data as Workspace;
 if(!Array.isArray(w.songs)||!Array.isArray(w.services)||w.songs.length>1200||w.services.length>600)return false;
 const str=(s:unknown,max:number)=>typeof s==="string"&&s.length<=max;
 const isId=(s:unknown)=>str(s,100)&&/^[a-zA-Z0-9_-]+$/.test(s as string);
 const ids=new Set<string>();
 for(const s of w.songs){
  if(!s||!isId(s.id)||ids.has(s.id)||!str(s.title,200)||!s.title.trim()||!str(s.artist,200)||!keys.includes(s.key)||!str(s.bpm,10)||!str(s.type,30)||!str(s.chart,40000)||!str(s.notes,10000)||!str(s.link,2000)||!str(s.audio,100)||!str(s.audioName,200)|| (s.link&&!/^https?:\/\//i.test(s.link)) || (s.audio&&!isId(s.audio)))return false;
  ids.add(s.id);
 }
 const serviceIds=new Set<string>();
 for(const s of w.services){
  if(!s||!isId(s.id)||serviceIds.has(s.id)||!str(s.date,10)||!/^\d{4}-\d{2}-\d{2}$/.test(s.date)||!["friday","sunday","other"].includes(s.kind)||!["draft","ready"].includes(s.status)||!str(s.title,200)||!str(s.notes,10000)||!Array.isArray(s.songs)||s.songs.length>100)return false;
  serviceIds.add(s.id);
  if(s.songs.some(e=>!e||!ids.has(e.songId)||!keys.includes(e.key)||!str(e.leader,200)||!str(e.notes,5000)))return false;
 }
 return true;
}
