package io.github.trisadox.jaskier.player

import android.net.Uri
import android.os.Bundle
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.session.LibraryResult
import androidx.media3.session.MediaConstants
import androidx.media3.session.MediaLibraryService.LibraryParams
import androidx.media3.session.MediaLibraryService.MediaLibrarySession
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSession.ControllerInfo
import androidx.media3.session.MediaSession.MediaItemsWithStartPosition
import androidx.media3.session.SessionError
import com.google.common.collect.ImmutableList
import com.google.common.util.concurrent.Futures
import com.google.common.util.concurrent.ListenableFuture
import io.github.trisadox.jaskier.JaskierApp

/**
 * What Android Auto, the system's media controls and other browsers see: the folders from the web UI, and the last
 * queue when playback is to be resumed. Files are read on the disk thread.
 */
class Library(private val app: JaskierApp) : MediaLibrarySession.Callback {

    override fun onGetLibraryRoot(
        session: MediaLibrarySession,
        browser: ControllerInfo,
        params: LibraryParams?,
    ): ListenableFuture<LibraryResult<MediaItem>> =
        Futures.immediateFuture(LibraryResult.ofItem(folder(ROOT, "Jaskier"), params))

    override fun onGetItem(
        session: MediaLibrarySession,
        browser: ControllerInfo,
        mediaId: String,
    ): ListenableFuture<LibraryResult<MediaItem>> = read {
        val tree = app.browse.load()
        val item = tree.nodes.firstOrNull { id(it) == mediaId }?.let(::folder) ?: find(tree, mediaId)?.let { (node, i) ->
            entry(node, node.tracks[i], tree.at)
        }
        if (item == null) LibraryResult.ofError(SessionError.ERROR_BAD_VALUE) else LibraryResult.ofItem(item, null)
    }

    override fun onGetChildren(
        session: MediaLibrarySession,
        browser: ControllerInfo,
        parentId: String,
        page: Int,
        pageSize: Int,
        params: LibraryParams?,
    ): ListenableFuture<LibraryResult<ImmutableList<MediaItem>>> = read {
        val tree = app.browse.load()
        val children = if (parentId == ROOT) {
            tree.nodes.map(::folder)
        } else {
            tree.nodes.firstOrNull { id(it) == parentId }?.let { node -> node.tracks.map { entry(node, it, tree.at) } }
        }
        if (children == null) {
            LibraryResult.ofError(SessionError.ERROR_BAD_VALUE)
        } else {
            val from = (page.toLong() * pageSize).coerceIn(0, children.size.toLong()).toInt()
            LibraryResult.ofItemList(children.drop(from).take(pageSize), params)
        }
    }

    /**
     * Browsers only send ids. Choosing an episode queues it together with the rest of its folder; a spoken request
     * without a match, such as "play Jaskier", goes on with the last queue.
     */
    override fun onSetMediaItems(
        mediaSession: MediaSession,
        controller: ControllerInfo,
        mediaItems: List<MediaItem>,
        startIndex: Int,
        startPositionMs: Long,
    ): ListenableFuture<MediaItemsWithStartPosition> = read {
        val tree = app.browse.load()
        val wanted = mediaItems.getOrNull(startIndex.coerceAtLeast(0)) ?: throw UnsupportedOperationException()
        val query = wanted.requestMetadata.searchQuery
        val found = if (query == null) find(tree, wanted.mediaId) else search(tree, query)
        if (found == null) resume() ?: throw UnsupportedOperationException()
        else MediaItemsWithStartPosition(tracks(tree, found).map(Track::toMediaItem), 0, C.TIME_UNSET)
    }

    /** What to queue for a spoken request, or null when nothing in the folders matches it. */
    fun tracksFor(query: String): List<Track>? {
        val tree = app.browse.load()
        return search(tree, query)?.let { tracks(tree, it) }
    }

    /** The rest of a folder from the chosen episode on, each at its resume point. */
    private fun tracks(tree: BrowseStore.Tree, from: Pair<BrowseNode, Int>): List<Track> =
        from.first.tracks.drop(from.second).map { it.copy(startAt = place(it, tree.at)) }

    override fun onAddMediaItems(
        mediaSession: MediaSession,
        controller: ControllerInfo,
        mediaItems: List<MediaItem>,
    ): ListenableFuture<List<MediaItem>> = read {
        val tree = app.browse.load()
        mediaItems.mapNotNull { find(tree, it.mediaId) }.map { (node, i) -> node.tracks[i].toMediaItem() }
    }

