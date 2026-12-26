package dev.yusuf.opentiktok

import android.annotation.SuppressLint
import android.app.Activity
import android.app.AlertDialog
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.StateListDrawable
import android.net.Uri
import android.os.Bundle
import android.view.*
import android.view.inputmethod.EditorInfo
import android.webkit.*
import android.widget.*
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.ui.PlayerView
import androidx.webkit.*
import org.json.JSONArray
import java.net.URL
import java.util.concurrent.Executors

/** Native screens and remote control; TikTok's page stays hidden behind them and only supplies data. */
@SuppressLint("UnsafeOptInUsageError", "SetJavaScriptEnabled")
class NativeActivity : Activity() {
    private class Video(val id: String, val src: String, val cover: String, val likes: String)

    private val videos = ArrayList<Video>()
    private val covers = android.util.LruCache<String, android.graphics.Bitmap>(40)
    private val io = Executors.newFixedThreadPool(3)
    private lateinit var web: WebView
    private lateinit var menu: View
    private lateinit var grid: GridView
    private lateinit var status: TextView
    private lateinit var screen: View
    private lateinit var playerView: PlayerView
    private var player: ExoPlayer? = null
    private var signingIn = false

    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()

    private fun box(fill: Int, stroke: Int) = GradientDrawable().apply {
        cornerRadius = dp(10).toFloat()
        setColor(fill)
        setStroke(dp(3), stroke)
    }

    private fun focusBox() = StateListDrawable().apply {
        addState(intArrayOf(android.R.attr.state_focused), box(0x33FFFFFF, Color.WHITE))
        addState(intArrayOf(), box(Color.TRANSPARENT, Color.TRANSPARENT))
    }

