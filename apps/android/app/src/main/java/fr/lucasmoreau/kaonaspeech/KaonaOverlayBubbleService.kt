package fr.lucasmoreau.kaonaspeech

import android.Manifest
import android.animation.ValueAnimator
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.PixelFormat
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.Icon
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.VibrationEffect
import android.os.Vibrator
import android.provider.Settings
import android.text.TextUtils
import android.util.TypedValue
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.WindowManager
import android.view.animation.DecelerateInterpolator
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import fr.lucasmoreau.kaonaspeech.KaonaDictationRule.Next
import fr.lucasmoreau.kaonaspeech.KaonaDictationRule.State
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin

/**
 * Kaolu Voice Draggable Floating Overlay Dictation Bubble (Kaolu Voice).
 *
 * Uses TYPE_APPLICATION_OVERLAY with FLAG_NOT_FOCUSABLE so tapping the floating Orb NEVER
 * closes the user's software keyboard or steals focus from WhatsApp, Slack, Discord, Messages, or Chrome.
 */
class KaonaOverlayBubbleService : Service() {

    companion object {
        const val CHANNEL_ID = "kaona_speech_overlay_channel"
        const val NOTIF_ID = 2401

        const val ACTION_START_BUBBLE = "fr.lucasmoreau.kaonaspeech.action.START_BUBBLE"
        const val ACTION_TOGGLE_DICTATION = "fr.lucasmoreau.kaonaspeech.action.TOGGLE_DICTATION"
        const val ACTION_STOP_BUBBLE = "fr.lucasmoreau.kaonaspeech.action.STOP_BUBBLE"

        @Volatile
        var isRunning: Boolean = false
            private set

        @Volatile
        private var activeInstance: KaonaOverlayBubbleService? = null

        fun start(context: Context) {
            if (!Settings.canDrawOverlays(context)) return
            val intent = Intent(context, KaonaOverlayBubbleService::class.java).apply {
                action = ACTION_START_BUBBLE
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(intent)
            } else {
                context.startService(intent)
            }
        }

        fun stop(context: Context) {
            context.stopService(Intent(context, KaonaOverlayBubbleService::class.java))
        }

        fun onTargetAppChanged(appLabel: String) {
            activeInstance?.mainHandler?.post {
                activeInstance?.updateTargetAppLabel(appLabel)
            }
        }

        /** The focus moved in the app in front. */
        fun onFocusMoved() {
            activeInstance?.mainHandler?.post {
                activeInstance?.stopInPasswordField()
            }
        }

        /** The keyboard left its field during a dictation: what was said before waits. */
        fun onDictationKept() {
            activeInstance?.mainHandler?.post {
                activeInstance?.let { if (it.mode == BubbleMode.EXPANDED_LISTENING) it.showStoppedByKeyboard() }
            }
        }

        fun showAutoLearnSuggestion(orig: String, corr: String) {
            activeInstance?.mainHandler?.post {
                activeInstance?.presentAutoLearnToast(orig, corr)
            }
        }
    }

    private enum class BubbleMode {
        COLLAPSED_IDLE,
        EXPANDED_LISTENING,
        EXPANDED_TRANSCRIBING,
        EXPANDED_RESULT
    }

    private val mainHandler = Handler(Looper.getMainLooper())
    private var windowManager: WindowManager? = null
    private var rootOverlayContainer: FrameLayout? = null
    private var windowParams: WindowManager.LayoutParams? = null

    private lateinit var collapsedOrbCard: FrameLayout
    private lateinit var collapsedOrbGlyph: SoftKaonaOrbView

    private lateinit var expandedCapsule: LinearLayout
    private lateinit var expandedOrbDot: SoftKaonaOrbView
    private lateinit var targetAppChip: TextView
    private lateinit var timerLabel: TextView
    private lateinit var waveformView: WaveformBarsView
    private lateinit var statusText: TextView
    private lateinit var stopInjectBtn: KaonaUi.IconLabelButton
    private lateinit var cancelDictBtn: FrameLayout

    private lateinit var autoLearnBar: LinearLayout
    private lateinit var autoLearnText: TextView
    private lateinit var autoLearnAddBtn: TextView
    private lateinit var autoLearnDismissBtn: FrameLayout

    private var mode: BubbleMode = BubbleMode.COLLAPSED_IDLE
    private var snapRight: Boolean = true
    private var recordingStartEpochMs: Long = 0L
    private var pendingAutoLearn: Pair<String, String>? = null
    private var edgeSnapAnimator: ValueAnimator? = null

    private val timerRunnable = object : Runnable {
        override fun run() {
            if (mode == BubbleMode.EXPANDED_LISTENING) {
                val sec = ((System.currentTimeMillis() - recordingStartEpochMs) / 1000L).coerceAtLeast(0L)
                val mins = sec / 60L
                val rem = sec % 60L
                timerLabel.text = String.format("%d:%02d", mins, rem)
                mainHandler.postDelayed(this, 400L)
            }
        }
    }

    private val hideAutoLearnRunnable = Runnable {
        pendingAutoLearn = null
        autoLearnBar.visibility = View.GONE
        refreshWindowPositionForCurrentMode()
    }

