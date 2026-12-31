package fr.lucasmoreau.kaonaspeech

import android.annotation.TargetApi
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.graphics.drawable.GradientDrawable
import android.inputmethodservice.InputMethodService
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.TypedValue
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.ExtractedTextRequest
import android.view.inputmethod.InlineSuggestionsRequest
import android.view.inputmethod.InlineSuggestionsResponse
import android.view.inputmethod.InputConnection
import android.view.inputmethod.InputMethodManager
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import fr.lucasmoreau.kaonaspeech.KaonaDictationRule.Button
import fr.lucasmoreau.kaonaspeech.KaonaDictationRule.Next
import fr.lucasmoreau.kaonaspeech.KaonaDictationRule.State
import kotlin.math.max

/**
 * Kaolu Voice Voice IME Keyboard for Android (v2.4.0).
 * Shares 100% of KaonaConfigStore, KaonaSpeechEngine, KaonaI18n (15 languages + RTL),
 * Bubble Studio Appearance, and 1-Tap Post-Dictation Auto-Learn with KaonaOverlayBubbleService.
 */
class KaonaSpeechIMEService : InputMethodService() {

    private val mainHandler = Handler(Looper.getMainLooper())

    private var rootView: LinearLayout? = null
    private lateinit var statusLabel: TextView
    private lateinit var waveformBars: WaveformBarsView
    private lateinit var dictateBtn: KaonaUi.IconLabelButton
    private lateinit var cancelBtn: FrameLayout
    private lateinit var spaceBtn: KaonaUi.IconLabelButton
    private lateinit var backspaceBtn: KaonaUi.IconLabelButton
    private lateinit var enterBtn: KaonaUi.IconLabelButton
    private lateinit var switchImeBtn: FrameLayout
    private lateinit var openAppBtn: FrameLayout

    private lateinit var autoLearnRow: LinearLayout
    private lateinit var autoLearnLabel: TextView
    private lateinit var autoLearnAddBtn: TextView
    private lateinit var autoLearnDismissBtn: FrameLayout

    /** The password manager's suggestions. They may come before the keys are drawn. */
    private val suggestions by lazy { KaonaInlineSuggestions(this) }

    /** The field that received the last dictation: the only one read afterwards. */
    private val dictated = KaonaDictatedField()

    private val dictation = KaonaFieldDictation()
    private var startedHere: Int? = null
    private var shownButton = Button.DICTATE
    private var pendingCandidate: Pair<String, String>? = null

    private val evalAutoLearnRunnable = Runnable { evaluatePostDictationEdit() }
    private val staysClosedRunnable = Runnable { closeDictation() }

    private val configListener: () -> Unit = {
        mainHandler.post { applyThemeAndLabels() }
    }

    private val localeListener: (String) -> Unit = {
        mainHandler.post { applyThemeAndLabels() }
    }

    private val keptListener: () -> Unit = { showState() }

    override fun onCreate() {
        super.onCreate()
        KaonaConfigStore.registerConfigListener(configListener)
        KaonaI18n.registerListener(localeListener)
        KaonaSpeechEngine.registerKeptListener(keptListener)
    }

    /** Another keyboard was chosen, or this one is turned off. */
    override fun onDestroy() {
        closeDictation()
        mainHandler.removeCallbacksAndMessages(null)
        KaonaSpeechEngine.unregisterKeptListener(keptListener)
        KaonaConfigStore.unregisterConfigListener(configListener)
        KaonaI18n.unregisterListener(localeListener)
        super.onDestroy()
    }

    override fun onStartInput(attribute: EditorInfo?, restarting: Boolean) {
        super.onStartInput(attribute, restarting)
        if (!restarting) suggestions.clear()
        knowWhoListens()
        val isPassword = isPasswordField(attribute)
        val to = KaonaFieldDictation.Field(
            attribute?.packageName.orEmpty(), attribute?.fieldId ?: 0, attribute?.inputType ?: 0
        )
        if (dictation.entersField(restarting, isPassword, to, SystemClock.uptimeMillis())) leaveField(isPassword)
    }

