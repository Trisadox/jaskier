package io.github.trisadox.jaskier.downloads

import android.app.DownloadManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import io.github.trisadox.jaskier.jaskier

/** Wakes the app when the system has finished a download, so the file is filed away even if the UI is long gone. */
class DownloadReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != DownloadManager.ACTION_DOWNLOAD_COMPLETE) return
        val pending: PendingResult? = goAsync()
        context.jaskier.downloads.settle { pending?.finish() }
    }
}