    private val collapseAfterResultRunnable = Runnable {
        if (mode == BubbleMode.EXPANDED_RESULT) {
            transitionToMode(BubbleMode.COLLAPSED_IDLE)
        }
    }

    private val configListener: () -> Unit = {
        mainHandler.post { applyBubbleStudioTheme() }
    }

    private val localeListener: (String) -> Unit = {
        mainHandler.post {
            refreshLocalizedStrings()
            updateForegroundNotification()
        }
    }

    /** The keyboard sent again, or took away, the dictation offered here. */
    private val keptListener: () -> Unit = {
        if (offersAgain() && !KaonaSpeechEngine.hasKeptDictation) transitionToMode(BubbleMode.COLLAPSED_IDLE)
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        activeInstance = this
        isRunning = true
        createNotificationChannel()
        startForegroundSafely()

        if (!Settings.canDrawOverlays(this)) {
            stopSelf()
            return
        }

        windowManager = getSystemService(Context.WINDOW_SERVICE) as WindowManager
        val savedPos = KaonaConfigStore.getBubbleSavedPosition(this)
        snapRight = savedPos.first
        buildOverlayHierarchy(savedPos.second)

        KaonaConfigStore.registerConfigListener(configListener)
        KaonaI18n.registerListener(localeListener)
        KaonaSpeechEngine.registerKeptListener(keptListener)
        KaonaConfigStore.notifyListeners()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        startForegroundSafely()
        when (intent?.action) {
            ACTION_STOP_BUBBLE -> {
                KaonaSpeechEngine.cancelRecording()
                stopSelf()
                return START_NOT_STICKY
            }
            ACTION_TOGGLE_DICTATION -> {
                if (mode == BubbleMode.EXPANDED_LISTENING) {
                    finishAndInjectDictation()
                } else if (mode == BubbleMode.COLLAPSED_IDLE || mode == BubbleMode.EXPANDED_RESULT) {
                    beginLiveDictation()
                }
            }
        }
        return START_STICKY
    }

    override fun onDestroy() {
        isRunning = false
        if (activeInstance === this) activeInstance = null
        edgeSnapAnimator?.cancel()
        mainHandler.removeCallbacksAndMessages(null)
        KaonaSpeechEngine.cancelRecording()
        KaonaConfigStore.unregisterConfigListener(configListener)
        KaonaI18n.unregisterListener(localeListener)
        KaonaSpeechEngine.unregisterKeptListener(keptListener)
        rootOverlayContainer?.let { view ->
            try {
                windowManager?.removeView(view)
            } catch (_: Exception) {
            }
        }
        rootOverlayContainer = null
        KaonaConfigStore.notifyListeners()
        super.onDestroy()
    }

    private fun buildOverlayHierarchy(savedYPx: Int) {
        val dm = resources.displayMetrics
        val defaultY = (dm.heightPixels * 0.34f).toInt()
        val initialY = if (savedYPx >= 0) savedYPx.coerceIn(dp(48), dm.heightPixels - dp(120)) else defaultY
        val edgeMargin = dp(10)
        val initialX = if (snapRight) dm.widthPixels - dp(64) - edgeMargin else edgeMargin

        val params = WindowManager.LayoutParams(
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or
                WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            x = initialX
            y = initialY
        }
        windowParams = params

        val wrapper = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = if (snapRight) Gravity.END else Gravity.START
        }

