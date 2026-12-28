package io.github.trisadox.jaskier.player

import android.net.Uri
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.Timeline
import androidx.media3.datasource.DataSource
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
) : MediaSource.Factory {
    // Many podcasts are MP3 files without a seek table; embedded covers only cost memory because the feed has one.
    private val extractors = DefaultExtractorsFactory()
        .setConstantBitrateSeekingEnabled(true)
        .setDisableArtworkMetadata(true)

    override fun createMediaSource(mediaItem: MediaItem): MediaSource {
        val track = requireNotNull(mediaItem.track) { "Only tracks can be queued" }
        val choice = LocalFirst(upstream) { download(track.id) }
        val source = ProgressiveMediaSource.Factory(choice, extractors)
            .setLoadErrorHandlingPolicy(Persistence)
            .createMediaSource(mediaItem)
        return TrackSource(source, track, choice)
    }

    override fun getSupportedTypes(): IntArray = intArrayOf(C.CONTENT_TYPE_OTHER)
    override fun setDrmSessionManagerProvider(provider: DrmSessionManagerProvider): MediaSource.Factory = this
    override fun setLoadErrorHandlingPolicy(policy: LoadErrorHandlingPolicy): MediaSource.Factory = this
}

private class LocalFirst(private val upstream: DataSource.Factory, private val find: () -> File?) : DataSource.Factory {
    @Volatile private var file: Uri? = null

    fun choose() {
        file = find()?.let(Uri::fromFile)
    }

    override fun createDataSource(): DataSource = ResolvingDataSource(upstream.createDataSource()) { spec ->
        file?.let(spec::withUri) ?: spec
    }
}

private class TrackSource(source: MediaSource, private val track: Track, private val choice: LocalFirst) :
    WrappingMediaSource(source) {

    /** Lets the player know the start position before anything is loaded. */
    override fun getInitialTimeline(): Timeline = StartingAt(
        SinglePeriodTimeline(C.TIME_UNSET, true, true, false, null, mediaItem),
        track,
        pending = true,
    )

    override fun prepareSourceInternal() {
        choice.choose()
        super.prepareSourceInternal()
    }

    override fun onChildSourceInfoRefreshed(newTimeline: Timeline) =
        refreshSourceInfo(StartingAt(newTimeline, track, pending = false))

    override fun canUpdateMediaItem(mediaItem: MediaItem): Boolean =
        super.canUpdateMediaItem(mediaItem) && mediaItem.track?.let(::placement) == placement(track)

    /** Everything of a track that is baked into this source. Other settings may change while it plays. */
    private fun placement(track: Track) = listOf(track.start, track.skipIntro, track.skipOutro)
}

private class StartingAt(timeline: Timeline, private val track: Track, private val pending: Boolean) :
    ForwardingTimeline(timeline) {

    override fun getWindow(windowIndex: Int, window: Window, defaultPositionProjectionUs: Long): Window {
        timeline.getWindow(windowIndex, window, 0)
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
