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
import android.graphics.drawable.ClipDrawable
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.LayerDrawable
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
import android.widget.SeekBar
import android.widget.TextView
import androidx.core.app.NotificationCompat
import kotlin.math.abs
import kotlin.math.sqrt

class PulseFloatingOverlayService : Service() {

    private var windowManager: WindowManager? = null
    private var rootView: FrameLayout? = null
    private var bubbleContainer: FrameLayout? = null
    private var expandedCard: LinearLayout? = null
    private var layoutParams: WindowManager.LayoutParams? = null

    // Dustbin (Trash Target) References
    private var trashContainer: FrameLayout? = null
    private var trashLayoutParams: WindowManager.LayoutParams? = null
    private var trashIconView: TextView? = null
    private var isHoveringTrash = false

    // UI References
    private var urlEditText: EditText? = null
    private var statusTextView: TextView? = null
    private var songTitleTextView: TextView? = null
    private var songArtistTextView: TextView? = null
    private var songTimeTextView: TextView? = null
    private var playPauseBtn: TextView? = null
    private var queueCountBadge: TextView? = null
    private var streamBtn: TextView? = null
    private var singleTabBtn: TextView? = null
    private var queueTabBtn: TextView? = null

    // Visualizer Bars
    private var waveBar1: View? = null
    private var waveBar2: View? = null
    private var waveBar3: View? = null
    private var waveBar4: View? = null
    private var waveAnimator: ValueAnimator? = null
    private var bubblePulseAnimator: ObjectAnimator? = null
    private var bubbleIconView: ImageView? = null
    private var bubbleBg: GradientDrawable? = null
    private var nextTrackBtn: TextView? = null
    private var clearBtn: TextView? = null
    private var songSeekBar: SeekBar? = null
    private var isUserSeeking = false

    // Dimensions & State
    private var screenWidth = 0
    private var screenHeight = 0
    private var density = 1f
    private var bubbleSize = 0
    private var trashSize = 0
    private var isExpanded = false
    private var isCurrentlyPlaying = false
    private var isQueueMode = false

    // Playback Timing State
    private var currentPositionSec = 0
    private var totalDurationSec = 0
    private var localQueueCount = 0

    // Handlers
    private val mainHandler = Handler(Looper.getMainLooper())
    private val idleFadeRunnable = Runnable {
        if (!isExpanded && bubbleContainer != null) {
            bubbleContainer?.animate()?.alpha(0.35f)?.setDuration(400)?.start()
        }
    }

    private val playbackTickRunnable = object : Runnable {
        override fun run() {
            if (isCurrentlyPlaying) {
                currentPositionSec += 1
                if (totalDurationSec > 0 && currentPositionSec > totalDurationSec) {
                    currentPositionSec = totalDurationSec
                }
                updateTimeDisplay()
                mainHandler.postDelayed(this, 1000)
            }
        }
    }

    companion object {
        const val CHANNEL_ID = "pulse_floating_streamer_channel"
        const val NOTIFICATION_ID = 8822
        var isServiceRunning = false
        var activeInstance: PulseFloatingOverlayService? = null

        fun updateTrackInfo(title: String, artist: String, artworkUrl: String, isPlaying: Boolean) {
            Handler(Looper.getMainLooper()).post {
                activeInstance?.applyTrackUpdate(title, artist, artworkUrl, isPlaying, -1.0, -1.0, -1)
            }
        }

        fun updateTrackPlayback(
            title: String,
            artist: String,
            artworkUrl: String,
            isPlaying: Boolean,
            positionSec: Double,
            durationSec: Double,
            queueCount: Int
        ) {
            Handler(Looper.getMainLooper()).post {
                activeInstance?.applyTrackUpdate(title, artist, artworkUrl, isPlaying, positionSec, durationSec, queueCount)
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
        createTrashTargetView()
        resetIdleTimer()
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
        bubbleSize = (60 * density).toInt()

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
            y = (screenHeight * 0.30).toInt()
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

    private fun createTrashTargetView() {
        trashSize = (72 * density).toInt()

        val layoutType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        } else {
            @Suppress("DEPRECATION")
            WindowManager.LayoutParams.TYPE_PHONE
        }

        trashLayoutParams = WindowManager.LayoutParams(
            trashSize,
            trashSize,
            layoutType,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                    WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL
            y = (45 * density).toInt()
        }

        trashContainer = FrameLayout(this).apply {
            visibility = View.GONE
            elevation = (30 * density)

            val bg = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                setColor(Color.parseColor("#DC2626")) // Rich Red
                setStroke((2 * density).toInt(), Color.WHITE)
            }
            background = bg

            trashIconView = TextView(context).apply {
                text = "🗑️"
                textSize = 24f
                gravity = Gravity.CENTER
                layoutParams = FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.MATCH_PARENT,
                    FrameLayout.LayoutParams.MATCH_PARENT
                )
            }
            addView(trashIconView)
        }

        try {
            windowManager?.addView(trashContainer, trashLayoutParams)
        } catch (e: Exception) {
            e.printStackTrace()
        }
    }