        // 1. Collapsed Idle Pill (~54dp sleek glowing Kaona Orb)
        collapsedOrbGlyph = SoftKaonaOrbView(this)
        collapsedOrbCard = FrameLayout(this).apply {
            val size = dp(54)
            layoutParams = LinearLayout.LayoutParams(size, size)
            elevation = dp(8).toFloat()
            addView(
                collapsedOrbGlyph,
                FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.MATCH_PARENT,
                    FrameLayout.LayoutParams.MATCH_PARENT
                )
            )
        }
        attachDragAndTapGesture(collapsedOrbCard)
        wrapper.addView(collapsedOrbCard)

        // 2. Expanded Live Dictation Capsule (Kaolu Voice)
        expandedCapsule = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            visibility = View.GONE
            setPadding(dp(14), dp(11), dp(14), dp(11))
            elevation = dp(12).toFloat()
        }

        // Top header inside Expanded Capsule: Orb + Target App Chip + Timer
        val topBar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        expandedOrbDot = SoftKaonaOrbView(this).apply {
            setCompactMode(true)
        }
        topBar.addView(expandedOrbDot, LinearLayout.LayoutParams(dp(22), dp(22)).apply {
            marginEnd = dp(8)
        })

        targetAppChip = TextView(this).apply {
            text = KaonaAccessibilityInjectorService.currentTargetAppLabel
            setTextSize(TypedValue.COMPLEX_UNIT_SP, KaonaUi.SMALL)
            setPadding(dp(8), dp(2), dp(8), dp(2))
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
        }
        topBar.addView(targetAppChip, LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        ).apply {
            marginEnd = dp(8)
        })

        val spacer = View(this)
        topBar.addView(spacer, LinearLayout.LayoutParams(0, 1, 1f))

        timerLabel = TextView(this).apply {
            text = "0:00"
            setTextSize(TypedValue.COMPLEX_UNIT_SP, KaonaUi.SMALL)
            paint.isFakeBoldText = true
        }
        topBar.addView(timerLabel)
        expandedCapsule.addView(topBar)

        // Middle: Live 16-Bar Waveform + Status + Tactile Stop & Cancel
        val liveRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(0, dp(8), 0, dp(4))
        }

        waveformView = WaveformBarsView(this).apply {
            resetIdle()
        }
        liveRow.addView(
            waveformView,
            LinearLayout.LayoutParams(0, dp(30), 1f).apply {
                marginEnd = dp(10)
            }
        )

        stopInjectBtn = KaonaUi.IconLabelButton(this).apply {
            show(R.drawable.ic_stop_subtle, null, KaonaI18n.t(this@KaonaOverlayBubbleService, "test_stop_btn"))
            setOnClickListener {
                performTactileTick(it)
                if (mode == BubbleMode.EXPANDED_RESULT) sendDictationAgain() else finishAndInjectDictation()
            }
        }
        liveRow.addView(stopInjectBtn, LinearLayout.LayoutParams(dp(KaonaUi.CHIP), dp(KaonaUi.CHIP)).apply {
            marginEnd = dp(8)
        })

        cancelDictBtn = KaonaUi.iconButton(
            this, R.drawable.ic_close_subtle, KaonaUi.SOFT, KaonaI18n.t(this, "common_cancel"), 18
        ) {
            performTactileTick(it)
            abortLiveDictation()
        }
        liveRow.addView(cancelDictBtn, LinearLayout.LayoutParams(dp(KaonaUi.CHIP), dp(KaonaUi.CHIP)))
        expandedCapsule.addView(liveRow)

        statusText = TextView(this).apply {
            text = KaonaI18n.t(this@KaonaOverlayBubbleService, "listening")
            setTextSize(TypedValue.COMPLEX_UNIT_SP, KaonaUi.SMALL)
            maxLines = 5
            ellipsize = TextUtils.TruncateAt.END
        }
        expandedCapsule.addView(statusText)
        attachCapsuleDragGesture(topBar)
        wrapper.addView(expandedCapsule, LinearLayout.LayoutParams(capsuleWidth(), LinearLayout.LayoutParams.WRAP_CONTENT))

        // 3. Post-Dictation Auto-Learn Toast Pill (12s)
        autoLearnBar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            visibility = View.GONE
            setPadding(dp(14), dp(6), dp(6), dp(6))
            elevation = dp(10).toFloat()
        }
        autoLearnText = TextView(this).apply {
            setTextSize(TypedValue.COMPLEX_UNIT_SP, KaonaUi.SMALL)
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.MIDDLE
        }
        autoLearnAddBtn = TextView(this).apply {
            text = KaonaI18n.t(this@KaonaOverlayBubbleService, "add_dict_short")
            setTextSize(TypedValue.COMPLEX_UNIT_SP, KaonaUi.SMALL)
            paint.isFakeBoldText = true
            gravity = Gravity.CENTER
            minHeight = dp(KaonaUi.CHIP)
            setPadding(dp(14), 0, dp(14), 0)
            setOnClickListener {
                performTactileTick(it)
                val cand = pendingAutoLearn ?: return@setOnClickListener
                pendingAutoLearn = null
                mainHandler.removeCallbacks(hideAutoLearnRunnable)
                KaonaSpeechEngine.acceptAutoLearnCandidate(
                    this@KaonaOverlayBubbleService,
                    cand.first,
                    cand.second
                )
                autoLearnText.text = KaonaI18n.t(this@KaonaOverlayBubbleService, "word_added").replace("%s", cand.second)
                autoLearnAddBtn.visibility = View.GONE
                mainHandler.postDelayed(hideAutoLearnRunnable, 1400L)
            }
        }
        autoLearnDismissBtn = KaonaUi.iconButton(
            this, R.drawable.ic_close_subtle, KaonaUi.SOFT, KaonaI18n.t(this, "common_ignore")
        ) {
            pendingAutoLearn?.let { KaonaSpeechEngine.dismissAutoLearnCandidate(it.first) }
            mainHandler.removeCallbacks(hideAutoLearnRunnable)
            hideAutoLearnRunnable.run()
        }
        autoLearnBar.addView(autoLearnText, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
            marginEnd = dp(8)
        })
        autoLearnBar.addView(autoLearnAddBtn, LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        ).apply { marginEnd = dp(4) })
        autoLearnBar.addView(autoLearnDismissBtn, LinearLayout.LayoutParams(dp(KaonaUi.CHIP), dp(KaonaUi.CHIP)))

        wrapper.addView(
            autoLearnBar,
            LinearLayout.LayoutParams(capsuleWidth(), LinearLayout.LayoutParams.WRAP_CONTENT).apply {
                topMargin = dp(6)
            }
        )

        val frame = FrameLayout(this).apply {
            clipChildren = false
            clipToPadding = false
            addView(wrapper)
        }
        KaonaI18n.applyLayoutDirection(frame, this)
        rootOverlayContainer = frame
        applyBubbleStudioTheme()

        try {
            windowManager?.addView(frame, params)
        } catch (_: Exception) {
            stopSelf()
        }
    }

    private fun attachDragAndTapGesture(target: View) {
        val touchSlop = ViewConfiguration.get(this).scaledTouchSlop
        var downRawX = 0f
        var downRawY = 0f
        var startWinX = 0
        var startWinY = 0
        var dragging = false

        target.setOnTouchListener { v, ev ->
            val lp = windowParams ?: return@setOnTouchListener false
            when (ev.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    edgeSnapAnimator?.cancel()
                    downRawX = ev.rawX
                    downRawY = ev.rawY
                    startWinX = lp.x
                    startWinY = lp.y
                    dragging = false
                    v.scaleX = 0.94f
                    v.scaleY = 0.94f
                    true
                }

                MotionEvent.ACTION_MOVE -> {
                    val dx = ev.rawX - downRawX
                    val dy = ev.rawY - downRawY
                    if (!dragging && (abs(dx) > touchSlop || abs(dy) > touchSlop)) {
                        dragging = true
                    }
                    if (dragging) {
                        val dm = resources.displayMetrics
                        lp.x = (startWinX + dx.toInt()).coerceIn(0, dm.widthPixels - v.width)
                        lp.y = (startWinY + dy.toInt()).coerceIn(dp(32), dm.heightPixels - dp(96))
                        safeUpdateViewLayout()
                    }
                    true
                }

                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                    v.scaleX = 1.0f
                    v.scaleY = 1.0f
                    if (!dragging && ev.actionMasked == MotionEvent.ACTION_UP) {
                        performTactileTick(v)
                        beginLiveDictation()
                    } else {
                        snapBubbleToNearestEdge()
                    }
                    true
                }

                else -> false
            }
        }
    }

    private fun attachCapsuleDragGesture(handle: View) {
        val touchSlop = ViewConfiguration.get(this).scaledTouchSlop
        var downRawY = 0f
        var startWinY = 0
        var dragging = false

        handle.setOnTouchListener { _, ev ->
            val lp = windowParams ?: return@setOnTouchListener false
            when (ev.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    downRawY = ev.rawY
                    startWinY = lp.y
                    dragging = false
                    true
                }
                MotionEvent.ACTION_MOVE -> {
                    val dy = ev.rawY - downRawY
                    if (!dragging && abs(dy) > touchSlop) dragging = true
                    if (dragging) {
                        val dm = resources.displayMetrics
                        lp.y = (startWinY + dy.toInt()).coerceIn(dp(36), dm.heightPixels - dp(140))
                        safeUpdateViewLayout()
                    }
                    true
                }
                MotionEvent.ACTION_UP -> {
                    if (dragging) {
                        KaonaConfigStore.saveBubblePosition(this, snapRight, lp.y)
                    }
                    true
                }
                else -> false
            }
        }
    }

    private fun snapBubbleToNearestEdge() {
        val lp = windowParams ?: return
        val dm = resources.displayMetrics
        val bubbleW = max(collapsedOrbCard.width, dp(54))
        val margin = dp(10)
        val centerX = lp.x + bubbleW / 2
        snapRight = centerX >= dm.widthPixels / 2
        val targetX = if (snapRight) dm.widthPixels - bubbleW - margin else margin

        KaonaConfigStore.saveBubblePosition(this, snapRight, lp.y)
        (rootOverlayContainer?.getChildAt(0) as? LinearLayout)?.gravity =
            if (snapRight) Gravity.END else Gravity.START

        edgeSnapAnimator?.cancel()
        edgeSnapAnimator = ValueAnimator.ofInt(lp.x, targetX).apply {
            duration = 220L
            interpolator = DecelerateInterpolator()
            addUpdateListener { anim ->
                lp.x = anim.animatedValue as Int
                safeUpdateViewLayout()
            }
            start()
        }
    }

    private fun beginLiveDictation() {
        if (KaonaAccessibilityInjectorService.isFocusedFieldPassword()) {
            timerLabel.text = "0:00"
            showPasswordField()
            return
        }
        if (!mayListen()) {
            timerLabel.text = "0:00"
            showNeedsAccessibility()
            return
        }
        mainHandler.removeCallbacks(collapseAfterResultRunnable)
        val targetLabel = KaonaAccessibilityInjectorService.currentTargetAppLabel
        updateTargetAppLabel(targetLabel)
        recordingStartEpochMs = System.currentTimeMillis()
        timerLabel.text = "0:00"
        statusText.text = KaonaI18n.t(this, "listening")
        labelMainButton(sendAgain = false)
        stopInjectBtn.visibility = View.VISIBLE
        cancelDictBtn.visibility = View.VISIBLE
        waveformView.setProcessingState(false)

        transitionToMode(BubbleMode.EXPANDED_LISTENING)

        val started = KaonaSpeechEngine.startRecording(
            context = this,
            targetApp = targetLabel,
            onLevels = { bars ->
                if (mode == BubbleMode.EXPANDED_LISTENING) {
                    waveformView.updateLevels(bars)
                    expandedOrbDot.setVoiceEnergy(bars.average().toFloat())
                }
            },
            onError = { errMsg ->
                showNotListening(errMsg)
                cancelDictBtn.visibility = View.VISIBLE
            }
        )

        if (started) {
            mainHandler.removeCallbacks(timerRunnable)
            mainHandler.post(timerRunnable)
        }
    }

    /** The main button stops the dictation, or sends again the one no engine received. */
    private fun labelMainButton(sendAgain: Boolean) {
        stopInjectBtn.show(
            iconRes = if (sendAgain) null else R.drawable.ic_stop_subtle,
            text = if (sendAgain) KaonaI18n.t(this, "send_again") else null,
            description = KaonaI18n.t(this, if (sendAgain) "send_again" else "test_stop_btn")
        )
        stopInjectBtn.setPadding(if (sendAgain) dp(14) else 0, 0, if (sendAgain) dp(14) else 0, 0)
        stopInjectBtn.layoutParams = stopInjectBtn.layoutParams.apply {
            width = if (sendAgain) LinearLayout.LayoutParams.WRAP_CONTENT else dp(KaonaUi.CHIP)
        }
    }

    private fun showTranscribing() {
        mainHandler.removeCallbacks(collapseAfterResultRunnable)
        transitionToMode(BubbleMode.EXPANDED_TRANSCRIBING)
        statusText.text = KaonaI18n.t(this, "transcribing")
        stopInjectBtn.visibility = View.GONE
        waveformView.setProcessingState(true)
    }

    /** The bubble dictates for whatever field is in front, never for a password field. */
    private fun next(state: State): Next = KaonaDictationRule.next(
        state, madeInPassword = false, sameField = true,
        inPassword = KaonaAccessibilityInjectorService.isFocusedFieldPassword()
    )

    private fun sendDictationAgain() {
        if (!KaonaSpeechEngine.hasKeptDictation) return
        if (next(State.KEPT) != Next.WRITE) {
            showPasswordField()
            return
        }
        showTranscribing()
        cancelDictBtn.visibility = View.GONE
        KaonaSpeechEngine.sendAgain(this) { outcome -> showOutcome(outcome, State.KEPT) }
    }

    /** The bubble neither listens nor writes in a password field: the keyboard does. */
    private fun showPasswordField() = showNotListening(KaonaI18n.t(this, "bubble_password"))

    private fun mayListen(): Boolean = KaonaDictationRule.bubbleListens(
        seesFields = KaonaAccessibilityInjectorService.seesFields,
        onlineAi = KaonaSpeechEngine.mayUseOnlineAi(this)
    )

    private fun showNeedsAccessibility() = showNotListening(KaonaI18n.t(this, "bubble_needs_a11y"))

    private fun showStoppedByKeyboard() {
        when {
            KaonaAccessibilityInjectorService.isFocusedFieldPassword() -> showPasswordField()
            KaonaSpeechEngine.hasKeptDictation -> showNotListening(KaonaI18n.t(this, "dictation_kept"))
            else -> transitionToMode(BubbleMode.COLLAPSED_IDLE)
        }
    }

    private fun offersAgain(): Boolean =
        mode == BubbleMode.EXPANDED_RESULT && stopInjectBtn.visibility == View.VISIBLE

    /** Why the bubble does not listen. A dictation that waits is offered with it. */
    private fun showNotListening(reason: String) {
        mainHandler.removeCallbacks(timerRunnable)
        mainHandler.removeCallbacks(collapseAfterResultRunnable)
        waveformView.setProcessingState(false)
        waveformView.resetIdle()
        transitionToMode(BubbleMode.EXPANDED_RESULT)
        val kept = KaonaSpeechEngine.hasKeptDictation
        explain(reason, kept)
        if (!kept) mainHandler.postDelayed(collapseAfterResultRunnable, 6000L)
    }

    /** The focus went to a password field during a dictation: what was said before waits. */
    private fun stopInPasswordField() {
        if (mode != BubbleMode.EXPANDED_LISTENING || next(State.UNDER_WAY) != Next.KEEP) return
        KaonaSpeechEngine.keepRecording(this) {
            if (mode == BubbleMode.EXPANDED_RESULT && KaonaSpeechEngine.hasKeptDictation) showPasswordField()
        }
        showPasswordField()
    }

    /** [kept]: the dictation waits, with « Send again ». */
    private fun explain(reason: String, kept: Boolean) {
        val waits = KaonaI18n.t(this, "dictation_kept")
        statusText.text = if (kept && reason != waits) "$reason $waits" else reason
        labelMainButton(sendAgain = kept)
        stopInjectBtn.visibility = if (kept) View.VISIBLE else View.GONE
        cancelDictBtn.visibility = if (kept) View.VISIBLE else View.GONE
    }

    private fun finishAndInjectDictation() {
        if (mode != BubbleMode.EXPANDED_LISTENING) return
        val inPassword = KaonaAccessibilityInjectorService.isFocusedFieldPassword()
        // A password field that the bubble did not see open: what was said since may be the password.
        if (KaonaDictationRule.next(State.UNDER_WAY, inPassword, sameField = !inPassword, inPassword) == Next.FORGET) {
            KaonaSpeechEngine.cancelRecording()
            showPasswordField()
            return
        }
        // The service stopped during the dictation: a password field may have opened since.
        if (!mayListen()) {
            KaonaSpeechEngine.cancelRecording()
            showNeedsAccessibility()
            return
        }
        mainHandler.removeCallbacks(timerRunnable)
        showTranscribing()

        val targetApp = KaonaAccessibilityInjectorService.currentTargetAppLabel
        KaonaSpeechEngine.stopAndTranscribe(
            context = this,
            targetApp = targetApp
        ) { outcome -> showOutcome(outcome, State.STOPPED) }
    }

    private fun showOutcome(outcome: KaonaSpeechEngine.TranscriptionOutcome, state: State) {
        waveformView.setProcessingState(false)
        transitionToMode(BubbleMode.EXPANDED_RESULT)
        cancelDictBtn.visibility = View.GONE

        if (outcome.deliveredToPc) {
            statusText.text = KaonaI18n.t(this, "sent_to_pc")
            performTactileTick(expandedCapsule)
            mainHandler.postDelayed(collapseAfterResultRunnable, 1300L)
            return
        }

        if (outcome.ok && outcome.text.isNotBlank()) {
            val injectRes = if (next(state) == Next.WRITE) {
                KaonaAccessibilityInjectorService.injectText(this, outcome.text)
            } else {
                KaonaAccessibilityInjectorService.InjectResult.PASSWORD_FIELD
            }
            if (injectRes == KaonaAccessibilityInjectorService.InjectResult.PASSWORD_FIELD) {
                KaonaSpeechEngine.keepWords(outcome, KaonaAccessibilityInjectorService.currentTargetAppLabel)
                showPasswordField()
                return
            }
            statusText.text = when (injectRes) {
                KaonaAccessibilityInjectorService.InjectResult.INJECTED_DIRECT,
                KaonaAccessibilityInjectorService.InjectResult.INJECTED_PASTE ->
                    KaonaI18n.t(this, "injected_ok")
                else -> KaonaI18n.t(this, "copied_clipboard")
            }
            performTactileTick(expandedCapsule)
            mainHandler.postDelayed(collapseAfterResultRunnable, 1350L)
            return
        }

        explain(outcome.errorMessage.ifBlank { KaonaI18n.t(this, "no_speech") }, outcome.kept)
        if (outcome.kept) {
            // Stays open: the person sends it again, or closes it.
            waveformView.resetIdle()
        } else {
            mainHandler.postDelayed(collapseAfterResultRunnable, 4000L)
        }
    }

    private fun abortLiveDictation() {
        mainHandler.removeCallbacks(timerRunnable)
        // The cross takes away what the bubble shows: the dictation that waits, or the one under way.
        if (mode == BubbleMode.EXPANDED_RESULT) {
            if (offersAgain()) KaonaSpeechEngine.forgetKeptDictation()
        } else {
            KaonaSpeechEngine.cancelRecording()
        }
        waveformView.resetIdle()
        transitionToMode(BubbleMode.COLLAPSED_IDLE)
    }

    private fun transitionToMode(next: BubbleMode) {
        mode = next
        when (next) {
            BubbleMode.COLLAPSED_IDLE -> {
                expandedCapsule.visibility = View.GONE
                collapsedOrbCard.visibility = View.VISIBLE
            }
            BubbleMode.EXPANDED_LISTENING,
            BubbleMode.EXPANDED_TRANSCRIBING,
            BubbleMode.EXPANDED_RESULT -> {
                collapsedOrbCard.visibility = View.GONE
                expandedCapsule.visibility = View.VISIBLE
            }
        }
        applyBubbleStudioTheme()
        refreshWindowPositionForCurrentMode()
    }

    /** The same width whatever the message: a long one goes to the next line. */
    private fun capsuleWidth(): Int = min(dp(320), resources.displayMetrics.widthPixels - 2 * dp(10))

    private fun refreshWindowPositionForCurrentMode() {
        val lp = windowParams ?: return
        val dm = resources.displayMetrics
        val margin = dp(10)
        if (mode == BubbleMode.COLLAPSED_IDLE && autoLearnBar.visibility != View.VISIBLE) {
            val bubbleW = dp(54)
            lp.x = if (snapRight) dm.widthPixels - bubbleW - margin else margin
        } else {
            // The screen may have turned since the last dictation.
            expandedCapsule.layoutParams = expandedCapsule.layoutParams.apply { width = capsuleWidth() }
            lp.x = (dm.widthPixels - capsuleWidth()) / 2
        }
        safeUpdateViewLayout()
    }

    private fun presentAutoLearnToast(orig: String, corr: String) {
        pendingAutoLearn = orig to corr
        autoLearnText.text = "$orig → $corr"
        autoLearnAddBtn.text = KaonaI18n.t(this, "add_dict_short")
        autoLearnAddBtn.visibility = View.VISIBLE
        autoLearnBar.visibility = View.VISIBLE
        applyBubbleStudioTheme()
        refreshWindowPositionForCurrentMode()

        mainHandler.removeCallbacks(hideAutoLearnRunnable)
        mainHandler.postDelayed(hideAutoLearnRunnable, 12_000L)
    }

    private fun updateTargetAppLabel(label: String) {
        val appearance = KaonaConfigStore.getAppearance(this)
        targetAppChip.text = label.ifBlank { "Android" }
        targetAppChip.visibility = if (appearance.showTargetApp) View.VISIBLE else View.GONE
    }

    private fun applyBubbleStudioTheme() {
        val app = KaonaConfigStore.getAppearance(this)
        val isRec = mode == BubbleMode.EXPANDED_LISTENING

        collapsedOrbCard.background = KaonaConfigStore.buildBubbleBackground(
            appearance = app,
            cornerRadiusPx = dp(27).toFloat(),
            isRecording = false
        )
        collapsedOrbGlyph.setColors(app.primaryColorInt, app.secondaryColorInt, app.glowEnabled)

        expandedCapsule.background = KaonaConfigStore.buildBubbleBackground(
            appearance = app,
            cornerRadiusPx = dp(24).toFloat(),
            isRecording = isRec
        )
        expandedOrbDot.setColors(app.primaryColorInt, app.secondaryColorInt, app.glowEnabled)
        waveformView.setAccentColors(app.primaryColorInt, app.secondaryColorInt)

        targetAppChip.visibility = if (app.showTargetApp) View.VISIBLE else View.GONE
        targetAppChip.setTextColor(app.textColorPrimary)
        targetAppChip.background = GradientDrawable().apply {
            cornerRadius = dp(10).toFloat()
            setColor(KaonaConfigStore.withAlpha(app.primaryColorInt, 0.22f))
            setStroke(1, KaonaConfigStore.withAlpha(app.primaryColorInt, 0.45f))
        }

        timerLabel.setTextColor(app.secondaryColorInt)
        statusText.setTextColor(app.textColorSecondary)

        stopInjectBtn.setColor(KaonaUi.ON_ACCENT)
        stopInjectBtn.background = GradientDrawable().apply {
            cornerRadius = dp(20).toFloat()
            setColor(app.secondaryColorInt)
        }

        KaonaUi.tint(cancelDictBtn, app.textColorPrimary)
        cancelDictBtn.background = GradientDrawable().apply {
            cornerRadius = dp(20).toFloat()
            setColor(KaonaConfigStore.withAlpha(app.textColorSecondary, 0.20f))
        }

        autoLearnBar.background = KaonaConfigStore.buildBubbleBackground(
            appearance = app,
            cornerRadiusPx = dp(24).toFloat(),
            isRecording = false
        )
        autoLearnText.setTextColor(app.textColorPrimary)
        autoLearnAddBtn.setTextColor(0xFF0B0C10.toInt())
        autoLearnAddBtn.background = GradientDrawable().apply {
            cornerRadius = dp(20).toFloat()
            setColor(app.secondaryColorInt)
        }
        KaonaUi.tint(autoLearnDismissBtn, app.textColorSecondary)
    }

    private fun refreshLocalizedStrings() {
        rootOverlayContainer?.let { KaonaI18n.applyLayoutDirection(it, this) }
        autoLearnAddBtn.text = KaonaI18n.t(this, "add_dict_short")
        if (mode == BubbleMode.EXPANDED_LISTENING) {
            statusText.text = KaonaI18n.t(this, "listening")
        } else if (mode == BubbleMode.EXPANDED_TRANSCRIBING) {
            statusText.text = KaonaI18n.t(this, "transcribing")
        }
    }

    private fun safeUpdateViewLayout() {
        val view = rootOverlayContainer ?: return
        val lp = windowParams ?: return
        try {
            windowManager?.updateViewLayout(view, lp)
        } catch (_: Exception) {
        }
    }

    private fun performTactileTick(view: View) {
        try {
            view.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY)
        } catch (_: Exception) {
            try {
                @Suppress("DEPRECATION")
                val vib = getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    vib?.vibrate(VibrationEffect.createOneShot(18L, VibrationEffect.DEFAULT_AMPLITUDE))
                }
            } catch (_: Exception) {
            }
        }
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            val ch = NotificationChannel(
                CHANNEL_ID,
                KaonaI18n.t(this, "notif_channel"),
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = KaonaI18n.t(this@KaonaOverlayBubbleService, "notif_body")
                setShowBadge(false)
            }
            nm.createNotificationChannel(ch)
        }
    }

    private fun buildForegroundNotification(): Notification {
        val piFlags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE

        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
        }
        val openPi = PendingIntent.getActivity(this, 100, openIntent, piFlags)

        val dictateIntent = Intent(this, KaonaOverlayBubbleService::class.java).apply {
            action = ACTION_TOGGLE_DICTATION
        }
        val dictatePi = PendingIntent.getService(this, 101, dictateIntent, piFlags)

        val hideIntent = Intent(this, KaonaOverlayBubbleService::class.java).apply {
            action = ACTION_STOP_BUBBLE
        }
        val hidePi = PendingIntent.getService(this, 102, hideIntent, piFlags)

        val builder = Notification.Builder(this, CHANNEL_ID)
        val actionIcon = Icon.createWithResource(this, R.drawable.ic_kaona_orb)

        val dictateAction = Notification.Action.Builder(
            actionIcon,
            KaonaI18n.t(this, "notif_dictate"),
            dictatePi
        ).build()
        val hideAction = Notification.Action.Builder(
            actionIcon,
            KaonaI18n.t(this, "notif_hide"),
            hidePi
        ).build()
        val openAction = Notification.Action.Builder(
            actionIcon,
            KaonaI18n.t(this, "notif_open"),
            openPi
        ).build()

        val title = if (KaonaConfigStore.isStrictLocalOnly(this)) {
            "Kaolu Voice · ${KaonaI18n.t(this, "strict_local_badge")}"
        } else {
            "Kaolu Voice"
        }

        return builder
            .setSmallIcon(R.drawable.ic_kaona_orb)
            .setContentTitle(title)
            .setContentText(KaonaI18n.t(this, "notif_body"))
            .setContentIntent(openPi)
            .setOngoing(true)
            .addAction(dictateAction)
            .addAction(hideAction)
            .addAction(openAction)
            .build()
    }

    private fun startForegroundSafely() {
        val notif = buildForegroundNotification()
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R &&
                checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
            ) {
                startForeground(NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
            } else {
                startForeground(NOTIF_ID, notif)
            }
        } catch (_: Exception) {
            try {
                startForeground(NOTIF_ID, notif)
            } catch (_: Exception) {
            }
        }
    }

    private fun updateForegroundNotification() {
        try {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            nm.notify(NOTIF_ID, buildForegroundNotification())
        } catch (_: Exception) {
        }
    }

    private fun dp(value: Int): Int =
        (value * resources.displayMetrics.density).toInt()

    /**
     * Custom canvas view rendering the signature Kaona Orb Soft (concentric ambient halo + 5-bar icon).
     */
    class SoftKaonaOrbView(context: Context) : View(context) {
        private val ringPaint = Paint(Paint.ANTI_ALIAS_FLAG)
        private val barPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            strokeCap = Paint.Cap.ROUND
            style = Paint.Style.STROKE
        }
        private var primaryColor: Int = 0xFF8B7CFF.toInt()
        private var secondaryColor: Int = 0xFF5EEAD4.toInt()
        private var glow: Boolean = true
        private var compact: Boolean = false
        private var energy: Float = 0.2f
        private var phase: Float = 0f

        fun setColors(primary: Int, secondary: Int, glowEnabled: Boolean) {
            primaryColor = primary
            secondaryColor = secondary
            glow = glowEnabled
            postInvalidateOnAnimation()
        }

        fun setCompactMode(isCompact: Boolean) {
            compact = isCompact
            postInvalidateOnAnimation()
        }

        fun setVoiceEnergy(level: Float) {
            energy = level.coerceIn(0.08f, 1.0f)
            postInvalidateOnAnimation()
        }

        override fun onDraw(canvas: Canvas) {
            super.onDraw(canvas)
            val cx = width / 2f
            val cy = height / 2f
            val r = (minOf(width, height) / 2f)
            if (r <= 0f) return

            phase += 0.06f
            val breath = 0.94f + 0.06f * sin(phase).toFloat()

            if (glow) {
                ringPaint.style = Paint.Style.FILL
                ringPaint.color = Color.argb(
                    58,
                    Color.red(primaryColor),
                    Color.green(primaryColor),
                    Color.blue(primaryColor)
                )
                canvas.drawCircle(cx, cy, r * 0.80f * breath, ringPaint)
            }

            ringPaint.style = Paint.Style.STROKE
            ringPaint.strokeWidth = max(2f, r * 0.08f)
            ringPaint.color = Color.argb(
                185,
                Color.red(primaryColor),
                Color.green(primaryColor),
                Color.blue(primaryColor)
            )
            canvas.drawCircle(cx, cy, r * 0.72f, ringPaint)

            if (compact) {
                ringPaint.style = Paint.Style.FILL
                ringPaint.color = secondaryColor
                canvas.drawCircle(cx, cy, r * (0.34f + energy * 0.22f), ringPaint)
                return
            }

            // 5-bar Kaolu Voice emblem inside the idle Orb
            val span = r * 0.72f
            val step = span / 4f
            val startX = cx - span / 2f
            val heights = floatArrayOf(0.22f, 0.38f, 0.54f, 0.38f, 0.22f)
            barPaint.strokeWidth = max(3f, r * 0.11f)

            for (i in 0 until 5) {
                barPaint.color = when (i) {
                    2 -> 0xFFF8FAFC.toInt()
                    1, 3 -> primaryColor
                    else -> secondaryColor
                }
                val x = startX + i * step
                val halfH = r * heights[i]
                canvas.drawLine(x, cy - halfH, x, cy + halfH, barPaint)
            }
        }
    }
}
