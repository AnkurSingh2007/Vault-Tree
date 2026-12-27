package net.vaulttree.nativeapp

import java.io.ByteArrayOutputStream
import java.util.concurrent.TimeUnit
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.MediaType.Companion.toMediaType
import java.net.URI
import java.time.Instant
import org.json.JSONArray
import org.json.JSONObject

internal class ApiError(val status:Int):Exception(when(status){401->"Sign-in failed or session expired.";404->"Record unavailable.";409->"Conflict or reauthentication needed. Refresh first.";429->"Too many attempts.";else->"Request failed (HTTP $status)."})
internal interface Transport {fun call(method:String,path:String,body:JSONObject?=null,token:String?=null):JSONObject}
internal class HttpTransport(endpoint:String,debug:Boolean):Transport {
    private val root=URI(endpoint).also{
        require(it.host!=null&&it.rawUserInfo==null&&it.rawQuery==null&&it.rawFragment==null&&it.path.orEmpty() in listOf("","/"))
        require(it.scheme=="https"||(debug&&it.scheme=="http"&&it.host in listOf("10.0.2.2","127.0.0.1","localhost")))
    }
    private val client=OkHttpClient.Builder().followRedirects(false).followSslRedirects(false).retryOnConnectionFailure(false).cache(null).connectTimeout(10,TimeUnit.SECONDS).readTimeout(30,TimeUnit.SECONDS).callTimeout(45,TimeUnit.SECONDS).build()
    override fun call(method:String,path:String,body:JSONObject?,token:String?):JSONObject {
        require(path.startsWith("/v1/"))
        val bytes=body?.toString()?.toByteArray(Charsets.UTF_8)
        try{
            require((bytes?.size?:0)<=20*1024*1024)
            val requestBody=if(bytes!=null)bytes.toRequestBody("application/json".toMediaType()) else if(method in listOf("POST","PUT","PATCH"))ByteArray(0).toRequestBody(null)else null
            val request=Request.Builder().url(root.resolve(path).toString()).method(method,requestBody).header("Cache-Control","no-store").header("Accept","application/json").apply{token?.let{header("Authorization","Bearer $it")}}.build()
            client.newCall(request).execute().use { response->
                if(response.code !in 200..299)throw ApiError(response.code)
                if(response.code==204)return JSONObject()
                val raw=requireNotNull(response.body).byteStream().use{input->val out=ByteArrayOutputStream();val b=ByteArray(16384);try{while(true){val n=input.read(b);if(n<0)break;require(out.size()+n<=22*1024*1024);out.write(b,0,n)};out.toByteArray()}finally{b.fill(0)}}
                return try{JSONObject(raw.toString(Charsets.UTF_8))}finally{raw.fill(0)}
            }
        }finally{bytes?.fill(0)}
    }
}
internal class Session(val token:String,val owner:String,val email:String,val expires:Instant) {
    override fun toString()="Private account session"
    companion object{fun parse(j:JSONObject):Session{
        val u=j.getJSONObject("user");require(u.getBoolean("verified")&&j.getString("token_type")=="Bearer")
        return Session(j.getString("access_token").also{require(it.length==43)},uuid(u.getString("id")),u.getString("email"),Instant.parse(j.getString("expires_at")))
    }}
}
internal class Api(private val http:Transport) {
    fun call(method:String,path:String,body:JSONObject?=null,s:Session?=null)=http.call(method,"/v1/$path",body,s?.token)
    fun login(email:String,password:String)=Session.parse(call("POST","auth/login",obj("email" to email,"password" to password)))
    fun refresh(s:Session)=Session.parse(call("POST","auth/refresh",s=s)).also{require(it.owner==s.owner)}
    fun meta(s:Session):JSONObject?=try{call("GET","vault/meta",s=s).also{require(it.getString("user_id")==s.owner)}}catch(e:ApiError){if(e.status==404)null else throw e}
    fun reauth(s:Session,password:String){call("POST","auth/reauth",obj("password" to password),s)}
    fun list(s:Session):List<JSONObject>{
        val result=ArrayList<JSONObject>();val seen=HashSet<String>();var after:String?=null;var rounds=0
        do{require(++rounds<=5001);val j=call("GET","vault/nodes?limit=100"+(after?.let{"&after=$it"}?:""),s=s)
            val rows=j.getJSONArray("nodes").objects();rows.forEach{require(it.getString("user_id")==s.owner&&seen.add(uuid(it.getString("id"))));result.add(it)}
            require(result.size<=5000);val next=j.nullString("next_after")?.let(::uuid);if(next!=null)require(rows.isNotEmpty()&&rows.last().getString("id")==next&&next!=after);after=next
        }while(after!=null)
        validateTree(result);return result
    }
}
internal fun decryptPage(node:JSONObject,key:ByteArray):Page {
    val plain=Crypto.decrypt(key,node,uuid(node.getString("id")))
    return try{Page(node,validate(JSONObject(plain.toString(Charsets.UTF_8))))}finally{plain.fill(0)}
}
internal fun encryptPage(doc:JSONObject,key:ByteArray,id:String):JSONObject{
    val plain=validate(doc).toString().toByteArray(Charsets.UTF_8)
    return try{Crypto.encrypt(key,plain,id)}finally{plain.fill(0)}
}
internal class Repository(val api:Api){
    fun pages(s:Session,key:ByteArray)=api.list(s).map{decryptPage(it,key)}
    fun unlock(s:Session,meta:JSONObject,phrase:CharArray,recovery:Boolean):Pair<ByteArray,List<Page>>{
        require(meta.getString("user_id")==s.owner);val key=Crypto.unwrap(phrase,meta.getJSONObject(if(recovery)"recovery" else "active"))
        return try{key to pages(s,key)}catch(e:Exception){key.fill(0);throw e}
    }
    fun create(s:Session,key:ByteArray,title:String,kind:String,parent:String?):Page{
        val id=id();val doc=starter(title,kind);val node=api.call("POST","vault/nodes",encryptPage(doc,key,id).put("id",id).put("parent_id",parent?:JSONObject.NULL),s)
        require(node.getString("id")==id&&node.getString("user_id")==s.owner);return decryptPage(node,key)
    }
    fun save(s:Session,key:ByteArray,page:Page,doc:JSONObject):Page{
        val node=api.call("PUT","vault/nodes/${page.id}",encryptPage(doc,key,page.id).put("expected_revision",page.revision),s)
        require(node.getString("id")==page.id&&node.getString("user_id")==s.owner);return decryptPage(node,key)
    }
    fun verifyCurrent(key:ByteArray,meta:JSONObject,phrase:String){
        fun check(wrapper:JSONObject,value:String){val chars=value.toCharArray();try{val verified=Crypto.unwrap(chars,wrapper);try{require(java.security.MessageDigest.isEqual(verified,key))}finally{verified.fill(0)}}finally{chars.fill('\u0000')}}
        try{check(meta.getJSONObject("active"),phrase)}catch(e:Exception){val recover=meta.optJSONObject("recovery")?:throw e;check(recover,phrase.filterNot{it=='-'||it.isWhitespace()}.uppercase())}
    }
}
internal class Backup(private val active:JSONObject,private val recovery:JSONObject?,private val rows:List<JSONObject>){
    val size get()=rows.size
    val hasRecovery get()=recovery!=null
    fun prepare(credential:String,usingRecovery:Boolean,destinationKey:ByteArray?,revision:Long?):JSONObject{
        val chars=(if(usingRecovery)credential.filterNot{it=='-'||it.isWhitespace()}.uppercase() else credential).toCharArray()
        val source=try{Crypto.unwrap(chars,if(usingRecovery)requireNotNull(recovery) else active)}finally{chars.fill('\u0000')}
        try{
            val map=rows.associate{val old=it.getString("id");old to if(destinationKey==null)old else id()}
            val out=rows.map{row->val old=row.getString("id");val new=map.getValue(old);val doc=decryptPage(row,source).doc
                val envelope=if(destinationKey==null)obj("ciphertext" to row.getString("ciphertext"),"iv" to row.getString("iv"),"version" to row.getInt("version"))else encryptPage(remapLinks(doc,map),destinationKey,new)
                envelope.put("id",new).put("parent_id",row.nullString("parent_id")?.let(map::getValue)?:JSONObject.NULL)
            }
            return if(destinationKey==null)obj("initialize" to active,"recovery" to recovery,"nodes" to JSONArray(out))else obj("expected_key_revision" to requireNotNull(revision),"nodes" to JSONArray(out))
        }finally{source.fill(0)}
    }
    override fun toString()="Encrypted backup"
    companion object{
        fun parse(bytes:ByteArray):Backup{
            require(bytes.size<=20*1024*1024);val j=JSONObject(bytes.toString(Charsets.UTF_8))
            val meta=when(j.getString("format")){
                "vault-tree-native-encrypted-backup-v1"->j.getJSONObject("meta")
                "vault-tree-encrypted-backup-v1"->{val flat=j.getJSONObject("vault_meta")
                    fun wrap(p:String):JSONObject?=if(flat.isNull(p+"wrapped_dek"))null else obj("kdf_params" to flat.getJSONObject(p+"kdf_params"),"wrapped_dek" to flat.getString(p+"wrapped_dek"),"dek_iv" to flat.getString(p+"dek_iv"),"verifier_ciphertext" to flat.getString(p+"verifier_ciphertext"),"verifier_iv" to flat.getString(p+"verifier_iv"))
                    obj("user_id" to flat.getString("user_id"),"active" to requireNotNull(wrap("")),"recovery" to wrap("recovery_"))
                }
                else->error("Unsupported backup")
            }
            val owner=uuid(meta.getString("user_id"));val rows=j.getJSONArray("nodes").objects()
            rows.forEach{require(it.getString("user_id")==owner)}
            validateTree(rows);return Backup(meta.getJSONObject("active"),meta.optJSONObject("recovery"),rows)
        }
    }
}