    private fun buildBubbleView() {
        bubbleContainer = FrameLayout(this).apply {
            val params = FrameLayout.LayoutParams(bubbleSize, bubbleSize)
            layoutParams = params
            alpha = 0.92f
            elevation = (18 * density)

            bubbleBg = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                setColor(Color.parseColor("#090A14"))
                setStroke((2.8f * density).toInt(), Color.parseColor("#8B5CF6"))
            }
            background = bubbleBg

            // Aesthetic Anime Character Play Icon Image
            bubbleIconView = ImageView(context).apply {
                val resId = resources.getIdentifier("pulse_bubble_icon", "drawable", packageName)
                if (resId != 0) {
                    setImageResource(resId)
                } else {
                    setImageResource(android.R.drawable.ic_media_play)
                    setColorFilter(Color.parseColor("#C084FC"))
                }
                scaleType = ImageView.ScaleType.CENTER_CROP
                layoutParams = FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.MATCH_PARENT,
                    FrameLayout.LayoutParams.MATCH_PARENT,
                    Gravity.CENTER
                )
            }

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                clipToOutline = true
                outlineProvider = object : android.view.ViewOutlineProvider() {
                    override fun getOutline(view: View?, outline: android.graphics.Outline?) {
                        outline?.setOval(0, 0, view?.width ?: 0, view?.height ?: 0)
                    }
                }
            }

            addView(bubbleIconView)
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
            elevation = (28 * density)

            // Aesthetic Deep Glassmorphic Card Background
            val cardBg = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = 22 * density
                colors = intArrayOf(
                    Color.parseColor("#121426"),
                    Color.parseColor("#0C0E1B")
                )
                orientation = GradientDrawable.Orientation.TOP_BOTTOM
                setStroke((1.5f * density).toInt(), Color.parseColor("#383C66"))
            }
            background = cardBg
            layoutParams = FrameLayout.LayoutParams(cardWidth, FrameLayout.LayoutParams.WRAP_CONTENT)
        }

        // 1. Header Row (Tap to open main app!)
        val headerRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
            // Tapping header directs user to the Pulse Sound main application
            setOnClickListener { launchMainApplication() }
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
            text = "PULSE STREAMER ↗"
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

        // 2. Mode Tabs Switcher (Single Play vs Add to Queue)
        val modeTabsRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = (12 * density).toInt()
            }
        }

        singleTabBtn = TextView(this).apply {
            text = "▶ Instant Play"
            textSize = 11f
            typeface = Typeface.DEFAULT_BOLD
            setTextColor(Color.WHITE)
            gravity = Gravity.CENTER
            val pY = (6 * density).toInt()
            setPadding(0, pY, 0, pY)
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                marginEnd = (4 * density).toInt()
            }
            background = GradientDrawable().apply {
                cornerRadius = 10 * density
                setColor(Color.parseColor("#8B5CF6"))
            }
            setOnClickListener { selectMode(false) }
        }
        modeTabsRow.addView(singleTabBtn)

        queueTabBtn = TextView(this).apply {
            text = "📋 Queue Sequence"
            textSize = 11f
            typeface = Typeface.DEFAULT_BOLD
            setTextColor(Color.parseColor("#94A3B8"))
            gravity = Gravity.CENTER
            val pY = (6 * density).toInt()
            setPadding(0, pY, 0, pY)
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                marginStart = (4 * density).toInt()
            }
            background = GradientDrawable().apply {
                cornerRadius = 10 * density
                setColor(Color.parseColor("#1E2033"))
            }
            setOnClickListener { selectMode(true) }
        }
        modeTabsRow.addView(queueTabBtn)

        expandedCard?.addView(modeTabsRow)

        // 3. Input Row (EditText + Paste Button)
        val inputContainer = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            val padInner = (8 * density).toInt()
            setPadding(padInner, (4 * density).toInt(), padInner, (4 * density).toInt())
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = (10 * density).toInt()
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
            addTextChangedListener(object : android.text.TextWatcher {
                override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
                override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {
                    clearBtn?.visibility = if (!s.isNullOrEmpty()) View.VISIBLE else View.GONE
                }
                override fun afterTextChanged(s: android.text.Editable?) {}
            })
        }
        inputContainer.addView(urlEditText)

        clearBtn = TextView(this).apply {
            text = "✕"
            setTextColor(Color.parseColor("#94A3B8"))
            textSize = 13f
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER
            val pX = (8 * density).toInt()
            val pY = (6 * density).toInt()
            setPadding(pX, pY, pX, pY)
            visibility = View.GONE
            setOnClickListener {
                urlEditText?.setText("")
                visibility = View.GONE
                showStatus("Link cleared", Color.parseColor("#94A3B8"))
            }
        }
        inputContainer.addView(clearBtn)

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

        // 4. Instant Action Button (Play or Add to Queue)
        streamBtn = TextView(this).apply {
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

        // 5. Status Text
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

        // 6. Divider
        val divider = View(this).apply {
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                (1 * density).toInt()
            ).apply {
                topMargin = (10 * density).toInt()
                bottomMargin = (10 * density).toInt()
            }
            setBackgroundColor(Color.parseColor("#23253A"))
        }
        expandedCard?.addView(divider)

        // 7. Now Playing & Live Timeline Card
        val nowPlayingCard = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            val padInner = (12 * density).toInt()
            setPadding(padInner, padInner, padInner, padInner)
            background = GradientDrawable().apply {
                cornerRadius = 14 * density
                colors = intArrayOf(
                    Color.parseColor("#171A30"),
                    Color.parseColor("#101222")
                )
                orientation = GradientDrawable.Orientation.TOP_BOTTOM
                setStroke((1 * density).toInt(), Color.parseColor("#2E3354"))
            }
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
        }

        // Row A: Art Box + Song Metadata + Play/Pause Button
        val metaRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
        }

        // Live Visualizer Waveform Container
        val visualizerBox = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL
            val bSize = (38 * density).toInt()
            layoutParams = LinearLayout.LayoutParams(bSize, bSize)
            background = GradientDrawable().apply {
                cornerRadius = 10 * density
                setColor(Color.parseColor("#23253B"))
            }
            val padV = (6 * density).toInt()
            setPadding(padV, padV, padV, padV)
        }

        waveBar1 = createWaveBar()
        waveBar2 = createWaveBar()
        waveBar3 = createWaveBar()
        waveBar4 = createWaveBar()
        visualizerBox.addView(waveBar1)
        visualizerBox.addView(waveBar2)
        visualizerBox.addView(waveBar3)
        visualizerBox.addView(waveBar4)
        metaRow.addView(visualizerBox)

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
            textSize = 12.5f
            typeface = Typeface.DEFAULT_BOLD
            setSingleLine(true)
            ellipsize = TextUtils.TruncateAt.END
        }
        metaCol.addView(songTitleTextView)

        songArtistTextView = TextView(this).apply {
            text = "Paste link to stream outside the app"
            setTextColor(Color.parseColor("#94A3B8"))
            textSize = 10.5f
            setSingleLine(true)
            ellipsize = TextUtils.TruncateAt.END
        }
        metaCol.addView(songArtistTextView)

        metaRow.addView(metaCol)

        playPauseBtn = TextView(this).apply {
            text = "▶"
            setTextColor(Color.WHITE)
            textSize = 14f
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER
            val btnSize = (38 * density).toInt()
            layoutParams = LinearLayout.LayoutParams(btnSize, btnSize)
            background = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                setColor(Color.parseColor("#8B5CF6"))
            }
            setOnClickListener {
                val nextPlay = !isCurrentlyPlaying
                isCurrentlyPlaying = nextPlay
                text = if (nextPlay) "⏸" else "▶"
                (background as? GradientDrawable)?.setColor(
                    if (nextPlay) Color.parseColor("#06B6D4") else Color.parseColor("#8B5CF6")
                )
                if (nextPlay) {
                    startVisualizerAnimation()
                    startPulseAnimation()
                } else {
                    stopVisualizerAnimation()
                    stopPulseAnimation()
                }
                PulseOverlayModule.instance?.sendPlayPauseToggle()
            }
        }
        metaRow.addView(playPauseBtn)

        nextTrackBtn = TextView(this).apply {
            text = "⏭"
            setTextColor(Color.WHITE)
            textSize = 14f
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER
            val btnSize = (34 * density).toInt()
            layoutParams = LinearLayout.LayoutParams(btnSize, btnSize).apply {
                marginStart = (6 * density).toInt()
            }
            background = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                setColor(Color.parseColor("#26294D"))
            }
            visibility = if (isQueueMode || localQueueCount > 0) View.VISIBLE else View.GONE
            setOnClickListener {
                PulseOverlayModule.instance?.sendNextTrack()
                showStatus("Skipping to next in sequence... ⏭", Color.parseColor("#38BDF8"))
            }
        }
        metaRow.addView(nextTrackBtn)

        nowPlayingCard.addView(metaRow)

        // Interactive SeekBar / Scrubber (Drag with finger forward or back!)
        songSeekBar = SeekBar(this).apply {
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                (28 * density).toInt()
            ).apply {
                topMargin = (6 * density).toInt()
                bottomMargin = (2 * density).toInt()
            }
            max = 1000
            progress = 0
            setPadding((4 * density).toInt(), 0, (4 * density).toInt(), 0)

            val bgTrack = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = (2.5f * density)
                setColor(Color.parseColor("#262945"))
                setSize(-1, (5 * density).toInt())
            }

            val fillTrack = ClipDrawable(
                GradientDrawable().apply {
                    shape = GradientDrawable.RECTANGLE
                    cornerRadius = (2.5f * density)
                    colors = intArrayOf(
                        Color.parseColor("#8B5CF6"), // Neon Violet
                        Color.parseColor("#06B6D4")  // Electric Cyan
                    )
                    orientation = GradientDrawable.Orientation.LEFT_RIGHT
                    setSize(-1, (5 * density).toInt())
                },
                Gravity.START,
                ClipDrawable.HORIZONTAL
            )

            val progressDrawable = LayerDrawable(arrayOf(bgTrack, fillTrack)).apply {
                setId(0, android.R.id.background)
                setId(1, android.R.id.progress)
            }
            setProgressDrawable(progressDrawable)

            val thumbDrawable = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                val tSize = (18 * density).toInt()
                setSize(tSize, tSize)
                setColor(Color.parseColor("#06B6D4"))
                setStroke((2 * density).toInt(), Color.WHITE)
            }
            thumb = thumbDrawable

            setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                override fun onProgressChanged(sb: SeekBar?, prog: Int, fromUser: Boolean) {
                    if (fromUser && totalDurationSec > 0) {
                        val seekSec = (prog.toDouble() * totalDurationSec / 1000).toInt()
                        currentPositionSec = seekSec
                        updateTimeDisplay()
                    }
                }

                override fun onStartTrackingTouch(sb: SeekBar?) {
                    isUserSeeking = true
                }

                override fun onStopTrackingTouch(sb: SeekBar?) {
                    if (totalDurationSec > 0) {
                        val seekSec = ((sb?.progress ?: 0).toDouble() * totalDurationSec / 1000).toInt()
                        currentPositionSec = seekSec
                        updateTimeDisplay()
                        PulseOverlayModule.instance?.sendSeekTo(seekSec.toDouble())
                        showStatus("Seeked to ${formatSeconds(seekSec)} ⏩", Color.parseColor("#38BDF8"))
                    }
                    // Prevent status updates from overwriting thumb position during audio seek transition
                    sb?.postDelayed({
                        isUserSeeking = false
                    }, 1500)
                }
            })
        }
        nowPlayingCard.addView(songSeekBar)

        // Row B: Live Time Elapsed & Duration (mm:ss / mm:ss) + Queue Badge
        val timeRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = (8 * density).toInt()
            }
        }

        songTimeTextView = TextView(this).apply {
            text = "00:00 / 00:00"
            setTextColor(Color.parseColor("#38BDF8"))
            textSize = 10.5f
            typeface = Typeface.MONOSPACE
            val pX = (8 * density).toInt()
            val pY = (3 * density).toInt()
            setPadding(pX, pY, pX, pY)
            background = GradientDrawable().apply {
                cornerRadius = 8 * density
                setColor(Color.parseColor("#1E293B"))
            }
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
        }
        timeRow.addView(songTimeTextView)

        val spacer = View(this).apply {
            layoutParams = LinearLayout.LayoutParams(0, 0, 1f)
        }
        timeRow.addView(spacer)

        queueCountBadge = TextView(this).apply {
            text = "Queue: 0"
            setTextColor(Color.parseColor("#C084FC"))
            textSize = 10f
            typeface = Typeface.DEFAULT_BOLD
            visibility = View.GONE
            val pX = (8 * density).toInt()
            val pY = (3 * density).toInt()
            setPadding(pX, pY, pX, pY)
            background = GradientDrawable().apply {
                cornerRadius = 8 * density
                setColor(Color.parseColor("#2A1D38"))
            }
        }
        timeRow.addView(queueCountBadge)

        nowPlayingCard.addView(timeRow)

        expandedCard?.addView(nowPlayingCard)

        rootView?.addView(expandedCard)
    }

    private fun createWaveBar(): View {
        return View(this).apply {
            val barWidth = (3 * density).toInt()
            val initialHeight = (6 * density).toInt()
            layoutParams = LinearLayout.LayoutParams(barWidth, initialHeight).apply {
                marginStart = (2 * density).toInt()
                marginEnd = (2 * density).toInt()
            }
            background = GradientDrawable().apply {
                cornerRadius = 2 * density
                setColor(Color.parseColor("#A855F7"))
            }
        }
    }

    private fun selectMode(queueMode: Boolean) {
        isQueueMode = queueMode
        nextTrackBtn?.visibility = if (queueMode || localQueueCount > 0) View.VISIBLE else View.GONE
        if (queueMode) {
            queueTabBtn?.apply {
                setTextColor(Color.WHITE)
                background = GradientDrawable().apply {
                    cornerRadius = 10 * density
                    colors = intArrayOf(
                        Color.parseColor("#06B6D4"),
                        Color.parseColor("#0284C7")
                    )
                    orientation = GradientDrawable.Orientation.LEFT_RIGHT
                }
            }
            singleTabBtn?.apply {
                setTextColor(Color.parseColor("#94A3B8"))
                background = GradientDrawable().apply {
                    cornerRadius = 10 * density
                    setColor(Color.parseColor("#181B34"))
                    setStroke((1 * density).toInt(), Color.parseColor("#26294C"))
                }
            }
            streamBtn?.text = "📋 Add to Sequence Queue"
            streamBtn?.background = GradientDrawable().apply {
                cornerRadius = 14 * density
                colors = intArrayOf(
                    Color.parseColor("#06B6D4"),
                    Color.parseColor("#8B5CF6")
                )
                orientation = GradientDrawable.Orientation.LEFT_RIGHT
            }
        } else {
            singleTabBtn?.apply {
                setTextColor(Color.WHITE)
                background = GradientDrawable().apply {
                    cornerRadius = 10 * density
                    colors = intArrayOf(
                        Color.parseColor("#8B5CF6"),
                        Color.parseColor("#6366F1")
                    )
                    orientation = GradientDrawable.Orientation.LEFT_RIGHT
                }
            }
            queueTabBtn?.apply {
                setTextColor(Color.parseColor("#94A3B8"))
                background = GradientDrawable().apply {
                    cornerRadius = 10 * density
                    setColor(Color.parseColor("#181B34"))
                    setStroke((1 * density).toInt(), Color.parseColor("#26294C"))
                }
            }
            streamBtn?.text = "⚡ Stream & Play Instantly"
            streamBtn?.background = GradientDrawable().apply {
                cornerRadius = 14 * density
                colors = intArrayOf(
                    Color.parseColor("#A855F7"),
                    Color.parseColor("#EC4899")
                )
                orientation = GradientDrawable.Orientation.LEFT_RIGHT
            }
        }
    }

    private fun launchMainApplication() {
        val intent = packageManager.getLaunchIntentForPackage(packageName)?.apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra("OPEN_STREAM_MODAL", true)
        }
        if (intent != null) {
            startActivity(intent)
            collapseToBubble()
        }
    }

    private fun setupWindowTouchListeners() {
        // Dragging & Tapping the Bubble + Flexible Placement + Bottom Dustbin Target
        bubbleContainer?.setOnTouchListener(object : View.OnTouchListener {
            private var initialX = 0
            private var initialY = 0
            private var initialTouchX = 0f
            private var initialTouchY = 0f
            private var touchStartTime = 0L
            private var isDragging = false

            override fun onTouch(v: View?, event: MotionEvent?): Boolean {
                if (event == null || layoutParams == null) return false

                when (event.action) {
                    MotionEvent.ACTION_DOWN -> {
                        initialX = layoutParams!!.x
                        initialY = layoutParams!!.y
                        initialTouchX = event.rawX
                        initialTouchY = event.rawY
                        touchStartTime = System.currentTimeMillis()
                        isDragging = false

                        // Reset transparency to full on touch
                        bubbleContainer?.animate()?.alpha(1.0f)?.setDuration(150)?.start()
                        mainHandler.removeCallbacks(idleFadeRunnable)

                        // Show dustbin target at bottom
                        showTrashTarget()
                        return true
                    }

                    MotionEvent.ACTION_MOVE -> {
                        val deltaX = event.rawX - initialTouchX
                        val deltaY = event.rawY - initialTouchY

                        if (abs(deltaX) > 8 || abs(deltaY) > 8) {
                            isDragging = true
                        }

                        layoutParams!!.x = initialX + deltaX.toInt()
                        layoutParams!!.y = initialY + deltaY.toInt()
                        windowManager?.updateViewLayout(rootView, layoutParams)

                        // Check hover on bottom trash target
                        checkTrashHover(event.rawX, event.rawY)
                        return true
                    }

                    MotionEvent.ACTION_UP -> {
                        val wasHoveringTrash = isHoveringTrash
                        hideTrashTarget()
                        val deltaX = abs(event.rawX - initialTouchX)
                        val deltaY = abs(event.rawY - initialTouchY)
                        val touchDuration = System.currentTimeMillis() - touchStartTime

                        // 1. Dropped into Trash Bin -> Permanently close and remove service immediately
                        if (wasHoveringTrash) {
                            trashContainer?.visibility = View.GONE
                            bubbleContainer?.animate()
                                ?.scaleX(0f)
                                ?.scaleY(0f)
                                ?.alpha(0f)
                                ?.setDuration(160)
                                ?.withEndAction {
                                    try {
                                        rootView?.visibility = View.GONE
                                        if (rootView?.isAttachedToWindow == true) {
                                            windowManager?.removeView(rootView)
                                        }
                                        if (trashContainer?.isAttachedToWindow == true) {
                                            windowManager?.removeView(trashContainer)
                                        }
                                    } catch (e: Exception) {
                                        e.printStackTrace()
                                    }
                                    stopForeground(true)
                                    stopSelf()
                                }
                                ?.start()

                            mainHandler.postDelayed({
                                try {
                                    rootView?.visibility = View.GONE
                                    stopForeground(true)
                                    stopSelf()
                                } catch (_: Exception) {}
                            }, 220)

                            PulseOverlayModule.sendOverlayClosedEvent()
                            return true
                        }

                        // 2. Short Tap -> Expand to Glassmorphic Window
                        if (!isDragging && deltaX < 14 && deltaY < 14 && touchDuration < 280) {
                            expandToWindow()
                            return true
                        }

                        // 3. Flexible Smooth Placement: Keep within screen bounds; user can position it anywhere!
                        val currentX = layoutParams!!.x
                        val currentY = layoutParams!!.y

                        val minX = (10 * density).toInt()
                        val maxX = screenWidth - bubbleSize - (10 * density).toInt()
                        val minY = (25 * density).toInt()
                        val maxY = screenHeight - bubbleSize - (35 * density).toInt()

                        layoutParams!!.x = currentX.coerceIn(minX, maxX)
                        layoutParams!!.y = currentY.coerceIn(minY, maxY)

                        windowManager?.updateViewLayout(rootView, layoutParams)

                        // Re-arm idle fade to high transparency after 2.5s
                        resetIdleTimer()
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

    private fun showTrashTarget() {
        trashContainer?.apply {
            scaleX = 0.8f
            scaleY = 0.8f
            alpha = 0f
            visibility = View.VISIBLE
            animate()
                .scaleX(1.0f)
                .scaleY(1.0f)
                .alpha(1.0f)
                .setDuration(200)
                .start()
        }
    }

    private fun hideTrashTarget() {
        trashContainer?.apply {
            animate()
                .scaleX(0.8f)
                .scaleY(0.8f)
                .alpha(0f)
                .setDuration(180)
                .withEndAction {
                    visibility = View.GONE
                }
                .start()
        }
        isHoveringTrash = false
    }

    private fun checkTrashHover(rawX: Float, rawY: Float) {
        val container = trashContainer ?: return
        val loc = IntArray(2)
        container.getLocationOnScreen(loc)
        val trashLeft = loc[0]
        val trashTop = loc[1]
        val trashWidth = container.width.takeIf { it > 0 } ?: trashSize
        val trashHeight = container.height.takeIf { it > 0 } ?: trashSize
        val trashCenterX = trashLeft + (trashWidth / 2f)
        val trashCenterY = trashTop + (trashHeight / 2f)

        val distX = rawX - trashCenterX
        val distY = rawY - trashCenterY
        val distance = sqrt((distX * distX + distY * distY).toDouble())

        // Generous, guaranteed detection zone:
        // Either within radial distance OR in the bottom area near center
        val inZone = distance < (trashSize * 1.5) ||
                (rawY >= (trashTop - (35 * density)) && abs(rawX - (screenWidth / 2f)) < (trashSize * 1.3))

        if (inZone) {
            if (!isHoveringTrash) {
                isHoveringTrash = true
                container.animate()?.scaleX(1.35f)?.scaleY(1.35f)?.setDuration(120)?.start()
                (container.background as? GradientDrawable)?.setColor(Color.parseColor("#EF4444"))
                trashIconView?.text = "💥"
            }
        } else {
            if (isHoveringTrash) {
                isHoveringTrash = false
                container.animate()?.scaleX(1.0f)?.scaleY(1.0f)?.setDuration(120)?.start()
                (container.background as? GradientDrawable)?.setColor(Color.parseColor("#DC2626"))
                trashIconView?.text = "🗑️"
            }
        }
    }

    private fun resetIdleTimer() {
        mainHandler.removeCallbacks(idleFadeRunnable)
        mainHandler.postDelayed(idleFadeRunnable, 2500)
    }

    private fun expandToWindow() {
        isExpanded = true
        mainHandler.removeCallbacks(idleFadeRunnable)
        bubbleContainer?.visibility = View.GONE
        expandedCard?.visibility = View.VISIBLE

        val cardWidth = (320 * density).toInt()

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
        bubbleContainer?.alpha = 0.90f

        val minX = (10 * density).toInt()
        val maxX = screenWidth - bubbleSize - (10 * density).toInt()
        val currentX = (layoutParams?.x ?: minX).coerceIn(minX, maxX)

        layoutParams?.apply {
            width = bubbleSize
            height = bubbleSize
            flags = WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                    WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS
            x = currentX
        }
        windowManager?.updateViewLayout(rootView, layoutParams)

        // Fade after 2.5s
        resetIdleTimer()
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

        if (isQueueMode) {
            showStatus("Adding to sequence queue... 📋", Color.parseColor("#38BDF8"))
            PulseOverlayModule.instance?.sendAddToQueue(targetUrl)
            urlEditText?.setText("")
        } else {
            showStatus("Resolving stream & playing... 🎶", Color.parseColor("#A855F7"))

            // Instant optimistic visual feedback in expanded card
            songTitleTextView?.text = "Resolving YouTube audio..."
            songArtistTextView?.text = "Fetching high-speed stream..."
            playPauseBtn?.text = "⏳"
            (playPauseBtn?.background as? GradientDrawable)?.setColor(Color.parseColor("#8B5CF6"))
            startVisualizerAnimation()
            startPulseAnimation()

            PulseOverlayModule.instance?.sendStreamUrl(targetUrl)
            // Smoothly collapse after 3.0s so user has time to see confirmation
            mainHandler.postDelayed({
                if (isExpanded) {
                    collapseToBubble()
                }
            }, 3000)
        }
    }

    private fun showStatus(msg: String, color: Int) {
        statusTextView?.apply {
            text = msg
            setTextColor(color)
            visibility = View.VISIBLE
        }
    }

    fun applyTrackUpdate(
        title: String,
        artist: String,
        artworkUrl: String,
        isPlaying: Boolean,
        positionSec: Double,
        durationSec: Double,
        queueCount: Int
    ) {
        isCurrentlyPlaying = isPlaying
        songTitleTextView?.text = if (title.isNotEmpty()) title else "Pulse Streamer"
        songArtistTextView?.text = if (artist.isNotEmpty()) artist else "Streaming audio"
        playPauseBtn?.text = if (isPlaying) "⏸" else "▶"
        (playPauseBtn?.background as? GradientDrawable)?.setColor(
            if (isPlaying) Color.parseColor("#06B6D4") else Color.parseColor("#8B5CF6")
        )

        // Sync bubble circle state: preserve cute anime character artwork, pulse glowing border!
        val resId = resources.getIdentifier("pulse_bubble_icon", "drawable", packageName)
        if (resId == 0) {
            if (isPlaying) {
                bubbleIconView?.setImageResource(android.R.drawable.ic_media_pause)
                bubbleIconView?.setColorFilter(Color.parseColor("#06B6D4"))
            } else {
                bubbleIconView?.setImageResource(android.R.drawable.ic_media_play)
                bubbleIconView?.setColorFilter(Color.parseColor("#C084FC"))
            }
        }
        if (isPlaying) {
            bubbleBg?.setStroke((3.2f * density).toInt(), Color.parseColor("#06B6D4"))
        } else {
            bubbleBg?.setStroke((2.8f * density).toInt(), Color.parseColor("#8B5CF6"))
        }

        if (positionSec >= 0) {
            currentPositionSec = positionSec.toInt()
        }
        if (durationSec >= 0) {
            totalDurationSec = durationSec.toInt()
        }
        updateTimeDisplay()

        if (queueCount >= 0) {
            localQueueCount = queueCount
            queueCountBadge?.apply {
                text = "Queue: $queueCount"
                visibility = if (queueCount > 0) View.VISIBLE else View.GONE
            }
            nextTrackBtn?.visibility = if (isQueueMode || queueCount > 0) View.VISIBLE else View.GONE
        }

        if (isPlaying) {
            startVisualizerAnimation()
            startPulseAnimation()
            showStatus("Now Playing: $title 🎶", Color.parseColor("#38BDF8"))
            mainHandler.removeCallbacks(playbackTickRunnable)
            mainHandler.post(playbackTickRunnable)
        } else {
            stopVisualizerAnimation()
            stopPulseAnimation()
            mainHandler.removeCallbacks(playbackTickRunnable)
        }
    }

    private fun updateTimeDisplay() {
        val curStr = formatSeconds(currentPositionSec)
        val durStr = if (totalDurationSec > 0) formatSeconds(totalDurationSec) else "--:--"
        songTimeTextView?.text = "$curStr / $durStr"

        if (!isUserSeeking && totalDurationSec > 0) {
            val prog = ((currentPositionSec.toDouble() / totalDurationSec) * 1000).toInt()
            songSeekBar?.progress = prog.coerceIn(0, 1000)
        }
    }

    private fun formatSeconds(sec: Int): String {
        val m = sec / 60
        val s = sec % 60
        return String.format("%02d:%02d", m, s)
    }

    private fun startVisualizerAnimation() {
        if (waveAnimator == null) {
            waveAnimator = ValueAnimator.ofFloat(0f, 1f).apply {
                duration = 450
                repeatCount = ValueAnimator.INFINITE
                repeatMode = ValueAnimator.REVERSE
                addUpdateListener { anim ->
                    val fraction = anim.animatedFraction
                    val maxH = (22 * density)
                    val minH = (6 * density)

                    waveBar1?.layoutParams?.height = (minH + (maxH - minH) * fraction).toInt()
                    waveBar2?.layoutParams?.height = (minH + (maxH - minH) * (1f - fraction)).toInt()
                    waveBar3?.layoutParams?.height = (minH + (maxH - minH) * (fraction * 0.8f)).toInt()
                    waveBar4?.layoutParams?.height = (minH + (maxH - minH) * ((1f - fraction) * 0.9f)).toInt()

                    waveBar1?.requestLayout()
                    waveBar2?.requestLayout()
                    waveBar3?.requestLayout()
                    waveBar4?.requestLayout()
                }
            }
        }
        if (waveAnimator?.isStarted != true) {
            waveAnimator?.start()
        }
    }

    private fun stopVisualizerAnimation() {
        waveAnimator?.cancel()
        val minH = (6 * density).toInt()
        waveBar1?.layoutParams?.height = minH
        waveBar2?.layoutParams?.height = minH
        waveBar3?.layoutParams?.height = minH
        waveBar4?.layoutParams?.height = minH
        waveBar1?.requestLayout()
        waveBar2?.requestLayout()
        waveBar3?.requestLayout()
        waveBar4?.requestLayout()
    }

    private fun startPulseAnimation() {
        if (bubblePulseAnimator == null && bubbleContainer != null) {
            val scaleX = PropertyValuesHolder.ofFloat(View.SCALE_X, 1.0f, 1.08f, 1.0f)
            val scaleY = PropertyValuesHolder.ofFloat(View.SCALE_Y, 1.0f, 1.08f, 1.0f)
            bubblePulseAnimator = ObjectAnimator.ofPropertyValuesHolder(bubbleContainer, scaleX, scaleY).apply {
                duration = 1600
                repeatCount = ValueAnimator.INFINITE
                repeatMode = ValueAnimator.RESTART
            }
        }
        if (bubblePulseAnimator?.isStarted != true) {
            bubblePulseAnimator?.start()
        }
    }

    private fun stopPulseAnimation() {
        bubblePulseAnimator?.cancel()
        bubbleContainer?.scaleX = 1.0f
        bubbleContainer?.scaleY = 1.0f
    }

    override fun onDestroy() {
        super.onDestroy()
        isServiceRunning = false
        activeInstance = null
        mainHandler.removeCallbacksAndMessages(null)
        stopPulseAnimation()
        stopVisualizerAnimation()

        if (rootView != null && windowManager != null) {
            try {
                windowManager?.removeView(rootView)
            } catch (e: Exception) {
                e.printStackTrace()
            }
        }

        if (trashContainer != null && windowManager != null) {
            try {
                windowManager?.removeView(trashContainer)
            } catch (e: Exception) {
                e.printStackTrace()
            }
        }
    }
}