    private val adapter = object : BaseAdapter() {
        override fun getCount() = videos.size
        override fun getItem(i: Int) = videos[i]
        override fun getItemId(i: Int) = i.toLong()
        override fun getView(i: Int, old: View?, parent: ViewGroup): View {
            val cell = old as? FrameLayout ?: FrameLayout(this@NativeActivity).apply {
                layoutParams = AbsListView.LayoutParams(-1, dp(250))
                setPadding(dp(4), dp(4), dp(4), dp(4))
                addView(ImageView(context).apply { scaleType = ImageView.ScaleType.CENTER_CROP })
                addView(TextView(context).apply { setTextColor(Color.WHITE); setShadowLayer(4f, 0f, 1f, Color.BLACK); setPadding(dp(8), 0, 0, dp(6)) },
                    FrameLayout.LayoutParams(-2, -2, Gravity.BOTTOM))
            }
            val v = videos[i]
            (cell.getChildAt(1) as TextView).text = "\u2661 " + v.likes
            val image = cell.getChildAt(0) as ImageView
            image.tag = v.cover
            image.setImageBitmap(covers.get(v.cover))
            if (covers.get(v.cover) == null) io.execute {
                val bitmap = runCatching {
                    URL(v.cover).openStream().use { BitmapFactory.decodeStream(it, null, BitmapFactory.Options().apply { inSampleSize = 2 }) }
                }.getOrNull() ?: return@execute
                covers.put(v.cover, bitmap)
                image.post { if (image.tag == v.cover) image.setImageBitmap(bitmap) }
            }
            return cell
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        web = WebView(this).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            passAsDesktopChrome(settings)
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                    val host = request.url.host.orEmpty()
                    return !(request.url.scheme == "https" && (host == "tiktok.com" || host.endsWith(".tiktok.com")))
                }
            }
            isFocusable = false
        }
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, true)
        val origin = setOf("https://*.tiktok.com")
        val supported = WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT) &&
            WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)
        if (supported) {
            WebViewCompat.addDocumentStartJavaScript(web, assets.open("grab.js").bufferedReader().use { it.readText() }, origin)
            WebViewCompat.addWebMessageListener(web, "glassApp", origin) { _, message, _, _, _ -> add(message.data.orEmpty()) }
        }

        status = TextView(this).apply { setTextColor(Color.GRAY); textSize = 16f; setPadding(dp(8), dp(8), 0, dp(8)) }
        grid = GridView(this).apply {
            numColumns = 4
            adapter = this@NativeActivity.adapter
            selector = focusBox()
            setDrawSelectorOnTop(true)
            setOnItemClickListener { _, _, i, _ -> play(i) }
            setOnScrollListener(object : AbsListView.OnScrollListener {
                override fun onScrollStateChanged(view: AbsListView, state: Int) {}
                override fun onScroll(view: AbsListView, first: Int, shown: Int, total: Int) {
                    if (total > 0 && first + shown >= total - 4) more()
                }
            })
        }
        menu = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(12), dp(24), dp(12), dp(24))
            fun button(label: String, action: () -> Unit) = addView(TextView(context).apply {
                text = label
                textSize = 18f
                setTextColor(Color.WHITE)
                isFocusable = true
                background = focusBox()
                setPadding(dp(16), dp(12), dp(16), dp(12))
                setOnClickListener { action() }
            }, LinearLayout.LayoutParams(-1, -2))
            button("Home") { open("https://www.tiktok.com/foryou") }
            button("Search") { askSearch() }
            button("Following") { open("https://www.tiktok.com/following") }
            button("Sign in") { signIn() }
        }
        val home = LinearLayout(this).apply {
            setBackgroundColor(0xFF121212.toInt())
            addView(menu, LinearLayout.LayoutParams(dp(170), -1))
            addView(LinearLayout(context).apply {
                orientation = LinearLayout.VERTICAL
                setPadding(dp(12), dp(12), dp(12), 0)
                addView(status)
                addView(grid, LinearLayout.LayoutParams(-1, -1))
            }, LinearLayout.LayoutParams(0, -1, 1f))
        }
        playerView = PlayerView(this).apply { useController = false; setBackgroundColor(Color.BLACK); visibility = View.GONE }
        screen = home
        setContentView(FrameLayout(this).apply { addView(web); addView(home); addView(playerView) })
        menu.requestFocus()
        if (supported) open("https://www.tiktok.com/foryou") else status.text = "Update Android System WebView to use this app."
    }

    private fun open(url: String) {
        videos.clear()
        adapter.notifyDataSetChanged()
        status.text = "Loading\u2026"
        web.loadUrl(url)
    }

    private fun more() = web.evaluateJavascript("window.glassMore && glassMore()", null)

    private fun add(json: String) {
        val list = runCatching { JSONArray(json) }.getOrNull() ?: return
        for (i in 0 until list.length()) {
            val o = list.getJSONObject(i)
            val id = o.optString("id")
            if (videos.any { it.id == id }) continue
            val video = Video(id, o.optString("src"), o.optString("cover"), o.optString("likes"))
            videos.add(video)
            player?.addMediaItem(MediaItem.fromUri(video.src))
        }
        status.text = ""
        adapter.notifyDataSetChanged()
    }

    private fun play(index: Int) {
        web.onPause()
        val http = DefaultHttpDataSource.Factory()
            .setUserAgent(web.settings.userAgentString)
            .setDefaultRequestProperties(mapOf(
                "Referer" to "https://www.tiktok.com/",
                "Cookie" to CookieManager.getInstance().getCookie("https://www.tiktok.com").orEmpty(),
            ))
        player = ExoPlayer.Builder(this).setMediaSourceFactory(DefaultMediaSourceFactory(http)).build().also { p ->
            p.addListener(object : Player.Listener {
                override fun onPlayerError(error: PlaybackException) {
                    Toast.makeText(this@NativeActivity, "Can\u2019t play: ${error.errorCodeName}", Toast.LENGTH_LONG).show()
                }
            })
            playerView.player = p
            p.setMediaItems(videos.map { MediaItem.fromUri(it.src) }, index, 0)
            p.prepare()
            p.play()
        }
        screen.visibility = View.INVISIBLE
        playerView.visibility = View.VISIBLE
        playerView.requestFocus()
    }

    private fun stop() {
        val at = player?.currentMediaItemIndex ?: return
        player?.release()
        player = null
        playerView.visibility = View.GONE
        screen.visibility = View.VISIBLE
        grid.requestFocus()
        grid.setSelection(at)
        web.onResume()
    }

    private fun signIn() {
        signingIn = true
        screen.visibility = View.GONE
        web.loadUrl("https://www.tiktok.com/login/qrcode")
    }

    private fun askSearch() {
        val input = EditText(this).apply { isSingleLine = true; imeOptions = EditorInfo.IME_ACTION_SEARCH }
        val dialog = AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
            .setTitle("Search TikTok").setView(input).create()
        input.setOnEditorActionListener { _, _, _ ->
            val query = input.text.toString().trim()
            if (query.isNotEmpty()) {
                dialog.dismiss()
                open("https://www.tiktok.com/search/video?q=" + Uri.encode(query))
            }
            true
        }
        dialog.show()
        input.requestFocus()
    }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        val down = event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0
        if (event.keyCode == KeyEvent.KEYCODE_BACK && (player != null || signingIn)) {
            if (down) {
                if (signingIn) {
                    signingIn = false
                    screen.visibility = View.VISIBLE
                    menu.requestFocus()
                    open("https://www.tiktok.com/foryou")
                } else stop()
            }
            return true
        }
        val p = player ?: return super.dispatchKeyEvent(event)
        if (down) when (event.keyCode) {
            KeyEvent.KEYCODE_DPAD_DOWN, KeyEvent.KEYCODE_MEDIA_NEXT -> {
                p.seekToNextMediaItem()
                if (p.currentMediaItemIndex >= videos.size - 3) { web.onResume(); more() }
            }
            KeyEvent.KEYCODE_DPAD_UP, KeyEvent.KEYCODE_MEDIA_PREVIOUS -> p.seekToPreviousMediaItem()
            KeyEvent.KEYCODE_DPAD_CENTER, KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE ->
                if (p.isPlaying) p.pause() else p.play()
        }
        return true
    }

    private fun passAsDesktopChrome(settings: WebSettings) {
        val full = CHROME_VERSION.find(settings.userAgentString)?.groupValues?.get(1) ?: "130.0.0.0"
        val major = full.substringBefore('.')
        settings.userAgentString = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
            "(KHTML, like Gecko) Chrome/$major.0.0.0 Safari/537.36"
        if (WebViewFeature.isFeatureSupported(WebViewFeature.USER_AGENT_METADATA)) {
            fun brand(name: String, version: String) =
                UserAgentMetadata.BrandVersion.Builder().setBrand(name).setMajorVersion(version.substringBefore('.'))
                    .setFullVersion(version).build()
            WebSettingsCompat.setUserAgentMetadata(settings, UserAgentMetadata.Builder()
                .setBrandVersionList(listOf(brand("Chromium", full), brand("Google Chrome", full), brand("Not.A/Brand", "99.0.0.0")))
                .setFullVersion(full)
                .setPlatform("Windows")
                .setPlatformVersion("15.0.0")
                .setArchitecture("x86")
                .setBitness(64)
                .setModel("")
                .setMobile(false)
                .setWow64(false)
                .build())
        }
    }

    /** The arrows and OK go to the page as they are; assets/tv.js decides what they do. */
    override fun onPause() {
        player?.pause()
        CookieManager.getInstance().flush()
        super.onPause()
    }

    override fun onDestroy() {
        player?.release()
        io.shutdownNow()
        web.destroy()
        super.onDestroy()
    }

    private companion object {
        val CHROME_VERSION = Regex("Chrome/([0-9.]+)")
    }
}
