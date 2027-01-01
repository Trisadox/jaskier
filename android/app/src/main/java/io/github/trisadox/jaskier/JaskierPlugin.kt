package io.github.trisadox.jaskier

import android.Manifest
import android.annotation.SuppressLint
import android.app.SearchManager
import android.content.ClipData
import android.content.ComponentName
import android.content.Intent
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import android.util.Base64
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.media3.session.MediaController
import androidx.media3.session.SessionToken
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import com.google.common.util.concurrent.ListenableFuture
import io.github.trisadox.jaskier.downloads.Download
import io.github.trisadox.jaskier.downloads.Downloads
import io.github.trisadox.jaskier.feeds.FeedWorker
import io.github.trisadox.jaskier.feeds.WatchedFeed
import io.github.trisadox.jaskier.feeds.XmlText
import io.github.trisadox.jaskier.player.BrowseNode
import io.github.trisadox.jaskier.player.Ledger
import io.github.trisadox.jaskier.player.Library
import io.github.trisadox.jaskier.player.PlaybackService
import io.github.trisadox.jaskier.player.PlayerEngine
import io.github.trisadox.jaskier.player.PlayerState
import io.github.trisadox.jaskier.player.SkipSteps
import io.github.trisadox.jaskier.player.Track
import io.github.trisadox.jaskier.player.state
import io.github.trisadox.jaskier.player.toJson
import io.github.trisadox.jaskier.util.list
import io.github.trisadox.jaskier.util.number
import io.github.trisadox.jaskier.util.rounded
import io.github.trisadox.jaskier.util.text
import io.github.trisadox.jaskier.util.toJsonArray
import io.github.trisadox.jaskier.widget.JaskierWidget
import java.io.File
import java.util.concurrent.Executor
import org.json.JSONArray
import org.json.JSONObject

/**
 * The Android side of `JaskierNative` in src/player/native.ts. Capacitor calls the methods on its own thread; the
 * player lives on the main thread, files are touched on the disk thread and the web on the network threads.
 */
@SuppressLint("InlinedApi") // The permission is only asked for where it exists.
@CapacitorPlugin(
    name = "JaskierNative",
    permissions = [
        Permission(alias = JaskierPlugin.NOTIFICATIONS, strings = [Manifest.permission.POST_NOTIFICATIONS]),
    ],
)
class JaskierPlugin : Plugin(), Hub.Listener {
    private val main = Handler(Looper.getMainLooper())
    private lateinit var app: JaskierApp

    /** Keeps the playback service bound while the UI is open. Main thread only, like the two fields below. */
    private var connection: ListenableFuture<MediaController>? = null
    private var visible = false
    private var lastState: PlayerState? = null

    override fun load() {
        app = context.jaskier
        Hub.add(this)
    }

    override fun handleOnStart() {
        visible = true
        app.downloads.watch(true)
    }

    override fun handleOnResume() = currentState { send("state", it.toJson()) }

    /** "Play … on Jaskier", spoken to the phone. In a car, the media session hears it without this detour. */
    override fun handleOnNewIntent(intent: Intent) {
        if (intent.action != MediaStore.INTENT_ACTION_MEDIA_PLAY_FROM_SEARCH) return
        val query = intent.getStringExtra(SearchManager.QUERY).orEmpty()
        app.disk.execute {
            val tracks = Library(app).tracksFor(query)
            app.queue.load()
            withPlayer { if (tracks != null) it?.setQueue(tracks, 0, null, autoplay = true) else it?.play() }
        }
    }

    override fun handleOnStop() {
        visible = false
        app.downloads.watch(false)
    }

    override fun handleOnDestroy() {
        Hub.remove(this)
        connection?.let(MediaController::releaseFuture)
        connection = null
    }

    // Playback

    @PluginMethod
    fun setQueue(call: PluginCall) {
        val given = call.data.list("tracks").map(Track::from)
        val first = given.getOrNull(call.data.optInt("startIndex"))
            ?: return call.reject("There is no playable track at startIndex")
        val tracks = given.filterNotNull()
        val index = tracks.indexOfFirst { it === first }
        val position = if (call.data.isNull("position")) null else call.data.number("position")
        val autoplay = call.data.optBoolean("autoplay")
        player(call, restore = false) { it.setQueue(tracks, index, position, autoplay) }
    }

