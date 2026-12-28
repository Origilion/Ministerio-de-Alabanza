import {AsyncLocalStorage} from "node:async_hooks";
import {DatabaseSync} from "node:sqlite";
import {readFileSync,readdirSync,mkdirSync,existsSync} from "node:fs";
import {dirname,join,resolve} from "node:path";
import {fileURLToPath} from "node:url";

const distDir=dirname(fileURLToPath(import.meta.url));
export const dataDir=resolve(process.env.TMR_DATA_DIR||"data");
mkdirSync(dataDir,{recursive:true,mode:0o700});
export const db=new DatabaseSync(join(dataDir,"worship.sqlite"));
db.exec("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");
db.exec("CREATE TABLE IF NOT EXISTS app_migrations (name TEXT PRIMARY KEY)");
for(const name of readdirSync(join(distDir,"drizzle")).filter(x=>x.endsWith(".sql")).sort()){
 if(db.prepare("SELECT name FROM app_migrations WHERE name=?").get(name))continue;
 transaction(()=>{
  db.exec(readFileSync(join(distDir,"drizzle",name),"utf8"));
  db.prepare("INSERT INTO app_migrations(name) VALUES(?)").run(name);
 });
}
db.exec(`
 CREATE TABLE IF NOT EXISTS tmr_credentials(email TEXT PRIMARY KEY, phone TEXT NOT NULL UNIQUE, password_salt TEXT NOT NULL, password_hash TEXT NOT NULL, user_id TEXT NOT NULL UNIQUE);
 CREATE TABLE IF NOT EXISTS tmr_sessions(token_hash TEXT PRIMARY KEY,email TEXT NOT NULL,expires_at INTEGER NOT NULL);
 CREATE INDEX IF NOT EXISTS tmr_session_email ON tmr_sessions(email);
 CREATE TABLE IF NOT EXISTS tmr_attempts(bucket TEXT PRIMARY KEY,until_at INTEGER NOT NULL,count INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS tmr_audio(id TEXT PRIMARY KEY,content_type TEXT NOT NULL,bytes BLOB NOT NULL);
 CREATE UNIQUE INDEX IF NOT EXISTS tmr_single_owner ON worship_members(role) WHERE role='owner';
`);
export function transaction<T>(fn:()=>T):T{
 db.exec("BEGIN IMMEDIATE");
 try{const result=fn();db.exec("COMMIT");return result}catch(e){db.exec("ROLLBACK");throw e}
}
export const requestContext=new AsyncLocalStorage<Request>();
export const request=()=>requestContext.getStore();
export function ownerEmail(){return (db.prepare("SELECT email FROM worship_members WHERE role='owner'").get() as {email:string}|undefined)?.email||""}
// Small compatibility adapter for the existing application's SQL route handlers.
export const env={
 DB:{prepare(sql:string){
  let params:(string|number|null|Uint8Array)[]=[];
  const statement=db.prepare(sql);
  const result={
   bind(...args:typeof params){params=args;return result},
   async first<T>(){return (statement.get(...params) as T|undefined)||null},
   async all<T>(){return {results:statement.all(...params) as T[]}},
   async run(){return {meta:{changes:Number(statement.run(...params).changes)}}}
  };
  return result;
 }},
 BUCKET:{
  async put(key:string,bytes:ArrayBuffer,opts:{httpMetadata:{contentType:string}}){
   db.prepare("INSERT INTO tmr_audio(id,content_type,bytes) VALUES(?,?,?)").run(key,opts.httpMetadata.contentType,new Uint8Array(bytes));
  },
  async get(key:string){
   const row=db.prepare("SELECT content_type,bytes FROM tmr_audio WHERE id=?").get(key) as {content_type:string;bytes:Uint8Array}|undefined;
   return row?{body:row.bytes,size:row.bytes.byteLength,httpMetadata:{contentType:row.content_type}}:null;
  }
 },
 get TMR_OWNER_EMAIL(){return ownerEmail()}
};
