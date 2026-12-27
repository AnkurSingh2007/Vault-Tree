package net.vaulttree.nativeapp

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.delay
import org.json.JSONArray
import org.json.JSONObject

private val Paper=lightColorScheme(primary=Color(0xFF214837),background=Color(0xFFF7F2E7),surface=Color(0xFFFFFBF3),onBackground=Color(0xFF242A22),onSurface=Color(0xFF242A22))
private val Midnight=darkColorScheme(primary=Color(0xFFB4D8B8),background=Color(0xFF121A17),surface=Color(0xFF1C2821),onBackground=Color(0xFFF1F0DD),onSurface=Color(0xFFF1F0DD))
@Composable internal fun VaultApp(c:Controller,onLock:()->Unit,copy:(String)->Unit,clear:()->Unit,export:()->Unit,importFile:()->Unit){
    val u by c.ui.collectAsStateWithLifecycle()
    var dark by remember{mutableStateOf(false)};var action by remember(u.generation){mutableStateOf("")};var settings by remember(u.generation){mutableStateOf(false)}
    LaunchedEffect(u.export){if(u.export!=0L&&c.launchExport())export()}
    MaterialTheme(colorScheme=if(dark)Midnight else Paper){Surface(Modifier.fillMaxSize(),color=MaterialTheme.colorScheme.background){
        Column(Modifier.fillMaxSize().safeDrawingPadding()){
            Row(Modifier.fillMaxWidth().padding(12.dp),verticalAlignment=Alignment.CenterVertically){
                Column(Modifier.weight(1f)){Text("VAULT TREE",letterSpacing=2.sp,style=MaterialTheme.typography.labelSmall);Text("Private ledger",fontFamily=FontFamily.Serif,fontSize=24.sp)}
                TextButton({dark=!dark}){Text(if(dark)"Paper" else "Midnight")}
                if(u.stage==Stage.OPEN)TextButton(onLock){Text("Lock")}
                if(u.stage!=Stage.ACCOUNT)TextButton({settings=true}){Text("Account")}
            }
            if(u.busy)LinearProgressIndicator(Modifier.fillMaxWidth())
            if(u.message.isNotBlank())Surface(color=MaterialTheme.colorScheme.surfaceVariant){Text(u.message,Modifier.padding(10.dp),style=MaterialTheme.typography.bodySmall)}
            Box(Modifier.weight(1f)){key(u.generation,u.stage){when(u.stage){
                Stage.ACCOUNT->Account(c,u)
                Stage.SETUP,Stage.LOCKED->Gate(c,u,{action="Restore"},importFile)
                Stage.OPEN->{val p=u.pages.firstOrNull{it.id==u.picked};if(p==null)Index(c,u){action="New page"}else Editor(c,u,p,copy){action=it}}
            }}}
        }
    }
    if(settings)AlertDialog(onDismissRequest={settings=false},title={Text("Vault & account")},text={Column(Modifier.verticalScroll(rememberScrollState())){
        Text(u.email);Text("Protected screen · 5-minute idle lock · clipboard expires in 30 seconds",style=MaterialTheme.typography.bodySmall)
        Text(if(u.freshBackup)"Fresh backup saved"else"Save an encrypted backup before changing key wrappers.")
        val open=u.stage==Stage.OPEN
        val entries=listOf("Export backup" to (u.stage!=Stage.SETUP),"Import backup" to true,"Restore" to (u.backup!=null&&(open||u.stage==Stage.SETUP)),"Rotate master" to (open&&u.freshBackup),"Set recovery" to (open&&u.freshBackup),"Remove recovery" to (open&&u.freshBackup&&u.recovery),"Rollback" to (open&&u.freshBackup&&u.previous),"Change account password" to true,"Sign out all" to true,"Sign out" to true)
        entries.forEach{(a,enabled)->OutlinedButton({settings=false;clear();when(a){"Import backup"->importFile();"Sign out"->c.logout();else->action=a}},enabled=enabled&&!u.busy,modifier=Modifier.fillMaxWidth()){Text(a)}}
    }},confirmButton={TextButton({settings=false}){Text("Close")}})
    if(u.busy) AlertDialog(onDismissRequest={},properties=androidx.compose.ui.window.DialogProperties(dismissOnBackPress=false,dismissOnClickOutside=false),title={Text("Working securely")},text={LinearProgressIndicator(Modifier.fillMaxWidth())},confirmButton={if(u.stage!=Stage.ACCOUNT)TextButton(onLock){Text("Lock now")}})
    when(action){
        ""->Unit
        "New page","New child"->NewPage(action=="New child",{action=""}){title,kind->c.create(title,kind,if(action=="New child")u.picked else null);action=""}
        "Move"->Move(u,{action=""}){parent->c.move(parent);action=""}
        "Delete"->{val count=u.picked?.let{descendants(u.pages,it).size}?:0;var password by remember{mutableStateOf("")}
            AlertDialog(onDismissRequest={action=""},title={Text("Permanently delete page?")},text={Column{Text(if(count==0)"This action cannot be undone." else "Also deletes $count descendant pages. Keep an encrypted backup.");if(count>0)Secret("Account password",password,{password=it})}},confirmButton={TextButton({c.remove(password);action=""},enabled=count==0||password.isNotBlank()){Text("Delete")}},dismissButton={TextButton({action=""}){Text("Cancel")}})}
        else->Credentials(action,u,{action=""}){values,recovery->
            when(action){
                "Export backup"->c.prepareExport(values[0])
                "Restore"->c.restore(values[0],recovery,values[1])
                "Rotate master","Set recovery"->c.keyAction(action,values[0],values[1],values[3])
                "Rollback"->c.keyAction(action,values[0],values[1],values[2])
                "Remove recovery"->c.keyAction(action,values[0],"",values[1])
                "Change account password"->c.changePassword(values[0],values[1])
                "Sign out all"->c.revokeAll(values[0])
            };action=""
        }
    }}
}
@Composable private fun Secret(label:String,value:String,change:(String)->Unit){
    OutlinedTextField(value,change,Modifier.fillMaxWidth(),label={Text(label)},singleLine=true,visualTransformation=PasswordVisualTransformation(),keyboardOptions=KeyboardOptions(keyboardType=KeyboardType.Password,autoCorrectEnabled=false))
}
@Composable private fun Account(c:Controller,u:Ui){
    var mode by remember{mutableStateOf("Login")};var email by remember{mutableStateOf("")};var password by remember{mutableStateOf("")};var code by remember{mutableStateOf("")}
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(20.dp),verticalArrangement=Arrangement.spacedBy(10.dp)){
        Text(if(mode=="Login")"Welcome back." else mode,fontFamily=FontFamily.Serif,fontSize=34.sp)
        Text("Account authentication and vault encryption are separate.")
        if(BuildConfig.DEBUG)Text("QA build · requires the local native Rust API. No production vault connected.",style=MaterialTheme.typography.bodySmall)
        if(mode !in listOf("Verify","Reset"))OutlinedTextField(email,{email=it},Modifier.fillMaxWidth(),label={Text("Email")},singleLine=true,keyboardOptions=KeyboardOptions(keyboardType=KeyboardType.Email,autoCorrectEnabled=false))
        if(mode in listOf("Verify","Reset"))Secret("Single-use code",code,{code=it})
        if(mode!="Request reset")Secret("Account password",password,{password=it})
        Button({val p=password;val v=code;password="";code="";if(mode=="Login")c.login(email.trim(),p)else{c.account(mode,email.trim(),p,v);mode=when(mode){"Register"->"Verify";"Request reset"->"Reset";"Verify","Reset"->"Login";else->mode}}},enabled=!u.busy,modifier=Modifier.fillMaxWidth()){Text(mode)}
        if(mode=="Login")listOf("Register","Verify","Request reset").forEach{a->TextButton({mode=a;password=""}){Text(a)}}
        else {if(mode=="Verify")TextButton({c.account("Resend verification",email,"","")},enabled=email.isNotBlank()&&!u.busy){Text("Resend verification")};TextButton({mode="Login";password="";code=""}){Text("Back to login")}}
    }
}
@Composable private fun Gate(c:Controller,u:Ui,restore:()->Unit,importFile:()->Unit){
    val setup=u.stage==Stage.SETUP;var master by remember{mutableStateOf("")};var confirm by remember{mutableStateOf("")};var account by remember{mutableStateOf("")};var recovery by remember{mutableStateOf(false)}
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(20.dp),verticalArrangement=Arrangement.spacedBy(12.dp)){
        Text(if(setup)"Create your private vault." else "Your ledger is sealed.",fontSize=33.sp,fontFamily=FontFamily.Serif)
        Text("Your master passphrase never leaves this device. Use 16+ characters and keep recovery material safe.")
        if(!setup&&u.recovery)Row(verticalAlignment=Alignment.CenterVertically){Text("Use recovery code",Modifier.weight(1f));Switch(recovery,{recovery=it;master=""})}
        Secret(if(recovery)"Recovery code" else "Master passphrase",master,{master=it})
        if(setup){Secret("Confirm master",confirm,{confirm=it});Secret("Account password",account,{account=it})}
        Button({val m=master;val n=confirm;val p=account;master="";confirm="";account="";if(setup)c.initialize(m,n,p)else c.unlock(m,recovery)},enabled=!u.busy&&master.isNotBlank(),modifier=Modifier.fillMaxWidth()){Text(if(setup)"Create vault" else "Unlock")}
        TextButton(c::refreshMeta,enabled=!u.busy){Text("Refresh vault status")}
        if(setup)OutlinedButton(importFile,enabled=!u.busy){Text("Choose encrypted backup")}
        if(u.backup!=null)TextButton(restore,enabled=setup&&!u.busy){Text("Restore ${u.backup} encrypted pages")}
    }
}
@Composable private fun Index(c:Controller,u:Ui,newPage:()->Unit){
    var query by remember{mutableStateOf("")};var starred by remember{mutableStateOf(false)}
    val ordered=remember(u.pages,query,starred){val tree=u.pages.groupBy{it.parent};val list=mutableListOf<Pair<Page,Int>>();fun walk(parent:String?,depth:Int){tree[parent].orEmpty().sortedBy{it.title.lowercase()}.forEach{p->if((!starred||p.favorite)&&(p.title+" "+p.doc.getJSONArray("tags").toString()+" "+safeText(p.doc.getJSONObject("content"))).contains(query,true))list.add(p to depth);walk(p.id,depth+1)}};walk(null,0);list}
    LazyColumn(Modifier.fillMaxSize(),contentPadding=PaddingValues(16.dp),verticalArrangement=Arrangement.spacedBy(9.dp)){
        item{Text("Your private library",fontSize=34.sp,fontFamily=FontFamily.Serif);Text("${u.pages.size} encrypted pages");Button(newPage,enabled=!u.busy,modifier=Modifier.fillMaxWidth()){Text("+ New page")}
            OutlinedTextField(query,{query=it},Modifier.fillMaxWidth(),label={Text("Search visible content")},singleLine=true)
            Row(verticalAlignment=Alignment.CenterVertically){FilterChip(starred,{starred=!starred},label={Text("Favorites")});Spacer(Modifier.weight(1f));TextButton(c::reload,enabled=!u.busy){Text("Refresh")}}}
        items(ordered,key={it.first.id}){(p,depth)->OutlinedCard(Modifier.fillMaxWidth().padding(start=(depth.coerceAtMost(5)*12).dp).clickable{c.choose(p.id)}){Row(Modifier.padding(16.dp),verticalAlignment=Alignment.CenterVertically){Text(if(p.favorite)"★" else "▤");Text(p.title,Modifier.weight(1f).padding(horizontal=12.dp),fontFamily=FontFamily.Serif,fontSize=22.sp);Text("›")}}}
        if(ordered.isEmpty())item{Text("No matching pages. Create a new record.")}
    }
}
@Composable private fun Editor(c:Controller,u:Ui,p:Page,copy:(String)->Unit,action:(String)->Unit){
    var doc by remember(p.id,p.revision){mutableStateOf(p.doc.copy())};var tagsText by remember(p.id,p.revision){mutableStateOf(p.doc.getJSONArray("tags").let{a->(0 until a.length()).joinToString(", "){a.getString(it)}})};var dirty by remember(p.id,p.revision){mutableStateOf(false)}
    var edit by remember{mutableStateOf<Pair<Int,Int?>?>(null)};var addRow by remember{mutableStateOf(false)};var discard by remember{mutableStateOf(false)}
    fun change(next:JSONObject){doc=next;dirty=true}
    fun back(){if(dirty)discard=true else c.choose(null)}
    BackHandler{back()}
    Column{
        Row(Modifier.fillMaxWidth().padding(8.dp),verticalAlignment=Alignment.CenterVertically){TextButton(::back){Text("‹ Library")};Spacer(Modifier.weight(1f));Text(if(dirty)"Unsaved"else"Saved");Button({c.save(doc.copy().put("title",doc.getString("title").ifBlank{"Untitled"}))},enabled=dirty&&!u.busy,modifier=Modifier.padding(6.dp)){Text("Save")}}
        LazyColumn(Modifier.weight(1f),contentPadding=PaddingValues(16.dp),verticalArrangement=Arrangement.spacedBy(10.dp)){
            item{OutlinedTextField(doc.getString("title"),{change(doc.copy().put("title",it))},Modifier.fillMaxWidth(),label={Text("Title")},textStyle=MaterialTheme.typography.headlineMedium.copy(fontFamily=FontFamily.Serif))
                OutlinedTextField(tagsText,{value->tagsText=value;change(doc.copy().put("tags",JSONArray(value.split(",").map(String::trim).filter(String::isNotEmpty))))},Modifier.fillMaxWidth(),label={Text("Tags (comma-separated)")},singleLine=true)
                Row{FilterChip(doc.optBoolean("favorite"),{change(doc.copy().put("favorite",!doc.optBoolean("favorite")))},label={Text("Favorite")});Spacer(Modifier.weight(1f));TextButton({action("Move")},enabled=!dirty&&!u.busy){Text("Move")};TextButton({action("Delete")},enabled=!dirty&&!u.busy){Text("Delete")}}}
            items(blocks(doc).length()){ index->
                val node=blocks(doc).getJSONObject(index);val type=node.optString("type");val attrs=node.optJSONObject("attrs")?:JSONObject()
                when(type){
                    "secretField","property"->Record(attrs.optString("label"),attrs.optString("value"),type=="secretField"||attrs.optBoolean("secret",true),copy,{addRow=false;edit=index to null},{change(removeBlock(doc,index))})
                    "environmentBlock","keyValueTable"->OutlinedCard{Column(Modifier.padding(10.dp)){Row(verticalAlignment=Alignment.CenterVertically){Text(if(type=="environmentBlock")".env ledger" else "Key / value",Modifier.weight(1f),fontFamily=FontFamily.Serif,fontSize=22.sp);TextButton({addRow=true;edit=index to null}){Text("+ Row")}}
                        if(attrs.optString("code").isNotBlank())Text("Legacy raw data preserved; use web for raw editing.")
                        attrs.optJSONArray("rows")?.objects().orEmpty().forEachIndexed{rowIndex,row->key(rowIndex,row.optString("key")){Record(row.optString("key"),row.optString("value"),row.optBoolean("secret",true),copy,{addRow=false;edit=index to rowIndex},{val n=node.copy();n.getJSONObject("attrs").getJSONArray("rows").remove(rowIndex);change(replaceBlock(doc,index,n))})}}
                    }}
                    else->OutlinedCard{Column(Modifier.padding(10.dp)){Row{Text(type,Modifier.weight(1f),style=MaterialTheme.typography.labelSmall);if(simple(node)){TextButton({addRow=false;edit=index to null}){Text("Edit")};TextButton({change(removeBlock(doc,index))}){Text("Remove")}}else Text("Preserved rich block",style=MaterialTheme.typography.labelSmall)};Text(safeText(node).ifBlank{"Empty or unsupported rich block."})}}
                }
            }
            item{listOf("Note" to paragraph(),"Heading" to paragraph("",true),"Secret" to field("New secret"),"Field" to field("New field",secret=false),"Key / value" to ledger(false),".env table" to ledger(true)).chunked(2).forEach{pair->Row(horizontalArrangement=Arrangement.spacedBy(8.dp)){pair.forEach{(label,node)->OutlinedButton({change(addBlock(doc,node))},Modifier.weight(1f)){Text("+ $label")}}}}
                OutlinedButton({action("New child")},enabled=!dirty&&!u.busy,modifier=Modifier.fillMaxWidth()){Text("+ Child page")};u.pages.filter{it.parent==p.id}.forEach{child->TextButton({c.choose(child.id)},enabled=!dirty){Text(child.title)}}}
        }
    }
    if(discard)AlertDialog(onDismissRequest={discard=false},title={Text("Discard unsaved edits?")},text={Text("Only explicitly saved changes are stored.")},confirmButton={TextButton({c.choose(null);discard=false}){Text("Discard")}},dismissButton={TextButton({discard=false}){Text("Keep editing")}})
    edit?.let{(index,row)->
        val node=blocks(doc).getJSONObject(index);val type=node.optString("type")
        if(simple(node)){var v by remember(index,row){mutableStateOf(safeText(node))};AlertDialog(onDismissRequest={edit=null},title={Text("Edit text")},text={OutlinedTextField(v,{v=it},Modifier.fillMaxWidth().heightIn(min=100.dp,max=300.dp),label={Text("Text")})},confirmButton={TextButton({val n=node.copy().put("content",JSONArray().apply{if(v.isNotEmpty())put(obj("type" to "text","text" to v))});change(replaceBlock(doc,index,n));edit=null}){Text("Apply")}},dismissButton={TextButton({edit=null}){Text("Cancel")}})}
        else{
            val attrs=node.optJSONObject("attrs")?:JSONObject();val source=if(addRow)entry("")else if(row!=null)attrs.getJSONArray("rows").getJSONObject(row)else attrs
            var label by remember(index,row,addRow){mutableStateOf(source.optString(if(addRow||row!=null)"key" else "label"))};var value by remember(index,row,addRow){mutableStateOf(source.optString("value"))}
            var secret by remember(index,row,addRow){mutableStateOf(type=="secretField"||source.optBoolean("secret",true))}
            AlertDialog(onDismissRequest={edit=null},title={Text("Edit record")},text={Column(verticalArrangement=Arrangement.spacedBy(8.dp)){OutlinedTextField(label,{label=it},Modifier.fillMaxWidth(),label={Text("Label / key")});if(secret)Secret("Value",value,{value=it})else OutlinedTextField(value,{value=it},Modifier.fillMaxWidth(),label={Text("Value")});Row(verticalAlignment=Alignment.CenterVertically){Text("Mask value",Modifier.weight(1f));Switch(secret,{secret=it})}}},confirmButton={TextButton({
                val n=node.copy();val a=n.optJSONObject("attrs")?:JSONObject().also{n.put("attrs",it)}
                if(addRow||row!=null){val rows=a.optJSONArray("rows")?:JSONArray().also{a.put("rows",it)};if(addRow)rows.put(entry(label,value,secret))else rows.getJSONObject(requireNotNull(row)).put("key",label).put("value",value).put("secret",secret)}
                else{a.put("label",label).put("value",value).put("secret",secret);if(secret){n.put("type","secretField");a.put("kind","secret")}else if(type=="secretField"){n.put("type","property");a.put("kind","text")}}
                change(replaceBlock(doc,index,n));edit=null
            }){Text("Apply")}},dismissButton={TextButton({edit=null}){Text("Cancel")}})
        }
    }
}
@Composable private fun Record(label:String,value:String,secret:Boolean,copy:(String)->Unit,edit:()->Unit,remove:()->Unit){
    var revealed by remember(label,value,secret){mutableStateOf(false)};LaunchedEffect(revealed){if(revealed){delay(20000);revealed=false}}
    OutlinedCard(Modifier.fillMaxWidth()){Column(Modifier.padding(10.dp)){Text(label.ifBlank{"Field"},style=MaterialTheme.typography.titleSmall);Text(if(secret&&!revealed)"••••••••"else value.ifBlank{"Empty"},fontFamily=FontFamily.Monospace,maxLines=5)
        Row{if(secret)TextButton({revealed=!revealed}){Text(if(revealed)"Hide"else"Reveal")};if(!secret||revealed)TextButton({copy(value)},enabled=value.isNotEmpty()){Text("Copy")};Spacer(Modifier.weight(1f));TextButton(edit){Text("Edit")};TextButton(remove){Text("Remove")}}
    }}
}
@Composable private fun NewPage(child:Boolean,dismiss:()->Unit,create:(String,String)->Unit){
    var title by remember{mutableStateOf("")};var kind by remember{mutableStateOf("Blank page")}
    AlertDialog(onDismissRequest=dismiss,title={Text(if(child)"New child"else"New page")},text={Column(Modifier.verticalScroll(rememberScrollState())){OutlinedTextField(title,{title=it},Modifier.fillMaxWidth(),label={Text("Title")})
        listOf("Blank page","Personal record","Confidential note","Developer project","Environment ledger","Service account","API credential").forEach{k->Row(Modifier.fillMaxWidth().clickable{kind=k},verticalAlignment=Alignment.CenterVertically){RadioButton(kind==k,{kind=k});Text(k)}}}},confirmButton={TextButton({create(title,kind)},enabled=title.isNotBlank()){Text("Create")}},dismissButton={TextButton(dismiss){Text("Cancel")}})
}
@Composable private fun Move(u:Ui,dismiss:()->Unit,move:(String?)->Unit){
    val id=u.picked?:return;val disabled=descendants(u.pages,id)+id;var parent by remember{mutableStateOf(u.pages.firstOrNull{it.id==id}?.parent)}
    AlertDialog(onDismissRequest=dismiss,title={Text("Move page")},text={Column(Modifier.verticalScroll(rememberScrollState())){Row(verticalAlignment=Alignment.CenterVertically){RadioButton(parent==null,{parent=null});Text("Library root")};u.pages.filter{it.id !in disabled}.forEach{p->Row(verticalAlignment=Alignment.CenterVertically){RadioButton(parent==p.id,{parent=p.id});Text(p.title)}}}},confirmButton={TextButton({move(parent)}){Text("Move")}},dismissButton={TextButton(dismiss){Text("Cancel")}})
}
@Composable private fun Credentials(action:String,u:Ui,dismiss:()->Unit,submit:(List<String>,Boolean)->Unit){
    val labels=when(action){"Export backup","Sign out all"->listOf("Account password");"Restore"->listOf("Backup credential","Account password");"Rotate master"->listOf("Current vault credential","New master passphrase (16+)","Confirm new master passphrase","Account password");"Set recovery"->listOf("Current vault credential","Recovery code (16+)","Confirm recovery code","Account password");"Rollback"->listOf("Current vault credential","Previous master passphrase","Account password");"Remove recovery"->listOf("Current vault credential","Account password");else->listOf("Current account password","New account password","Confirm new account password")}
    val fields=remember(action){mutableStateListOf<String>().apply{repeat(labels.size){add("")}}};var recovery by remember{mutableStateOf(false)};var saved by remember{mutableStateOf(false)};var shown by remember{mutableStateOf(false)}
    AlertDialog(onDismissRequest=dismiss,title={Text(action)},text={Column(Modifier.verticalScroll(rememberScrollState()),verticalArrangement=Arrangement.spacedBy(8.dp)){
        if(action=="Restore"){Text(if(u.stage==Stage.SETUP)"Initialize an empty vault from verified backup."else"Restore as new encrypted copies; existing pages remain untouched.");Row(verticalAlignment=Alignment.CenterVertically){Text("Use backup recovery code",Modifier.weight(1f));Switch(recovery,{recovery=it})}}
        if(action=="Set recovery"){OutlinedButton({fields[1]=Crypto.random(16).joinToString(""){"%02X".format(it.toInt()and 255)};fields[2]="";shown=true;saved=false}){Text("Generate random code")};if(shown){Text(fields[1],fontFamily=FontFamily.Monospace);TextButton({shown=false}){Text("Hide")}}}
        labels.forEachIndexed{i,label->Secret(label,fields[i],{fields[i]=it;if(action=="Set recovery"&&i==1){saved=false;shown=false}})}
        if(action=="Set recovery")Row(verticalAlignment=Alignment.CenterVertically){Checkbox(saved,{saved=it});Text("Saved recovery code offline")}
    }},confirmButton={TextButton({val v=fields.toList();fields.indices.forEach{fields[it]=""};submit(v,recovery)},enabled=fields.all{it.isNotBlank()}&&!u.busy&&(action!="Set recovery"||saved)&&(action !in listOf("Rotate master","Set recovery","Change account password")||fields[1]==fields[2])){Text("Continue")}},dismissButton={TextButton(dismiss){Text("Cancel")}})
}
