package io.github.trisadox.jaskier.player

import android.content.Context
import android.media.AudioManager
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import androidx.annotation.MainThread
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.ForwardingPlayer
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.PlaybackParameters
import androidx.media3.common.Player
import androidx.media3.common.Timeline
import androidx.media3.common.util.Util
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.RenderersFactory
import androidx.media3.exoplayer.audio.DefaultAudioSink
import androidx.media3.exoplayer.audio.MediaCodecAudioRenderer
import androidx.media3.exoplayer.mediacodec.MediaCodecSelector
import io.github.trisadox.jaskier.Hub
import io.github.trisadox.jaskier.JaskierApp
import io.github.trisadox.jaskier.USER_AGENT
import java.io.IOException
import kotlin.math.max
import kotlin.math.min

/**
 * The player and everything Jaskier adds to it: settings per track, where an episode ends, the sleep timer, listening
 * time and a queue that outlives the process. [PlaybackService] owns the only instance.
 */
@MainThread
class PlayerEngine(private val app: JaskierApp, renderers: RenderersFactory = soundOnly(app)) {
    /** What is known about the current run through one episode. */
    private class Run {
        /** Real length in seconds, 0 until the player knows it. */
        var length = 0.0

        /** Played or moved, so that its position is worth remembering. */
        var touched = false
        var finished = false
        var refetched = false
    }

    val sources: DataSource.Factory = DefaultDataSource.Factory(
        app,
        DefaultHttpDataSource.Factory()
            .setUserAgent(USER_AGENT)
            .setAllowCrossProtocolRedirects(true)
            .setConnectTimeoutMs(15_000)
            .setReadTimeoutMs(20_000),
    )

    private val exo = createPlayer(renderers)

    /** What the media session controls: the player with podcast manners. */
    val player: Player = SessionPlayer()

    private val main = Handler(Looper.getMainLooper())
    private val ticker = Runnable(::tick)
    private val announcer = Runnable { publish(tick = false) }
    private val queueSaver = Runnable(::saveQueue)

    private val meter = ListeningMeter { track, seconds, content ->
        app.ledger.listen(track, System.currentTimeMillis(), seconds, content)
    }
    private val sleep = SleepTimer()
    private val boost = Boost()
    private val reconnect = Reconnect(app, ::goOnAfterOutage)

    private var run = Run()
    private var error: String? = null

    /** The last episode of the queue is over. Playing on means the next one, or the same one from the start. */
    private var ended = false
    private var savedAt = 0L
    private var publishedAt = 0L

    /** Called after every change that is visible outside, but not for mere progress. */
    var onChange: () -> Unit = {}

    val track: Track? get() = exo.currentMediaItem?.track

    /** Whether a play/pause button should offer to pause. */
    val playing: Boolean get() = !ended && !Util.shouldShowPlayButton(exo)

    init {
        exo.addListener(Events())
        boost.attach(exo.audioSessionId)
    }

    // Commands

    fun setQueue(tracks: List<Track>, index: Int, position: Double?, autoplay: Boolean) {
        reconnect.cancel()
        if (!autoplay) {
            // Stay unprepared: nothing is loaded, and no notification appears, before somebody presses play.
            exo.pause()
            exo.stop()
        }
        val start = position?.let { (it * 1000).toLong().coerceAtLeast(0) } ?: C.TIME_UNSET
        exo.setMediaItems(tracks.map(Track::toMediaItem), index, start)
        if (autoplay) play()
    }

    /** Replaces what comes after the current track. */
    fun setUpcoming(tracks: List<Track>) {
        val next = exo.currentMediaItemIndex + 1
        when {
            exo.mediaItemCount == 0 -> exo.setMediaItems(tracks.map(Track::toMediaItem))
            queue().drop(next) != tracks ->
                exo.replaceMediaItems(next, exo.mediaItemCount, tracks.map(Track::toMediaItem))
        }
    }

    fun play() {
        restore()
        if (exo.mediaItemCount > 0) Util.handlePlayButtonAction(player)
    }

    fun pause() = player.pause()

