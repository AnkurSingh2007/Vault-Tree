package net.vaulttree.nativeapp

import java.util.UUID
import org.json.JSONArray
import org.json.JSONObject

internal fun obj(vararg values:Pair<String,Any?>)=JSONObject().apply{values.forEach{(k,v)->put(k,v?:JSONObject.NULL)}}
internal fun JSONArray.objects():List<JSONObject> = (0 until length()).map{getJSONObject(it)}
internal fun JSONObject.copy()=JSONObject(toString())
internal fun JSONObject.nullString(k:String)=if(isNull(k))null else getString(k)
internal fun id()=UUID.randomUUID().toString()
internal fun uuid(s:String)=UUID.fromString(s).toString().also{require(it==s)}
internal class Page(val node:JSONObject,val doc:JSONObject) {
    val id get()=node.getString("id")
    val parent get()=node.nullString("parent_id")
    val revision get()=node.getLong("revision")
    val title get()=doc.getString("title")
    val favorite get()=doc.optBoolean("favorite",false)
    override fun toString()="Private page"
}
internal fun paragraph(text:String="",heading:Boolean=false)=obj("type" to if(heading)"heading" else "paragraph").apply{
    if(heading)put("attrs",obj("level" to 2))
    if(text.isNotEmpty())put("content",JSONArray().put(obj("type" to "text","text" to text)))
}
internal fun field(label:String,value:String="",secret:Boolean=true)=obj("type" to if(secret)"secretField" else "property","attrs" to obj("label" to label,"value" to value,"secret" to secret,"kind" to if(secret)"secret" else "text"))
internal fun entry(key:String,value:String="",secret:Boolean=true)=obj("key" to key,"value" to value,"secret" to secret)
internal fun ledger(environment:Boolean,rows:List<JSONObject> = emptyList())=obj("type" to if(environment)"environmentBlock" else "keyValueTable","attrs" to obj("language" to "dotenv","code" to "","rows" to JSONArray(rows)))
internal fun starter(title:String,type:String):JSONObject {
    val blocks=when(type){
        "Personal record"-> listOf(ledger(false,listOf(entry("Name"),entry("Reference"),entry("Contact"))),paragraph())
        "Confidential note"->listOf(paragraph("Private details",true),field("Sensitive detail"),paragraph())
        "Developer project"->listOf(ledger(false,listOf(entry("Repository",secret=false),entry("Environment",secret=false))),paragraph("Environment variables",true),ledger(true),paragraph())
        "Service account"->listOf(field("Account",secret=false),field("Password"),paragraph())
        "API credential"->listOf(field("API key"),paragraph())
        "Environment ledger"->listOf(ledger(true),paragraph())
        else->listOf(paragraph())
    }
    return obj("title" to title.ifBlank{"Untitled"},"icon" to null,"cover_color" to null,"tags" to JSONArray(),"sort_key" to "a0","template_id" to null,"blocks" to JSONArray(),"schema_version" to 2,"content" to obj("type" to "doc","content" to JSONArray(blocks)))
}
internal fun blocks(doc:JSONObject)=doc.getJSONObject("content").getJSONArray("content")
internal fun validate(doc:JSONObject):JSONObject {
    require(doc.getInt("schema_version")==2 && doc.getString("title").length<=16384)
    doc.getJSONArray("tags");doc.getJSONArray("blocks")
    require(doc.getJSONObject("content").getString("type")=="doc" && blocks(doc).length()>0)
    var n=0;fun visit(node:JSONObject,depth:Int){require(depth<=80&&++n<=10000);node.getString("type");node.optJSONArray("content")?.objects()?.forEach{visit(it,depth+1)}}
    visit(doc.getJSONObject("content"),0);return doc
}
internal fun safeText(node:JSONObject,mask:String="••••••••"):String {
    if(node.optJSONArray("marks")?.objects()?.any{it.optString("type")=="secret"}==true)return mask
    val type=node.optString("type");val attrs=node.optJSONObject("attrs")
    if(type=="secretField"||type=="property"){
        val protected=type=="secretField"||attrs?.optBoolean("secret",true)!=false
        return (attrs?.optString("label")?:"")+" "+if(protected)mask else attrs?.optString("value").orEmpty()
    }
    if(type=="environmentBlock"||type=="keyValueTable")return attrs?.optJSONArray("rows")?.objects()?.joinToString("\n"){it.optString("key")+" "+if(it.optBoolean("secret",true))mask else it.optString("value")}.orEmpty()
    if(type=="text")return node.optString("text")
    return node.optJSONArray("content")?.objects()?.joinToString(" "){safeText(it,mask)}.orEmpty()
}
internal fun simple(node:JSONObject)=node.optString("type") in listOf("paragraph","heading")&&node.optJSONArray("content")?.objects().orEmpty().let{it.size<=1&&it.all{c->c.optString("type")=="text"&&(c.optJSONArray("marks")?.length()?:0)==0}}
internal fun replaceBlock(doc:JSONObject,index:Int,node:JSONObject)=doc.copy().apply{blocks(this).put(index,node)}
internal fun addBlock(doc:JSONObject,node:JSONObject)=doc.copy().apply{blocks(this).put(node)}
internal fun removeBlock(doc:JSONObject,index:Int)=doc.copy().apply{blocks(this).remove(index);if(blocks(this).length()==0)blocks(this).put(paragraph())}
internal fun validateTree(rows:List<JSONObject>){
    val parents=rows.associate{uuid(it.getString("id")) to it.nullString("parent_id")?.let(::uuid)}
    require(parents.size==rows.size&&rows.size<=5000)
    for(id in parents.keys){var p:String?=id;val seen=HashSet<String>();while(p!=null){require(seen.size<64&&seen.add(p)&&parents.containsKey(p));p=parents[p]}}
}
internal fun descendants(pages:List<Page>,root:String):Set<String>{
    val grouped=pages.groupBy{it.parent};val seen=HashSet<String>();val q=ArrayDeque<String>();q.add(root)
    while(q.isNotEmpty()){val i=q.removeFirst();if(seen.add(i))grouped[i].orEmpty().forEach{q.add(it.id)}}
    return seen-root
}
internal fun remapLinks(doc:JSONObject,mapping:Map<String,String>):JSONObject {
    val copy=doc.copy()
    fun visit(v:Any?){when(v){is JSONObject->v.keys().asSequence().toList().forEach{k->val child=v.opt(k);if(k=="pageId"&&child is String&&mapping.containsKey(child))v.put(k,mapping.getValue(child))else visit(child)};is JSONArray->(0 until v.length()).forEach{visit(v.opt(it))}}}
    visit(copy);return copy
}
