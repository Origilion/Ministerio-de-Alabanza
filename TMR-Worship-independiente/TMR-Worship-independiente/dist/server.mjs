var __defProp = Object.defineProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};

// server/index.ts
import { createServer } from "node:http";
import { readFileSync as readFileSync2, existsSync as existsSync2 } from "node:fs";
import { dirname as dirname2, join as join2 } from "node:path";
import { fileURLToPath as fileURLToPath2 } from "node:url";

// server/runtime.ts
import { AsyncLocalStorage } from "node:async_hooks";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
var distDir = dirname(fileURLToPath(import.meta.url));
var dataDir = resolve(process.env.TMR_DATA_DIR || "data");
mkdirSync(dataDir, { recursive: true, mode: 448 });
var db = new DatabaseSync(join(dataDir, "worship.sqlite"));
db.exec("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");
db.exec("CREATE TABLE IF NOT EXISTS app_migrations (name TEXT PRIMARY KEY)");
for (const name of readdirSync(join(distDir, "drizzle")).filter((x) => x.endsWith(".sql")).sort()) {
  if (db.prepare("SELECT name FROM app_migrations WHERE name=?").get(name)) continue;
  transaction(() => {
    db.exec(readFileSync(join(distDir, "drizzle", name), "utf8"));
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
function transaction(fn) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}
var requestContext = new AsyncLocalStorage();
var request = () => requestContext.getStore();
function ownerEmail() {
  return db.prepare("SELECT email FROM worship_members WHERE role='owner'").get()?.email || "";
}
var env = {
  DB: { prepare(sql) {
    let params = [];
    const statement = db.prepare(sql);
    const result = {
      bind(...args) {
        params = args;
        return result;
      },
      async first() {
        return statement.get(...params) || null;
      },
      async all() {
        return { results: statement.all(...params) };
      },
      async run() {
        return { meta: { changes: Number(statement.run(...params).changes) } };
      }
    };
    return result;
  } },
  BUCKET: {
    async put(key, bytes, opts) {
      db.prepare("INSERT INTO tmr_audio(id,content_type,bytes) VALUES(?,?,?)").run(key, opts.httpMetadata.contentType, new Uint8Array(bytes));
    },
    async get(key) {
      const row = db.prepare("SELECT content_type,bytes FROM tmr_audio WHERE id=?").get(key);
      return row ? { body: row.bytes, size: row.bytes.byteLength, httpMetadata: { contentType: row.content_type } } : null;
    }
  },
  get TMR_OWNER_EMAIL() {
    return ownerEmail();
  }
};

// server/auth.ts
import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

// lib/team.ts
function registrationStatus(owner, row) {
  if (owner) return "approved";
  if (!row) return "new";
  if (row.registration_status === "pending" || row.registration_status === "rejected") return row.registration_status;
  return row.registration_status === "approved" && row.active === 1 ? "approved" : "disabled";
}
function normalizePhone(v) {
  const raw = v.trim(), digits = raw.replace(/\D/g, "");
  if (raw.startsWith("+") && digits.length >= 8 && digits.length <= 15) return "+" + digits;
  if (digits.length === 10) return "+1" + digits;
  if (digits.length === 11 && digits[0] === "1") return "+" + digits;
  return "";
}
function emailKey(v) {
  return v.trim().toLowerCase();
}
function isEmail(v) {
  return typeof v === "string" && v.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
}
function canEdit(role) {
  return role === "owner" || role === "admin";
}
function isMinistryRole(v) {
  return v === "musician" || v === "singer" || v === "both";
}
function validateProfile(v) {
  if (!v || typeof v !== "object") return false;
  const p = v;
  return typeof p.name === "string" && p.name.trim().length > 0 && p.name.trim().length <= 100 && typeof p.phone === "string" && p.phone.length <= 40 && !!normalizePhone(p.phone) && isMinistryRole(p.ministryRole) && typeof p.instrument === "string" && p.instrument.length <= 120 && typeof p.consent === "boolean";
}

// server/auth.ts
var derive = promisify(scrypt);
var SCRYPT = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
var SESSION_SECONDS = 14 * 24 * 60 * 60;
var secure = process.env.NODE_ENV === "production";
var cookieName = secure ? "__Host-tmr_session" : "tmr_session";
var cookieOptions = "Path=/; HttpOnly; SameSite=Lax" + (secure ? "; Secure" : "");
function validPassword(p) {
  return typeof p === "string" && p.length >= 12 && p.length <= 128;
}
function hashToken(t) {
  return createHash("sha256").update(t).digest("hex");
}
async function passwordRecord(password) {
  const salt = randomBytes(16);
  return { salt: salt.toString("hex"), hash: (await derive(password, salt, 32, SCRYPT)).toString("hex") };
}
async function matchPassword(password, row) {
  const salt = row ? Buffer.from(row.password_salt, "hex") : Buffer.alloc(16, 83);
  const stored = row ? Buffer.from(row.password_hash, "hex") : Buffer.alloc(32, 7);
  const actual = await derive(password, salt, 32, SCRYPT);
  return !!row && stored.length === actual.length && timingSafeEqual(stored, actual);
}
function token(req) {
  const raw = req?.headers.get("cookie")?.split(";").map((s) => s.trim()).find((s) => s.startsWith(cookieName + "="))?.split("=")[1];
  return raw && /^[a-f0-9]{64}$/.test(raw) ? raw : "";
}
async function localIdentity() {
  const t = token(request());
  if (!t) return null;
  const row = db.prepare("SELECT c.email,c.user_id,m.name FROM tmr_sessions s JOIN tmr_credentials c ON c.email=s.email JOIN worship_members m ON m.email=c.email WHERE s.token_hash=? AND s.expires_at>?").get(hashToken(t), Date.now());
  return row ? { email: row.email, userId: row.user_id, fullName: row.name } : null;
}
function session(email) {
  const value = randomBytes(32).toString("hex");
  db.prepare("DELETE FROM tmr_sessions WHERE expires_at<=?").run(Date.now());
  db.prepare("INSERT INTO tmr_sessions(token_hash,email,expires_at) VALUES(?,?,?)").run(hashToken(value), email, Date.now() + SESSION_SECONDS * 1e3);
  return cookieName + "=" + value + "; " + cookieOptions + "; Max-Age=" + SESSION_SECONDS;
}
function reply(body2, status = 200, cookie) {
  return Response.json(body2, { status, headers: { "Cache-Control": "no-store", ...cookie ? { "Set-Cookie": cookie } : {} } });
}
function rate(bucket, max, windowMs) {
  const now = Date.now();
  return transaction(() => {
    const r = db.prepare("SELECT until_at,count FROM tmr_attempts WHERE bucket=?").get(bucket);
    if (!r || r.until_at <= now) {
      db.prepare("INSERT INTO tmr_attempts VALUES(?,?,1) ON CONFLICT(bucket) DO UPDATE SET until_at=excluded.until_at,count=1").run(bucket, now + windowMs);
      return true;
    }
    if (r.count >= max) return false;
    db.prepare("UPDATE tmr_attempts SET count=count+1 WHERE bucket=?").run(bucket);
    return true;
  });
}
var generic = "No se pudo completar la operaci\xF3n. Verifica tus datos o consulta al administrador.";
async function auth(req, path, clientIP) {
  if (req.method !== "POST") return reply({ error: "M\xE9todo no permitido" }, 405);
  if (path === "/api/auth/logout") {
    const t = token(req);
    if (t) db.prepare("DELETE FROM tmr_sessions WHERE token_hash=?").run(hashToken(t));
    return reply({ ok: true }, 200, cookieName + "=; " + cookieOptions + "; Max-Age=0");
  }
  if (path !== "/api/auth/login" && path !== "/api/auth/register" && path !== "/api/auth/password") return reply({ error: "No encontrado" }, 404);
  if (!rate("ip:" + hashToken(clientIP), 80, 15 * 60 * 1e3)) return reply({ error: "Espera unos minutos antes de reintentar." }, 429);
  let p;
  try {
    p = await req.json();
  } catch {
    return reply({ error: generic }, 400);
  }
  if (!p || typeof p !== "object") return reply({ error: generic }, 400);
  if (path === "/api/auth/password") {
    const actor = await localIdentity();
    if (!actor) return reply({ error: "Inicia sesi\xF3n." }, 401);
    if (!validPassword(p.newPassword) || typeof p.password !== "string" || p.password.length > 128) return reply({ error: "Usa una contrase\xF1a nueva de al menos 12 caracteres." }, 400);
    if (!rate("password:" + actor.email, 6, 15 * 60 * 1e3)) return reply({ error: "Espera antes de reintentar." }, 429);
    const c = db.prepare("SELECT * FROM tmr_credentials WHERE email=?").get(actor.email);
    if (!await matchPassword(p.password, c)) return reply({ error: "Contrase\xF1a incorrecta." }, 401);
    const record2 = await passwordRecord(p.newPassword);
    const next = transaction(() => {
      db.prepare("UPDATE tmr_credentials SET password_salt=?,password_hash=? WHERE email=?").run(record2.salt, record2.hash, actor.email);
      db.prepare("DELETE FROM tmr_sessions WHERE email=?").run(actor.email);
      return session(actor.email);
    });
    return reply({ ok: true }, 200, next);
  }
  const phone = typeof p.phone === "string" && p.phone.length <= 40 ? normalizePhone(p.phone) : "";
  if (!phone || typeof p.password !== "string" || p.password.length > 128) return reply({ error: generic }, 400);
  if (!rate("phone:" + phone, 8, 15 * 60 * 1e3)) return reply({ error: "Demasiados intentos. Espera 15 minutos." }, 429);
  if (path === "/api/auth/login") {
    const credential = db.prepare("SELECT * FROM tmr_credentials WHERE phone=?").get(phone);
    if (!await matchPassword(p.password, credential)) return reply({ error: "N\xFAmero o contrase\xF1a incorrectos." }, 401);
    return reply({ ok: true }, 200, session(credential.email));
  }
  const registrationPassword = p.password, registrationEmail = p.email;
  if (!validPassword(registrationPassword) || !isEmail(registrationEmail) || !validateProfile(p)) return reply({ error: "Completa tus datos. La contrase\xF1a debe tener entre 12 y 128 caracteres." }, 400);
  const email = emailKey(registrationEmail);
  const record = await passwordRecord(registrationPassword);
  try {
    const next = transaction(() => {
      db.prepare("INSERT INTO tmr_credentials(email,phone,password_salt,password_hash,user_id) VALUES(?,?,?,?,?)").run(email, phone, record.salt, record.hash, randomUUID());
      db.prepare("INSERT INTO worship_members(email,name,phone,role,ministry_role,instrument,consent,active,registration_status,updated_at) VALUES(?,?,?,'member',?,?,?,0,'pending',?)").run(email, p.name.trim(), phone, p.ministryRole, p.ministryRole === "singer" ? "" : p.instrument.trim(), p.consent ? 1 : 0, (/* @__PURE__ */ new Date()).toISOString());
      return session(email);
    });
    return reply({ ok: true, status: "pending" }, 201, next);
  } catch (e) {
    return reply({ error: "No se pudo crear la cuenta. Si ya solicitaste acceso, inicia sesi\xF3n o consulta al administrador." }, 409);
  }
}
async function setupOwner(input) {
  if (!isEmail(input.email) || !normalizePhone(input.phone) || !input.name.trim() || !validPassword(input.password)) throw Error("El administrador requiere correo, tel\xE9fono, nombre y contrase\xF1a de 12 caracteres o m\xE1s.");
  if (ownerEmail()) throw Error("Ya existe un administrador general. Usa reset-password para recuperar su acceso.");
  const email = emailKey(input.email), phone = normalizePhone(input.phone), record = await passwordRecord(input.password);
  transaction(() => {
    db.prepare("INSERT INTO tmr_credentials(email,phone,password_salt,password_hash,user_id) VALUES(?,?,?,?,?)").run(email, phone, record.salt, record.hash, randomUUID());
    db.prepare("INSERT INTO worship_members(email,name,phone,role,ministry_role,instrument,consent,active,registration_status,updated_at) VALUES(?,?,?,'owner','both','',0,1,'approved',?)").run(email, input.name.trim(), phone, (/* @__PURE__ */ new Date()).toISOString());
  });
}
async function resetPassword(phoneInput, password) {
  const phone = normalizePhone(phoneInput);
  if (!phone || !validPassword(password)) throw Error("Tel\xE9fono o contrase\xF1a no v\xE1lidos.");
  const c = db.prepare("SELECT email FROM tmr_credentials WHERE phone=?").get(phone);
  if (!c) throw Error("Cuenta no encontrada.");
  const record = await passwordRecord(password);
  transaction(() => {
    db.prepare("UPDATE tmr_credentials SET password_salt=?,password_hash=? WHERE email=?").run(record.salt, record.hash, c.email);
    db.prepare("DELETE FROM tmr_sessions WHERE email=?").run(c.email);
  });
}

// app/api/team/route.ts
var route_exports = {};
__export(route_exports, {
  GET: () => GET,
  PUT: () => PUT,
  dynamic: () => dynamic
});

// lib/team-server.ts
function ownerEmail2() {
  return emailKey(env.TMR_OWNER_EMAIL || "");
}
function memberProfile(r) {
  return { email: r.email, name: r.name, phone: r.phone, role: r.email === ownerEmail2() ? "owner" : r.role === "admin" ? "admin" : "member", ministryRole: r.ministry_role, instrument: r.instrument, consent: !!r.consent, active: r.email === ownerEmail2() ? true : !!r.active };
}
async function getActor() {
  const identity = await localIdentity();
  if (!identity || !env.DB) return null;
  const email = emailKey(identity.email);
  const row = await env.DB.prepare("SELECT * FROM worship_members WHERE email=?").bind(email).first();
  const owner = !!ownerEmail2() && ownerEmail2() === email;
  const status = registrationStatus(owner, row);
  const p = status === "approved" && row ? memberProfile(row) : null;
  return { email, userId: identity.userId, name: p?.name || identity.fullName || "", role: owner ? "owner" : p?.role === "admin" ? "admin" : "member", active: status === "approved", registrationStatus: status, profile: p };
}
async function allMembers() {
  if (!env.DB) return [];
  const r = await env.DB.prepare("SELECT * FROM worship_members WHERE registration_status='approved' ORDER BY name COLLATE NOCASE").all();
  return r.results.map(memberProfile);
}
async function canAccess() {
  const actor = await getActor();
  return actor?.active ? actor : null;
}
async function canManage() {
  const actor = await canAccess();
  return actor && canEdit(actor.role) ? actor : null;
}
async function checkService(id) {
  const row = await env.DB.prepare("SELECT data FROM worship_workspace WHERE id = 'main'").first();
  return !!row && JSON.parse(row.data).services.some((s) => s.id === id);
}
var json = (value, status = 200) => Response.json(value, { status, headers: { "Cache-Control": "no-store" } });

// app/api/team/route.ts
var dynamic = "force-dynamic";
async function read() {
  const actor = await getActor();
  if (!actor) return json({ error: "Sign in required" }, 401);
  if (!actor.active) return json({ error: "Access disabled" }, 403);
  const { userId, ...safe } = actor;
  return json({ actor: safe, members: canEdit(actor.role) ? await allMembers() : [] });
}
async function GET() {
  try {
    return await read();
  } catch (e) {
    console.error(e);
    return json({ error: "Team unavailable" }, 503);
  }
}
async function PUT(req) {
  try {
    if (req.headers.get("sec-fetch-site") === "cross-site") return json({ error: "Forbidden" }, 403);
    const actor = await getActor();
    if (!actor) return json({ error: "Sign in required" }, 401);
    if (!actor.active) return json({ error: "Access disabled" }, 403);
    const raw = await req.text();
    if (raw.length > 1e4) return json({ error: "Too large" }, 413);
    const p = JSON.parse(raw);
    if (p.action === "profile") {
      if (!validateProfile(p)) return json({ error: "Invalid profile" }, 400);
      if (normalizePhone(p.phone) !== actor.profile?.phone) return json({ error: "Contact administrator to change login phone" }, 400);
      await env.DB.prepare("INSERT INTO worship_members (email,name,phone,role,ministry_role,instrument,consent,active,updated_at) VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(email) DO UPDATE SET name=excluded.name,phone=excluded.phone,ministry_role=excluded.ministry_role,instrument=excluded.instrument,consent=excluded.consent,updated_at=excluded.updated_at").bind(actor.email, p.name.trim(), normalizePhone(p.phone), "member", p.ministryRole, p.ministryRole === "singer" ? "" : p.instrument.trim(), p.consent ? 1 : 0, 1, (/* @__PURE__ */ new Date()).toISOString()).run();
    } else if (p.action === "manage") {
      if (actor.role !== "owner") return json({ error: "Owner only" }, 403);
      const { email: rawEmail, role, active } = p;
      if (!isEmail(rawEmail) || role !== "member" && role !== "admin" || typeof active !== "boolean" || !validateProfile(p)) return json({ error: "Invalid member" }, 400);
      const email = emailKey(rawEmail);
      if (email === emailKey(env.TMR_OWNER_EMAIL || "")) return json({ error: "Owner cannot be modified" }, 403);
      const existing = db.prepare("SELECT phone FROM tmr_credentials WHERE email=?").get(email);
      if (!existing || existing.phone !== normalizePhone(p.phone)) return json({ error: "Member must register first using this number" }, 400);
      await env.DB.prepare("INSERT INTO worship_members (email,name,phone,role,ministry_role,instrument,consent,active,updated_at) VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(email) DO UPDATE SET name=excluded.name,phone=excluded.phone,role=excluded.role,ministry_role=excluded.ministry_role,instrument=excluded.instrument,active=excluded.active,registration_status='approved',consent=CASE WHEN worship_members.phone<>excluded.phone THEN 0 ELSE worship_members.consent END,updated_at=excluded.updated_at").bind(email, p.name.trim(), normalizePhone(p.phone), role, p.ministryRole, p.ministryRole === "singer" ? "" : p.instrument.trim(), 0, active ? 1 : 0, (/* @__PURE__ */ new Date()).toISOString()).run();
    } else return json({ error: "Invalid action" }, 400);
    return await read();
  } catch (e) {
    console.error(e);
    return json({ error: "Save failed" }, 500);
  }
}

// app/api/registration/route.ts
var route_exports2 = {};
__export(route_exports2, {
  GET: () => GET2,
  PUT: () => PUT2,
  dynamic: () => dynamic2
});
var dynamic2 = "force-dynamic";
async function view(actor) {
  const data = { status: actor.registrationStatus, email: actor.email, name: actor.name };
  if (actor.role === "owner" && actor.active) {
    const r = await env.DB.prepare("SELECT email,name,phone,ministry_role,instrument,consent,updated_at FROM worship_members WHERE registration_status='pending' ORDER BY updated_at ASC").all();
    data.requests = r.results.map((x) => ({ email: x.email, name: x.name, phone: x.phone, ministryRole: x.ministry_role, instrument: x.instrument, consent: !!x.consent, submittedAt: x.updated_at }));
  }
  return json(data);
}
async function GET2() {
  try {
    const actor = await getActor();
    if (!actor) return json({ error: "Sign in required" }, 401);
    return await view(actor);
  } catch (e) {
    console.error(e);
    return json({ error: "Registration unavailable" }, 503);
  }
}
async function PUT2(req) {
  try {
    if (req.headers.get("sec-fetch-site") === "cross-site") return json({ error: "Forbidden" }, 403);
    const actor = await getActor();
    if (!actor) return json({ error: "Sign in required" }, 401);
    const raw = await req.text();
    if (raw.length > 1e4) return json({ error: "Too large" }, 413);
    let p;
    try {
      p = JSON.parse(raw);
    } catch {
      return json({ error: "Invalid request" }, 400);
    }
    if (!p || typeof p !== "object" || !("action" in p)) return json({ error: "Invalid request" }, 400);
    if (p.action === "request") {
      return json({ error: "Register using phone and password" }, 400);
    } else if (p.action === "approve" || p.action === "reject") {
      if (actor.role !== "owner" || !actor.active) return json({ error: "Owner only" }, 403);
      if (!("email" in p) || !isEmail(p.email)) return json({ error: "Invalid email" }, 400);
      const email = emailKey(p.email);
      if (email === actor.email) return json({ error: "Owner cannot be modified" }, 403);
      const approve = p.action === "approve";
      const r = approve ? await env.DB.prepare("UPDATE worship_members SET registration_status='approved',active=1,role='member',updated_at=? WHERE email=? AND registration_status='pending'").bind((/* @__PURE__ */ new Date()).toISOString(), email).run() : await env.DB.prepare("UPDATE worship_members SET registration_status='rejected',active=0,role='member',name='',phone='',instrument='',consent=0,updated_at=? WHERE email=? AND registration_status='pending'").bind((/* @__PURE__ */ new Date()).toISOString(), email).run();
      if (r.meta.changes !== 1) return json({ error: "Request no longer pending" }, 409);
    } else return json({ error: "Invalid action" }, 400);
    const fresh = await getActor();
    if (!fresh) return json({ error: "Sign in required" }, 401);
    return await view(fresh);
  } catch (e) {
    console.error(e);
    return json({ error: "Registration unavailable" }, 503);
  }
}

// app/api/workspace/route.ts
var route_exports3 = {};
__export(route_exports3, {
  GET: () => GET3,
  PUT: () => PUT3,
  dynamic: () => dynamic3
});

// lib/worship.ts
var keys = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B", "Cm", "C#m", "Dm", "Ebm", "Em", "Fm", "F#m", "Gm", "Abm", "Am", "Bbm", "Bm"];
function initialWorkspace() {
  return { songs: [
    ["not-finished", "Not Finished", "F"],
    ["el-gozo", "El Gozo", "D"],
    ["a-el-la-gloria", "A \xC9l la Gloria", "F#"],
    ["la-sunamita", "La Sunamita", "Ab"]
  ].map(([id, title, key]) => ({ id, title, key, artist: "", bpm: "", type: "", chart: "", notes: "", link: "", audio: "", audioName: "" })), services: [] };
}
function validateWorkspace(data) {
  if (!data || typeof data !== "object") return false;
  const w = data;
  if (!Array.isArray(w.songs) || !Array.isArray(w.services) || w.songs.length > 1200 || w.services.length > 600) return false;
  const str = (s, max) => typeof s === "string" && s.length <= max;
  const isId = (s) => str(s, 100) && /^[a-zA-Z0-9_-]+$/.test(s);
  const ids = /* @__PURE__ */ new Set();
  for (const s of w.songs) {
    if (!s || !isId(s.id) || ids.has(s.id) || !str(s.title, 200) || !s.title.trim() || !str(s.artist, 200) || !keys.includes(s.key) || !str(s.bpm, 10) || !str(s.type, 30) || !str(s.chart, 4e4) || !str(s.notes, 1e4) || !str(s.link, 2e3) || !str(s.audio, 100) || !str(s.audioName, 200) || s.link && !/^https?:\/\//i.test(s.link) || s.audio && !isId(s.audio)) return false;
    ids.add(s.id);
  }
  const serviceIds = /* @__PURE__ */ new Set();
  for (const s of w.services) {
    if (!s || !isId(s.id) || serviceIds.has(s.id) || !str(s.date, 10) || !/^\d{4}-\d{2}-\d{2}$/.test(s.date) || !["friday", "sunday", "other"].includes(s.kind) || !["draft", "ready"].includes(s.status) || !str(s.title, 200) || !str(s.notes, 1e4) || !Array.isArray(s.songs) || s.songs.length > 100) return false;
    serviceIds.add(s.id);
    if (s.songs.some((e) => !e || !ids.has(e.songId) || !keys.includes(e.key) || !str(e.leader, 200) || !str(e.notes, 5e3))) return false;
  }
  return true;
}

// app/api/workspace/route.ts
var dynamic3 = "force-dynamic";
function response(data, status = 200) {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
}
async function GET3() {
  try {
    if (!env.DB) return response({ error: "Database unavailable" }, 503);
    if (!await canAccess()) return response({ error: "Sign in required" }, 401);
    const row = await env.DB.prepare("SELECT revision,data FROM worship_workspace WHERE id = ?").bind("main").first();
    return response(row ? { revision: row.revision, data: JSON.parse(row.data) } : { revision: 0, data: initialWorkspace() });
  } catch (e) {
    console.error(e);
    return response({ error: "Database unavailable" }, 503);
  }
}
async function PUT3(req) {
  try {
    if (req.headers.get("sec-fetch-site") === "cross-site") return response({ error: "Forbidden" }, 403);
    if (!env.DB) return response({ error: "Database unavailable" }, 503);
    const actor = await canManage();
    if (!actor) return response({ error: "Forbidden" }, 403);
    const raw = await req.text();
    if (raw.length > 19e5) return response({ error: "Workspace too large" }, 413);
    const { revision, data } = JSON.parse(raw);
    if (!Number.isSafeInteger(revision) || revision < 0 || !validateWorkspace(data)) return response({ error: "Invalid workspace" }, 400);
    if (actor.role === "admin") {
      const existing = await env.DB.prepare("SELECT data FROM worship_workspace WHERE id=?").bind("main").first();
      const old = existing ? JSON.parse(existing.data) : initialWorkspace();
      if (old.songs.some((s) => !data.songs.some((v) => v.id === s.id)) || old.services.some((s) => !data.services.some((v) => v.id === s.id))) return response({ error: "Only the general administrator may delete records" }, 403);
    }
    const result = revision === 0 ? await env.DB.prepare("INSERT OR IGNORE INTO worship_workspace (id,revision,data) VALUES (?,1,?)").bind("main", JSON.stringify(data)).run() : await env.DB.prepare("UPDATE worship_workspace SET revision=revision+1,data=? WHERE id=? AND revision=?").bind(JSON.stringify(data), "main", revision).run();
    if (result.meta.changes !== 1) return response({ error: "Conflict" }, 409);
    return response({ revision: revision + 1, data });
  } catch (e) {
    console.error(e);
    return response({ error: "Save failed" }, 500);
  }
}

// app/api/assignments/route.ts
var route_exports4 = {};
__export(route_exports4, {
  GET: () => GET4,
  PUT: () => PUT4,
  dynamic: () => dynamic4
});

// lib/attendance.ts
var isServiceId = (value) => typeof value === "string" && /^[a-zA-Z0-9_-]{1,100}$/.test(value);
function validateAttendance(value) {
  if (!value || typeof value !== "object") return false;
  const p = value;
  return isServiceId(p.serviceId) && typeof p.displayName === "string" && p.displayName.trim().length > 0 && p.displayName.trim().length <= 100 && ["musician", "singer", "both"].includes(p.role) && typeof p.instrument === "string" && p.instrument.length <= 120 && ["confirmed", "unavailable"].includes(p.status);
}

// app/api/assignments/route.ts
var dynamic4 = "force-dynamic";
async function view2(id, actor) {
  const edit = canEdit(actor.role);
  const r = await env.DB.prepare("SELECT a.member_email,a.role,a.instrument,m.name,m.phone,m.consent,m.active FROM worship_assignments a JOIN worship_members m ON m.email=a.member_email WHERE a.service_id=? ORDER BY m.name COLLATE NOCASE").bind(id).all();
  return json({ canEdit: edit, assignments: r.results.map((a) => ({ email: edit ? a.member_email : "", name: a.name, role: a.role, instrument: a.instrument, mine: a.member_email === actor.email, active: !!a.active, ...edit ? { phone: a.phone, consent: !!a.consent } : {} })), candidates: edit ? (await allMembers()).filter((m) => m.active) : [] });
}
async function GET4(req) {
  try {
    const actor = await canAccess();
    if (!actor) return json({ error: "Forbidden" }, 403);
    const id = new URL(req.url).searchParams.get("serviceId");
    if (!isServiceId(id) || !await checkService(id)) return json({ error: "Service not found" }, 404);
    return await view2(id, actor);
  } catch (e) {
    console.error(e);
    return json({ error: "Assignments unavailable" }, 503);
  }
}
async function PUT4(req) {
  try {
    if (req.headers.get("sec-fetch-site") === "cross-site") return json({ error: "Forbidden" }, 403);
    const actor = await canAccess();
    if (!actor || !canEdit(actor.role)) return json({ error: "Forbidden" }, 403);
    const raw = await req.text();
    if (raw.length > 1e4) return json({ error: "Too large" }, 413);
    const p = JSON.parse(raw);
    if (!isServiceId(p.serviceId) || !await checkService(p.serviceId) || !isEmail(p.email)) return json({ error: "Invalid assignment" }, 400);
    const email = emailKey(p.email);
    if (p.action === "remove") await env.DB.prepare("DELETE FROM worship_assignments WHERE service_id=? AND member_email=?").bind(p.serviceId, email).run();
    else {
      if (!isMinistryRole(p.role) || typeof p.instrument !== "string" || p.instrument.length > 120) return json({ error: "Invalid assignment" }, 400);
      const member = await env.DB.prepare("SELECT active FROM worship_members WHERE email=? AND registration_status='approved'").bind(email).first();
      if (!member?.active) return json({ error: "Member unavailable" }, 404);
      await env.DB.prepare("INSERT INTO worship_assignments(service_id,member_email,role,instrument) VALUES(?,?,?,?) ON CONFLICT(service_id,member_email) DO UPDATE SET role=excluded.role,instrument=excluded.instrument").bind(p.serviceId, email, p.role, p.role === "singer" ? "" : p.instrument.trim()).run();
    }
    return await view2(p.serviceId, actor);
  } catch (e) {
    console.error(e);
    return json({ error: "Save failed" }, 500);
  }
}

// app/api/attendance/route.ts
var route_exports5 = {};
__export(route_exports5, {
  DELETE: () => DELETE,
  GET: () => GET5,
  PUT: () => PUT5,
  dynamic: () => dynamic5
});
var dynamic5 = "force-dynamic";
var json2 = (data, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
async function serviceExists(id) {
  if (!env.DB) return false;
  const row = await env.DB.prepare("SELECT data FROM worship_workspace WHERE id = ?").bind("main").first();
  return !!row && JSON.parse(row.data).services.some((s) => s.id === id);
}
async function readAttendance(id, user) {
  const result = await env.DB.prepare("SELECT user_id, display_name, role, instrument, status, updated_at FROM worship_attendance WHERE service_id = ? ORDER BY display_name COLLATE NOCASE").bind(id).all();
  const assigned = await env.DB.prepare("SELECT member_email FROM worship_assignments WHERE service_id = ?").bind(id).all();
  const canRespond = !!user.profile && (assigned.results.length === 0 || assigned.results.some((a) => a.member_email === user.email));
  return { authenticated: true, canRespond, displayName: user.profile?.name || user.name, entries: result.results.map((r) => ({ displayName: r.display_name, role: r.role, instrument: r.instrument, status: r.status, updatedAt: r.updated_at, mine: r.user_id === user?.userId })) };
}
async function GET5(req) {
  try {
    if (!env.DB) return json2({ error: "Database unavailable" }, 503);
    const id = new URL(req.url).searchParams.get("serviceId");
    if (!isServiceId(id)) return json2({ error: "Invalid service" }, 400);
    const user = await canAccess();
    if (!user) return json2({ error: "Sign in required" }, 401);
    if (!await serviceExists(id)) return json2({ error: "Service not found" }, 404);
    return json2(await readAttendance(id, user));
  } catch (e) {
    console.error(e);
    return json2({ error: "Attendance unavailable" }, 503);
  }
}
async function PUT5(req) {
  try {
    if (req.headers.get("sec-fetch-site") === "cross-site") return json2({ error: "Forbidden" }, 403);
    const user = await canAccess();
    if (!user) return json2({ error: "Sign in required" }, 401);
    if (!env.DB) return json2({ error: "Database unavailable" }, 503);
    const raw = await req.text();
    if (raw.length > 4096) return json2({ error: "Too large" }, 413);
    const p = JSON.parse(raw);
    if (!validateAttendance(p)) return json2({ error: "Invalid confirmation" }, 400);
    if (!await serviceExists(p.serviceId)) return json2({ error: "Service not found" }, 404);
    const assigned = await env.DB.prepare("SELECT member_email FROM worship_assignments WHERE service_id=?").bind(p.serviceId).all();
    if (!user.profile || assigned.results.length && !assigned.results.some((a) => a.member_email === user.email)) return json2({ error: "Not assigned or profile incomplete" }, 403);
    await env.DB.prepare("INSERT INTO worship_attendance (service_id,user_id,display_name,role,instrument,status,updated_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT (service_id,user_id) DO UPDATE SET display_name=excluded.display_name,role=excluded.role,instrument=excluded.instrument,status=excluded.status,updated_at=excluded.updated_at").bind(p.serviceId, user.userId, user.profile.name, p.role, p.role === "singer" ? "" : p.instrument.trim(), p.status, (/* @__PURE__ */ new Date()).toISOString()).run();
    return json2(await readAttendance(p.serviceId, user));
  } catch (e) {
    console.error(e);
    return json2({ error: "Save failed" }, 500);
  }
}
async function DELETE(req) {
  try {
    if (req.headers.get("sec-fetch-site") === "cross-site") return json2({ error: "Forbidden" }, 403);
    const user = await canAccess();
    if (!user) return json2({ error: "Sign in required" }, 401);
    if (!env.DB) return json2({ error: "Database unavailable" }, 503);
    const id = new URL(req.url).searchParams.get("serviceId");
    if (!isServiceId(id) || !await serviceExists(id)) return json2({ error: "Service not found" }, 404);
    await env.DB.prepare("DELETE FROM worship_attendance WHERE service_id = ? AND user_id = ?").bind(id, user.userId).run();
    return json2(await readAttendance(id, user));
  } catch (e) {
    console.error(e);
    return json2({ error: "Save failed" }, 500);
  }
}

// app/api/audio/route.ts
var route_exports6 = {};
__export(route_exports6, {
  POST: () => POST,
  dynamic: () => dynamic6
});
var dynamic6 = "force-dynamic";
async function POST(req) {
  if (req.headers.get("sec-fetch-site") === "cross-site") return new Response("Forbidden", { status: 403 });
  if (!await canManage()) return Response.json({ error: "Forbidden" }, { status: 403 });
  if (!env.BUCKET) return Response.json({ error: "Storage unavailable" }, { status: 503 });
  const contentType = req.headers.get("content-type")?.split(";")[0] || "";
  if (!["audio/mpeg", "audio/mp3", "audio/wav", "audio/x-wav", "audio/mp4", "audio/aac", "audio/ogg", "audio/webm", "audio/flac", "audio/x-m4a", "audio/m4a"].includes(contentType)) return Response.json({ error: "Unsupported audio format" }, { status: 415 });
  const limit = 20 * 1024 * 1024;
  if (Number(req.headers.get("content-length") || 0) > limit) return Response.json({ error: "20 MB maximum" }, { status: 413 });
  const bytes = await req.arrayBuffer();
  if (bytes.byteLength === 0 || bytes.byteLength > limit) return Response.json({ error: "20 MB maximum" }, { status: 413 });
  const id = crypto.randomUUID();
  await env.BUCKET.put("audio/" + id, bytes, { httpMetadata: { contentType } });
  return Response.json({ id });
}

// app/api/audio/[id]/route.ts
async function GET6(req, { params }) {
  if (!await canAccess()) return new Response("Forbidden", { status: 403 });
  const { id } = await params;
  if (!/^[a-f0-9-]{36}$/.test(id) || !env.BUCKET) return new Response("Not found", { status: 404 });
  const object = await env.BUCKET.get("audio/" + id);
  if (!object) return new Response("Not found", { status: 404 });
  const headers = new Headers({ "Content-Type": object.httpMetadata?.contentType || "application/octet-stream", "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store", "Content-Length": String(object.size) });
  return new Response(new Uint8Array(object.body), { headers });
}

// server/index.ts
var assets = join2(dirname2(fileURLToPath2(import.meta.url)), "public");
var config = {
  email: process.env.TMR_OWNER_EMAIL || "",
  phone: process.env.TMR_OWNER_PHONE || "",
  name: process.env.TMR_OWNER_NAME || "Administrador general",
  password: process.env.TMR_OWNER_PASSWORD || ""
};
if (process.argv[2] === "setup-owner") {
  await setupOwner(config);
  console.log("Administrador general configurado.");
  db.close();
  process.exit(0);
}
if (process.argv[2] === "reset-password") {
  await resetPassword(process.env.TMR_RESET_PHONE || "", process.env.TMR_RESET_PASSWORD || "");
  console.log("Contrase\xF1a restablecida. Las sesiones anteriores se cerraron.");
  db.close();
  process.exit(0);
}
if (!ownerEmail() && config.password) await setupOwner(config);
if (!ownerEmail()) throw Error("Configura el administrador general con TMR_OWNER_EMAIL, TMR_OWNER_PHONE y TMR_OWNER_PASSWORD antes de iniciar.");
delete process.env.TMR_OWNER_PASSWORD;
var routes = {
  "/api/team": route_exports,
  "/api/registration": route_exports2,
  "/api/workspace": route_exports3,
  "/api/assignments": route_exports4,
  "/api/attendance": route_exports5,
  "/api/audio": route_exports6
};
var types = { "/": "text/html;charset=utf-8", "/client.js": "text/javascript;charset=utf-8", "/client.css": "text/css;charset=utf-8", "/tmr-logo.webp": "image/webp", "/favicon.svg": "image/svg+xml" };
var security = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow",
  "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"
};
function response2(body2, status = 200) {
  return Response.json(body2, { status, headers: { "Cache-Control": "no-store" } });
}
async function body(req, limit) {
  const chunks = [];
  let len = 0;
  for await (const part of req) {
    len += part.length;
    if (len > limit) throw Error("TOO_LARGE");
    chunks.push(Buffer.from(part));
  }
  return Buffer.concat(chunks);
}
async function handle(req) {
  const method = req.method || "GET";
  const origin = process.env.TMR_PUBLIC_ORIGIN || (process.env.NODE_ENV === "production" ? "https" : "http") + "://" + req.headers.host;
  const url = new URL(req.url || "/", origin);
  if (url.origin !== new URL(origin).origin) return response2({ error: "Invalid request" }, 400);
  if (url.pathname === "/health") return response2({ ok: true });
  const change = !(method === "GET" || method === "HEAD");
  if (change && (req.headers["sec-fetch-site"] === "cross-site" || req.headers.origin && req.headers.origin !== new URL(origin).origin)) return response2({ error: "Forbidden" }, 403);
  if (url.pathname.startsWith("/api/")) {
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
    const bytes = change ? await body(req, url.pathname === "/api/audio" ? 20 * 1024 * 1024 : url.pathname === "/api/workspace" ? 2e6 : 16e3) : void 0;
    const webReq = new Request(url, { method, headers, body: bytes?.length ? new Uint8Array(bytes) : void 0 });
    return await requestContext.run(webReq, async () => {
      if (url.pathname.startsWith("/api/auth/")) return auth(webReq, url.pathname, req.socket.remoteAddress || "unknown");
      const match = url.pathname.match(/^\/api\/audio\/([a-f0-9-]{36})$/);
      if (match && method === "GET") return GET6(webReq, { params: Promise.resolve({ id: match[1] }) });
      const fn = routes[url.pathname]?.[method];
      if (typeof fn !== "function") return response2({ error: "Not found" }, 404);
      return await fn(webReq);
    });
  }
  if (change || !types[url.pathname]) return new Response("Not found", { status: 404 });
  const file = join2(assets, url.pathname === "/" ? "index.html" : url.pathname.slice(1));
  if (!existsSync2(file)) return new Response("Not found", { status: 404 });
  return new Response(method === "HEAD" ? null : readFileSync2(file), { headers: { "Content-Type": types[url.pathname], "Cache-Control": url.pathname === "/" ? "no-store" : "public, max-age=3600" } });
}
async function send(req, res) {
  let result;
  try {
    result = await handle(req);
  } catch (e) {
    result = response2({ error: e instanceof Error && e.message === "TOO_LARGE" ? "Archivo o solicitud demasiado grande" : "Error interno" }, e instanceof Error && e.message === "TOO_LARGE" ? 413 : 500);
  }
  const headers = { ...security };
  result.headers.forEach((v, k) => {
    headers[k] = v;
  });
  res.writeHead(result.status, headers);
  res.end(Buffer.from(await result.arrayBuffer()));
}
var port = Number(process.env.PORT || 8080);
createServer((req, res) => {
  void send(req, res);
}).listen(port, process.env.HOST || "0.0.0.0", () => console.log("TMR Worship disponible en puerto " + port));