    @PluginMethod
    fun setUpcoming(call: PluginCall) {
        val tracks = call.data.list("tracks").mapNotNull(Track::from)
        player(call) { it.setUpcoming(tracks) }
    }

    @PluginMethod
    fun play(call: PluginCall) = player(call) { it.play() }

    @PluginMethod
    fun pause(call: PluginCall) = onMain(call) { PlaybackService.engine?.pause() }

    @PluginMethod
    fun stop(call: PluginCall) = onMain(call) {
        PlaybackService.stop()
        app.queue.save(null)
        JaskierWidget.refresh(app)
    }

    @PluginMethod
    fun next(call: PluginCall) = player(call) { it.next() }

    @PluginMethod
    fun finish(call: PluginCall) = player(call) { it.finish() }

    @PluginMethod
    fun seekTo(call: PluginCall) {
        val position = call.data.number("position")
        val listen = call.data.optBoolean("listen")
        player(call) { it.seekTo(position, listen) }
    }

    @PluginMethod
    fun seekBy(call: PluginCall) {
        val delta = call.data.number("delta")
        player(call) { it.seekBy(delta) }
    }

    @PluginMethod
    fun setPlayback(call: PluginCall) {
        val speed = if (call.data.isNull("speed")) null else call.data.number("speed", 1.0)
        val volume = if (call.data.isNull("volume")) null else call.data.number("volume", 1.0)
        val trimSilence = call.getBoolean("trimSilence")
        val skipAds = call.getBoolean("skipAds")
        val skipCredits = call.getBoolean("skipCredits")
        player(call) { it.setPlayback(speed, trimSilence, volume, skipAds, skipCredits) }
    }

    @PluginMethod
    fun configure(call: PluginCall) {
        val steps = SkipSteps.of(call.data.number("skipBack", 15.0), call.data.number("skipForward", 30.0))
        onMain(call) { PlaybackService.setSkips(app, steps) }
    }

    @PluginMethod
    fun setSleep(call: PluginCall) {
        val minutes = call.data.number("minutes")
        val episodes = call.data.number("episodes").toInt()
        if (minutes > 0 || episodes > 0) player(call) { it.setSleep(minutes, episodes) }
        else onMain(call) { PlaybackService.engine?.setSleep(0.0, 0) }
    }

    @PluginMethod
    fun getState(call: PluginCall) = currentState { call.finish(it.toJson()) }

    // Listening ledger

    @PluginMethod
    fun readLedger(call: PluginCall) {
        main.post {
            PlaybackService.engine?.checkpoint()
            work(call) {
                val batch = app.ledger.read()
                JSONObject()
                    .put("token", batch.token)
                    .put("slices", batch.slices.toJsonArray(Ledger.Slice::toJson))
                    .put("positions", batch.positions.toJsonArray(Ledger.Position::toJson))
            }
        }
    }

    @PluginMethod
    fun ackLedger(call: PluginCall) {
        val token = call.data.text("token")
        work(call) {
            app.ledger.ack(token)
            null
        }
    }

    // Downloads

    @PluginMethod
    fun download(call: PluginCall) {
        val orders = call.data.list("items")
            .map { Downloads.Order(it.text("id"), it.text("url").trim(), it.text("title"), it.text("subtitle")) }
            .filter { it.id.isNotEmpty() && it.url.isNotEmpty() }
        app.downloads.enqueue(orders, call.data.optBoolean("wifiOnly")) { error ->
            if (error == null) call.resolve() else call.reject(error)
        }
    }

    @PluginMethod
    fun removeDownloads(call: PluginCall) {
        val ids = call.data.optJSONArray("ids") ?: JSONArray()
        app.downloads.remove(List(ids.length()) { ids.optString(it) }) { call.resolve() }
    }

    @PluginMethod
    fun getStorage(call: PluginCall) = work(call) { JSONObject().put("free", app.downloads.space()) }
    @PluginMethod
    fun listDownloads(call: PluginCall) = app.downloads.list { items ->
        call.finish(JSONObject().put("items", items.toJsonArray(Download::toJson)))
    }

