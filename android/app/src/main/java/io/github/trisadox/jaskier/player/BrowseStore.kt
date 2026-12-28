package io.github.trisadox.jaskier.player

import io.github.trisadox.jaskier.util.AtomicText
import io.github.trisadox.jaskier.util.list
import io.github.trisadox.jaskier.util.parseJson
import io.github.trisadox.jaskier.util.text
import io.github.trisadox.jaskier.util.toJsonArray
import java.io.IOException
import org.json.JSONObject

/** `BrowseNode` in src/player/native.ts: a folder in Android Auto and other media browsers. */
data class BrowseNode(val id: String, val title: String, val tracks: List<Track>) {
    companion object {
        fun from(json: JSONObject) =
            BrowseNode(json.text("id"), json.text("title"), json.list("tracks").mapNotNull(Track::from))
    }
}

/** The folders the web UI last handed over, kept for browsers that connect while it is not running. */
class BrowseStore(private val file: AtomicText) {
    class Tree(val nodes: List<BrowseNode>, val at: Long)

    private var tree: Tree? = null

    @Synchronized
    fun load(): Tree = tree ?: parse(file.read()).also { tree = it }

    @Synchronized
    @Throws(IOException::class)
    fun save(nodes: List<BrowseNode>, now: Long) {
        tree = Tree(nodes, now)
        val folders = nodes.toJsonArray {
            JSONObject().put("id", it.id).put("title", it.title).put("tracks", it.tracks.toJsonArray(Track::toJson))
        }
        file.write(JSONObject().put("at", now).put("nodes", folders).toString())
    }

    private fun parse(text: String?): Tree {
        val json = parseJson(text)
        return Tree(json?.list("nodes").orEmpty().map(BrowseNode::from), json?.optLong("at") ?: 0)
    }
}
