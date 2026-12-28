package io.github.trisadox.jaskier.player

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.os.Handler
import android.os.Looper
import androidx.media3.common.PlaybackException
import androidx.media3.datasource.HttpDataSource

/** Player errors in words a listener understands. */
internal object PlaybackErrors {
    fun describe(error: PlaybackException, online: Boolean): String = when (error.errorCode) {
        PlaybackException.ERROR_CODE_IO_BAD_HTTP_STATUS -> status(responseCode(error))
        PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED,
        PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_TIMEOUT,
        PlaybackException.ERROR_CODE_IO_UNSPECIFIED,
        -> if (online) "The server does not answer" else "No connection"
        PlaybackException.ERROR_CODE_IO_FILE_NOT_FOUND -> "The downloaded file is gone"
        PlaybackException.ERROR_CODE_IO_INVALID_HTTP_CONTENT_TYPE,
        PlaybackException.ERROR_CODE_PARSING_CONTAINER_MALFORMED,
        PlaybackException.ERROR_CODE_PARSING_CONTAINER_UNSUPPORTED,
        PlaybackException.ERROR_CODE_DECODING_FORMAT_UNSUPPORTED,
        PlaybackException.ERROR_CODE_DECODER_INIT_FAILED,
        -> "This recording cannot be played"
        else -> "Playback failed (${error.errorCodeName})"
    }

    fun status(code: Int): String = when (code) {
        404, 410 -> "This recording is missing ($code)"
        401, 403 -> "The server does not give out this recording ($code)"
        in 500..599 -> "The server is in trouble ($code)"
        else -> "The server refused the recording ($code)"
    }

    fun isConnection(error: PlaybackException): Boolean = when (error.errorCode) {
        PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED,
        PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_TIMEOUT,
        PlaybackException.ERROR_CODE_IO_UNSPECIFIED,
        -> true
        else -> false
    }

    private fun responseCode(error: PlaybackException): Int =
        generateSequence<Throwable>(error) { it.cause }
            .filterIsInstance<HttpDataSource.InvalidResponseCodeException>()
            .firstOrNull()?.responseCode ?: 0
}

/** Waits for the phone to come out of the tunnel, but not forever. */
internal class Reconnect(context: Context, private val whenBack: () -> Unit) {
    private val manager = context.getSystemService(ConnectivityManager::class.java)
    private val main = Handler(Looper.getMainLooper())
    private val giveUp = Runnable(::cancel)
    private var callback: ConnectivityManager.NetworkCallback? = null

    val online: Boolean get() = manager.activeNetwork != null

    fun await() {
        cancel()
        val next = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                if (callback !== this) return
                cancel()
                whenBack()
            }
        }
        callback = next
        manager.registerDefaultNetworkCallback(next, main)
        main.postDelayed(giveUp, PATIENCE_MS)
    }

    fun cancel() {
        main.removeCallbacks(giveUp)
        callback?.let(manager::unregisterNetworkCallback)
        callback = null
    }

    private companion object {
        /** The system lets a paused player keep its foreground service for this long. */
        const val PATIENCE_MS = 600_000L
    }
}
