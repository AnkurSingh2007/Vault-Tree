// Exercises the actual Rust TCP service and the existing Vault Tree browser crypto package.
// One isolated temporary database, synthetic accounts and local-only mail; no hosted services.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, mkdir, readFile, readdir, rm, chmod } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import {
  createKdfParams, deriveKek, generateDek, wrapDek, createVerifier, verifyPassphrase,
  unwrapDek, rewrapDek, encryptPage, decryptPage,
} from "../../packages/crypto/dist/index.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const temp = await mkdtemp(join(tmpdir(), "vault-native-smoke-"));
const mailDir = join(temp, "mail");
await chmod(temp, 0o700);
await mkdir(mailDir, { mode: 0o700 });
const server = createServer();
await new Promise((res) => server.listen(0, "127.0.0.1", res));
const port = server.address().port;
await new Promise((res) => server.close(res));
const origin = "http://127.0.0.1:" + port;
const binary = join(root, "target/debug/vault-tree-native");
const child = spawn(binary, [], {
  env: { ...process.env, VAULT_MAIL_MODE: "local", VAULT_DB: join(temp, "vault.sqlite"), VAULT_LOCAL_MAIL_DIR: mailDir, VAULT_BIND: "127.0.0.1:" + port },
  stdio: ["ignore", "ignore", "inherit"],
});
const password = "Synthetic QA account password " + randomUUID();
const master = "Synthetic QA master key " + randomUUID();
const newMaster = "Synthetic QA rotated key " + randomUUID();
const secret = "Synthetic local-only content " + randomUUID();
let tests = 0;
async function request(method, path, body, token, expected = 200) {
  const r = await fetch(origin + path, {
    method, headers: {
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...(token ? { authorization: "Bearer " + token } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  assert.equal(r.status,expected,method+" "+path+" returned unexpected status");
  assert.equal(r.headers.get("cache-control"),"no-store");
  tests += 1;
  if (r.status===204) return undefined;
  return r.json();
}
async function signup(email) {
  await request("POST", "/v1/auth/register", { email, password }, undefined, 202);
  const files = await readdir(mailDir);
  const messages = await Promise.all(files.map(async (file) => JSON.parse(await readFile(join(mailDir,file),"utf8"))));
  const verification = messages.find(message => message.purpose==="verify_email" && message.recipient===email);
  assert(verification && verification.token);
  await request("POST","/v1/auth/verify-email",{token:verification.token,new_password:password},undefined,204);
  return (await request("POST","/v1/auth/login",{email,password})).access_token;
}
async function buildWrapper(kek, params, wrapped) {
  const verifier = await createVerifier(kek);
  return { kdf_params: params, wrapped_dek: wrapped.ciphertext, dek_iv: wrapped.iv, verifier_ciphertext: verifier.ciphertext, verifier_iv: verifier.iv };
}
try {
  let healthy = false;
  for (let i=0;i<100;i++) {
    if (child.exitCode!==null) throw Error("Native API terminated before readiness");
    try { const r=await fetch(origin+"/health"); if(r.ok) {healthy=true;break;} } catch {}
    await new Promise(res=>setTimeout(res,100));
  }
  assert(healthy,"Rust API did not become ready");
  const a = await signup("native-a@example.invalid");
  const b = await signup("native-b@example.invalid");
  const params = createKdfParams();
  const kek = await deriveKek(master, params);
  const rawDek = await generateDek(true);
  const original = await buildWrapper(kek,params,await wrapDek(kek,rawDek));
  await request("POST","/v1/vault/meta",original,a,201);
  const rowId=randomUUID();
  const payload={title:"Synthetic native smoke",icon:null,cover_color:null,tags:[],sort_key:"a0",template_id:null,content:{type:"doc",content:[{type:"paragraph",content:[{type:"text",text:secret}]},{type:"paragraph"}]},blocks:[],schema_version:2};
  const encrypted=await encryptPage(rawDek,rowId,payload);
  const created=await request("POST","/v1/vault/nodes",{id:rowId,parent_id:null,...encrypted},a,201);
  assert(!JSON.stringify(created).includes(secret));
  await request("GET","/v1/vault/nodes/"+rowId,undefined,b,404);
  const newParams=createKdfParams();
  const newKek=await deriveKek(newMaster,newParams);
  const newWrapped=await rewrapDek(kek,{ciphertext:original.wrapped_dek,iv:original.dek_iv},newKek);
  const newWrapper=await buildWrapper(newKek,newParams,newWrapped);
  await request("POST","/v1/vault/meta/rotate",{expected_revision:1,new_active:newWrapper},a);
  const snapshot=await request("GET","/v1/vault/backup",undefined,a);
  assert.equal(snapshot.nodes[0].ciphertext,encrypted.ciphertext);
  assert(!JSON.stringify(snapshot).includes(master));
  assert(!JSON.stringify(snapshot).includes(newMaster));
  assert(!JSON.stringify(snapshot).includes(secret));
  const reload=await deriveKek(newMaster,snapshot.meta.active.kdf_params);
  assert(await verifyPassphrase(reload,{ciphertext:snapshot.meta.active.verifier_ciphertext,iv:snapshot.meta.active.verifier_iv}));
  const opened=await unwrapDek(reload,{ciphertext:snapshot.meta.active.wrapped_dek,iv:snapshot.meta.active.dek_iv});
  assert.deepEqual(await decryptPage(opened,rowId,snapshot.nodes[0]),payload);
  const nodes=snapshot.nodes.map(({id,parent_id,iv,ciphertext,version})=>({id,parent_id,iv,ciphertext,version}));
  await request("POST","/v1/vault/restore",{initialize:snapshot.meta.active,nodes},b,201);
  const backupRow=await request("GET","/v1/vault/nodes/"+rowId,undefined,b);
  assert.notEqual(backupRow.user_id,created.user_id);
  assert.deepEqual(await decryptPage(opened,rowId,backupRow),payload);
  const oldKek=await deriveKek(master,snapshot.meta.active.kdf_params);
  assert.equal(await verifyPassphrase(oldKek,{ciphertext:snapshot.meta.active.verifier_ciphertext,iv:snapshot.meta.active.verifier_iv}),false);
  await request("POST","/v1/vault/meta/rollback",{expected_revision:2},a);
  const old=await request("GET","/v1/vault/meta",undefined,a);
  const oldOpened=await unwrapDek(kek,{ciphertext:old.active.wrapped_dek,iv:old.active.dek_iv});
  assert.deepEqual(await decryptPage(oldOpened,rowId,created),payload);
  const db = await readFile(join(temp,"vault.sqlite"));
  const wal = await readFile(join(temp,"vault.sqlite-wal")).catch(()=>Buffer.alloc(0));
  const bytes=Buffer.concat([db,wal]);
  for (const plaintext of [secret,master,newMaster,password]) assert.equal(bytes.includes(plaintext),false);
  console.log("PASS live TCP native service: "+tests+" HTTP checks; real Vault Tree AES-GCM/Argon2id interoperability, rotation, rollback, encrypted backup and fresh-owner restoration, isolation and no synthetic plaintext in database/WAL");
} finally {
  if (child.exitCode===null) {
    const exited=new Promise(res=>child.once("exit",res));
    child.kill("SIGINT"); await exited;
  }
  await rm(temp,{force:true,recursive:true});
}
