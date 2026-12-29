package fr.lucasmoreau.kaonaspeech

import android.accessibilityservice.AccessibilityService
import android.content.ClipData
import android.content.ClipDescription
import android.content.ClipboardManager
import android.content.ComponentName
import android.content.Context
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.PersistableBundle
import android.provider.Settings
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.view.inputmethod.InputMethodManager
import kotlin.math.max
import kotlin.math.min

/**
 * Universal Cursor Text Injector & Post-Dictation Auto-Learn Monitor.
 * Injects dictated text directly into the active input cursor of any Android app
 * (WhatsApp, Discord, Slack, Messages, Chrome, Notes) without switching keyboards.
 *
 * What it reads: the name of the app in front, the text of the field dictated into (to insert at
 * the cursor), and for 45 seconds the changes made in that same field. A field that Android marks
 * as a password field is neither read nor filled in ([KaonaSensitiveField]).
 */
class KaonaAccessibilityInjectorService : AccessibilityService() {

    enum class InjectResult {
        INJECTED_DIRECT,
        INJECTED_PASTE,
        COPIED_CLIPBOARD,

        /** A password field: nothing was written nor copied. */
        PASSWORD_FIELD
    }

    companion object {
        @Volatile
        var instance: KaonaAccessibilityInjectorService? = null
            private set

        @Volatile
        var currentForegroundPackage: String = ""
            private set

        @Volatile
        var currentTargetAppLabel: String = "Android"
            private set

        fun isEnabled(context: Context): Boolean {
            if (instance != null) return true
            return try {
                val expected = ComponentName(context, KaonaAccessibilityInjectorService::class.java)
                val enabledServices = Settings.Secure.getString(
                    context.contentResolver,
                    Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES
                ).orEmpty()
                enabledServices.split(':').any { raw ->
                    val cn = ComponentName.unflattenFromString(raw)
                    cn == expected
                }
            } catch (_: Exception) {
                false
            }
        }

        /** Whether the field that would receive a dictation now is a password field. */
        /** Whether password fields are recognized now. Turned on in the settings is not enough: it must run. */
        val seesFields: Boolean
            get() = instance != null

        fun isFocusedFieldPassword(): Boolean {
            val svc = instance ?: return false
            return svc.findFocusedEditableNode()?.let { svc.isPasswordField(it) } ?: false
        }

        fun injectText(context: Context, text: String): InjectResult {
            val svc = instance
            if (svc != null) {
                return svc.injectTextIntoFocusedField(text)
            }
            copyToClipboardOnly(context, text)
            return InjectResult.COPIED_CLIPBOARD
        }

        /** No field is known: the person pastes the text where they want. */
        private fun copyToClipboardOnly(context: Context, text: String) {
            try {
                val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
                cm?.setPrimaryClip(clipOf(text, sensitive = true))
            } catch (_: Exception) {
            }
        }

        /** [sensitive]: Android 13 and later then hide the text in the clipboard preview; earlier versions have no such mark. */
        private fun clipOf(text: String, sensitive: Boolean): ClipData {
            val clip = ClipData.newPlainText("Kaolu Voice", text)
            if (sensitive && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                clip.description.extras = PersistableBundle().apply {
                    putBoolean(ClipDescription.EXTRA_IS_SENSITIVE, true)
                }
            }
            return clip
        }
    }

    private val mainHandler = Handler(Looper.getMainLooper())

    // Post-dictation Auto-Learn tracking state (45-second window)
    private var preDictationPrefixLen: Int = 0
    private var lastDictatedText: String = ""
    private var lastDictationTs: Long = 0L
    private var latestObservedFullText: String = ""

    /** The field that received the last dictation: the only one read afterwards. */
    private var dictatedNode: AccessibilityNodeInfo? = null

    private val evalAutoLearnRunnable = Runnable {
        evaluatePostDictationCorrection()
    }

    override fun onServiceConnected() {
        super.onServiceConnected()
        instance = this
    }

    override fun onUnbind(intent: android.content.Intent?): Boolean {
        if (instance === this) instance = null
        return super.onUnbind(intent)
    }

    override fun onDestroy() {
        if (instance === this) instance = null
        mainHandler.removeCallbacksAndMessages(null)
        super.onDestroy()
    }

