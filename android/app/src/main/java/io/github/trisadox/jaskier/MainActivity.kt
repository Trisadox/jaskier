package io.github.trisadox.jaskier

import android.content.Intent
import android.graphics.Color
import android.os.Bundle
import android.provider.MediaStore.INTENT_ACTION_MEDIA_PLAY_FROM_SEARCH
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import com.getcapacitor.BridgeActivity

class MainActivity : BridgeActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        installSplashScreen()
        registerPlugin(JaskierPlugin::class.java)
        // The system can bring this screen back much later; a spoken request that opened it was granted long ago.
        val again = savedInstanceState != null || intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0
        if (again && intent.action == INTENT_ACTION_MEDIA_PLAY_FROM_SEARCH) intent.action = Intent.ACTION_MAIN
        super.onCreate(savedInstanceState)
        val bars = SystemBarStyle.dark(Color.TRANSPARENT)
        enableEdgeToEdge(bars, bars)
    }
}
