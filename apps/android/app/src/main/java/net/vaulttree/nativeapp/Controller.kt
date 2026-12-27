package net.vaulttree.nativeapp

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import java.time.Instant
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject

internal enum class Stage { ACCOUNT, SETUP, LOCKED, OPEN }
internal data class Ui(val stage:Stage=Stage.ACCOUNT,val email:String="",val busy:Boolean=false,val message:String="",val pages:List<Page> = emptyList(),val picked:String?=null,val generation:Long=0,val recovery:Boolean=false,val previous:Boolean=false,val backup:Int?=null,val export:Long=0,val freshBackup:Boolean=false){
    override fun toString()="Private UI state"
}
internal class Controller(app:Application):AndroidViewModel(app){
    private val repo=Repository(Api(HttpTransport(BuildConfig.API_URL,BuildConfig.DEBUG)))
    private val state=MutableStateFlow(Ui());val ui=state.asStateFlow()
    private var session:Session?=null;private var meta:JSONObject?=null;private var key:ByteArray?=null
    private var backup:Backup?=null;private var output:ByteArray?=null
    @Volatile private var epoch=0L;private var sequence=0L
    private fun show(f:(Ui)->Ui){state.value=f(state.value)}
    private fun error(e:Exception)=when(e){is ApiError->e.message?:"Request failed";is javax.crypto.AEADBadTagException->"Incorrect credential or damaged encrypted data.";is java.io.IOException->"Cannot reach configured native API.";else->"Unable to verify operation. Check input and refresh before retrying."}
    private fun <T> task(work:()->T,done:(T)->Unit,dispose:(T)->Unit={}){
        if(state.value.busy)return
        val start=epoch;show{it.copy(busy=true,message="")}
        viewModelScope.launch{
            var result:T?=null;var used=false
            try{withContext(Dispatchers.IO){result=work()};if(start==epoch){@Suppress("UNCHECKED_CAST") done(result as T);used=true}}
            catch(e:CancellationException){throw e}
            catch(e:Exception){if(start==epoch){if(e is ApiError&&e.status==401&&session!=null)signOutLocal("Account session expired. Sign in again.")else show{it.copy(message=error(e))}}}
            finally{if(!used)result?.let(dispose);if(start==epoch)show{it.copy(busy=false)}}
        }
    }
    private fun <T> authenticated(work:(Session)->T,done:(T)->Unit,dispose:(T)->Unit={},cleanup:()->Unit={}){
        val captured=session?:run{cleanup();return};if(state.value.busy){cleanup();return}
        task({try{val fresh=if(captured.expires.isBefore(Instant.now().plusSeconds(60)))repo.api.refresh(captured)else captured;fresh to work(fresh)}finally{cleanup()}},
            {session=it.first;done(it.second)},{dispose(it.second)})
    }
    private fun <T> unlocked(work:(Session,ByteArray)->T,done:(T)->Unit){
        val snapshot=key?.copyOf()?:return
        authenticated({work(it,snapshot)},done,cleanup={snapshot.fill(0)})
    }
    fun account(mode:String,email:String,password:String,code:String){
        task({when(mode){
            "Register"->repo.api.call("POST","auth/register",obj("email" to email,"password" to password))
            "Resend verification"->repo.api.call("POST","auth/resend-verification",obj("email" to email))
            "Verify"->repo.api.call("POST","auth/verify-email",obj("token" to code,"new_password" to password))
            "Request reset"->repo.api.call("POST","auth/password/reset/request",obj("email" to email))
            "Reset"->repo.api.call("POST","auth/password/reset/confirm",obj("token" to code,"new_password" to password))
            else->error("Invalid mode")
        }},{show{it.copy(message=if(mode in listOf("Verify","Reset"))"Account credential updated. Sign in." else "If eligible, a message was sent.")}})
    }
    fun login(email:String,password:String){
        task({val s=repo.api.login(email,password);s to repo.api.meta(s)},{(s,m)->session=s;meta=m;show{Ui(stage=if(m==null)Stage.SETUP else Stage.LOCKED,email=s.email,generation=epoch,recovery=m?.optJSONObject("recovery")!=null,previous=m?.optJSONObject("previous")!=null)}})
    }
    fun refreshMeta(){authenticated({repo.api.meta(it)},{m->meta=m;show{it.copy(stage=if(m==null)Stage.SETUP else Stage.LOCKED,recovery=m?.optJSONObject("recovery")!=null,previous=m?.optJSONObject("previous")!=null)}})}
    private class Open(val key:ByteArray,val meta:JSONObject,val pages:List<Page>)
    private fun open(result:Open){key?.fill(0);key=result.key;meta=result.meta;show{it.copy(stage=Stage.OPEN,pages=result.pages,picked=null,recovery=result.meta.optJSONObject("recovery")!=null,previous=result.meta.optJSONObject("previous")!=null,message="")}}
    fun unlock(value:String,recovery:Boolean){
        authenticated({s->val m=repo.api.meta(s)?:error("Missing vault");val chars=(if(recovery)value.filterNot{it=='-'||it.isWhitespace()}.uppercase()else value).toCharArray()
            try{val(k,rows)=repo.unlock(s,m,chars,recovery);Open(k,m,rows)}finally{chars.fill('\u0000')}},::open,{it.key.fill(0)})
    }
    fun initialize(master:String,confirm:String,accountPassword:String){
        if(master!=confirm||master.length<16){show{it.copy(message="Use matching vault passphrases of at least 16 characters.")};return}
        authenticated({s->repo.api.reauth(s,accountPassword);val k=Crypto.random(32);val chars=master.toCharArray()
            try{val wrapper=Crypto.wrapper(chars,k);val check=Crypto.unwrap(chars,wrapper);try{require(k.contentEquals(check))}finally{check.fill(0)}
                val m=repo.api.call("POST","vault/meta",wrapper,s);require(m.getString("user_id")==s.owner);Open(k,m,repo.pages(s,k))
            }catch(e:Exception){k.fill(0);throw e}finally{chars.fill('\u0000')}},::open,{it.key.fill(0)})
    }
    fun lock(){if(state.value.stage==Stage.ACCOUNT){epoch++;show{it.copy(busy=false,generation=epoch,message="")};return};epoch++;key?.fill(0);key=null;show{it.copy(stage=if(meta==null)Stage.SETUP else Stage.LOCKED,pages=emptyList(),picked=null,busy=false,generation=epoch,message="Vault locked. Unsaved edits discarded.")}}
    private fun signOutLocal(message:String){epoch++;key?.fill(0);key=null;meta=null;session=null;backup=null;output?.fill(0);output=null;show{Ui(generation=epoch,message=message)}}
    fun logout(){val s=session;signOutLocal("Signed out locally.");if(s!=null)viewModelScope.launch(Dispatchers.IO){runCatching{repo.api.call("POST","auth/logout",s=s)}}}
    fun choose(page:String?){if(page==null||state.value.pages.any{it.id==page})show{it.copy(picked=page,message="")}}
    private fun replace(p:Page){show{it.copy(pages=it.pages.filterNot{old->old.id==p.id}+p,picked=p.id,freshBackup=false,message="Encrypted and saved.")}}
    private fun selected()=state.value.pages.firstOrNull{it.id==state.value.picked}
    fun create(title:String,kind:String,parent:String?)=unlocked({s,k->repo.create(s,k,title,kind,parent)},::replace)
    fun save(doc:JSONObject){val p=selected()?:return;val snapshot=doc.copy();unlocked({s,k->repo.save(s,k,p,snapshot)},::replace)}
    fun reload(){unlocked({s,k->(repo.api.meta(s)?:error("No meta")) to repo.pages(s,k)},{(m,rows)->meta=m;show{it.copy(pages=rows,picked=it.picked?.takeIf{id->rows.any{p->p.id==id}},recovery=m.optJSONObject("recovery")!=null,previous=m.optJSONObject("previous")!=null,freshBackup=false,message="Vault refreshed.")}})}
    fun move(parent:String?){val p=selected()?:return;authenticated({s->val node=repo.api.call("PATCH","vault/nodes/${p.id}/parent",obj("expected_revision" to p.revision,"parent_id" to parent),s);require(node.getString("user_id")==s.owner&&node.getString("id")==p.id);Page(node,p.doc)},::replace)}
    fun remove(password:String){val p=selected()?:return;val count=descendants(state.value.pages,p.id).size
        unlocked({s,k->if(count>0)repo.api.reauth(s,password);repo.api.call("DELETE","vault/nodes/${p.id}?expected_revision=${p.revision}&expected_descendants=$count",s=s);repo.pages(s,k)},{rows->show{it.copy(pages=rows,picked=null,freshBackup=false,message="Page deleted.")}})}
    fun prepareExport(password:String){authenticated({s->repo.api.reauth(s,password);repo.api.call("GET","vault/backup",s=s).toString().toByteArray()},{bytes->output?.fill(0);output=bytes;sequence++;show{it.copy(export=sequence,freshBackup=false)}},{it.fill(0)})}
    fun launchExport():Boolean{val ready=output!=null&&state.value.export!=0L;show{it.copy(export=0)};return ready}
    fun exportBytes()=output.also{output=null}
    fun finishExport(ok:Boolean){show{it.copy(freshBackup=ok,message=if(ok)"Encrypted backup saved." else "Backup not saved.")}}
    fun loadBackup(bytes:ByteArray){if(session==null||state.value.busy){bytes.fill(0);return};task({try{Backup.parse(bytes)}finally{bytes.fill(0)}},{b->backup=b;show{it.copy(backup=b.size,message="Encrypted backup ready for verification.")}})}
    fun restore(sourceCredential:String,recovery:Boolean,password:String){
        val b=backup?:return;val m=meta;val dest=key?.copyOf()
        if(m!=null&&dest==null){show{it.copy(message="Unlock destination first.")};return}
        authenticated({s->val body=b.prepare(sourceCredential,recovery,dest,m?.getLong("key_revision"));repo.api.reauth(s,password);repo.api.call("POST","vault/restore",body,s)
            val next=repo.api.meta(s)?:error("Missing metadata");next to dest?.let{repo.pages(s,it)}},
            {(next,rows)->meta=next;backup=null;show{if(rows==null)it.copy(stage=Stage.LOCKED,backup=null,recovery=next.optJSONObject("recovery")!=null,message="Backup restored. Unlock with source credential.")else it.copy(pages=rows,picked=null,backup=null,freshBackup=false,message="New encrypted copies restored.")}},cleanup={dest?.fill(0)})
    }
    fun keyAction(action:String,current:String,next:String,password:String){
        val m=meta?:return
        if(!state.value.freshBackup){show{it.copy(message="Save a fresh encrypted backup first.")};return}
        unlocked({s,k->repo.verifyCurrent(k,m,current);repo.api.reauth(s,password)
            val rev=m.getLong("key_revision")
            when(action){
                "Rotate master"->{require(next.length>=16);val chars=next.toCharArray();try{val w=Crypto.wrapper(chars,k);val verify=Crypto.unwrap(chars,w);try{require(k.contentEquals(verify))}finally{verify.fill(0)};repo.api.call("POST","vault/meta/rotate",obj("expected_revision" to rev,"new_active" to w),s)}finally{chars.fill('\u0000')}}
                "Set recovery"->{val normalized=next.filterNot{it=='-'||it.isWhitespace()}.uppercase();require(normalized.length>=16);val chars=normalized.toCharArray();try{val w=Crypto.wrapper(chars,k);val verify=Crypto.unwrap(chars,w);try{require(k.contentEquals(verify))}finally{verify.fill(0)};repo.api.call("PUT","vault/meta/recovery",obj("expected_revision" to rev,"recovery" to w),s)}finally{chars.fill('\u0000')}}
                "Remove recovery"->repo.api.call("PUT","vault/meta/recovery",obj("expected_revision" to rev,"recovery" to null),s)
                "Rollback"->{val chars=next.toCharArray();val old=try{Crypto.unwrap(chars,m.getJSONObject("previous"))}finally{chars.fill('\u0000')};try{require(k.contentEquals(old))}finally{old.fill(0)};repo.api.call("POST","vault/meta/rollback",obj("expected_revision" to rev),s)}
                else->error("Unknown action")
            }
        },{nextMeta->meta=nextMeta;show{it.copy(recovery=nextMeta.optJSONObject("recovery")!=null,previous=nextMeta.optJSONObject("previous")!=null,freshBackup=false,message="Key wrapper updated.")}})
    }
    fun changePassword(current:String,next:String)=authenticated({s->repo.api.call("POST","auth/password/change",obj("current_password" to current,"new_password" to next),s)},{signOutLocal("Account password changed; sign in again.")})
    fun revokeAll(password:String)=authenticated({s->repo.api.reauth(s,password);repo.api.call("POST","auth/logout-all",s=s)},{signOutLocal("All sessions revoked.")})
    override fun onCleared(){epoch++;key?.fill(0);key=null;output?.fill(0);output=null;backup=null;session=null;meta=null;state.value=Ui();super.onCleared()}
}
