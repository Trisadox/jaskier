package io.github.trisadox.jaskier.player

import android.net.Uri
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.Timeline
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.DataSpec
import androidx.media3.datasource.HttpDataSource
import androidx.media3.datasource.ResolvingDataSource
import androidx.media3.exoplayer.drm.DrmSessionManagerProvider
import androidx.media3.exoplayer.source.ForwardingTimeline
import androidx.media3.exoplayer.source.MediaSource
import androidx.media3.exoplayer.source.ProgressiveMediaSource
import androidx.media3.exoplayer.source.SinglePeriodTimeline
import androidx.media3.exoplayer.source.WrappingMediaSource
import androidx.media3.exoplayer.upstream.DefaultLoadErrorHandlingPolicy
import androidx.media3.exoplayer.upstream.LoadErrorHandlingPolicy
import androidx.media3.extractor.DefaultExtractorsFactory
import java.io.File
import java.util.concurrent.Executor
import java.util.concurrent.Executors

/** The track a queued item was made from. */
internal val MediaItem.track: Track? get() = localConfiguration?.tag as? Track

internal fun Track.toMediaItem(): MediaItem = MediaItem.Builder()
    .setMediaId(id)
    .setUri(url)
    .setTag(this)
    .setMediaMetadata(toMetadata().build())
    .build()

internal fun Track.toMetadata(): MediaMetadata.Builder = MediaMetadata.Builder()
    .setTitle(title)
    .setArtist(podcastTitle)
    .setAlbumTitle(podcastTitle)
    .setGenre(genres.firstOrNull())
    .setArtworkUri(artwork.takeIf { it.isNotEmpty() }?.let(Uri::parse))
    .setDurationMs(duration.takeIf { it > 0 }?.let { (it * 1000).toLong() })
    .setMediaType(MediaMetadata.MEDIA_TYPE_PODCAST_EPISODE)
    .setIsPlayable(true)
    .setIsBrowsable(false)

/**
 * Builds the player's source for a [Track]. It begins at the track's own start position, which keeps automatic
 * transitions gapless where a seek after the fact would let the opening be heard. A finished download is preferred over
 * the network; that choice is made when the source is prepared and then kept, because two downloads of an episode with
 * inserted advertising are rarely identical.
 */
internal class TrackSourceFactory(
    private val upstream: DataSource.Factory,
    private val download: (trackId: String) -> File?,
    /** Called from a background thread when more is known about what a file is made of. */
    private val onReport: () -> Unit,
) : MediaSource.Factory {
    // Many podcasts are MP3 files without a seek table; embedded covers only cost memory because the feed has one.
    private val extractors = DefaultExtractorsFactory()
        .setConstantBitrateSeekingEnabled(true)
        .setDisableArtworkMetadata(true)

    override fun createMediaSource(mediaItem: MediaItem): MediaSource {
        val track = requireNotNull(mediaItem.track) { "Only tracks can be queued" }
        val lookout = Lookout(track).apply { onChange = onReport }
        val supply = Supply(upstream, lookout, study) { download(track.id) }
        val source = ProgressiveMediaSource.Factory(supply, extractors)
            .setLoadErrorHandlingPolicy(Persistence)
            .createMediaSource(mediaItem)
        return TrackSource(source, track, supply, lookout)
    }

    private companion object {
        /** Shared, because the player is made anew every now and then. */
        val study: Executor = Executors.newSingleThreadExecutor { Thread(it, "jaskier-lookout") }
    }

    override fun getSupportedTypes(): IntArray = intArrayOf(C.CONTENT_TYPE_OTHER)
    override fun setDrmSessionManagerProvider(provider: DrmSessionManagerProvider): MediaSource.Factory = this
    override fun setLoadErrorHandlingPolicy(policy: LoadErrorHandlingPolicy): MediaSource.Factory = this
}

/** What a file is made of, as far as is known. The player keeps it with the item's place in its timeline. */
internal val Timeline.Window.lookout: Lookout? get() = manifest as? Lookout

