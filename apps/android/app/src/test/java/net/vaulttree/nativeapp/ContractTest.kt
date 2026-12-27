package net.vaulttree.nativeapp

import org.junit.Test
import org.junit.Assert.*
import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant
import javax.crypto.AEADBadTagException

class ContractTest {
    private val phrase="Synthetic QA master passphrase 2026"
    @Test fun roundTripWrongCredentialTamperAndRowAad(){
        val dek=Crypto.random(32);val wrap=Crypto.wrapper(phrase.toCharArray(),dek)
        val reopened=Crypto.unwrap(phrase.toCharArray(),wrap);assertArrayEquals(dek,reopened)
        assertThrows(AEADBadTagException::class.java){Crypto.unwrap("synthetic wrong key".toCharArray(),wrap)}
        val rid=id();val doc=starter("Synthetic page","API credential")
        val encrypted=encryptPage(doc,dek,rid);assertFalse(encrypted.toString().contains("Synthetic page"))
        assertEquals(doc.toString(),JSONObject(Crypto.decrypt(reopened,encrypted,rid).toString(Charsets.UTF_8)).toString())
        assertThrows(AEADBadTagException::class.java){Crypto.decrypt(reopened,encrypted,id())}
        val raw=Crypto.decode(encrypted.getString("ciphertext"),16,512*1024);raw[0]=(raw[0].toInt() xor 1).toByte()
        assertThrows(AEADBadTagException::class.java){Crypto.decrypt(reopened,encrypted.copy().put("ciphertext",Crypto.b64(raw)),rid)}
        dek.fill(0);reopened.fill(0)
    }
    @Test fun existingWebCryptoArgon2idGoldenVector(){
        // Public deterministic fixture generated using web hash-wasm 4.12.0 and Node Web Crypto.
        val kdf=obj("algorithm" to "argon2id","salt" to "AAECAwQFBgcICQoLDA0ODw==","memory" to 65536,"iterations" to 3,"parallelism" to 1,"hashLength" to 32)
        val key=Crypto.derive("Synthetic cross-language test passphrase 2026".toCharArray(),kdf)
        assertEquals("0a4f246864fb49800d8bd258f39faf9db7244b6fa743dc861afc450217819470",key.joinToString(""){"%02x".format(it.toInt() and 255)})
        val envelope=obj("version" to 1,"iv" to "ERITFBUWFxgZGhsc","ciphertext" to "nDwu3/U5kiRrrGKh+sivIAPLBYhv+7kL63cFqMW1IO+PkYdgwFYSdBvnZ0Ck38rys4UwE0c=")
        assertEquals("synthetic web crypto interoperability",Crypto.decrypt(key,envelope,"00000000-0000-4000-8000-000000000001").toString(Charsets.UTF_8))
        key.fill(0)
    }
    @Test fun rejectInvalidKdfBeforeExpense(){
        val kdf=Crypto.freshKdf().put("memory",1024)
        assertThrows(IllegalArgumentException::class.java){Crypto.derive(phrase.toCharArray(),kdf)}
        kdf.put("memory",Int.MAX_VALUE)
        assertThrows(IllegalArgumentException::class.java){Crypto.derive(phrase.toCharArray(),kdf)}
    }
    @Test fun searchMasksSecretsAndRichDataPreserved(){
        val doc=addBlock(starter("Record","Blank page"),field("Token","SYNTHETIC_VALUE",true))
        assertFalse(safeText(doc.getJSONObject("content")).contains("SYNTHETIC_VALUE"))
        val rich=obj("type" to "paragraph","content" to JSONArray().put(obj("type" to "text","text" to "PRIVATE_MARKED","marks" to JSONArray().put(obj("type" to "secret")))))
        assertFalse(simple(rich));assertFalse(safeText(rich).contains("PRIVATE_MARKED"))
        val full=addBlock(doc,rich);val updated=full.copy().put("title","Edited")
        assertEquals(rich.toString(),blocks(updated).getJSONObject(blocks(updated).length()-1).toString())
    }
    @Test fun rejectCyclicOrOrphanTree(){
        val a=id();val b=id()
        assertThrows(IllegalArgumentException::class.java){validateTree(listOf(obj("id" to a,"parent_id" to b)))}
        assertThrows(IllegalArgumentException::class.java){validateTree(listOf(obj("id" to a,"parent_id" to b),obj("id" to b,"parent_id" to a)))}
        validateTree(listOf(obj("id" to a,"parent_id" to null),obj("id" to b,"parent_id" to a)))
    }
    @Test fun mockApiVerifiedAccountAndEncryptedCrudIsolation(){
        val mock=FixtureTransport();val api=Api(mock);val repo=Repository(api)
        api.call("POST","auth/register",obj("email" to "fixture@example.invalid","password" to "Synthetic initial password"))
        assertThrows(ApiError::class.java){api.login("fixture@example.invalid","Synthetic initial password")}
        api.call("POST","auth/verify-email",obj("token" to "fixture-code","new_password" to "Synthetic verified password"))
        val s=api.login("fixture@example.invalid","Synthetic verified password")
        val key=Crypto.random(32);val wrapper=Crypto.wrapper(phrase.toCharArray(),key)
        val meta=api.call("POST","vault/meta",wrapper,s)
        val first=repo.create(s,key,"Local fixture","Developer project",null)
        val saved=repo.save(s,key,first,first.doc.copy().put("title","Updated fixture"))
        assertEquals("Updated fixture",saved.title);assertEquals(2L,saved.revision)
        val(childKey,pages)=repo.unlock(s,meta,phrase.toCharArray(),false)
        assertEquals(1,pages.size);assertArrayEquals(key,childKey)
        assertFalse(mock.rows.toString().contains("Updated fixture"))
        mock.alien=true
        assertThrows(IllegalArgumentException::class.java){api.list(s)}
        key.fill(0);childKey.fill(0)
    }
    @Test fun backupVerifiesAndRemapsPageLinks(){
        val source=Crypto.random(32);val dest=Crypto.random(32);val wrapper=Crypto.wrapper(phrase.toCharArray(),source)
        val owner=id();val a=id();val b=id()
        val docA=addBlock(starter("Root","Blank page"),obj("type" to "pageLink","attrs" to obj("pageId" to b)))
        fun row(rid:String,parent:String?,doc:JSONObject)=encryptPage(doc,source,rid).put("id",rid).put("parent_id",parent?:JSONObject.NULL).put("user_id",owner).put("revision",1)
        val backup=Backup.parse(obj("format" to "vault-tree-native-encrypted-backup-v1","meta" to obj("user_id" to owner,"active" to wrapper,"recovery" to null),"nodes" to JSONArray(listOf(row(a,null,docA),row(b,a,starter("Child","Blank page"))))).toString().toByteArray())
        val initial=backup.prepare(phrase,false,null,null);assertEquals(a,initial.getJSONArray("nodes").getJSONObject(0).getString("id"))
        val result=backup.prepare(phrase,false,dest,3);val rows=result.getJSONArray("nodes").objects();val root=rows[0];val child=rows[1]
        assertNotEquals(a,root.getString("id"));assertEquals(root.getString("id"),child.getString("parent_id"))
        val doc=JSONObject(Crypto.decrypt(dest,root,root.getString("id")).toString(Charsets.UTF_8))
        assertEquals(child.getString("id"),blocks(doc).getJSONObject(1).getJSONObject("attrs").getString("pageId"))
        source.fill(0);dest.fill(0)
    }
    @Test fun actualHttpTransportPatchAndRedirectBoundary(){
        // A portable JVM loopback server rather than the optional jdk.httpserver module,
        // since Android's JVM unit-test boot classpath does not expose JDK-specific modules.
        val server=java.net.ServerSocket(0,8,java.net.InetAddress.getByName("127.0.0.1"))
        server.soTimeout=5000
        val requests=java.util.concurrent.CopyOnWriteArrayList<String>()
        val failure=java.util.concurrent.atomic.AtomicReference<Throwable?>()
        val thread=Thread{
            try{
                repeat(2){
                    server.accept().use{socket->
                        socket.soTimeout=5000
                        val input=socket.getInputStream().buffered()
                        fun line():String{
                            val out=java.io.ByteArrayOutputStream()
                            while(true){val next=input.read();require(next>=0&&out.size()<8192);if(next==10)break;if(next!=13)out.write(next)}
                            return out.toString("UTF-8")
                        }
                        val first=line();requests.add(first)
                        val headers=mutableMapOf<String,String>()
                        while(true){val header=line();if(header.isEmpty())break;headers[header.substringBefore(":").lowercase()]=header.substringAfter(":").trim()}
                        val length=headers["content-length"]?.toInt()?:0;require(length in 0..10000)
                        val bytes=ByteArray(length);var offset=0
                        while(offset<length){val count=input.read(bytes,offset,length-offset);require(count>0);offset+=count}
                        val out=socket.getOutputStream()
                        if(first.startsWith("PATCH /v1/patch ")){
                            val valid=headers["authorization"]=="Bearer synthetic-local"&&JSONObject(bytes.toString(Charsets.UTF_8)).getInt("expected_revision")==5
                            val response=obj("verified" to valid).toString().toByteArray()
                            out.write("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: ${response.size}\r\nConnection: close\r\n\r\n".toByteArray())
                            out.write(response)
                        }else{
                            require(first.startsWith("GET /v1/redirect "))
                            out.write("HTTP/1.1 302 Found\r\nLocation: /v1/forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".toByteArray())
                        }
                        out.flush()
                    }
                }
            }catch(e:Throwable){failure.set(e)}
        }.apply{isDaemon=true;start()}
        try{
            val transport=HttpTransport("http://127.0.0.1:${server.localPort}",true)
            assertTrue(transport.call("PATCH","/v1/patch",obj("expected_revision" to 5),"synthetic-local").getBoolean("verified"))
            assertEquals(302,assertThrows(ApiError::class.java){transport.call("GET","/v1/redirect",token="synthetic-local")}.status)
            thread.join(6000)
            assertFalse(thread.isAlive);assertNull(failure.get());assertEquals(2,requests.size)
            assertThrows(IllegalArgumentException::class.java){HttpTransport("http://example.invalid",true)}
            assertThrows(IllegalArgumentException::class.java){HttpTransport("http://127.0.0.1:1",false)}
        }finally{server.close();thread.join(1000)}
    }
    private class FixtureTransport:Transport{
        private val owner=id();private var verified=false;var alien=false;private var meta:JSONObject?=null
        val rows=mutableListOf<JSONObject>()
        override fun call(method:String,path:String,body:JSONObject?,token:String?):JSONObject{
            if(path=="/v1/auth/register")return JSONObject()
            if(path=="/v1/auth/verify-email"){verified=true;return JSONObject()}
            if(path=="/v1/auth/login"){if(!verified)throw ApiError(401);return obj("token_type" to "Bearer","access_token" to "A".repeat(43),"expires_at" to Instant.now().plusSeconds(3600).toString(),"user" to obj("id" to owner,"email" to "fixture@example.invalid","verified" to true))}
            require(token=="A".repeat(43))
            if(path=="/v1/vault/meta"&&method=="POST"){meta=obj("user_id" to owner,"key_revision" to 1,"active" to body,"recovery" to null,"previous" to null);return requireNotNull(meta)}
            if(path.startsWith("/v1/vault/nodes?"))return obj("nodes" to JSONArray(rows.map{if(alien)it.copy().put("user_id",id())else it}),"next_after" to null)
            if(path=="/v1/vault/nodes"&&method=="POST"){val n=requireNotNull(body).copy().put("user_id",owner).put("revision",1);rows.add(n);return n}
            if(path.startsWith("/v1/vault/nodes/")&&method=="PUT"){
                val old=rows.single{it.getString("id")==path.substringAfterLast("/")};val next=requireNotNull(body)
                require(old.getLong("revision")==next.getLong("expected_revision"))
                val n=old.copy().put("ciphertext",next.getString("ciphertext")).put("iv",next.getString("iv")).put("revision",old.getLong("revision")+1)
                rows.remove(old);rows.add(n);return n
            }
            throw ApiError(404)
        }
    }
}