    /** Stops for good and forgets the queue. */
    fun clear() {
        player.stop()
        sleep.cancel()
        followSleep()
        exo.clearMediaItems()
    }

    fun next() {
        if (!exo.hasNextMediaItem()) return
        val goOn = exo.playWhenReady || ended || error != null
        exo.seekToNextMediaItem()
        if (goOn) play()
    }

    fun seekTo(position: Double) = exo.seekTo((position * 1000).toLong().coerceAtLeast(0))

    fun seekBy(delta: Double) {
        val target = max(0, exo.currentPosition + (delta * 1000).toLong())
        exo.seekTo(if (exo.duration == C.TIME_UNSET) target else min(target, exo.duration))
    }

    fun setPlayback(speed: Double?, trimSilence: Boolean?, boost: Boolean?) {
        val old = track ?: return
        val new = old.copy(
            speed = speed?.toFloat()?.coerceIn(Track.SPEEDS) ?: old.speed,
            trimSilence = trimSilence ?: old.trimSilence,
            boost = boost ?: old.boost,
        )
        // Keeps the queue, and with it a later resumption, in line. The source stays the same, so nothing is heard.
        if (new != old) exo.replaceMediaItem(exo.currentMediaItemIndex, new.toMediaItem())
        apply(new)
        announce()
    }

    fun setSkips(steps: SkipSteps) {
        exo.setSeekBackIncrementMs(steps.back * 1000L)
        exo.setSeekForwardIncrementMs(steps.forward * 1000L)
    }

    fun setSleep(minutes: Double, episodes: Int) {
        when {
            minutes > 0 -> sleep.afterMinutes(minutes, now(), System.currentTimeMillis())
            episodes > 0 -> sleep.afterEpisodes(episodes)
            else -> sleep.cancel()
        }
        followSleep()
        announce()
    }

    /** Loads the queue of an earlier process, without playing it. */
    fun restore() {
        if (exo.mediaItemCount > 0) return
        val saved = app.queue.load() ?: return
        val position = saved.resumeAt(app.ledger.latest(saved.current.id))
        exo.setMediaItems(saved.tracks.map(Track::toMediaItem), saved.index, (position * 1000).toLong())
    }

    /** Brings the ledger up to this moment, including the position. */
    fun checkpoint() {
        settle()
        noteProgress()
    }

    fun state(): PlayerState {
        val sleep = sleep.mode(now())
        val track = track ?: return PlayerState(sleep = sleep)
        val length = if (exo.duration != C.TIME_UNSET) exo.duration / 1000.0 else track.duration
        return PlayerState(
            trackId = track.id,
            index = exo.currentMediaItemIndex,
            playing = playing,
            buffering = playing && exo.playbackState == Player.STATE_BUFFERING,
            position = if (ended) length else exo.currentPosition / 1000.0,
            duration = length,
            buffered = exo.bufferedPosition / 1000.0,
            speed = exo.playbackParameters.speed,
            trimSilence = exo.skipSilenceEnabled,
            boost = boost.enabled,
            sleep = sleep,
            error = error,
        )
    }

    fun release() {
        meter.stop(now(), exo.currentPosition)
        noteProgress()
        main.removeCallbacksAndMessages(null)
        reconnect.cancel()
        saveLedger()
        boost.release()
        exo.release()
    }

    // The clock

    /** Runs about once a second while something plays, more often when something is about to happen. */
    private fun tick() {
        main.removeCallbacks(ticker)
        settle()
        if (fellAsleep()) return
        val now = now()
        if (exo.isPlaying) {
            exo.volume = sleep.volume(now)
            if (outroReached()) return finishEarly()
            if (now - savedAt >= SAVE_EVERY_MS) save()
            if (now - publishedAt >= TICK_MS - SLACK_MS) publish(tick = true)
        }
        schedule(now)
    }