    override fun onInterrupt() {
        // Required override; no-op
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (event == null) return
        val pkg = event.packageName?.toString().orEmpty()

        when (event.eventType) {
            AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED,
            AccessibilityEvent.TYPE_VIEW_FOCUSED,
            AccessibilityEvent.TYPE_VIEW_CLICKED -> {
                if (pkg.isNotBlank() && !shouldIgnorePackageForTargetBadge(pkg)) {
                    if (pkg != currentForegroundPackage) {
                        currentForegroundPackage = pkg
                        currentTargetAppLabel = resolveAppLabel(pkg)
                        KaonaOverlayBubbleService.onTargetAppChanged(currentTargetAppLabel)
                    }
                }
                KaonaOverlayBubbleService.onFocusMoved()
            }

            AccessibilityEvent.TYPE_VIEW_TEXT_CHANGED -> {
                if (lastDictatedText.isNotBlank() &&
                    System.currentTimeMillis() - lastDictationTs <= 45_000L &&
                    pkg != packageName
                ) {
                    val source = event.source
                    val srcText = if (source != null && source == dictatedNode && !isPasswordField(source)) {
                        readNodeActualText(source)
                    } else {
                        ""
                    }
                    if (srcText.isNotBlank()) {
                        latestObservedFullText = srcText
                        mainHandler.removeCallbacks(evalAutoLearnRunnable)
                        mainHandler.postDelayed(evalAutoLearnRunnable, 900L)
                    }
                }
            }
        }
    }

    private fun isPasswordField(node: AccessibilityNodeInfo): Boolean =
        KaonaSensitiveField.isPassword(node.isPassword, node.inputType)

    private fun shouldIgnorePackageForTargetBadge(pkg: String): Boolean {
        if (pkg == packageName) return true
        if (pkg == "com.android.systemui" || pkg == "android") return true
        // Ignore IME keyboard packages so Target App badge keeps showing WhatsApp / Slack / Chrome!
        try {
            val imm = getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
            val imePkgs = imm?.inputMethodList?.map { it.packageName } ?: emptyList()
            if (imePkgs.contains(pkg)) return true
        } catch (_: Exception) {
        }
        val low = pkg.lowercase()
        return low.contains("inputmethod") || low.contains("keyboard") || low.contains("honeyboard")
    }

    private fun resolveAppLabel(pkg: String): String {
        return try {
            val pm = packageManager
            val info = pm.getApplicationInfo(pkg, 0)
            val label = pm.getApplicationLabel(info).toString().trim()
            label.ifBlank { fallbackPackageLabel(pkg) }
        } catch (_: Exception) {
            fallbackPackageLabel(pkg)
        }
    }

    private fun fallbackPackageLabel(pkg: String): String {
        val tail = pkg.substringAfterLast('.').replaceFirstChar {
            if (it.isLowerCase()) it.titlecase() else it.toString()
        }
        return tail.ifBlank { "Android" }
    }

