package net.vaulttree.nativeapp

import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import org.bouncycastle.crypto.generators.Argon2BytesGenerator
import org.bouncycastle.crypto.params.Argon2Parameters
import org.json.JSONObject

internal object Crypto {
    private val rng = SecureRandom()
    fun random(size:Int)=ByteArray(size).also(rng::nextBytes)
    fun b64(bytes:ByteArray)=Base64.getEncoder().encodeToString(bytes)
    fun decode(text:String,min:Int,max:Int):ByteArray {
        require(text.length<=((max+2)/3)*4)
        return Base64.getDecoder().decode(text).also{require(it.size in min..max && b64(it)==text)}
    }
    fun freshKdf()=obj("algorithm" to "argon2id","salt" to b64(random(16)),"memory" to 65536,"iterations" to 3,"parallelism" to 1,"hashLength" to 32)
    fun derive(phrase:CharArray,kdf:JSONObject):ByteArray {
        val m=kdf.getInt("memory"); val t=kdf.getInt("iterations");val p=kdf.getInt("parallelism")
        require(kdf.getString("algorithm")=="argon2id"&&kdf.getInt("hashLength")==32&&m in 65536..262144&&t in 3..10&&p in 1..4)
        val salt=decode(kdf.getString("salt"),16,64)
        val buffer=Charsets.UTF_8.encode(java.nio.CharBuffer.wrap(phrase));val bytes=ByteArray(buffer.remaining()).also(buffer::get)
        val params=Argon2Parameters.Builder(Argon2Parameters.ARGON2_id).withVersion(Argon2Parameters.ARGON2_VERSION_13).withSalt(salt).withMemoryAsKB(m).withIterations(t).withParallelism(p).build()
        return try { ByteArray(32).also{Argon2BytesGenerator().apply{init(params)}.generateBytes(bytes,it)} }
        finally{bytes.fill(0);salt.fill(0);params.clear();if(buffer.hasArray())buffer.array().fill(0)}
    }
    private fun crypt(mode:Int,key:ByteArray,iv:ByteArray,aad:String?,data:ByteArray):ByteArray {
        require(key.size==32&&iv.size==12)
        return Cipher.getInstance("AES/GCM/NoPadding").apply{
            init(mode,SecretKeySpec(key,"AES"),GCMParameterSpec(128,iv));aad?.let{updateAAD(it.toByteArray(Charsets.UTF_8))}
        }.doFinal(data)
    }
    fun encrypt(key:ByteArray,plain:ByteArray,id:String):JSONObject {
        require(plain.size+16<=512*1024);val iv=random(12)
        return obj("ciphertext" to b64(crypt(Cipher.ENCRYPT_MODE,key,iv,"vault-tree:v1:row:$id",plain)),"iv" to b64(iv),"version" to 1)
    }
    fun decrypt(key:ByteArray,envelope:JSONObject,id:String):ByteArray {
        require(envelope.getInt("version")==1)
        return crypt(Cipher.DECRYPT_MODE,key,decode(envelope.getString("iv"),12,12),"vault-tree:v1:row:$id",decode(envelope.getString("ciphertext"),16,512*1024))
    }
    fun wrapper(phrase:CharArray,dek:ByteArray):JSONObject {
        val kdf=freshKdf();val kek=derive(phrase,kdf)
        return try {
            val iv=random(12);val verifier=encrypt(kek,"vault-tree-verifier-v1".toByteArray(),"vault-verifier")
            obj("kdf_params" to kdf,"wrapped_dek" to b64(crypt(Cipher.ENCRYPT_MODE,kek,iv,null,dek)),"dek_iv" to b64(iv),"verifier_ciphertext" to verifier.getString("ciphertext"),"verifier_iv" to verifier.getString("iv"))
        }finally{kek.fill(0)}
    }
    fun unwrap(phrase:CharArray,wrapper:JSONObject):ByteArray {
        val kek=derive(phrase,wrapper.getJSONObject("kdf_params"))
        return try{
            val verified=decrypt(kek,obj("ciphertext" to wrapper.getString("verifier_ciphertext"),"iv" to wrapper.getString("verifier_iv"),"version" to 1),"vault-verifier")
            try {require(MessageDigest.isEqual(verified,"vault-tree-verifier-v1".toByteArray()))}finally{verified.fill(0)}
            crypt(Cipher.DECRYPT_MODE,kek,decode(wrapper.getString("dek_iv"),12,12),null,decode(wrapper.getString("wrapped_dek"),48,48)).also{require(it.size==32)}
        }finally{kek.fill(0)}
    }
}