    /** The keyboard opens, maybe in another field, and maybe after the bubble kept a dictation. */
    override fun onStartInputView(info: EditorInfo?, restarting: Boolean) {
        super.onStartInputView(info, restarting)
        mainHandler.removeCallbacks(staysClosedRunnable)
        // The same field again: what was just said about its dictation stays on screen.
        if (!restarting || mainButton() != shownButton) showState()
    }

    /** The keyboard closes: with the back key, for another app, or to open again in the same field. */
    override fun onFinishInputView(finishingInput: Boolean) {
        super.onFinishInputView(finishingInput)
        stopIfStaysClosed()
    }

    @TargetApi(Build.VERSION_CODES.R)
    override fun onCreateInlineSuggestionsRequest(uiExtras: Bundle): InlineSuggestionsRequest =
        suggestions.request(KaonaConfigStore.getAppearance(this).isLightSurface)

    @TargetApi(Build.VERSION_CODES.R)
    override fun onInlineSuggestionsResponse(response: InlineSuggestionsResponse): Boolean {
        suggestions.show(response)
        return true
    }

    override fun onFinishInput() {
        suggestions.clear()
        knowWhoListens()
        if (dictation.mayComeBack(SystemClock.uptimeMillis())) stopIfStaysClosed() else leaveField(toPassword = false)
        super.onFinishInput()
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        dictation.screenChanges(SystemClock.uptimeMillis())
        super.onConfigurationChanged(newConfig)
    }

    private fun stopIfStaysClosed() {
        mainHandler.removeCallbacks(staysClosedRunnable)
        knowWhoListens()
        val wait = dictation.closes(SystemClock.uptimeMillis()) ?: return
        if (wait == 0L) closeDictation() else mainHandler.postDelayed(staysClosedRunnable, wait)
    }

    /** The microphone does not stay on behind a closed keyboard. The dictation of the bubble is not concerned. */
    private fun closeDictation() {
        knowWhoListens()
        when (dictation.staysClosed()) {
            Next.KEEP -> keepDictation()
            Next.FORGET -> forgetDictation()
            Next.GO_ON, Next.WRITE -> {}
        }
    }

    /** The bubble can stop the dictation of the keyboard, then begin its own. */
    private fun knowWhoListens() {
        if (startedHere == null || startedHere != KaonaSpeechEngine.underWay) dictation.listens(false)
    }

    private fun leaveField(toPassword: Boolean) {
        when (dictation.leavesField(toPassword, another = KaonaSpeechEngine.isRecording)) {
            Next.KEEP -> keepDictation()
            Next.FORGET -> forgetDictation()
            Next.GO_ON, Next.WRITE -> showState()
        }
        mainHandler.removeCallbacks(evalAutoLearnRunnable)
        dictated.forget()
        pendingCandidate = null
        if (rootView != null) autoLearnRow.visibility = View.GONE
    }