    // Feeds

    @PluginMethod
    fun setWatchlist(call: PluginCall) {
        val feeds = call.data.list("feeds").map(WatchedFeed::from)
        val everyHours = call.data.number("everyHours")
        val wifiOnly = call.data.optBoolean("wifiOnly")
        work(call) {
            app.watch.set(feeds, everyHours, wifiOnly, System.currentTimeMillis())
            FeedWorker.schedule(app, everyHours, wifiOnly, anything = feeds.isNotEmpty())
            null
        }
    }

    @PluginMethod
    fun checkFeedsNow(call: PluginCall) = work(call) {
        FeedWorker.runNow(app)
        null
    }

    @PluginMethod
    fun takeUpdatedFeeds(call: PluginCall) = work(call) {
        JSONObject().put("podcastIds", JSONArray(app.watch.takeUpdated()))
    }

    @PluginMethod
    fun fetchFeed(call: PluginCall) {
        val url = call.data.text("url")
        val validators = buildMap {
            call.data.text("etag").takeIf { it.isNotEmpty() }?.let { put("If-None-Match", it) }
            call.data.text("lastModified").takeIf { it.isNotEmpty() }?.let { put("If-Modified-Since", it) }
        }
        work(call, app.network) {
            app.http.get(url, validators).use { reply ->
                val body = if (!reply.ok) "" else {
                    XmlText.reader(reply.body(MAX_FEED_BYTES), reply.header("Content-Type")).readText()
                }
                JSONObject()
                    .put("status", reply.status)
                    .put("body", body)
                    .put("finalUrl", reply.url)
                    .putOpt("etag", reply.header("ETag"))
                    .putOpt("lastModified", reply.header("Last-Modified"))
            }
        }
    }

    // Everything around the player

    @PluginMethod
    fun setBrowseTree(call: PluginCall) {
        val nodes = call.data.list("nodes").map(BrowseNode::from)
        work(call) {
            app.browse.save(nodes, System.currentTimeMillis())
            main.post { PlaybackService.browseTreeChanged(nodes.size) }
            null
        }
    }

    @PluginMethod
    fun setWidget(call: PluginCall) {
        val status = JaskierWidget.Status(
            rank = call.data.text("rank"),
            level = call.data.number("level").toInt(),
            streak = call.data.number("streak").toInt(),
            bounty = call.data.text("bounty"),
        )
        onMain(call) { JaskierWidget.setStatus(app, status) }
    }

    @PluginMethod
    fun shareFile(call: PluginCall) {
        val name = call.data.text("name").replace(Regex("[^\\p{L}\\p{N}._ -]"), "_").trim('.', ' ').take(100)
        val mime = call.data.text("mime").ifEmpty { "application/octet-stream" }
        val title = call.data.text("title").ifEmpty { null }
        val content = call.data.text("base64").substringAfter("base64,")
        work(call) {
            val folder = File(app.cacheDir, "shared").apply { mkdirs() }
            folder.listFiles().orEmpty().filter { it.lastModified() < System.currentTimeMillis() - KEEP_SHARED_MS }
                .forEach(File::delete)
            val file = File(folder, name.ifEmpty { "jaskier" })
            file.writeBytes(Base64.decode(content, Base64.DEFAULT))
            val uri = FileProvider.getUriForFile(app, "${app.packageName}.fileprovider", file)
            val send = Intent(Intent.ACTION_SEND)
                .setType(mime)
                .putExtra(Intent.EXTRA_STREAM, uri)
                .putExtra(Intent.EXTRA_SUBJECT, title)
                .putExtra(Intent.EXTRA_TITLE, title)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            send.clipData = ClipData.newRawUri(title, uri)
            main.post { activity.startActivity(Intent.createChooser(send, title)) }
            null
        }
    }

    @PluginMethod
    fun requestNotifications(call: PluginCall) {
        if (mayNotify()) answerNotifications(call)
        else requestPermissionForAlias(NOTIFICATIONS, call, "answerNotifications")
    }

    @PermissionCallback
    private fun answerNotifications(call: PluginCall?) {
        call?.finish(JSONObject().put("granted", mayNotify()))
    }