    /**
     * Injects dictated text into the currently focused input field across interactive windows.
     * A password field is left as it is, and the clipboard too.
     */
    fun injectTextIntoFocusedField(rawDictation: String): InjectResult {
        val clean = rawDictation.trim()
        if (clean.isEmpty()) return InjectResult.COPIED_CLIPBOARD

        val targetNode = findFocusedEditableNode()
        if (targetNode == null) {
            copyToClipboardOnly(this, clean)
            return InjectResult.COPIED_CLIPBOARD
        }

        if (isPasswordField(targetNode)) return InjectResult.PASSWORD_FIELD

        val existing = readNodeActualText(targetNode)
        val rawStart = targetNode.textSelectionStart
        val rawEnd = targetNode.textSelectionEnd
        val insertStart: Int
        val insertEnd: Int
        if (rawStart >= 0 && rawEnd >= 0 && rawStart <= existing.length && rawEnd <= existing.length) {
            insertStart = min(rawStart, rawEnd)
            insertEnd = max(rawStart, rawEnd)
        } else {
            insertStart = existing.length
            insertEnd = existing.length
        }

        val before = existing.substring(0, insertStart)
        val after = existing.substring(insertEnd)

        val needsLeadingSpace = before.isNotEmpty() &&
            !before.last().isWhitespace() &&
            before.last() !in "([{'\"«/-"
        val needsTrailingSpace = if (after.isEmpty()) {
            true
        } else {
            !after.first().isWhitespace() && after.first() !in ".,!?;:)]}'\"»"
        }

        val piece = buildString {
            if (needsLeadingSpace) append(' ')
            append(clean)
            if (needsTrailingSpace) append(' ')
        }

        val newFullText = before + piece + after
        val newCursorPos = (before.length + piece.length).coerceIn(0, newFullText.length)

        // Strategy 1: Direct ACTION_SET_TEXT + ACTION_SET_SELECTION
        val setArgs = Bundle().apply {
            putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, newFullText)
        }
        val setOk = try {
            targetNode.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, setArgs)
        } catch (_: Exception) {
            false
        }

        if (setOk) {
            val selArgs = Bundle().apply {
                putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_START_INT, newCursorPos)
                putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_END_INT, newCursorPos)
            }
            try {
                targetNode.performAction(AccessibilityNodeInfo.ACTION_SET_SELECTION, selArgs)
            } catch (_: Exception) {
            }
            armAutoLearnWindow(targetNode, before.length + (if (needsLeadingSpace) 1 else 0), clean)
            return InjectResult.INJECTED_DIRECT
        }

        // Strategy 2: Clipboard + ACTION_PASTE + restore previous clipboard after 600 ms
        val cm = getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
        val previousClip: ClipData? = try {
            if (cm?.hasPrimaryClip() == true) cm.primaryClip else null
        } catch (_: Exception) {
            null
        }

        try {
            cm?.setPrimaryClip(clipOf(piece, sensitive = false))
        } catch (_: Exception) {
        }

        val pasteOk = try {
            targetNode.performAction(AccessibilityNodeInfo.ACTION_PASTE)
        } catch (_: Exception) {
            false
        }

        if (pasteOk) {
            armAutoLearnWindow(targetNode, before.length + (if (needsLeadingSpace) 1 else 0), clean)
            if (previousClip != null && cm != null) {
                mainHandler.postDelayed({
                    try {
                        cm.setPrimaryClip(previousClip)
                    } catch (_: Exception) {
                    }
                }, 600L)
            }
            return InjectResult.INJECTED_PASTE
        }

        // Strategy 3: Leave clean text on clipboard so user can paste anywhere
        try {
            cm?.setPrimaryClip(clipOf(clean, sensitive = false))
        } catch (_: Exception) {
        }
        return InjectResult.COPIED_CLIPBOARD
    }

    private val focusedField = KaonaFocusedField<AccessibilityNodeInfo>(
        children = { node -> (0 until node.childCount).asSequence().mapNotNull { node.getChild(it) } },
        isEditable = { it.isEditable },
        isFocused = { it.isFocused },
        isPassword = { isPasswordField(it) }
    )

    private fun focusedFieldIn(root: AccessibilityNodeInfo): AccessibilityNodeInfo? =
        focusedField.find(root, root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT))

    private fun findFocusedEditableNode(): AccessibilityNodeInfo? {
        // 1. Check active window input focus first
        rootInActiveWindow?.let { root -> focusedFieldIn(root)?.let { return it } }

        // 2. Search across interactive windows (e.g. split-screen, floating sheets, dialogs)
        try {
            for (win in windows) {
                val root = win.root ?: continue
                if (root.packageName?.toString() == packageName && KaonaOverlayBubbleService.isRunning) {
                    // Allow injecting into MainActivity's sandbox EditText when MainActivity is foreground!
                    if (currentForegroundPackage != packageName) continue
                }
                focusedFieldIn(root)?.let { return it }
            }
        } catch (_: Exception) {
        }

        return null
    }

    /**
     * Safely reads actual user text from an AccessibilityNodeInfo, ignoring placeholder hint text!
     */
    private fun readNodeActualText(node: AccessibilityNodeInfo?): String {
        if (node == null) return ""
        return try {
            if (node.isShowingHintText) {
                ""
            } else {
                node.text?.toString().orEmpty()
            }
        } catch (_: Exception) {
            ""
        }
    }

    private fun armAutoLearnWindow(node: AccessibilityNodeInfo, prefixIndex: Int, dictatedText: String) {
        dictatedNode = node
        preDictationPrefixLen = prefixIndex.coerceAtLeast(0)
        lastDictatedText = dictatedText
        lastDictationTs = System.currentTimeMillis()
        latestObservedFullText = ""
    }

    private fun evaluatePostDictationCorrection() {
        if (lastDictatedText.isBlank() || System.currentTimeMillis() - lastDictationTs > 45_000L) {
            return
        }
        val full = latestObservedFullText
        if (full.isBlank()) return
        val start = preDictationPrefixLen.coerceIn(0, full.length)
        val editedRegion = full.substring(start)
        val candidate = KaonaSpeechEngine.detectAutoLearnCandidate(this, lastDictatedText, editedRegion)
        if (candidate != null) {
            lastDictatedText = lastDictatedText.replace(candidate.first, candidate.second)
            KaonaOverlayBubbleService.showAutoLearnSuggestion(candidate.first, candidate.second)
        }
    }
}
