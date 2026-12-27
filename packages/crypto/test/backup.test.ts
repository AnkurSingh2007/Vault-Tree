import { beforeAll, describe, expect, it } from "vitest";
import { createKdfParams, createVerifier, deriveKek, generateDek, wrapDek, encryptPage, decryptPage, prepareBackupRestore, validateBackup, type PagePayload } from "../src/index.js";

const owner="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", destination="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const parent="cccccccc-cccc-4ccc-8ccc-cccccccccccc", child="dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const testSecret="Fictional source backup passphrase meadow 297";
const recoveryCode="AABB-CCDD-EEFF-0011-2233-4455-6677-8899";
const payload:PagePayload={title:"Synthetic backup",icon:null,cover_color:null,tags:[],sort_key:"a0",template_id:null,content:{type:"doc",content:[{type:"paragraph",content:[{type:"text",text:"fictional confidential data"}]},{type:"paragraph"}]},blocks:[],schema_version:2};
let backup:Record<string,any>, destKey:CryptoKey;
beforeAll(async()=>{
  const kdf=createKdfParams(), recoveryKdf=createKdfParams(), key=await generateDek(true);
  const kek=await deriveKek(testSecret,kdf), rec=await deriveKek(recoveryCode.replace(/-/g,""),recoveryKdf);
  const wrapped=await wrapDek(kek,key), verifier=await createVerifier(kek), recWrapped=await wrapDek(rec,key), recVerifier=await createVerifier(rec);
  backup={format:"vault-tree-encrypted-backup-v1",created_at:"2026-12-27T00:00:00.000Z",vault_meta:{user_id:owner,kdf_params:kdf,wrapped_dek:wrapped.ciphertext,dek_iv:wrapped.iv,verifier_ciphertext:verifier.ciphertext,verifier_iv:verifier.iv,recovery_kdf_params:recoveryKdf,recovery_wrapped_dek:recWrapped.ciphertext,recovery_dek_iv:recWrapped.iv,recovery_verifier_ciphertext:recVerifier.ciphertext,recovery_verifier_iv:recVerifier.iv}, nodes:[
    {id:child,user_id:owner,parent_id:parent,...await encryptPage(key,child,{...payload,title:"Child",content:{type:"doc",content:[{type:"pageLink",attrs:{pageId:parent}},{type:"paragraph"}]}})},
    {id:parent,user_id:owner,parent_id:null,...await encryptPage(key,parent,payload)}
  ]};
  destKey=await generateDek();
},10000);

describe("Encrypted backup recovery",()=>{
  it("decrypts every row and prepares encrypted independent copies preserving hierarchy and internal links", async()=>{
    const result=await prepareBackupRestore(backup,testSecret,"passphrase",destKey,destination);
    expect(result.count).toBe(2);expect(result.rows).toHaveLength(3);
    expect(JSON.stringify(result)).not.toContain("fictional confidential data");
    expect(result.rows.every(row=>row.user_id===destination && row.id!==parent && row.id!==child)).toBe(true);
    const root=result.rows[0], childRow=result.rows[1], parentRow=result.rows[2];
    expect(root.parent_id).toBeNull();expect(parentRow.parent_id).toBe(root.id);expect(childRow.parent_id).toBe(parentRow.id);
    expect(await decryptPage(destKey,parentRow.id,parentRow)).toEqual(payload);
    const decoded=await decryptPage(destKey,childRow.id,childRow);
    expect(decoded.content.content[0].attrs?.pageId).toBe(parentRow.id);
    expect(backup.nodes[0].parent_id).toBe(parent);
  },10000);
  it("accepts the backup-time recovery code", async()=>{
    const result=await prepareBackupRestore(backup,recoveryCode,"recovery",destKey,destination);
    expect(result.count).toBe(2);
  });
  it("rejects wrong source credentials", async()=>{
    await expect(prepareBackupRestore(backup,"wrong","passphrase",destKey,destination)).rejects.toThrow("incorrect");
  });
  it("rejects a corrupt page instead of producing a partial restore", async()=>{
    const changed=structuredClone(backup); changed.nodes[1].ciphertext=changed.nodes[1].ciphertext.slice(0,-4)+"AAAA";
    await expect(prepareBackupRestore(changed,testSecret,"passphrase",destKey,destination)).rejects.toThrow("authentication");
  });
  it("rejects mixed owners, duplicate IDs, missing parents, and cycles before key work",()=>{
    for(const transform of [(b:any)=>b.nodes[0].user_id=destination,(b:any)=>b.nodes.push(b.nodes[0]),(b:any)=>b.nodes[0].parent_id=destination,(b:any)=>b.nodes[1].parent_id=child]){
      const changed=structuredClone(backup);transform(changed);expect(()=>validateBackup(changed)).toThrow();
    }
  });
  it("cancels recovery if the destination locks",async()=>{
    await expect(prepareBackupRestore(backup,testSecret,"passphrase",destKey,destination,()=>false)).rejects.toThrow("cancelled");
  });
});