/** Where the bytes of a track come from. */
private class Supply(
    private val upstream: DataSource.Factory,
    private val lookout: Lookout,
    private val study: Executor,
    private val find: () -> File?,
) : DataSource.Factory {
    @Volatile private var file: Uri? = null

    /** Where the links led. Another request might get other adverts, so a jump has to go on with the same file. */
    @Volatile private var address: Uri? = null

    fun choose() {
        val found = find()
        file = found?.let(Uri::fromFile)
        if (found != null) study.execute { lookout.study(found) }
    }

    override fun createDataSource(): DataSource {
        val source = upstream.createDataSource()
        val local = file
        return if (local != null) lookout.beside(ResolvingDataSource(source) { it.withUri(local) }) else lookout.on(Steady(source))
    }

    private inner class Steady(private val source: DataSource) : DataSource by source {
        override fun open(dataSpec: DataSpec): Long {
            address?.let { known ->
                try {
                    return source.open(dataSpec.withUri(known))
                } catch (e: HttpDataSource.InvalidResponseCodeException) {
                    // Such addresses do not last forever.
                    if (e.responseCode == 416) throw e
                    source.close()
                    address = null
                }
            }
            return source.open(dataSpec).also { address = source.uri }
        }

        override fun getResponseHeaders(): Map<String, List<String>> = source.responseHeaders
    }
}
private class TrackSource(
    source: MediaSource,
    private val track: Track,
    private val supply: Supply,
    private val lookout: Lookout,
) : WrappingMediaSource(source) {

    /** Lets the player know the start position before anything is loaded. */
    override fun getInitialTimeline(): Timeline = StartingAt(
        SinglePeriodTimeline(C.TIME_UNSET, true, true, false, null, mediaItem),
        track,
        lookout,
        pending = true,
    )

    override fun prepareSourceInternal() {
        supply.choose()
        super.prepareSourceInternal()
    }

    override fun onChildSourceInfoRefreshed(newTimeline: Timeline) =
        refreshSourceInfo(StartingAt(newTimeline, track, lookout, pending = false))

    override fun canUpdateMediaItem(mediaItem: MediaItem): Boolean =
        super.canUpdateMediaItem(mediaItem) && mediaItem.track?.let(::placement) == placement(track)

    /** Everything of a track that is baked into this source. Other settings may change while it plays. */
    private fun placement(track: Track) = listOf(track.start, track.skipIntro, track.skipOutro)
}

private class StartingAt(
    timeline: Timeline,
    private val track: Track,
    private val lookout: Lookout,
    private val pending: Boolean,
) : ForwardingTimeline(timeline) {

    override fun getWindow(windowIndex: Int, window: Window, defaultPositionProjectionUs: Long): Window {
        timeline.getWindow(windowIndex, window, 0)
        window.manifest = lookout
        window.isPlaceholder = window.isPlaceholder || pending
        // Assume the best until the file header is read, so that the skip buttons do not come and go.
        if (window.isPlaceholder) window.isSeekable = true
        val length = window.durationUs
        val start = when {
            !window.isSeekable -> 0.0
            length == C.TIME_UNSET -> track.start
            else -> track.startWithin(length / 1e6)
        }
        window.defaultPositionUs = (start * 1e6).toLong()
        return window
    }

    override fun getPeriod(periodIndex: Int, period: Period, setIds: Boolean): Period {
        timeline.getPeriod(periodIndex, period, setIds)
        period.isPlaceholder = period.isPlaceholder || pending
        return period
    }
}

/** Keeps retrying in the background while buffered audio lasts, except when the server says the file is not there. */
private object Persistence : DefaultLoadErrorHandlingPolicy() {
    override fun getRetryDelayMsFor(loadErrorInfo: LoadErrorHandlingPolicy.LoadErrorInfo): Long {
        val status = (loadErrorInfo.exception as? HttpDataSource.InvalidResponseCodeException)?.responseCode
        val final = status != null && status in 400..499 && status != 408 && status != 429
        return if (final) C.TIME_UNSET else super.getRetryDelayMsFor(loadErrorInfo)
    }
}