    private fun schedule(now: Long) {
        var wait = if (exo.isPlaying) TICK_MS else Long.MAX_VALUE
        sleep.remaining(now)?.let { left ->
            val fading = exo.isPlaying && left <= SleepTimer.FADE_MS
            wait = min(wait, if (fading) FADE_STEP_MS else if (exo.isPlaying) left - SleepTimer.FADE_MS else left)
        }
        val track = track
        if (exo.isPlaying && track != null && track.skipOutro > 0 && run.length > 0) {
            val left = track.endOf(run.length) * 1000 - exo.currentPosition
            wait = min(wait, (left / exo.playbackParameters.speed).toLong())
        }
        if (wait < Long.MAX_VALUE) main.postDelayed(ticker, wait.coerceAtLeast(SLACK_MS))
    }

    private fun outroReached(): Boolean {
        val track = track ?: return false
        return track.skipOutro > 0 && run.length > 0 && exo.currentPosition >= track.endOf(run.length) * 1000
    }

    /** Only the outro is left: the episode counts as finished and the next one begins. */
    private fun finishEarly() {
        complete(track, run.length)
        if (sleep.episodeEnded()) exo.pause()
        followSleep()
        if (exo.hasNextMediaItem()) exo.seekToNextMediaItem() else endQueue()
    }

    private fun endQueue() {
        ended = true
        exo.pause()
        announce()
        keepQueue()
    }

    /** Stops when the sleep timer has run out. */
    private fun fellAsleep(): Boolean {
        if (!sleep.isOver(now())) return false
        sleep.cancel()
        player.pause()
        followSleep()
        announce()
        return true
    }

    /** The connection is back. That is no reason to wake anybody up, or to talk over other music. */
    private fun goOnAfterOutage() {
        if (!fellAsleep() && !app.getSystemService(AudioManager::class.java).isMusicActive) play()
    }

    /** Lets the player itself stop after the last episode, so that not even a breath of the next one is heard. */
    private fun followSleep() {
        exo.pauseAtEndOfMediaItems = sleep.lastEpisode
        exo.volume = sleep.volume(now())
        schedule(now())
    }

    // Bookkeeping

    /** Books listening up to this moment. */
    private fun settle() {
        learnLength()
        if (exo.isPlaying) meter.sample(now(), exo.currentPosition)
    }

    private fun learnLength() {
        if (exo.duration != C.TIME_UNSET) run.length = exo.duration / 1000.0
    }

    private fun complete(track: Track?, end: Double) {
        if (track == null || run.finished) return
        run.finished = true
        val length = if (end > 0) end else track.duration
        app.ledger.note(track, length, length, completed = true, at = System.currentTimeMillis())
        Hub.tell { onCompleted(track) }
        save()
    }

    private fun noteProgress() {
        track?.let { note(it, exo.currentPosition / 1000.0) }
    }

    private fun note(track: Track, position: Double) {
        if (!run.touched || run.finished) return
        val length = if (run.length > 0) run.length else track.duration
        app.ledger.note(track, position, length, completed = false, at = System.currentTimeMillis())
    }

    private fun save() {
        savedAt = now()
        noteProgress()
        app.disk.execute(::saveLedger)
    }

    private fun saveLedger() = try {
        app.ledger.save()
    } catch (e: IOException) {
        Log.w(TAG, "Cannot save the listening ledger", e)
        Unit
    }

    private fun queue(): List<Track> = List(exo.mediaItemCount) { exo.getMediaItemAt(it).track }.filterNotNull()

    private fun keepQueue() {
        main.removeCallbacks(queueSaver)
        main.post(queueSaver)
    }

    private fun saveQueue() {
        val tracks = queue()
        val index = if (ended) exo.nextMediaItemIndex else exo.currentMediaItemIndex
        val saved = if (index in tracks.indices) {
            val position = if (ended) tracks[index].start else exo.currentPosition / 1000.0
            QueueStore.Saved(tracks, index, position, System.currentTimeMillis())
        } else {
            null
        }
        app.queue.save(saved)
    }

    /** Lets a track that was left go on where it was left when somebody returns to it in the queue. */
    private fun keepPlace(index: Int, track: Track, position: Double) = main.post {
        val here = index != exo.currentMediaItemIndex && index < exo.mediaItemCount
        if (here && exo.getMediaItemAt(index).track === track) {
            exo.replaceMediaItem(index, track.copy(startAt = position).toMediaItem())
        }
    }