    override fun onPlaybackResumption(
        mediaSession: MediaSession,
        controller: ControllerInfo,
        isForPlayback: Boolean,
    ): ListenableFuture<MediaItemsWithStartPosition> = read {
        val resumed = resume() ?: throw UnsupportedOperationException("There is nothing to go on with")
        if (isForPlayback) resumed else preview(resumed)
    }

    private fun resume(): MediaItemsWithStartPosition? {
        val saved = app.queue.load() ?: return null
        val position = saved.resumeAt(app.ledger.latest(saved.current.id))
        return MediaItemsWithStartPosition(
            saved.tracks.map(Track::toMediaItem), saved.index, (position * 1000).toLong(),
        )
    }

    /** The one item the system shows after a restart, complete with a picture because there may be no network yet. */
    private fun preview(resumed: MediaItemsWithStartPosition): MediaItemsWithStartPosition {
        val item = resumed.mediaItems[resumed.startIndex]
        val track = requireNotNull(item.track)
        val metadata = track.toMetadata().setExtras(progress(track, resumed.startPositionMs / 1000.0))
        app.covers.cached(track.artwork)?.let {
            metadata.setArtworkData(it.readBytes(), MediaMetadata.PICTURE_TYPE_FRONT_COVER)
        }
        val shown = item.buildUpon().setMediaMetadata(metadata.build()).build()
        return MediaItemsWithStartPosition(listOf(shown), 0, resumed.startPositionMs)
    }

    private fun entry(node: BrowseNode, track: Track, treeAt: Long): MediaItem {
        val metadata = track.toMetadata()
            .setArtworkUri(CoverProvider.uri(app, track.artwork))
            .setExtras(progress(track, place(track, treeAt)))
        return MediaItem.Builder().setMediaId(id(node, track)).setMediaMetadata(metadata.build()).build()
    }

    private fun folder(node: BrowseNode) = folder(id(node), node.title)

    private fun folder(id: String, title: String): MediaItem {
        val metadata = MediaMetadata.Builder()
            .setTitle(title)
            .setMediaType(MediaMetadata.MEDIA_TYPE_FOLDER_PODCASTS)
            .setIsBrowsable(true)
            .setIsPlayable(false)
        return MediaItem.Builder().setMediaId(id).setMediaMetadata(metadata.build()).build()
    }

    /** Resume point of a browsed track: listening since the folders were handed over knows better than they do. */
    private fun place(track: Track, treeAt: Long): Double {
        val heard = app.ledger.latest(track.id)?.takeIf { it.at > treeAt } ?: return track.startAt
        return if (heard.completed) 0.0 else heard.position
    }

    private fun progress(track: Track, position: Double) = Bundle().apply {
        val share = if (track.duration > 0) (position / track.duration).coerceIn(0.0, 1.0) else 0.0
        val status = if (share > 0) {
            MediaConstants.EXTRAS_VALUE_COMPLETION_STATUS_PARTIALLY_PLAYED
        } else {
            MediaConstants.EXTRAS_VALUE_COMPLETION_STATUS_NOT_PLAYED
        }
        putInt(MediaConstants.EXTRAS_KEY_COMPLETION_STATUS, status)
        putDouble(MediaConstants.EXTRAS_KEY_COMPLETION_PERCENTAGE, share)
    }

    private fun find(tree: BrowseStore.Tree, mediaId: String): Pair<BrowseNode, Int>? =
        locate(tree) { node, track -> id(node, track) == mediaId } ?: locate(tree) { _, track -> track.id == mediaId }

    private fun search(tree: BrowseStore.Tree, query: String): Pair<BrowseNode, Int>? {
        val words = query.trim()
        if (words.isEmpty()) return null
        return locate(tree) { _, track -> track.podcastTitle.contains(words, ignoreCase = true) }
            ?: locate(tree) { _, track -> track.title.contains(words, ignoreCase = true) }
    }

    private fun locate(tree: BrowseStore.Tree, test: (BrowseNode, Track) -> Boolean): Pair<BrowseNode, Int>? =
        tree.nodes.firstNotNullOfOrNull { node ->
            node.tracks.indexOfFirst { test(node, it) }.takeIf { it >= 0 }?.let { node to it }
        }

    private fun id(node: BrowseNode) = "folder/${node.id}"
    private fun id(node: BrowseNode, track: Track) = "episode/${Uri.encode(node.id)}/${Uri.encode(track.id)}"

    private fun <T> read(block: () -> T): ListenableFuture<T> = Futures.submit(block, app.disk)

    companion object {
        const val ROOT = "root"
    }
}
