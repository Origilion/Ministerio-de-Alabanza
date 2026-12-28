import {build} from "esbuild";
import {cp,mkdir,rm} from "node:fs/promises";
await rm("dist",{recursive:true,force:true});
await mkdir("dist/public",{recursive:true});
await cp("public","dist/public",{recursive:true});
await cp("drizzle","dist/drizzle",{recursive:true});
await build({entryPoints:["app/client.tsx"],outfile:"dist/public/client.js",bundle:true,platform:"browser",format:"esm",minify:true,alias:{"@":process.cwd()},define:{"process.env.NODE_ENV":'"production"'}});
await build({entryPoints:["server/index.ts"],outfile:"dist/server.mjs",bundle:true,platform:"node",format:"esm",target:"node24",alias:{"@":process.cwd(),"cloudflare:workers":process.cwd()+"/server/runtime.ts"}});