    private fun apply(track: Track) {
        exo.playbackParameters = PlaybackParameters(track.speed)
        exo.skipSilenceEnabled = track.trimSilence
        boost.enabled = track.boost
    }

    // News

    /** Reports the new situation once the current burst of player callbacks is over. */
    private fun announce() {
        main.removeCallbacks(announcer)
        main.post(announcer)
    }

    private fun publish(tick: Boolean) {
        publishedAt = now()
        val state = state()
        Hub.tell { onState(state, tick) }
        if (!tick) onChange()
    }

    private fun now() = SystemClock.elapsedRealtime()

    private inner class Events : Player.Listener {
        override fun onIsPlayingChanged(isPlaying: Boolean) {
            if (isPlaying) {
                run.touched = true
                error = null
                meter.start(track, now(), exo.currentPosition)
                tick()
            } else {
                meter.stop(now(), exo.currentPosition)
                save()
            }
        }

        override fun onPositionDiscontinuity(old: Player.PositionInfo, new: Player.PositionInfo, reason: Int) {
            // Trimmed silence belongs to the recording that was just heard.
            if (reason == Player.DISCONTINUITY_REASON_SILENCE_SKIP) return
            val from = old.mediaItem?.track
            meter.jump(now(), old.positionMs, new.positionMs, new.mediaItem?.track)
            val moved = old.windowUid != new.windowUid
            if (reason == Player.DISCONTINUITY_REASON_AUTO_TRANSITION) {
                complete(from, old.positionMs / 1000.0)
                sleep.episodeEnded()
                followSleep()
            } else if (moved && from != null) {
                note(from, old.positionMs / 1000.0)
            } else if (reason == Player.DISCONTINUITY_REASON_SEEK) {
                // Somebody moved around in the episode, perhaps back from its end.
                run.touched = true
                run.finished = false
                ended = false
            }
            if (moved && from != null && run.touched) {
                keepPlace(old.mediaItemIndex, from, if (run.finished) 0.0 else old.positionMs / 1000.0)
            }
            announce()
        }

        override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) {
            // After a gapless transition the new track is already playing, and no callback will say so.
            run = Run().apply { touched = exo.isPlaying }
            ended = false
            error = null
            mediaItem?.track?.let(::apply)
            save()
        }

        override fun onPlaybackStateChanged(playbackState: Int) {
            if (playbackState != Player.STATE_ENDED || exo.mediaItemCount == 0 || ended) return
            settle()
            complete(track, run.length)
            sleep.episodeEnded()
            followSleep()
            endQueue()
        }

        override fun onPlayWhenReadyChanged(playWhenReady: Boolean, reason: Int) {
            // The sleep timer let the player stop at the end of an episode that has a successor.
            if (reason != Player.PLAY_WHEN_READY_CHANGE_REASON_END_OF_MEDIA_ITEM || !exo.hasNextMediaItem()) return
            settle()
            complete(track, run.length)
            sleep.episodeEnded()
            followSleep()
            val index = exo.currentMediaItemIndex
            main.post { if (exo.currentMediaItemIndex == index && !exo.playWhenReady) exo.seekToNextMediaItem() }
        }

        override fun onPlayerError(e: PlaybackException) {
            Log.w(TAG, "Playback of ${track?.url} failed", e)
            if (e.errorCode == PlaybackException.ERROR_CODE_IO_FILE_NOT_FOUND && !run.refetched) {
                // The download was deleted while it was open; preparing again picks the original address.
                run.refetched = true
                exo.prepare()
                return
            }
            error = PlaybackErrors.describe(e, reconnect.online)
            val wanted = exo.playWhenReady
            exo.pause()
            if (wanted && PlaybackErrors.isConnection(e) && !reconnect.online) reconnect.await()
        }

        override fun onPlaybackParametersChanged(playbackParameters: PlaybackParameters) {
            settle()
            meter.speed = playbackParameters.speed
        }

        override fun onAudioSessionIdChanged(audioSessionId: Int) = boost.attach(audioSessionId)