    override fun onCreateInputView(): View {
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(18), dp(14), dp(18), dp(22))
            gravity = Gravity.CENTER_HORIZONTAL
            // The system's own keyboard buttons stay below the last row of keys.
            setOnApplyWindowInsetsListener { v, insets ->
                val system = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    insets.getInsets(WindowInsets.Type.navigationBars()).bottom
                } else {
                    @Suppress("DEPRECATION")
                    insets.systemWindowInsetBottom
                }
                v.setPadding(v.paddingLeft, v.paddingTop, v.paddingRight, max(dp(22), system + dp(8)))
                insets
            }
        }
        rootView = root

        // Top utility bar: Kaolu Voice brand + Open Settings + Switch Keyboard
        val topRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        statusLabel = TextView(this).apply {
            text = KaonaI18n.t(this@KaonaSpeechIMEService, "ready_tap")
            setTextSize(TypedValue.COMPLEX_UNIT_SP, KaonaUi.SMALL)
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        }
        openAppBtn = KaonaUi.iconButton(
            this, R.drawable.ic_settings_subtle, KaonaUi.SOFT, KaonaI18n.t(this, "notif_open"), 18
        ) {
            val i = Intent(this, MainActivity::class.java).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            }
            startActivity(i)
        }
        switchImeBtn = KaonaUi.iconButton(
            this, R.drawable.ic_keyboard_subtle, KaonaUi.SOFT, KaonaI18n.t(this, "common_switch_keyboard"), 18
        ) {
            val switched = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                switchToPreviousInputMethod()
            } else {
                false
            }
            if (!switched) {
                val imm = getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
                imm?.showInputMethodPicker()
            }
        }
        topRow.addView(statusLabel)
        topRow.addView(openAppBtn, LinearLayout.LayoutParams(dp(KaonaUi.CONTROL), dp(KaonaUi.CONTROL)))
        topRow.addView(switchImeBtn, LinearLayout.LayoutParams(dp(KaonaUi.CONTROL), dp(KaonaUi.CONTROL)))
        root.addView(
            topRow,
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { bottomMargin = dp(10) }
        )

        // 1-Tap Auto-Learn Dictionary Banner
        autoLearnRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(14), dp(6), dp(6), dp(6))
            visibility = View.GONE
        }
        autoLearnLabel = TextView(this).apply {
            setTextSize(TypedValue.COMPLEX_UNIT_SP, KaonaUi.SMALL)
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        }
        autoLearnAddBtn = TextView(this).apply {
            text = KaonaI18n.t(this@KaonaSpeechIMEService, "add_dict_short")
            setTextSize(TypedValue.COMPLEX_UNIT_SP, KaonaUi.SMALL)
            paint.isFakeBoldText = true
            gravity = Gravity.CENTER
            minHeight = dp(KaonaUi.CHIP)
            setPadding(dp(14), 0, dp(14), 0)
            setOnClickListener { acceptAutoLearnCandidate() }
        }
        autoLearnDismissBtn = KaonaUi.iconButton(
            this, R.drawable.ic_close_subtle, KaonaUi.SOFT, KaonaI18n.t(this, "common_ignore")
        ) { dismissAutoLearnCandidate() }
        autoLearnRow.addView(autoLearnLabel)
        autoLearnRow.addView(autoLearnAddBtn)
        autoLearnRow.addView(autoLearnDismissBtn, LinearLayout.LayoutParams(dp(KaonaUi.CHIP), dp(KaonaUi.CHIP)))
        root.addView(
            autoLearnRow,
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { bottomMargin = dp(10) }
        )

        // Password manager's suggestions, in every field where it has some
        (suggestions.row.parent as? ViewGroup)?.removeView(suggestions.row)
        root.addView(
            suggestions.row,
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                dp(KaonaInlineSuggestions.HEIGHT)
            ).apply { bottomMargin = dp(10) }
        )

        // Live 16-bar Waveform Visualizer
        waveformBars = WaveformBarsView(this).apply {
            resetIdle()
        }
        root.addView(
            waveformBars,
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                dp(36)
            ).apply { bottomMargin = dp(12) }
        )

        // Primary Dictation Pill Row
        val actionRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER
        }
        dictateBtn = KaonaUi.IconLabelButton(this).apply {
            setPadding(dp(16), 0, dp(16), 0)
            setOnClickListener { v ->
                try {
                    v.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY)
                } catch (_: Exception) {
                }
                val button = mainButton()
                when {
                    button == Button.STOP -> finishImeDictation()
                    // The dictation of the bubble, already stopped there.
                    shownButton == Button.STOP -> showState()
                    button == Button.SEND_AGAIN -> sendDictationAgain()
                    else -> startImeDictation()
                }
            }
        }
        cancelBtn = KaonaUi.iconButton(
            this, R.drawable.ic_close_subtle, KaonaUi.SOFT, KaonaI18n.t(this, "common_cancel"), 18
        ) {
            if (shownButton == Button.SEND_AGAIN) {
                KaonaSpeechEngine.forgetKeptDictation()
                showState()
            } else {
                forgetDictation()
            }
        }.apply { visibility = View.GONE }
        actionRow.addView(
            dictateBtn,
            LinearLayout.LayoutParams(0, dp(48), 1f)
        )
        actionRow.addView(
            cancelBtn,
            LinearLayout.LayoutParams(dp(48), dp(48)).apply { marginStart = dp(8) }
        )
        root.addView(
            actionRow,
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { bottomMargin = dp(14) }
        )

        // Bottom Key Row: Backspace / Space / Enter
        val keyRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER
        }
        backspaceBtn = buildKeyPill(R.drawable.ic_backspace_subtle, null, KaonaI18n.t(this, "common_delete")) {
            write { deleteSurroundingText(1, 0) }
        }
        spaceBtn = buildKeyPill(null, KaonaI18n.t(this, "ime_space")) {
            write { commitText(" ", 1) }
        }
        enterBtn = buildKeyPill(null, KaonaI18n.t(this, "ime_enter")) {
            write { commitText("\n", 1) }
        }

        keyRow.addView(
            backspaceBtn,
            LinearLayout.LayoutParams(dp(64), dp(KaonaUi.CONTROL)).apply { marginEnd = dp(8) }
        )
        keyRow.addView(
            spaceBtn,
            LinearLayout.LayoutParams(0, dp(KaonaUi.CONTROL), 1f).apply { marginEnd = dp(8) }
        )
        keyRow.addView(
            enterBtn,
            LinearLayout.LayoutParams(dp(92), dp(KaonaUi.CONTROL))
        )
        root.addView(
            keyRow,
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
        )

        applyThemeAndLabels()
        return root
    }

    private fun buildKeyPill(
        iconRes: Int?,
        label: String?,
        description: String? = label,
        onClick: () -> Unit
    ): KaonaUi.IconLabelButton {
        return KaonaUi.IconLabelButton(this).apply {
            show(iconRes, label, description)
            setOnClickListener { v ->
                try {
                    v.performHapticFeedback(HapticFeedbackConstants.KEYBOARD_TAP)
                } catch (_: Exception) {
                }
                onClick()
            }
        }
    }

    /** All that the keyboard changes in a field. Returns whether its app is still there to receive it. */
    private fun write(change: InputConnection.() -> Boolean): Boolean {
        dictation.writes(SystemClock.uptimeMillis())
        return currentInputConnection?.change() == true
    }

    /** The field was left before Stop: the microphone stops, and what was said waits for « Send again ». */
    private fun keepDictation() {
        KaonaSpeechEngine.keepRecording(this) { mainHandler.post { showState() } }
        KaonaOverlayBubbleService.onDictationKept()
        showState()
    }

    private fun forgetDictation() {
        dictation.forget()
        KaonaSpeechEngine.cancelRecording()
        showState()
    }

    /** What the main button does now, whatever it says. */
    private fun mainButton(): Button = KaonaDictationRule.button(
        underWay = KaonaSpeechEngine.isRecording,
        isPrivate = KaonaSpeechEngine.isPrivateRecording,
        waits = KaonaSpeechEngine.hasKeptDictation,
        inPassword = isPasswordField(currentInputEditorInfo)
    )

    private fun showState() {
        if (rootView == null) return
        val transcribes = dictation.expectsWords(isPasswordField(currentInputEditorInfo))
        val button = mainButton()
        shownButton = button
        when (button) {
            Button.STOP -> dictateBtn.show(R.drawable.ic_stop_subtle, KaonaI18n.t(this, "test_stop_btn"))
            Button.SEND_AGAIN -> dictateBtn.show(null, KaonaI18n.t(this, "send_again"))
            Button.DICTATE -> dictateBtn.show(null, KaonaI18n.t(this, "notif_dictate"))
        }
        val status = when {
            transcribes -> "transcribing"
            button == Button.STOP -> "listening"
            KaonaSpeechEngine.hasKeptDictation -> "dictation_kept"
            else -> "ready_tap"
        }
        statusLabel.text = KaonaI18n.t(this, status)
        cancelBtn.visibility = if (transcribes || button == Button.DICTATE) View.GONE else View.VISIBLE
        waveformBars.setProcessingState(transcribes)
        if (!transcribes && button != Button.STOP) waveformBars.resetIdle()
    }

    private fun startImeDictation() {
        // Started in this password field by something else than the keyboard: no one knows what was said.
        if (KaonaSpeechEngine.isRecording) KaonaSpeechEngine.cancelRecording()
        val targetPkg = currentInputEditorInfo?.packageName ?: "Android"
        dictation.begins(isPasswordField(currentInputEditorInfo))

        val ok = KaonaSpeechEngine.startRecording(
            context = this,
            targetApp = targetPkg,
            isPrivate = dictation.isPrivate,
            onLevels = { bars -> waveformBars.updateLevels(bars) },
            onError = { err ->
                dictation.listens(false)
                showState()
                statusLabel.text = err
            }
        )
        startedHere = KaonaSpeechEngine.underWay
        dictation.listens(ok)
        if (ok) showState()
    }

    private fun isPasswordField(info: EditorInfo?): Boolean =
        info != null && KaonaSensitiveField.isPassword(false, info.inputType)

    private fun hasField(): Boolean {
        val connection = currentInputConnection
        return KaonaFieldDictation.takesText(
            ownConnection = connection != null && connection !== currentInputBinding?.connection,
            shown = isInputViewShown,
            type = currentInputEditorInfo?.inputType ?: 0
        )
    }

    private fun sendDictationAgain() {
        val field = dictation.awaitsWords(false)
        KaonaSpeechEngine.sendAgain(this) { wordsCome(it, State.KEPT, field, false) }
        showState()
    }

    private fun finishImeDictation() {
        val targetPkg = currentInputEditorInfo?.packageName ?: "Android"
        val isPrivate = KaonaSpeechEngine.isPrivateRecording
        val field = dictation.awaitsWords(isPrivate)

        KaonaSpeechEngine.stopAndTranscribe(
            context = this,
            targetApp = targetPkg,
            isPrivate = isPrivate
        ) { wordsCome(it, State.STOPPED, field, isPrivate) }
        showState()
    }

    private fun wordsCome(outcome: KaonaSpeechEngine.TranscriptionOutcome, state: State, from: Int, isPrivate: Boolean) {
        when (dictation.wordsCome(state, from, isPrivate, isPasswordField(currentInputEditorInfo), hasField())) {
            Next.WRITE -> showOutcome(outcome, isPrivate)
            Next.KEEP -> keepWords(outcome)
            Next.FORGET -> showState()
            Next.GO_ON -> {}
        }
    }

    private fun keepWords(outcome: KaonaSpeechEngine.TranscriptionOutcome) {
        KaonaSpeechEngine.keepWords(outcome, currentInputEditorInfo?.packageName ?: "Android")
        showState()
    }

    /** [isPassword]: a password said in this field. Nothing else is written in a password field. */
    private fun showOutcome(outcome: KaonaSpeechEngine.TranscriptionOutcome, isPassword: Boolean) {
        showState()

        if (outcome.deliveredToPc) {
            statusLabel.text = KaonaI18n.t(this, "sent_to_pc")
            return
        }

        // A password field is neither read here nor followed afterwards.
        val written = KaonaPasswordText.written(outcome.text, isPassword)
        if (outcome.ok && written.isNotBlank()) {
            val beforeLen =
                if (isPassword) 0 else currentInputConnection?.getExtractedText(ExtractedTextRequest(), 0)?.text?.length ?: 0
            if (!write { commitText(written, 1) }) {
                if (!isPassword) keepWords(outcome)
                return
            }
            dictated.received(outcome.text, beforeLen, System.currentTimeMillis(), isPassword)
            pendingCandidate = null
            autoLearnRow.visibility = View.GONE
            statusLabel.text = KaonaI18n.t(this, "injected_ok")
        } else {
            val reason = outcome.errorMessage.ifBlank { KaonaI18n.t(this, "no_speech") }
            statusLabel.text = if (outcome.kept) "$reason ${KaonaI18n.t(this, "dictation_kept")}" else reason
        }
    }

    override fun onUpdateSelection(
        oldSelStart: Int,
        oldSelEnd: Int,
        newSelStart: Int,
        newSelEnd: Int,
        candidatesStart: Int,
        candidatesEnd: Int
    ) {
        super.onUpdateSelection(oldSelStart, oldSelEnd, newSelStart, newSelEnd, candidatesStart, candidatesEnd)
        if (dictated.mayRead(System.currentTimeMillis(), isPasswordField(currentInputEditorInfo))) {
            mainHandler.removeCallbacks(evalAutoLearnRunnable)
            mainHandler.postDelayed(evalAutoLearnRunnable, 900L)
        }
    }

    private fun evaluatePostDictationEdit() {
        if (!dictated.mayRead(System.currentTimeMillis(), isPasswordField(currentInputEditorInfo))) return
        val full = currentInputConnection?.getExtractedText(ExtractedTextRequest(), 0)?.text?.toString() ?: return
        val cand = KaonaSpeechEngine.detectAutoLearnCandidate(this, dictated.text, dictated.region(full)) ?: return
        pendingCandidate = cand
        autoLearnLabel.text = "${cand.first} → ${cand.second}"
        autoLearnRow.visibility = View.VISIBLE
    }

    private fun acceptAutoLearnCandidate() {
        val (orig, corr) = pendingCandidate ?: return
        pendingCandidate = null
        autoLearnRow.visibility = View.GONE
        dictated.corrected(orig, corr)
        KaonaSpeechEngine.acceptAutoLearnCandidate(this, orig, corr)
        statusLabel.text = KaonaI18n.t(this, "word_added").replace("%s", corr)
    }

    private fun dismissAutoLearnCandidate() {
        pendingCandidate?.let { KaonaSpeechEngine.dismissAutoLearnCandidate(it.first) }
        pendingCandidate = null
        autoLearnRow.visibility = View.GONE
    }

    private fun applyThemeAndLabels() {
        val root = rootView ?: return
        KaonaI18n.applyLayoutDirection(root, this)
        val app = KaonaConfigStore.getAppearance(this)

        root.setBackgroundColor(if (app.isLightSurface) 0xFFF1F5F9.toInt() else 0xFF0B0C10.toInt())
        statusLabel.setTextColor(app.textColorSecondary)
        KaonaUi.tint(openAppBtn, app.textColorSecondary)
        KaonaUi.tint(switchImeBtn, app.textColorSecondary)

        waveformBars.setAccentColors(app.primaryColorInt, app.secondaryColorInt)

        showState()
        dictateBtn.setColor(KaonaUi.ON_ACCENT)
        dictateBtn.background = GradientDrawable().apply {
            cornerRadius = dp(24).toFloat()
            setColor(app.secondaryColorInt)
        }

        KaonaUi.tint(cancelBtn, app.textColorPrimary)
        cancelBtn.background = GradientDrawable().apply {
            cornerRadius = dp(24).toFloat()
            setColor(KaonaConfigStore.withAlpha(app.textColorSecondary, 0.18f))
        }

        val keyBgColor = if (app.isLightSurface) 0xFFE2E8F0.toInt() else 0xFF181C26.toInt()
        for (btn in listOf(backspaceBtn, spaceBtn, enterBtn)) {
            btn.setColor(app.textColorPrimary)
            btn.background = GradientDrawable().apply {
                cornerRadius = dp(14).toFloat()
                setColor(keyBgColor)
            }
        }
        spaceBtn.show(null, KaonaI18n.t(this, "ime_space"))
        enterBtn.show(null, KaonaI18n.t(this, "ime_enter"))

        autoLearnRow.background = KaonaConfigStore.buildBubbleBackground(app, dp(14).toFloat(), false)
        autoLearnLabel.setTextColor(app.textColorPrimary)
        autoLearnAddBtn.text = KaonaI18n.t(this, "add_dict_short")
        autoLearnAddBtn.setTextColor(0xFF0B0C10.toInt())
        autoLearnAddBtn.background = GradientDrawable().apply {
            cornerRadius = dp(10).toFloat()
            setColor(app.secondaryColorInt)
        }
        KaonaUi.tint(autoLearnDismissBtn, app.textColorSecondary)
    }

    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()
}
