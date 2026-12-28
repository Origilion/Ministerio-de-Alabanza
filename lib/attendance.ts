export type AttendanceRole = "musician" | "singer" | "both";
export type AttendanceStatus = "confirmed" | "unavailable";
export type AttendanceInput = {serviceId:string;displayName:string;role:AttendanceRole;instrument:string;status:AttendanceStatus};
export type AttendanceEntry = Omit<AttendanceInput,"serviceId"> & {updatedAt:string;mine:boolean};
export type AttendanceView = {entries:AttendanceEntry[];displayName:string;authenticated:boolean;canRespond:boolean};
export const isServiceId=(value:unknown):value is string=>typeof value==="string" && /^[a-zA-Z0-9_-]{1,100}$/.test(value);
export function validateAttendance(value:unknown):value is AttendanceInput {
 if(!value||typeof value!=="object")return false;
 const p=value as AttendanceInput;
 return isServiceId(p.serviceId) && typeof p.displayName==="string" && p.displayName.trim().length>0 && p.displayName.trim().length<=100 &&
 (["musician","singer","both"] as string[]).includes(p.role) && typeof p.instrument==="string" && p.instrument.length<=120 &&
 (["confirmed","unavailable"] as string[]).includes(p.status);
}
export function attendanceCounts(entries:AttendanceEntry[]){
 return {confirmed:entries.filter(e=>e.status==="confirmed").length,
  musicians:entries.filter(e=>e.status==="confirmed"&&(e.role==="musician"||e.role==="both")).length,
  singers:entries.filter(e=>e.status==="confirmed"&&(e.role==="singer"||e.role==="both")).length,
  unavailable:entries.filter(e=>e.status==="unavailable").length};
}