        override fun onTimelineChanged(timeline: Timeline, reason: Int) {
            // Not the moment to measure listening: when the queue changed, the position already belongs to another
            // track, and the callback that says so comes later.
            if (reason == Player.TIMELINE_CHANGE_REASON_PLAYLIST_CHANGED) keepQueue() else learnLength()
        }

        override fun onEvents(player: Player, events: Player.Events) {
            if (events.contains(Player.EVENT_MEDIA_ITEM_TRANSITION)) keepQueue()
            if (events.containsAny(
                    Player.EVENT_MEDIA_ITEM_TRANSITION,
                    Player.EVENT_TIMELINE_CHANGED,
                    Player.EVENT_PLAYBACK_STATE_CHANGED,
                    Player.EVENT_PLAY_WHEN_READY_CHANGED,
                    Player.EVENT_IS_PLAYING_CHANGED,
                    Player.EVENT_PLAYBACK_PARAMETERS_CHANGED,
                    Player.EVENT_SKIP_SILENCE_ENABLED_CHANGED,
                    Player.EVENT_PLAYER_ERROR,
                )
            ) {
                announce()
            }
        }
    }

    private inner class SessionPlayer : ForwardingPlayer(exo) {
        override fun play() {
            goOn()
            super.play()
        }

        override fun setPlayWhenReady(playWhenReady: Boolean) = if (playWhenReady) play() else pause()

        override fun pause() {
            reconnect.cancel()
            super.pause()
        }

        override fun stop() {
            pause()
            super.stop()
        }

        /** Headsets and steering wheels have this button; starting a long episode over is hardly ever meant. */
        override fun seekToPrevious() = seekBack()

        /** Media3 calls this when play is pressed at the end. */
        override fun seekToDefaultPosition() = if (ended) goOn() else super.seekToDefaultPosition()

        private fun goOn() {
            reconnect.cancel()
            error = null
            if (sleep.isOver(now())) {
                // Last night's timer must not stop this morning's listening.
                sleep.cancel()
                followSleep()
            }
            if (ended) {
                ended = false
                if (exo.hasNextMediaItem()) exo.seekToNextMediaItem()
                else exo.seekTo(((track?.skipIntro ?: 0.0) * 1000).toLong())
            }
            if (exo.playbackState == Player.STATE_IDLE) exo.prepare()
        }
    }

    private fun createPlayer(renderers: RenderersFactory): ExoPlayer {
        val speech = AudioAttributes.Builder()
            .setUsage(C.USAGE_MEDIA)
            .setContentType(C.AUDIO_CONTENT_TYPE_SPEECH)
            .build()
        // Load speech in long bursts, which lets the radio sleep in between and bridges tunnels, and keep the last
        // minute so that skipping back is instant. The default size limit still caps the memory at 13 MB.
        val buffers = DefaultLoadControl.Builder()
            .setBufferDurationsMsForStreaming(120_000, 600_000, 1_500, 4_000)
            .setBackBuffer(60_000, false)
            .build()
        val steps = SkipSteps.load(app)
        return ExoPlayer.Builder(app, renderers, TrackSourceFactory(sources, app.downloads::fileFor))
            .setAudioAttributes(speech, true)
            .setHandleAudioBecomingNoisy(true)
            .setWakeMode(C.WAKE_MODE_NETWORK)
            .setLoadControl(buffers)
            .setSeekBackIncrementMs(steps.back * 1000L)
            .setSeekForwardIncrementMs(steps.forward * 1000L)
            .build()
    }

    private companion object {
        const val TAG = "JaskierPlayer"
        const val TICK_MS = 1_000L
        const val SLACK_MS = 50L
        const val FADE_STEP_MS = 100L
        const val SAVE_EVERY_MS = 10_000L

        /** Video podcasts are listened to as well; without a video renderer their pictures cost nothing. */
        fun soundOnly(context: Context) = RenderersFactory { handler, _, listener, _, _ ->
            val sink = DefaultAudioSink.Builder(context).build()
            arrayOf(MediaCodecAudioRenderer(context, MediaCodecSelector.DEFAULT, true, handler, listener, sink))
        }
    }
}