    private fun mayNotify(): Boolean =
        Build.VERSION.SDK_INT < 33 || getPermissionState(NOTIFICATIONS) == PermissionState.GRANTED

    @PluginMethod
    fun getInfo(call: PluginCall) = call.finish(
        JSONObject()
            .put("version", BuildConfig.VERSION_NAME)
            .put("build", BuildConfig.VERSION_CODE)
            .put("sdk", Build.VERSION.SDK_INT),
    )

    // Events

    override fun onState(state: PlayerState, tick: Boolean) {
        // A hidden WebView does not need the clock, only what really changed. It is brought up to date on resume.
        if (!visible && (tick || state.sameSituation(lastState))) return
        lastState = state
        send("state", state.toJson())
    }

    override fun onCompleted(track: Track) =
        send("completed", JSONObject().put("trackId", track.id).put("podcastId", track.podcastId))

    override fun onSkipped(track: Track, credits: Boolean, from: Double, to: Double) = send(
        "skipped",
        JSONObject().put("trackId", track.id).put("credits", credits).put("from", from.rounded()).put("to", to.rounded()),
    )

    override fun onDownload(download: Download) = send("download", download.toJson())

    override fun onFeedsUpdated(podcastIds: List<String>) =
        send("feedsUpdated", JSONObject().put("podcastIds", JSONArray(podcastIds)))

    /** Capacitor registers listeners on its own thread, so they are also notified there. */
    private fun send(event: String, data: JSONObject) =
        bridge.execute { notifyListeners(event, JSObject.fromJSONObject(data)) }

    // Plumbing

    /** Hands the running player's state over, or that of the queue that [play] would go on with. */
    private fun currentState(then: (PlayerState) -> Unit) {
        main.post {
            val engine = PlaybackService.engine
            if (engine?.track != null) {
                then(engine.state())
            } else {
                app.disk.execute {
                    val saved = app.queue.load()
                    then(saved?.state(app.ledger.latest(saved.current.id)) ?: PlayerState())
                }
            }
        }
    }

    private fun player(call: PluginCall, restore: Boolean = true, action: (PlayerEngine) -> Unit) {
        if (restore) app.queue.load() // Reads the file here rather than on the main thread.
        withPlayer { engine ->
            if (engine == null) call.reject("The player could not be started")
            else attempt(call) {
                if (restore) engine.restore()
                action(engine)
                call.resolve()
            }
        }
    }

    /** Runs [action] with the player once its service is up, or with null if that fails. Requests keep their order. */
    private fun withPlayer(action: (PlayerEngine?) -> Unit) {
        main.post {
            val pending = connection ?: connect().also { connection = it }
            pending.addListener({
                val engine = PlaybackService.engine
                if (engine == null) connection = null
                action(engine)
            }, ContextCompat.getMainExecutor(app))
        }
    }

    private fun connect(): ListenableFuture<MediaController> =
        MediaController.Builder(app, SessionToken(app, ComponentName(app, PlaybackService::class.java)))
            .setListener(object : MediaController.Listener {
                override fun onDisconnected(controller: MediaController) {
                    connection = null
                }
            })
            .buildAsync()

    private fun onMain(call: PluginCall, action: () -> Unit) {
        main.post {
            attempt(call) {
                action()
                call.resolve()
            }
        }
    }

    /** Answers [call] with the result of [action], or with what went wrong. */
    private fun work(call: PluginCall, executor: Executor = app.disk, action: () -> JSONObject?) =
        executor.execute { attempt(call) { call.finish(action()) } }

    private fun attempt(call: PluginCall, action: () -> Unit) = try {
        action()
    } catch (e: Exception) {
        call.reject(e.message ?: e.javaClass.simpleName, e)
    }

    private fun PluginCall.finish(data: JSONObject?) =
        if (data == null) resolve() else resolve(JSObject.fromJSONObject(data))

    companion object {
        const val NOTIFICATIONS = "notifications"
        private const val MAX_FEED_BYTES = 40L * 1024 * 1024
        private const val KEEP_SHARED_MS = 3_600_000L
    }
}
