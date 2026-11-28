package com.spotify.mobileapp

import android.animation.ObjectAnimator
import android.animation.PropertyValuesHolder
import android.animation.ValueAnimator
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.ClipDescription
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.text.TextUtils
import android.util.DisplayMetrics
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.app.NotificationCompat
import kotlin.math.abs

class PulseFloatingOverlayService : Service() {

    private var windowManager: WindowManager? = null
    private var rootView: FrameLayout? = null
    private var bubbleContainer: FrameLayout? = null
    private var expandedCard: LinearLayout? = null
    private var layoutParams: WindowManager.LayoutParams? = null

    // UI References
    private var urlEditText: EditText? = null
    private var statusTextView: TextView? = null
    private var songTitleTextView: TextView? = null
    private var songArtistTextView: TextView? = null
    private var playPauseBtn: TextView? = null
    private var pulseAnimator: ObjectAnimator? = null

    private var screenWidth = 0
    private var screenHeight = 0
    private var density = 1f
    private var bubbleSize = 0
    private var isExpanded = false
    private var isCurrentlyPlaying = false

    companion object {
        const val CHANNEL_ID = "pulse_floating_streamer_channel"
        const val NOTIFICATION_ID = 8822
        var isServiceRunning = false
        var activeInstance: PulseFloatingOverlayService? = null

        fun updateTrackInfo(title: String, artist: String, artworkUrl: String, isPlaying: Boolean) {
            Handler(Looper.getMainLooper()).post {
                activeInstance?.applyTrackUpdate(title, artist, artworkUrl, isPlaying)
            }
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        isServiceRunning = true
        activeInstance = this
        startForegroundServiceNotification()
        createFloatingWindow()
    }

    private fun startForegroundServiceNotification() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                "Pulse Floating Streamer",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Enables floating YouTube streaming bubble outside the app"
                setShowBadge(false)
            }
            val manager = getSystemService(NotificationManager::class.java)
            manager?.createNotificationChannel(channel)
        }

        val launchIntent = packageManager.getLaunchIntentForPackage(packageName)?.apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra("OPEN_STREAM_MODAL", true)
        }

        val pendingIntent = PendingIntent.getActivity(
            this,
            0,
            launchIntent,
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0
        )

        val notification: Notification = NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("Pulse Floating Streamer Active")
            .setContentText("Tap bubble or notification to stream music outside the app")
            .setSmallIcon(android.R.drawable.ic_media_play)
            .setContentIntent(pendingIntent)
            .setOngoing(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .build()

        startForeground(NOTIFICATION_ID, notification)
    }

    private fun createFloatingWindow() {
        windowManager = getSystemService(Context.WINDOW_SERVICE) as WindowManager

        val displayMetrics = DisplayMetrics()
        windowManager?.defaultDisplay?.getMetrics(displayMetrics)
        screenWidth = displayMetrics.widthPixels
        screenHeight = displayMetrics.heightPixels
        density = displayMetrics.density
        bubbleSize = (58 * density).toInt()

        val layoutType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        } else {
            @Suppress("DEPRECATION")
            WindowManager.LayoutParams.TYPE_PHONE
        }

        layoutParams = WindowManager.LayoutParams(
            bubbleSize,
            bubbleSize,
            layoutType,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                    WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            x = screenWidth - bubbleSize - (16 * density).toInt()
            y = (screenHeight * 0.32).toInt()
        }

        rootView = FrameLayout(this)

        // Build Bubble (Collapsed State)
        buildBubbleView()

        // Build Glassmorphic Card (Expanded State)
        buildExpandedCardView()

        // Set up outside-touch & drag listeners
        setupWindowTouchListeners()

        try {
            windowManager?.addView(rootView, layoutParams)
        } catch (e: Exception) {
            e.printStackTrace()
        }
    }

    private fun buildBubbleView() {
        bubbleContainer = FrameLayout(this).apply {
            val params = FrameLayout.LayoutParams(bubbleSize, bubbleSize)
            layoutParams = params
            alpha = 0.75f
            elevation = (12 * density)

            val bg = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                colors = intArrayOf(
                    Color.parseColor("#151628"),
                    Color.parseColor("#090A13")
                )
                gradientType = GradientDrawable.RADIAL_GRADIENT
                gradientRadius = bubbleSize * 0.8f
                setStroke((2.2f * density).toInt(), Color.parseColor("#9333EA"))
            }
            background = bg

            // Inner Music Icon
            val iconView = ImageView(context).apply {
                setImageResource(android.R.drawable.ic_media_play)
                setColorFilter(Color.parseColor("#C084FC"))
                val pad = (16 * density).toInt()
                setPadding(pad, pad, pad, pad)
                layoutParams = FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.MATCH_PARENT,
                    FrameLayout.LayoutParams.MATCH_PARENT,
                    Gravity.CENTER
                )
            }
            addView(iconView)
        }

        rootView?.addView(bubbleContainer)
    }

    private fun buildExpandedCardView() {
        val cardWidth = (320 * density).toInt()

        expandedCard = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            val pad = (16 * density).toInt()
            setPadding(pad, pad, pad, pad)
            visibility = View.GONE
            elevation = (24 * density)

            // Aesthetic Dark Glassmorphic Background
            val cardBg = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = 20 * density
                setColor(Color.parseColor("#12131F"))
                setStroke((1.5f * density).toInt(), Color.parseColor("#2E3048"))
            }
            background = cardBg
            layoutParams = FrameLayout.LayoutParams(cardWidth, FrameLayout.LayoutParams.WRAP_CONTENT)
        }

        // 1. Header Row
        val headerRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
        }

        val glowDot = View(this).apply {
            val dotSize = (8 * density).toInt()
            layoutParams = LinearLayout.LayoutParams(dotSize, dotSize).apply {
                marginEnd = (8 * density).toInt()
            }
            background = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                setColor(Color.parseColor("#EC4899"))
            }
        }
        headerRow.addView(glowDot)

        val titleView = TextView(this).apply {
            text = "PULSE STREAMER"
            setTextColor(Color.parseColor("#F1F5F9"))
            textSize = 13f
            typeface = Typeface.DEFAULT_BOLD
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        }
        headerRow.addView(titleView)

        val minimizeBtn = TextView(this).apply {
            text = "—"
            setTextColor(Color.parseColor("#94A3B8"))
            textSize = 14f
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER
            val btnSize = (28 * density).toInt()
            layoutParams = LinearLayout.LayoutParams(btnSize, btnSize)
            background = GradientDrawable().apply {
                cornerRadius = 8 * density
                setColor(Color.parseColor("#1E2033"))
            }
            setOnClickListener { collapseToBubble() }
        }
        headerRow.addView(minimizeBtn)

        val closeBtn = TextView(this).apply {
            text = "✕"
            setTextColor(Color.parseColor("#F43F5E"))
            textSize = 12f
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER
            val btnSize = (28 * density).toInt()
            layoutParams = LinearLayout.LayoutParams(btnSize, btnSize).apply {
                marginStart = (6 * density).toInt()
            }
            background = GradientDrawable().apply {
                cornerRadius = 8 * density
                setColor(Color.parseColor("#291523"))
            }
            setOnClickListener { stopSelf() }
        }
        headerRow.addView(closeBtn)

        expandedCard?.addView(headerRow)

        // 2. Input Row (EditText + Paste Button)
        val inputContainer = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            val padInner = (8 * density).toInt()
            setPadding(padInner, (4 * density).toInt(), padInner, (4 * density).toInt())
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = (12 * density).toInt()
            }
            background = GradientDrawable().apply {
                cornerRadius = 12 * density
                setColor(Color.parseColor("#181928"))
                setStroke((1f * density).toInt(), Color.parseColor("#31344F"))
            }
        }

        urlEditText = EditText(this).apply {
            hint = "Paste YouTube track link..."
            setHintTextColor(Color.parseColor("#64748B"))
            setTextColor(Color.WHITE)
            textSize = 12f
            setSingleLine(true)
            background = null
            setPadding((6 * density).toInt(), (8 * density).toInt(), (6 * density).toInt(), (8 * density).toInt())
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        }
        inputContainer.addView(urlEditText)

        val pasteBtn = TextView(this).apply {
            text = "📋 Paste"
            setTextColor(Color.parseColor("#38BDF8"))
            textSize = 11f
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER
            val pX = (10 * density).toInt()
            val pY = (6 * density).toInt()
            setPadding(pX, pY, pX, pY)
            background = GradientDrawable().apply {
                cornerRadius = 8 * density
                setColor(Color.parseColor("#22253B"))
            }
            setOnClickListener { handleClipboardPaste() }
        }
        inputContainer.addView(pasteBtn)

        expandedCard?.addView(inputContainer)

        // 3. Instant Stream & Play Button
        val streamBtn = TextView(this).apply {
            text = "⚡ Stream & Play Instantly"
            setTextColor(Color.WHITE)
            textSize = 13f
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER
            val pY = (11 * density).toInt()
            setPadding(0, pY, 0, pY)
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = (10 * density).toInt()
            }
            background = GradientDrawable().apply {
                cornerRadius = 12 * density
                colors = intArrayOf(
                    Color.parseColor("#9333EA"),
                    Color.parseColor("#EC4899")
                )
                orientation = GradientDrawable.Orientation.LEFT_RIGHT
            }
            setOnClickListener { handleTriggerStream() }
        }
        expandedCard?.addView(streamBtn)

        // 4. Status Indicator
        statusTextView = TextView(this).apply {
            text = "Ready to stream"
            setTextColor(Color.parseColor("#38BDF8"))
            textSize = 11f
            gravity = Gravity.CENTER
            visibility = View.GONE
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = (6 * density).toInt()
            }
        }
        expandedCard?.addView(statusTextView)

        // 5. Divider
        val divider = View(this).apply {
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                (1 * density).toInt()
            ).apply {
                topMargin = (12 * density).toInt()
                bottomMargin = (10 * density).toInt()
            }
            setBackgroundColor(Color.parseColor("#23253A"))
        }
        expandedCard?.addView(divider)

        // 6. Now Playing Row
        val nowPlayingRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
        }

        val artIconBox = FrameLayout(this).apply {
            val bSize = (36 * density).toInt()
            layoutParams = LinearLayout.LayoutParams(bSize, bSize)
            background = GradientDrawable().apply {
                cornerRadius = 8 * density
                setColor(Color.parseColor("#1F2133"))
            }
            val miniIcon = ImageView(context).apply {
                setImageResource(android.R.drawable.ic_media_play)
                setColorFilter(Color.parseColor("#C084FC"))
                val padI = (8 * density).toInt()
                setPadding(padI, padI, padI, padI)
            }
            addView(miniIcon)
        }
        nowPlayingRow.addView(artIconBox)

        val metaCol = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                marginStart = (10 * density).toInt()
                marginEnd = (8 * density).toInt()
            }
        }

        songTitleTextView = TextView(this).apply {
            text = "No track playing"
            setTextColor(Color.parseColor("#F1F5F9"))
            textSize = 12f
            typeface = Typeface.DEFAULT_BOLD
            setSingleLine(true)
            ellipsize = TextUtils.TruncateAt.END
        }
        metaCol.addView(songTitleTextView)

        songArtistTextView = TextView(this).apply {
            text = "Paste link to stream outside the app"
            setTextColor(Color.parseColor("#94A3B8"))
            textSize = 10f
            setSingleLine(true)
            ellipsize = TextUtils.TruncateAt.END
        }
        metaCol.addView(songArtistTextView)

        nowPlayingRow.addView(metaCol)

        playPauseBtn = TextView(this).apply {
            text = "▶"
            setTextColor(Color.WHITE)
            textSize = 13f
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER
            val btnSize = (34 * density).toInt()
            layoutParams = LinearLayout.LayoutParams(btnSize, btnSize)
            background = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                setColor(Color.parseColor("#8B5CF6"))
            }
            setOnClickListener {
                PulseOverlayModule.instance?.sendPlayPauseToggle()
            }
        }
        nowPlayingRow.addView(playPauseBtn)

        expandedCard?.addView(nowPlayingRow)

        rootView?.addView(expandedCard)
    }

    private fun setupWindowTouchListeners() {
        // Dragging & Tapping the Bubble
        bubbleContainer?.setOnTouchListener(object : View.OnTouchListener {
            private var initialX = 0
            private var initialY = 0
            private var initialTouchX = 0f
            private var initialTouchY = 0f
            private var touchStartTime = 0L

            override fun onTouch(v: View?, event: MotionEvent?): Boolean {
                if (event == null || layoutParams == null) return false

                when (event.action) {
                    MotionEvent.ACTION_DOWN -> {
                        initialX = layoutParams!!.x
                        initialY = layoutParams!!.y
                        initialTouchX = event.rawX
                        initialTouchY = event.rawY
                        touchStartTime = System.currentTimeMillis()
                        bubbleContainer?.alpha = 1.0f
                        return true
                    }

                    MotionEvent.ACTION_MOVE -> {
                        layoutParams!!.x = initialX + (event.rawX - initialTouchX).toInt()
                        layoutParams!!.y = initialY + (event.rawY - initialTouchY).toInt()
                        windowManager?.updateViewLayout(rootView, layoutParams)
                        return true
                    }

                    MotionEvent.ACTION_UP -> {
                        val deltaX = abs(event.rawX - initialTouchX)
                        val deltaY = abs(event.rawY - initialTouchY)
                        val touchDuration = System.currentTimeMillis() - touchStartTime

                        bubbleContainer?.alpha = 0.75f

                        // Short Tap -> Expand to Glassmorphic Window
                        if (deltaX < 14 && deltaY < 14 && touchDuration < 280) {
                            expandToWindow()
                            return true
                        }

                        // Magnetic Edge Snap (Left or Right)
                        val currentX = layoutParams!!.x
                        val midScreen = screenWidth / 2
                        layoutParams!!.x = if (currentX + bubbleSize / 2 < midScreen) {
                            (12 * density).toInt() // Snap Left
                        } else {
                            screenWidth - bubbleSize - (12 * density).toInt() // Snap Right
                        }
                        windowManager?.updateViewLayout(rootView, layoutParams)
                        return true
                    }
                }
                return false
            }
        })

        // Root View Outside-Touch Listener (collapses expanded window when clicking anywhere else)
        rootView?.setOnTouchListener { _, event ->
            if (isExpanded && event.action == MotionEvent.ACTION_OUTSIDE) {
                collapseToBubble()
                true
            } else {
                false
            }
        }
    }

    private fun expandToWindow() {
        isExpanded = true
        bubbleContainer?.visibility = View.GONE
        expandedCard?.visibility = View.VISIBLE

        val cardWidth = (320 * density).toInt()

        // Center card horizontally on screen with safe bounds
        layoutParams?.apply {
            width = cardWidth
            height = WindowManager.LayoutParams.WRAP_CONTENT
            flags = WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or
                    WindowManager.LayoutParams.FLAG_WATCH_OUTSIDE_TOUCH
            x = (screenWidth - cardWidth) / 2
        }
        windowManager?.updateViewLayout(rootView, layoutParams)

        // Auto paste if clipboard has a YouTube link
        handleAutoDetectClipboard()
    }

    private fun collapseToBubble() {
        isExpanded = false
        expandedCard?.visibility = View.GONE
        bubbleContainer?.visibility = View.VISIBLE

        val midScreen = screenWidth / 2
        val snapX = if ((layoutParams?.x ?: 0) + bubbleSize / 2 < midScreen) {
            (12 * density).toInt()
        } else {
            screenWidth - bubbleSize - (12 * density).toInt()
        }

        layoutParams?.apply {
            width = bubbleSize
            height = bubbleSize
            flags = WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                    WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS
            x = snapX
        }
        windowManager?.updateViewLayout(rootView, layoutParams)
    }

    private fun handleClipboardPaste() {
        val clipboard = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        if (clipboard.hasPrimaryClip() && clipboard.primaryClipDescription?.hasMimeType(ClipDescription.MIMETYPE_TEXT_PLAIN) == true) {
            val item = clipboard.primaryClip?.getItemAt(0)
            val text = item?.text?.toString()?.trim()
            if (!text.isNullOrEmpty()) {
                urlEditText?.setText(text)
                showStatus("Link pasted! Tap Stream & Play", Color.parseColor("#38BDF8"))
            } else {
                showStatus("Clipboard is empty", Color.parseColor("#F43F5E"))
            }
        } else {
            showStatus("No link in clipboard", Color.parseColor("#F43F5E"))
        }
    }

    private fun handleAutoDetectClipboard() {
        try {
            val clipboard = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
            if (clipboard.hasPrimaryClip() && clipboard.primaryClipDescription?.hasMimeType(ClipDescription.MIMETYPE_TEXT_PLAIN) == true) {
                val text = clipboard.primaryClip?.getItemAt(0)?.text?.toString()?.trim()
                if (!text.isNullOrEmpty() && (text.contains("youtube.com") || text.contains("youtu.be"))) {
                    urlEditText?.setText(text)
                    showStatus("YouTube link auto-detected!", Color.parseColor("#38BDF8"))
                }
            }
        } catch (e: Exception) {}
    }

    private fun handleTriggerStream() {
        val url = urlEditText?.text?.toString()?.trim()
        if (url.isNullOrEmpty()) {
            handleClipboardPaste()
            val recheck = urlEditText?.text?.toString()?.trim()
            if (recheck.isNullOrEmpty()) {
                showStatus("Please enter or paste a YouTube URL", Color.parseColor("#F43F5E"))
                return
            }
        }

        val targetUrl = urlEditText?.text?.toString()?.trim() ?: return
        showStatus("Resolving stream & playing... 🎶", Color.parseColor("#A855F7"))

        // Send URL to React Native audio engine
        PulseOverlayModule.instance?.sendStreamUrl(targetUrl)

        // Smoothly collapse back to docked bubble after 1.2s so user can enjoy music while using other apps!
        Handler(Looper.getMainLooper()).postDelayed({
            if (isExpanded) {
                collapseToBubble()
            }
        }, 1200)
    }

    private fun showStatus(msg: String, color: Int) {
        statusTextView?.apply {
            text = msg
            setTextColor(color)
            visibility = View.VISIBLE
        }
    }

    fun applyTrackUpdate(title: String, artist: String, artworkUrl: String, isPlaying: Boolean) {
        isCurrentlyPlaying = isPlaying
        songTitleTextView?.text = if (title.isNotEmpty()) title else "Pulse Streamer"
        songArtistTextView?.text = if (artist.isNotEmpty()) artist else "Streaming audio"
        playPauseBtn?.text = if (isPlaying) "⏸" else "▶"

        if (isPlaying) {
            startPulseAnimation()
            showStatus("Playing: $title", Color.parseColor("#38BDF8"))
        } else {
            stopPulseAnimation()
        }
    }

    private fun startPulseAnimation() {
        if (pulseAnimator == null && bubbleContainer != null) {
            val scaleX = PropertyValuesHolder.ofFloat(View.SCALE_X, 1.0f, 1.08f, 1.0f)
            val scaleY = PropertyValuesHolder.ofFloat(View.SCALE_Y, 1.0f, 1.08f, 1.0f)
            pulseAnimator = ObjectAnimator.ofPropertyValuesHolder(bubbleContainer, scaleX, scaleY).apply {
                duration = 1600
                repeatCount = ValueAnimator.INFINITE
                repeatMode = ValueAnimator.RESTART
            }
        }
        if (pulseAnimator?.isStarted != true) {
            pulseAnimator?.start()
        }
    }

    private fun stopPulseAnimation() {
        pulseAnimator?.cancel()
        bubbleContainer?.scaleX = 1.0f
        bubbleContainer?.scaleY = 1.0f
    }

    override fun onDestroy() {
        super.onDestroy()
        isServiceRunning = false
        activeInstance = null
        stopPulseAnimation()
        if (rootView != null && windowManager != null) {
            try {
                windowManager?.removeView(rootView)
            } catch (e: Exception) {
                e.printStackTrace()
            }
        }
    }
}
