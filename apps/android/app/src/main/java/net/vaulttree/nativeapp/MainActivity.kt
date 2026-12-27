package net.vaulttree.nativeapp

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.PersistableBundle
import android.view.View
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.viewModels
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream

class MainActivity:ComponentActivity(){
    private val controller by viewModels<Controller>()
    private val handler=Handler(Looper.getMainLooper())
    private lateinit var clipboard:ClipboardManager
    private var marker:String?=null
    private val clear=Runnable{clearCopy()}
    private val idle=Runnable{lock()}
    private val exportFile=registerForActivityResult(ActivityResultContracts.CreateDocument("application/json")){uri->
        val bytes=controller.exportBytes()?:return@registerForActivityResult
        val email=controller.ui.value.email
        lifecycleScope.launch{
            val ok=withContext(Dispatchers.IO){try{uri!=null&&contentResolver.openOutputStream(uri,"w")?.use{it.write(bytes);true}==true}catch(_:Exception){false}finally{bytes.fill(0)}}
            if(email==controller.ui.value.email)controller.finishExport(ok)
        }
    }
    private val importFile=registerForActivityResult(ActivityResultContracts.OpenDocument()){uri->
        if(uri!=null){val email=controller.ui.value.email;lifecycleScope.launch{
            val bytes=withContext(Dispatchers.IO){runCatching{contentResolver.openInputStream(uri)?.use{input->val out=ByteArrayOutputStream();val b=ByteArray(16384);try{while(true){val n=input.read(b);if(n<0)break;require(out.size()+n<=20*1024*1024);out.write(b,0,n)};out.toByteArray()}finally{b.fill(0)}}?:ByteArray(0)}.getOrNull()}?:ByteArray(0)
            if(email==controller.ui.value.email)controller.loadBackup(bytes)else bytes.fill(0)
        }}
    }
    override fun onCreate(savedInstanceState:Bundle?){super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        window.decorView.importantForAutofill=View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS
        if(Build.VERSION.SDK_INT>=30)window.decorView.importantForContentCapture=View.IMPORTANT_FOR_CONTENT_CAPTURE_NO_EXCLUDE_DESCENDANTS
        clipboard=getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        setContent{VaultApp(controller,::lock,::copy,::clearCopy,{exportFile.launch("vault-tree-encrypted-backup.json")},{importFile.launch(arrayOf("application/json","text/plain","application/octet-stream"))})}
    }
    private fun copy(value:String){clearCopy();val label="Vault Tree private copy "+id();val clip=ClipData.newPlainText(label,value)
        clip.description.extras=PersistableBundle().apply{putBoolean("android.content.extra.IS_SENSITIVE",true)};clipboard.setPrimaryClip(clip);marker=label;handler.postDelayed(clear,30000)}
    private fun clearCopy(){handler.removeCallbacks(clear);val previous=marker;marker=null;if(previous!=null&&::clipboard.isInitialized)runCatching{
        if(clipboard.primaryClipDescription?.label?.toString()==previous){if(Build.VERSION.SDK_INT>=28)clipboard.clearPrimaryClip()else clipboard.setPrimaryClip(ClipData.newPlainText("Cleared",""))}
    }}
    private fun lock(){clearCopy();controller.lock()}
    private fun timer(){handler.removeCallbacks(idle);handler.postDelayed(idle,300000)}
    override fun onResume(){super.onResume();timer()}
    override fun onUserInteraction(){super.onUserInteraction();timer()}
    override fun onStop(){handler.removeCallbacks(idle);lock();super.onStop()}
    override fun onDestroy(){handler.removeCallbacks(idle);clearCopy();super.onDestroy()}
}
