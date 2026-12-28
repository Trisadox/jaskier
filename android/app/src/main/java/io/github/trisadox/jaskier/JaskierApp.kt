package io.github.trisadox.jaskier

import android.app.Application
import android.content.Context
import androidx.appcompat.app.AppCompatDelegate
import io.github.trisadox.jaskier.downloads.Downloads
import io.github.trisadox.jaskier.feeds.WatchStore
import io.github.trisadox.jaskier.player.BrowseStore
import io.github.trisadox.jaskier.player.LedgerStore
import io.github.trisadox.jaskier.player.QueueStore
import io.github.trisadox.jaskier.util.AtomicText
import io.github.trisadox.jaskier.util.Covers
import io.github.trisadox.jaskier.util.Http
import java.io.File
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit

const val USER_AGENT = "Jaskier/${BuildConfig.VERSION_NAME} (Android)"

/** Holds what the activity, the playback service and background work share. Files are read on first use. */
class JaskierApp : Application() {
    /** Runs small file jobs one after the other, so that writes happen in order and off the main thread. */
    val disk: ExecutorService = Executors.newSingleThreadExecutor { Thread(it, "jaskier-disk") }

    /** For requests the web UI waits for: a few at a time, however many it asks for at once. */
    val network: ExecutorService =
        ThreadPoolExecutor(6, 6, 30, TimeUnit.SECONDS, LinkedBlockingQueue()).apply { allowCoreThreadTimeOut(true) }

    val http by lazy { Http(USER_AGENT) }
    val covers by lazy { Covers(File(cacheDir, "covers"), http) }
    val ledger by lazy { LedgerStore(state("ledger")) }
    val queue by lazy { QueueStore(state("queue"), disk) }
    val browse by lazy { BrowseStore(state("browse")) }
    val watch by lazy { WatchStore(state("watch")) }
    val downloads by lazy { Downloads(this, http, state("downloads")) }

    override fun onCreate() {
        super.onCreate()
        // The interface is always dark. This keeps system bars, dialogs and the WebView's colour scheme in step with it.
        AppCompatDelegate.setDefaultNightMode(AppCompatDelegate.MODE_NIGHT_YES)
    }

    /** Native state belongs to this installation, so it stays out of cloud backups and device transfers. */
    private fun state(name: String) = AtomicText(File(noBackupFilesDir, "$name.json"))
}

val Context.jaskier: JaskierApp get() = applicationContext as JaskierApp
