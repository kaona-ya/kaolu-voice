package fr.lucasmoreau.kaonaspeech

import android.Manifest
import android.app.Activity
import android.app.AlertDialog
import android.content.ClipData
import android.content.ClipboardManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.text.InputType
import android.text.TextUtils
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.WindowInsets
import android.widget.AdapterView
import android.widget.ArrayAdapter
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.SeekBar
import android.widget.Spinner
import android.widget.Switch
import android.widget.TextView
import android.widget.Toast

/**
 * Kaolu Voice Companion Studio UI for Android (v2.4.0).
 * Multi-tab Dark Kaolu Suite interface (#0B0C10 / #141720):
 *  - Tab 0: Bubble & Dictation (Permissions checklist, Floating Bubble toggle, Live Sandbox, Routing)
 *  - Tab 1: History & Voice Notes
 *  - Tab 2: Custom Dictionary & Voice Snippets
 *  - Tab 3: ContinuityMic Pairing & Kaolu Account Cloud Sync
 *  - Tab 4: Bubble Appearance Studio, 15-Language Selector, Strict Local Shield, API Keys & Vault Backup
 *  - Tab 5: Meetings (KaonaMeetingsTab), shown after History in the tab strip
 */
class MainActivity : Activity() {

    companion object {
        private const val REQ_PERMISSIONS = 501
        private const val REQ_EXPORT_VAULT = 502
        private const val REQ_IMPORT_VAULT = 503
    }

    private val mainHandler = Handler(Looper.getMainLooper())
    private var activeTabIndex: Int = 0
    private var question: AlertDialog? = null
    private var pendingImportMergeMode: Boolean = true
    private var pendingBubbleStartAfterMicPerm: Boolean = false

    private lateinit var outerRoot: LinearLayout
    private lateinit var tabContentHolder: FrameLayout

    private val localeListener: (String) -> Unit = {
        mainHandler.post { rebuildFullScreen() }
    }

    private val configListener: () -> Unit = {
        mainHandler.post { refreshHeaderBadgesOnly() }
    }

    private var headerLocalShieldBadge: TextView? = null

    private var renderedMeetingsPage: String? = null

    private val meetingsTab by lazy {
        KaonaMeetingsTab(
            activity = this,
            requestMic = { requestAudioAndNotifPermissions(false) },
            openAccount = {
                activeTabIndex = 3
                rebuildFullScreen()
            },
            rerender = { if (activeTabIndex == KaonaMeetingRecorderService.MEETINGS_TAB_INDEX) renderActiveTab() }
        )
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // Key of a pairing this version no longer has.
        KaonaSecretStore.forget(this, "kaona_clipboard", "kaona_clipboard_sync_v1")
        savedInstanceState?.let {
            activeTabIndex = it.getInt("active_tab", 0).coerceIn(0, 5)
        }
        openTabFromIntent(intent)
        rebuildFullScreen()
        KaonaI18n.registerListener(localeListener)
        KaonaConfigStore.registerConfigListener(configListener)
        handleIncomingPairingIntent(intent)
    }

    override fun onNewIntent(intent: Intent?) {
        super.onNewIntent(intent)
        setIntent(intent)
        if (openTabFromIntent(intent)) rebuildFullScreen()
        handleIncomingPairingIntent(intent)
    }

    /** The meeting notification opens the Réunions tab. */
    private fun openTabFromIntent(incoming: Intent?): Boolean {
        val tab = incoming?.getIntExtra(KaonaMeetingRecorderService.EXTRA_OPEN_TAB, -1) ?: -1
        if (tab != KaonaMeetingRecorderService.MEETINGS_TAB_INDEX) return false
        incoming?.removeExtra(KaonaMeetingRecorderService.EXTRA_OPEN_TAB)
        activeTabIndex = tab
        return true
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        if (activeTabIndex == KaonaMeetingRecorderService.MEETINGS_TAB_INDEX && meetingsTab.onBack()) return
        @Suppress("DEPRECATION")
        super.onBackPressed()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        outState.putInt("active_tab", activeTabIndex)
        super.onSaveInstanceState(outState)
    }

    override fun onResume() {
        super.onResume()
        // Live refresh of onboarding permission statuses & Floating Bubble running state
        if (activeTabIndex == 0) {
            renderActiveTab()
        }
        refreshHeaderBadgesOnly()
        askWhatIsNotAnswered()
    }

    /** One question at a time, each asked once. */
    private fun askWhatIsNotAnswered() {
        if (isFinishing || isDestroyed || question?.isShowing == true) return
        if (KaonaConfigStore.mustAskCloudAi(this)) askCloudAi()
        else if (KaonaConfigStore.mustAskMeetingsNotes(this)) askMeetingsNotes()
    }

    /** Asked as soon as a key is on this phone; no audio goes to an AI service before a yes. */
    private fun askCloudAi() {
        fun answer(agree: Boolean) {
            KaonaConfigStore.answerCloudAi(this, agree)
            renderActiveTab()
            mainHandler.post { askWhatIsNotAnswered() }
        }
        question = AlertDialog.Builder(this)
            .setTitle(KaonaI18n.t(this, "cloud_ai_title"))
            .setMessage(KaonaI18n.t(this, "cloud_ai_body"))
            .setPositiveButton(KaonaI18n.t(this, "cloud_ai_allow")) { _, _ -> answer(true) }
            .setNegativeButton(KaonaI18n.t(this, "cloud_ai_deny")) { _, _ -> answer(false) }
            .setCancelable(false)
            .show()
    }

    /** Asked once per Kaolu Account; no meeting or note is sent before the answer. */
    private fun askMeetingsNotes() {
        fun answer(agree: Boolean) {
            KaonaConfigStore.answerMeetingsNotes(this, agree)
            if (agree) KaonaIdClient.syncAll(this)
            renderActiveTab()
        }
        question = AlertDialog.Builder(this)
            .setTitle(KaonaI18n.t(this, "ask_sync_title"))
            .setMessage(
                KaonaI18n.t(this, "ask_sync_what").replace("%s", KaonaConfigStore.getKaonaIdEmail(this)) +
                    "\n\n" + KaonaI18n.t(this, "ask_sync_until")
            )
            .setPositiveButton(KaonaI18n.t(this, "ask_sync_yes")) { _, _ -> answer(true) }
            .setNegativeButton(KaonaI18n.t(this, "ask_sync_no")) { _, _ -> answer(false) }
            .setCancelable(false)
            .show()
    }

    override fun onDestroy() {
        question?.dismiss()
        KaonaI18n.unregisterListener(localeListener)
        KaonaConfigStore.unregisterConfigListener(configListener)
        meetingsTab.detach()
        mainHandler.removeCallbacksAndMessages(null)
        super.onDestroy()
    }

    private fun handleIncomingPairingIntent(incoming: Intent?) {
        val dataStr = incoming?.dataString ?: return
        if (KaonaBrand.LINK_SCHEMES.any { dataStr.startsWith("$it://", ignoreCase = true) }) {
            val link = KaonaConfigStore.parsePairingUri(dataStr)
            if (link is KaonaConfigStore.PairingLink.V3) {
                // Lien v3 (sans secret) -> confirmation, code du PC, inscription épinglée.
                showV3PairingDialog(link)
                return
            }
            val pairing = (link as? KaonaConfigStore.PairingLink.V2)?.pairing
            if (pairing != null && KaonaConfigStore.isGatewayV3Paired(this)) {
                // Pas de retour silencieux au HTTP clair tant qu'un appairage v3 existe.
                showLegacyPairingBlocked()
                return
            }
            if (pairing != null) {
                // Hardening: display explicit confirmation dialog before applying pairing
                android.app.AlertDialog.Builder(this)
                    .setTitle(KaonaI18n.t(this, "pair_confirm_title"))
                    .setMessage(
                        KaonaI18n.t(this, "pair_confirm_msg")
                            .replace("{pc}", pairing.pcName)
                            .replace("{endpoint}", "${pairing.host}:${pairing.port}")
                    )
                    .setPositiveButton(KaonaI18n.t(this, "pair_confirm_ok")) { _, _ ->
                        val applied = KaonaConfigStore.applyPairing(this, pairing)
                        if (applied == null) {
                            showLegacyPairingBlocked()
                            return@setPositiveButton
                        }
                        activeTabIndex = 3
                        renderActiveTab()
                        Toast.makeText(
                            this,
                            "${KaonaI18n.t(this, "pair_done")} · ${applied.pcName.ifBlank { applied.host }}",
                            Toast.LENGTH_LONG
                        ).show()
                        KaonaSpeechEngine.pingPcGateway(this) { _, msg ->
                            Toast.makeText(this, msg, Toast.LENGTH_SHORT).show()
                        }
                    }
                    .setNegativeButton(KaonaI18n.t(this, "common_cancel"), null)
                    .show()
            } else {
                Toast.makeText(
                    this,
                    KaonaI18n.t(this, "pair_invalid_or_untrusted"),
                    Toast.LENGTH_LONG
                ).show()
            }
        }
    }

    private fun showLegacyPairingBlocked() {
        android.app.AlertDialog.Builder(this)
            .setTitle(KaonaI18n.t(this, "pair_confirm_title"))
            .setMessage(KaonaI18n.t(this, "pair_v2_blocked"))
            .setPositiveButton(android.R.string.ok, null)
            .show()
    }

    /**
     * Appairage v3 : nom du PC, adresse, un groupe de l'empreinte et le
     * code à 8 chiffres affichés sur le PC, puis inscription hors du fil principal sur une connexion
     * épinglée sur l'empreinte du lien. En cas d'erreur, le texte du PC s'affiche et le dialogue
     * reste ouvert pour réessayer (jamais de nouvel essai automatique : le PC limite les essais).
     *
     * L'app n'a pas de lecteur de QR Code intégré, donc tout lien v3 arrive de
     * l'extérieur (appareil photo, autre app, page web, collage) et peut être forgé. Le dialogue
     * n'affiche pas l'empreinte du lien ; il demande l'un de ses 4 groupes, tiré au hasard et lu
     * sur l'écran du PC, et le compare au lien avant tout envoi.
     */
    private fun showV3PairingDialog(link: KaonaConfigStore.PairingLink.V3) {
        val fpGroup = KaonaGatewayTls.randomFingerprintGroup()
        val groupLabel = (fpGroup + 1).toString()
        val message = KaonaI18n.t(this, "pair_v3_msg")
            .replace("{pc}", link.pcName)
            .replace("{endpoint}", "${link.host}:${link.port}")
            .replace("{group}", groupLabel)
        val fpInput = EditText(this).apply {
            hint = KaonaI18n.t(this@MainActivity, "pair_v3_fp_hint").replace("{group}", groupLabel)
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_CHARACTERS or
                InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
            setSingleLine(true)
        }
        val codeInput = EditText(this).apply {
            hint = KaonaI18n.t(this@MainActivity, "pair_v3_code_hint")
            // Chiffres et espaces acceptés ; seuls les chiffres sont envoyés.
            inputType = InputType.TYPE_CLASS_PHONE
            setSingleLine(true)
        }
        val statusView = TextView(this).apply {
            setTextColor(0xFFFB7185.toInt())
            setTextSize(TypedValue.COMPLEX_UNIT_SP, KaonaUi.BODY)
            setPadding(0, dp(8), 0, 0)
        }
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(22), dp(8), dp(22), 0)
            addView(fpInput)
            addView(codeInput)
            addView(statusView)
        }
        val dialog = AlertDialog.Builder(this)
            .setTitle(KaonaI18n.t(this, "pair_v3_title"))
            .setMessage(message)
            .setView(box)
            .setPositiveButton(KaonaI18n.t(this, "pair_confirm_ok"), null)
            .setNegativeButton(KaonaI18n.t(this, "common_cancel"), null)
            .create()
        dialog.setOnShowListener {
            val okButton = dialog.getButton(AlertDialog.BUTTON_POSITIVE)
            okButton.setOnClickListener {
                if (!KaonaGatewayTls.fingerprintGroupMatches(link.fingerprint, fpGroup, fpInput.text?.toString())) {
                    // Rien n'est envoyé : le lien ne correspond pas à l'écran du PC.
                    statusView.setTextColor(0xFFFB7185.toInt())
                    statusView.text = KaonaI18n.t(this, "pair_v3_fp_mismatch")
                    return@setOnClickListener
                }
                val code = KaonaGatewayEnrollment.normalizeCode(codeInput.text?.toString())
                if (code == null) {
                    statusView.text = KaonaI18n.t(this, "pair_v3_code_invalid")
                    return@setOnClickListener
                }
                okButton.isEnabled = false
                statusView.setTextColor(0xFF94A3B8.toInt())
                statusView.text = KaonaI18n.t(this, "pair_v3_progress")
                val deviceName = "${Build.MANUFACTURER.orEmpty()} ${Build.MODEL.orEmpty()}".trim().ifBlank { "Android" }
                val appCtx = applicationContext
                Thread {
                    val res = KaonaGatewayEnrollment.enrollBlocking(link, code, deviceName)
                    val stored = res is KaonaGatewayEnrollment.Result.Success &&
                        KaonaGatewayEnrollment.apply(appCtx, link, res)
                    mainHandler.post {
                        if (isFinishing || isDestroyed) return@post
                        okButton.isEnabled = true
                        if (stored) {
                            dialog.dismiss()
                            activeTabIndex = 3
                            renderActiveTab()
                            val pc = (res as KaonaGatewayEnrollment.Result.Success).pcName
                            Toast.makeText(
                                this,
                                KaonaI18n.t(this, "pair_v3_ok").replace("{pc}", pc),
                                Toast.LENGTH_LONG
                            ).show()
                            KaonaSpeechEngine.pingPcGateway(this) { _, msg ->
                                Toast.makeText(this, msg, Toast.LENGTH_SHORT).show()
                            }
                        } else {
                            statusView.setTextColor(0xFFFB7185.toInt())
                            statusView.text = v3PairingErrorText(res)
                        }
                    }
                }.start()
            }
        }
        dialog.show()
    }

    private fun v3PairingErrorText(res: KaonaGatewayEnrollment.Result): String = when (res) {
        is KaonaGatewayEnrollment.Result.Success -> KaonaI18n.t(this, "pair_v3_err_storage")
        is KaonaGatewayEnrollment.Result.Failure -> res.detail ?: when (res.reason) {
            "tls_mismatch" -> KaonaI18n.t(this, "pair_v3_err_tls")
            "fingerprint_mismatch" -> KaonaI18n.t(this, "pair_v3_err_fp")
            "network" -> KaonaI18n.t(this, "pair_v3_err_network")
            "bad_code_format" -> KaonaI18n.t(this, "pair_v3_code_invalid")
            else -> KaonaI18n.t(this, "pair_v3_err_generic").replace("{reason}", res.reason)
        }
    }

    // --- Root Screen Construction ---

    private fun rebuildFullScreen() {
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(0xFF0B0C10.toInt())
        }
        KaonaI18n.applyLayoutDirection(root, this)
        applySystemBarInsets(root)
        outerRoot = root

        // 1. Top Studio Header Bar (with discreet Bug Report button RIGHT NEXT TO Settings button)
        root.addView(
            buildTopHeaderBar(),
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
        )

        // 2. Horizontal Pill Tab Navigation Bar (5 Tabs)
        root.addView(
            buildTabStrip(),
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
        )

        // Subtle divider
        root.addView(
            View(this).apply { setBackgroundColor(0xFF1C202E.toInt()) },
            LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 1)
        )

        // 3. Active Tab Container
        tabContentHolder = FrameLayout(this)
        root.addView(
            tabContentHolder,
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                0,
                1f
            )
        )

        setContentView(root)
        renderActiveTab()
    }

    private fun applySystemBarInsets(target: View) {
        target.setOnApplyWindowInsetsListener { v, insets ->
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                val bars = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.ime())
                v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            } else {
                @Suppress("DEPRECATION")
                v.setPadding(
                    insets.systemWindowInsetLeft,
                    insets.systemWindowInsetTop,
                    insets.systemWindowInsetRight,
                    insets.systemWindowInsetBottom
                )
            }
            insets
        }
    }

    private fun buildTopHeaderBar(): View {
        val bar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(16), dp(12), dp(14), dp(10))
        }

        // The application icon as a rounded square, like the desktop apps' brand mark.
        val logo = ImageView(this).apply {
            setImageResource(R.drawable.ic_launcher_kaona_speech)
            scaleType = ImageView.ScaleType.CENTER_CROP
            clipToOutline = true
            outlineProvider = object : android.view.ViewOutlineProvider() {
                override fun getOutline(view: View, outline: android.graphics.Outline) {
                    outline.setRoundRect(0, 0, view.width, view.height, view.width * 0.2237f)
                }
            }
        }
        bar.addView(
            logo,
            LinearLayout.LayoutParams(dp(30), dp(30)).apply { marginEnd = dp(10) }
        )

        val titleCol = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
        }
        val titleRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        val brandTitle = TextView(this).apply {
            text = "Kaolu Voice"
            setTextColor(0xFFF8FAFC.toInt())
            setTextSize(TypedValue.COMPLEX_UNIT_SP, KaonaUi.HEADER)
            paint.isFakeBoldText = true
        }
        titleRow.addView(brandTitle)

        val strictBadge = TextView(this).apply {
            text = KaonaI18n.t(this@MainActivity, "strict_local_badge")
            setTextColor(0xFF34D399.toInt())
            setTextSize(TypedValue.COMPLEX_UNIT_SP, KaonaUi.SMALL)
            paint.isFakeBoldText = true
            setPadding(dp(7), dp(2), dp(7), dp(2))
            visibility = if (KaonaConfigStore.isStrictLocalOnly(this@MainActivity)) View.VISIBLE else View.GONE
            background = GradientDrawable().apply {
                cornerRadius = dp(10).toFloat()
                setColor(0x2634D399)
                setStroke(1, 0x6634D399)
            }
        }
        headerLocalShieldBadge = strictBadge
        titleRow.addView(
            strictBadge,
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { marginStart = dp(8) }
        )

        val subtitle = TextView(this).apply {
            text = KaonaI18n.t(this@MainActivity, "app_subtitle")
            setTextColor(0xFF8E99B0.toInt())
            setTextSize(TypedValue.COMPLEX_UNIT_SP, KaonaUi.SMALL)
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
        }
        titleCol.addView(titleRow)
        titleCol.addView(subtitle)

        bar.addView(
            titleCol,
            LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                marginEnd = dp(8)
            }
        )

        // Two square icon buttons (44 dp touch area): report a bug, settings.
        fun headerIconButton(iconRes: Int, selected: Boolean, description: String, onClick: () -> Unit): View {
            val button = FrameLayout(this).apply {
                background = GradientDrawable().apply {
                    cornerRadius = dp(11).toFloat()
                    setColor(if (selected) 0x2B8FE5D6 else 0x0FFFFFFF)
                    setStroke(1, if (selected) 0x618FE5D6 else 0x1AFFFFFF)
                }
                contentDescription = description
                setOnClickListener { onClick() }
            }
            val icon = ImageView(this).apply { setImageResource(iconRes) }
            button.addView(icon, FrameLayout.LayoutParams(dp(18), dp(18), Gravity.CENTER))
            return button
        }
        bar.addView(
            headerIconButton(R.drawable.ic_bug_subtle, false, KaonaI18n.t(this, "report_bug")) {
                BugReportDialog.show(this@MainActivity)
            },
            LinearLayout.LayoutParams(dp(44), dp(44)).apply { marginEnd = dp(8) }
        )
        bar.addView(
            headerIconButton(R.drawable.ic_settings_subtle, activeTabIndex == 4, KaonaI18n.t(this, "settings_short")) {
                activeTabIndex = 4
                rebuildFullScreen()
            },
            LinearLayout.LayoutParams(dp(44), dp(44))
        )

        return bar
    }

    private fun refreshHeaderBadgesOnly() {
        headerLocalShieldBadge?.visibility =
            if (KaonaConfigStore.isStrictLocalOnly(this)) View.VISIBLE else View.GONE
    }

    private fun buildTabStrip(): View {
        // (label, tab index): Réunions is shown after History but keeps index 5, so the
        // indexes of the other tabs (Settings = 4) do not move.
        val tabKeys = listOf(
            "tab_bubble" to 0,
            "tab_history" to 1,
            "tab_meetings" to KaonaMeetingRecorderService.MEETINGS_TAB_INDEX,
            "tab_dict" to 2,
            "tab_sync" to 3,
            "tab_studio" to 4
        )
        val row = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(dp(14), dp(4), dp(14), dp(10))
        }
        val app = KaonaConfigStore.getAppearance(this)

        var selectedPill: View? = null
        for ((key, idx) in tabKeys) {
            val selected = idx == activeTabIndex
            val pill = TextView(this).apply {
                text = KaonaI18n.t(this@MainActivity, key)
                setTextSize(TypedValue.COMPLEX_UNIT_SP, KaonaUi.SMALL)
                paint.isFakeBoldText = selected
                setTextColor(if (selected) 0xFF0B0C10.toInt() else 0xFF94A3B8.toInt())
                gravity = Gravity.CENTER
                minHeight = dp(KaonaUi.CHIP)
                setPadding(dp(14), dp(6), dp(14), dp(6))
                background = GradientDrawable().apply {
                    cornerRadius = dp(20).toFloat()
                    if (selected) {
                        setColor(app.secondaryColorInt)
                    } else {
                        setColor(0xFF141720.toInt())
                        setStroke(1, 0xFF222838.toInt())
                    }
                }
                setOnClickListener {
                    if (activeTabIndex != idx) {
                        activeTabIndex = idx
                        rebuildFullScreen()
                    }
                }
            }
            if (selected) selectedPill = pill
            row.addView(
                pill,
                LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply { marginEnd = dp(8) }
            )
        }

        return HorizontalScrollView(this).apply {
            isHorizontalScrollBarEnabled = false
            addView(row)
            // The open tab stays in view, with its neighbours on both sides.
            post { selectedPill?.let { scrollTo(it.left - (width - it.width) / 2, 0) } }
        }
    }

    private fun renderActiveTab() {
        // The Réunions tab repaints itself as passages arrive: keep the reader where they were.
        val previousScrollY = (tabContentHolder.getChildAt(0) as? ScrollView)?.scrollY ?: 0
        val previousPage = renderedMeetingsPage
        tabContentHolder.removeAllViews()
        if (activeTabIndex == KaonaMeetingRecorderService.MEETINGS_TAB_INDEX) meetingsTab.attach() else meetingsTab.detach()
        val contentView = when (activeTabIndex) {
            0 -> buildTab1BubbleAndDictate()
            1 -> buildTab2HistoryAndNotes()
            2 -> buildTab3DictionaryAndSnippets()
            3 -> buildTab4ContinuityAndKaonaId()
            KaonaMeetingRecorderService.MEETINGS_TAB_INDEX -> meetingsTab.build()
            else -> buildTab5BubbleStudioAndSettings()
        }
        val scroll = ScrollView(this).apply {
            isFillViewport = true
            addView(contentView)
        }
        tabContentHolder.addView(scroll)
        renderedMeetingsPage =
            if (activeTabIndex == KaonaMeetingRecorderService.MEETINGS_TAB_INDEX) meetingsTab.pageKey else null
        if (renderedMeetingsPage != null && renderedMeetingsPage == previousPage) {
            scroll.post { scroll.scrollTo(0, previousScrollY) }
        }
        updateMeetingBackCallback()
    }

    // Android 13+: the back gesture closes an open meeting before leaving the app
    // (onBackPressed is no longer called on Android 16 for this targetSdk).
    private var meetingBackCallback: Any? = null

    private fun updateMeetingBackCallback() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
        val wanted = renderedMeetingsPage != null && renderedMeetingsPage != "list"
        val current = meetingBackCallback as? android.window.OnBackInvokedCallback
        if (wanted && current == null) {
            val cb = android.window.OnBackInvokedCallback { meetingsTab.onBack() }
            onBackInvokedDispatcher.registerOnBackInvokedCallback(
                android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, cb
            )
            meetingBackCallback = cb
        } else if (!wanted && current != null) {
            onBackInvokedDispatcher.unregisterOnBackInvokedCallback(current)
            meetingBackCallback = null
        }
    }

    // =========================================================================
    // TAB 1 — BULLE & DICTÉE (Onboarding, Floating Bubble Toggle, Sandbox, Routing)
    // =========================================================================

    private fun buildTab1BubbleAndDictate(): View {
        val col = createPageColumn()
        val app = KaonaConfigStore.getAppearance(this)

        // 1. Primary Floating Bubble Launch Card
        val bubbleCard = createCard()
        val bubbleLive = KaonaOverlayBubbleService.isRunning
        bubbleCard.addView(sectionTitle(KaonaI18n.t(this, "bubble_card_title")))
        bubbleCard.addView(sectionCaption(KaonaI18n.t(this, "bubble_card_desc")))

        val statusBadge = TextView(this).apply {
            text = KaonaI18n.t(this@MainActivity, if (bubbleLive) "bubble_running" else "bubble_stopped")
            KaonaUi.leadingDot(this, if (bubbleLive) 0xFF34D399.toInt() else 0xFF64748B.toInt())
            setTextColor(if (bubbleLive) 0xFF34D399.toInt() else 0xFF94A3B8.toInt())
            setTextSize(TypedValue.COMPLEX_UNIT_SP, KaonaUi.SMALL)
            paint.isFakeBoldText = true
            setPadding(0, dp(8), 0, dp(12))
        }
        bubbleCard.addView(statusBadge)
        val bubbleListens = KaonaDictationRule.bubbleListens(
            seesFields = KaonaAccessibilityInjectorService.isEnabled(this),
            onlineAi = KaonaSpeechEngine.mayUseOnlineAi(this)
        )
        if (!bubbleListens) {
            bubbleCard.addView(sectionCaption(KaonaI18n.t(this, "bubble_needs_a11y")).apply { setPadding(0, 0, 0, dp(12)) })
        }

        val toggleBubble: () -> Unit = {
            if (KaonaOverlayBubbleService.isRunning) {
                KaonaOverlayBubbleService.stop(this)
                mainHandler.postDelayed({ renderActiveTab() }, 180L)
            } else {
                startFloatingBubbleWithChecks()
            }
        }
        bubbleCard.addView(
            if (bubbleLive) createSecondaryButton(KaonaI18n.t(this, "bubble_stop"), toggleBubble)
            else createPrimaryActionButton(KaonaI18n.t(this, "bubble_start"), toggleBubble)
        )
        col.addView(bubbleCard, cardLayoutParams())

        // 2. Onboarding / System Permissions Checklist Card
        val permCard = createCard()
        permCard.addView(sectionTitle(KaonaI18n.t(this, "onboarding_title")))

        val micGranted = checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
        val overlayGranted = Settings.canDrawOverlays(this)
        val a11yGranted = KaonaAccessibilityInjectorService.isEnabled(this)
        val imeGranted = isKaonaImeEnabled()

        permCard.addView(
            buildPermissionRow(
                label = KaonaI18n.t(this, "perm_mic"),
                granted = micGranted,
                onAction = { requestAudioAndNotifPermissions(startBubbleOnSuccess = false) }
            )
        )
        permCard.addView(
            buildPermissionRow(
                label = KaonaI18n.t(this, "perm_overlay"),
                granted = overlayGranted,
                onAction = { openOverlayPermissionSettings() }
            )
        )
        permCard.addView(
            buildPermissionRow(
                label = KaonaI18n.t(this, "perm_a11y"),
                granted = a11yGranted,
                onAction = { showAccessibilityDisclosure() }
            )
        )
        permCard.addView(
            buildPermissionRow(
                label = KaonaI18n.t(this, "perm_ime"),
                granted = imeGranted,
                optional = true,
                onAction = {
                    startActivity(Intent(Settings.ACTION_INPUT_METHOD_SETTINGS))
                }
            )
        )
        col.addView(permCard, cardLayoutParams())

        // 3. Live Dictation Sandbox Card
        val sandboxCard = createCard()
        sandboxCard.addView(sectionTitle(KaonaI18n.t(this, "test_dictation_title")))

        val sandboxInput = createStyledEditText(
            hint = KaonaI18n.t(this, "test_dictation_hint"),
            multiLine = true
        )
        sandboxCard.addView(
            sandboxInput,
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(8); bottomMargin = dp(10) }
        )

        val sandboxWave = WaveformBarsView(this).apply {
            setAccentColors(app.primaryColorInt, app.secondaryColorInt)
            resetIdle()
            visibility = View.GONE
        }
        sandboxCard.addView(
            sandboxWave,
            LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(32)).apply {
                bottomMargin = dp(10)
            }
        )

        val sandboxStatus = TextView(this).apply {
            setTextColor(0xFF94A3B8.toInt())
            setTextSize(TypedValue.COMPLEX_UNIT_SP, KaonaUi.SMALL)
            visibility = View.GONE
            setPadding(0, 0, 0, dp(8))
        }
        sandboxCard.addView(sandboxStatus)

        val testBtn = createPrimaryActionButton("") {}
        val forgetBtn = createSecondaryButton(KaonaI18n.t(this, "bug_cancel_btn")) {}
        var offersAgain = false
        // Nothing is under way: a dictation that waits is offered first.
        val showIdle = {
            offersAgain = KaonaSpeechEngine.hasKeptDictation
            testBtn.text = KaonaI18n.t(this, if (offersAgain) "send_again" else "test_dictate_btn")
            forgetBtn.visibility = if (offersAgain) View.VISIBLE else View.GONE
            sandboxWave.setProcessingState(false)
            sandboxWave.visibility = View.GONE
            sandboxStatus.text = KaonaI18n.t(this, "dictation_kept")
            sandboxStatus.visibility = if (offersAgain) View.VISIBLE else View.GONE
        }
        val showTranscribing = {
            sandboxStatus.text = KaonaI18n.t(this, "transcribing")
            sandboxWave.setProcessingState(true)
            testBtn.text = KaonaI18n.t(this, "test_dictate_btn")
        }
        val onOutcome: (KaonaSpeechEngine.TranscriptionOutcome) -> Unit = { outcome ->
            showIdle()
            sandboxStatus.visibility = View.VISIBLE
            if (outcome.ok && outcome.text.isNotBlank()) {
                val cur = sandboxInput.text?.toString().orEmpty()
                val sep = if (cur.isBlank() || cur.endsWith(" ") || cur.endsWith("\n")) "" else " "
                val updated = cur + sep + outcome.text + " "
                sandboxInput.setText(updated)
                sandboxInput.setSelection(updated.length)
                sandboxStatus.text = "${KaonaI18n.t(this, "injected_ok")} · ${routeLabel(outcome.routeUsed)} (${outcome.latencyMs} ms)"
            } else if (outcome.deliveredToPc) {
                sandboxStatus.text = KaonaI18n.t(this, "sent_to_pc")
            } else {
                val reason = outcome.errorMessage.ifBlank { KaonaI18n.t(this, "no_speech") }
                sandboxStatus.text = if (outcome.kept) "$reason ${KaonaI18n.t(this, "dictation_kept")}" else reason
            }
        }
        forgetBtn.setOnClickListener {
            KaonaSpeechEngine.forgetKeptDictation()
            showIdle()
        }
        testBtn.setOnClickListener {
            if (!micGranted) {
                requestAudioAndNotifPermissions(startBubbleOnSuccess = false)
                return@setOnClickListener
            }
            if (!KaonaSpeechEngine.isRecording && offersAgain) {
                if (KaonaSpeechEngine.hasKeptDictation) {
                    forgetBtn.visibility = View.GONE
                    sandboxWave.visibility = View.VISIBLE
                    showTranscribing()
                    KaonaSpeechEngine.sendAgain(this, onOutcome)
                } else {
                    showIdle()
                }
            } else if (!KaonaSpeechEngine.isRecording) {
                sandboxWave.visibility = View.VISIBLE
                sandboxStatus.visibility = View.VISIBLE
                sandboxStatus.text = KaonaI18n.t(this, "listening")
                testBtn.text = KaonaI18n.t(this, "test_stop_btn")
                KaonaSpeechEngine.startRecording(
                    context = this,
                    targetApp = "Kaolu Voice",
                    onLevels = { bars -> sandboxWave.updateLevels(bars) },
                    onError = { err ->
                        showIdle()
                        sandboxStatus.text = err
                        sandboxStatus.visibility = View.VISIBLE
                    }
                )
            } else {
                showTranscribing()
                KaonaSpeechEngine.stopAndTranscribe(
                    context = this,
                    targetApp = "Kaolu Voice",
                    saveToHistory = true,
                    onComplete = onOutcome
                )
            }
        }
        showIdle()
        val testRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        testRow.addView(testBtn, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
        testRow.addView(forgetBtn, LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
            marginStart = dp(8)
        })
        sandboxCard.addView(testRow)
        col.addView(sandboxCard, cardLayoutParams())

        // 4. Quick Routing Engine Selector Card
        val routeCard = createCard()
        routeCard.addView(sectionTitle(KaonaI18n.t(this, "routing_title")))

        val currentRoute = KaonaConfigStore.getRoutingMode(this)
        val routes = listOf(
            "auto_hybrid" to KaonaI18n.t(this, "route_auto_hybrid"),
            "standalone_cloud" to KaonaI18n.t(this, "route_standalone_cloud"),
            "strict_local" to KaonaI18n.t(this, "route_strict_local")
        )
        for ((modeId, modeLabel) in routes) {
            val active = currentRoute == modeId
            val rowBtn = KaonaUi.choiceRow(this, modeLabel, active, app.secondaryColorInt) {
                KaonaConfigStore.setRoutingMode(this, modeId)
                renderActiveTab()
            }
            routeCard.addView(
                rowBtn,
                LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply { topMargin = dp(8) }
            )
        }
        col.addView(routeCard, cardLayoutParams())

        return col
    }

    /** The name of what wrote the text, as the person knows it. */
    private fun routeLabel(route: String): String = when {
        route.startsWith("pc:") -> KaonaI18n.t(this, "continuity_title")
        route.startsWith("android") -> KaonaI18n.t(this, "route_phone")
        route.contains("gemini") -> "Gemini"
        route.contains("groq") -> "Groq"
        route.contains("openai") -> "OpenAI"
        else -> KaonaBrand.accountName(this)
    }

    private fun buildPermissionRow(
        label: String,
        granted: Boolean,
        optional: Boolean = false,
        onAction: () -> Unit
    ): View {
        val row = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(0, dp(4), 0, dp(4))
        }
        val mark = FrameLayout(this).apply {
            background = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                setColor(
                    when {
                        granted -> 0xFF34D399.toInt()
                        optional -> 0xFF334155.toInt()
                        else -> 0xFFF59E0B.toInt()
                    }
                )
            }
        }
        if (granted) {
            mark.addView(ImageView(this).apply {
                setImageResource(R.drawable.ic_check_subtle)
                setColorFilter(KaonaUi.ON_ACCENT)
            }, FrameLayout.LayoutParams(dp(14), dp(14), Gravity.CENTER))
        }
        row.addView(mark, LinearLayout.LayoutParams(dp(22), dp(22)).apply { marginEnd = dp(10) })

        val tv = TextView(this).apply {
            text = label
            setTextColor(0xFFE2E8F0.toInt())
            setTextSize(TypedValue.COMPLEX_UNIT_SP, KaonaUi.BODY)
        }
        row.addView(tv, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
            marginEnd = dp(8)
        })

        val actionPill = TextView(this).apply {
            text = if (granted) {
                KaonaI18n.t(this@MainActivity, "perm_granted")
            } else {
                KaonaI18n.t(this@MainActivity, "perm_grant")
            }
            setTextSize(TypedValue.COMPLEX_UNIT_SP, KaonaUi.SMALL)
            paint.isFakeBoldText = true
            gravity = Gravity.CENTER
            minHeight = dp(KaonaUi.CHIP)
            minWidth = dp(84)
            setPadding(dp(12), dp(6), dp(12), dp(6))
            setTextColor(if (granted) 0xFF34D399.toInt() else 0xFF0B0C10.toInt())
            background = GradientDrawable().apply {
                cornerRadius = dp(12).toFloat()
                if (granted) {
                    setColor(0x1F34D399)
                    setStroke(1, 0x5534D399)
                } else {
                    setColor(KaonaConfigStore.getAppearance(this@MainActivity).secondaryColorInt)
                }
            }
            setOnClickListener { onAction() }
        }
        row.addView(actionPill)
        return row
    }

    private fun startFloatingBubbleWithChecks() {
        if (!Settings.canDrawOverlays(this)) {
            openOverlayPermissionSettings()
            return
        }
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            requestAudioAndNotifPermissions(startBubbleOnSuccess = true)
            return
        }
        KaonaOverlayBubbleService.start(this)
        mainHandler.postDelayed({ renderActiveTab() }, 220L)
    }

    /**
     * Google Play (Accessibility API) : information visible et consentement
     * explicite avant d'envoyer l'utilisateur dans les réglages d'accessibilité.
     */
    private fun showAccessibilityDisclosure() {
        AlertDialog.Builder(this)
            .setTitle(KaonaI18n.t(this, "a11y_disclosure_title"))
            .setMessage(KaonaI18n.t(this, "a11y_disclosure_body"))
            .setPositiveButton(KaonaI18n.t(this, "a11y_disclosure_agree")) { _, _ ->
                startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
            }
            .setNegativeButton(KaonaI18n.t(this, "a11y_disclosure_cancel"), null)
            .setCancelable(true)
            .show()
    }

    private fun openOverlayPermissionSettings() {
        try {
            val i = Intent(
                Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                Uri.parse("package:$packageName")
            )
            startActivity(i)
        } catch (_: Exception) {
            startActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION))
        }
    }

    private fun requestAudioAndNotifPermissions(startBubbleOnSuccess: Boolean) {
        pendingBubbleStartAfterMicPerm = startBubbleOnSuccess
        val perms = mutableListOf(Manifest.permission.RECORD_AUDIO)
        if (Build.VERSION.SDK_INT >= 33) {
            perms.add(Manifest.permission.POST_NOTIFICATIONS)
        }
        requestPermissions(perms.toTypedArray(), REQ_PERMISSIONS)
    }

    override fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<out String>,
        grantResults: IntArray
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == REQ_PERMISSIONS) {
            val micOk = checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
            if (micOk && pendingBubbleStartAfterMicPerm && Settings.canDrawOverlays(this)) {
                pendingBubbleStartAfterMicPerm = false
                KaonaOverlayBubbleService.start(this)
            }
            renderActiveTab()
        }
    }

    private fun isKaonaImeEnabled(): Boolean {
        return try {
            val expected = ComponentName(this, KaonaSpeechIMEService::class.java)
            val raw = Settings.Secure.getString(contentResolver, Settings.Secure.ENABLED_INPUT_METHODS).orEmpty()
            raw.split(':').any { entry ->
                val cn = ComponentName.unflattenFromString(entry.substringBefore(';'))
                cn == expected
            }
        } catch (_: Exception) {
            false
        }
    }

    // =========================================================================
    // TAB 2 — HISTORIQUE & NOTES VOCALES
    // =========================================================================

    private fun buildTab2HistoryAndNotes(): View {
        val col = createPageColumn()
        val stamp = { ms: Long -> KaonaI18n.date(this, "dMMMHm", ms) }

        // 1. Voice Notes Vault Card
        val notesCard = createCard()
        notesCard.addView(sectionTitle(KaonaI18n.t(this, "notes_title")))

        val noteInput = createStyledEditText(KaonaI18n.t(this, "notes_hint"), multiLine = true)
        notesCard.addView(
            noteInput,
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(8); bottomMargin = dp(10) }
        )

        val noteBtnRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        val noteIdleLabel = { KaonaI18n.t(this, if (KaonaSpeechEngine.hasKeptDictation) "send_again" else "notes_record_btn") }
        val voiceNoteBtn = createPrimaryActionButton(noteIdleLabel()) {}
        val onNoteOutcome: (KaonaSpeechEngine.TranscriptionOutcome) -> Unit = { outcome ->
            if (outcome.ok && outcome.text.isNotBlank()) {
                KaonaConfigStore.addNote(this, outcome.text, "voice")
                KaonaIdClient.syncAll(this)
            } else if (!outcome.ok && outcome.errorMessage.isNotBlank()) {
                val reason = if (outcome.kept) "${outcome.errorMessage} ${KaonaI18n.t(this, "dictation_kept")}" else outcome.errorMessage
                Toast.makeText(this, reason, Toast.LENGTH_LONG).show()
            }
            renderActiveTab()
        }
        voiceNoteBtn.setOnClickListener {
            if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                requestAudioAndNotifPermissions(false)
                return@setOnClickListener
            }
            if (!KaonaSpeechEngine.isRecording && KaonaSpeechEngine.hasKeptDictation) {
                voiceNoteBtn.text = KaonaI18n.t(this, "transcribing")
                KaonaSpeechEngine.sendAgain(this, onNoteOutcome)
            } else if (!KaonaSpeechEngine.isRecording) {
                voiceNoteBtn.text = KaonaI18n.t(this, "test_stop_btn")
                KaonaSpeechEngine.startRecording(
                    context = this,
                    targetApp = "Voice Notes",
                    onLevels = {},
                    onError = { err ->
                        Toast.makeText(this, err, Toast.LENGTH_LONG).show()
                        voiceNoteBtn.text = noteIdleLabel()
                    }
                )
            } else {
                voiceNoteBtn.text = KaonaI18n.t(this, "transcribing")
                KaonaSpeechEngine.stopAndTranscribe(
                    context = this,
                    targetApp = "Voice Notes",
                    saveToHistory = false,
                    onComplete = onNoteOutcome
                )
            }
        }
        val saveManualNoteBtn = createSecondaryButton(KaonaI18n.t(this, "notes_add_manual")) {
            val txt = noteInput.text?.toString()?.trim().orEmpty()
            if (txt.isNotEmpty()) {
                KaonaConfigStore.addNote(this, txt, "manual")
                KaonaIdClient.syncAll(this)
                renderActiveTab()
            }
        }

        noteBtnRow.addView(voiceNoteBtn, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
            marginEnd = dp(8)
        })
        noteBtnRow.addView(saveManualNoteBtn)
        if (KaonaSpeechEngine.hasKeptDictation) {
            noteBtnRow.addView(createSecondaryButton(KaonaI18n.t(this, "bug_cancel_btn")) {
                KaonaSpeechEngine.forgetKeptDictation()
                renderActiveTab()
            })
        }
        notesCard.addView(noteBtnRow)

        val notes = KaonaConfigStore.getNotes(this)
        if (notes.isEmpty()) {
            notesCard.addView(emptyHintLabel(KaonaI18n.t(this, "notes_empty")))
        } else {
            for (n in notes.take(30)) {
                notesCard.addView(
                    buildCopyShareDeleteItem(
                        primaryText = n.text,
                        metaText = stamp(n.createdAt) + if (n.source == "voice") " · ${KaonaI18n.t(this, "note_dictated")}" else "",
                        onDelete = {
                            AlertDialog.Builder(this)
                                .setTitle(KaonaI18n.t(this, "note_delete_title"))
                                .setMessage(n.text.take(160))
                                .setNegativeButton(KaonaI18n.t(this, "common_cancel"), null)
                                .setPositiveButton(KaonaI18n.t(this, "common_delete")) { _, _ ->
                                    KaonaConfigStore.removeNote(this, n.id)
                                    renderActiveTab()
                                }
                                .show()
                        }
                    )
                )
            }
        }
        col.addView(notesCard, cardLayoutParams())

        // 2. Recent Dictations History Card
        val histCard = createCard()
        val histHeader = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        histHeader.addView(
            sectionTitle(KaonaI18n.t(this, "history_title")),
            LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        )
        val history = KaonaConfigStore.getHistory(this)
        if (history.isNotEmpty()) {
            val clearBtn = createTextButton(KaonaI18n.t(this, "history_clear")) {
                AlertDialog.Builder(this@MainActivity)
                    .setTitle(KaonaI18n.t(this@MainActivity, "history_clear_title"))
                    .setMessage(String.format(KaonaI18n.t(this@MainActivity, "history_clear_body"), history.size))
                    .setNegativeButton(KaonaI18n.t(this@MainActivity, "bug_cancel_btn"), null)
                    .setPositiveButton(KaonaI18n.t(this@MainActivity, "history_clear")) { _, _ ->
                        KaonaConfigStore.clearHistory(this@MainActivity)
                        renderActiveTab()
                    }
                    .show()
            }
            histHeader.addView(clearBtn)
        }
        histCard.addView(histHeader)

        if (history.isEmpty()) {
            histCard.addView(emptyHintLabel(KaonaI18n.t(this, "history_empty")))
        } else {
            for (h in history.take(40)) {
                histCard.addView(
                    buildCopyShareDeleteItem(
                        primaryText = h.text,
                        metaText = "${h.targetApp} · ${routeLabel(h.routeUsed)} · ${stamp(h.createdAt)}",
                        onDelete = null
                    )
                )
            }
        }
        col.addView(histCard, cardLayoutParams())

        return col
    }

    private fun buildCopyShareDeleteItem(
        primaryText: String,
        metaText: String,
        onDelete: (() -> Unit)?
    ): View {
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(12), dp(10), dp(4), dp(0))
            background = GradientDrawable().apply {
                cornerRadius = dp(14).toFloat()
                setColor(0xFF0E1018.toInt())
                setStroke(1, 0xFF212738.toInt())
            }
            setOnClickListener {
                copyTextWithToast(primaryText)
            }
        }
        val body = TextView(this).apply {
            text = primaryText
            setTextColor(0xFFF1F5F9.toInt())
            setTextSize(TypedValue.COMPLEX_UNIT_SP, KaonaUi.BODY)
        }
        box.addView(body)

        val bottom = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        val meta = TextView(this).apply {
            text = metaText
            setTextColor(KaonaUi.SOFT)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, KaonaUi.SMALL)
        }
        bottom.addView(meta, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))

        bottom.addView(
            KaonaUi.iconButton(this, R.drawable.ic_copy_subtle, KaonaUi.SOFT, KaonaI18n.t(this, "meeting_copy")) {
                copyTextWithToast(primaryText)
            },
            LinearLayout.LayoutParams(dp(KaonaUi.CONTROL), dp(KaonaUi.CONTROL))
        )
        bottom.addView(
            KaonaUi.iconButton(this, R.drawable.ic_share_subtle, KaonaUi.SOFT, KaonaI18n.t(this, "common_share")) {
                val sendIntent = Intent(Intent.ACTION_SEND).apply {
                    type = "text/plain"
                    putExtra(Intent.EXTRA_TEXT, primaryText)
                }
                startActivity(Intent.createChooser(sendIntent, "Kaolu Voice"))
            },
            LinearLayout.LayoutParams(dp(KaonaUi.CONTROL), dp(KaonaUi.CONTROL))
        )
        if (onDelete != null) {
            bottom.addView(
                KaonaUi.iconButton(this, R.drawable.ic_delete_subtle, KaonaUi.DANGER, KaonaI18n.t(this, "common_delete")) {
                    onDelete()
                },
                LinearLayout.LayoutParams(dp(KaonaUi.CONTROL), dp(KaonaUi.CONTROL))
            )
        }
        box.addView(bottom)

        return FrameLayout(this).apply {
            addView(box)
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(8) }
        }
    }

    // =========================================================================
    // TAB 3 — DICTIONNAIRE PERSONNEL & SNIPPETS VOCAUX
    // =========================================================================

    private fun buildTab3DictionaryAndSnippets(): View {
        val col = createPageColumn()

        // 1. Custom Dictionary Card
        val dictCard = createCard()
        dictCard.addView(sectionTitle(KaonaI18n.t(this, "dict_title")))
        dictCard.addView(
            sectionCaption(
                KaonaI18n.t(this, "dict_known").replace("%s", "Uppwind Studio, Kaolu Voice, Claude Code, Antigravity")
            )
        )

        val origInput = createStyledEditText(KaonaI18n.t(this, "dict_orig_hint"))
        val corrInput = createStyledEditText(KaonaI18n.t(this, "dict_corr_hint"))
        dictCard.addView(origInput, fieldLayoutParams())
        dictCard.addView(corrInput, fieldLayoutParams())
        dictCard.addView(
            createPrimaryActionButton(KaonaI18n.t(this, "dict_add_btn")) {
                val o = origInput.text?.toString()?.trim().orEmpty()
                val c = corrInput.text?.toString()?.trim().orEmpty()
                if (o.isNotEmpty() && c.isNotEmpty()) {
                    KaonaSpeechEngine.acceptAutoLearnCandidate(this, o, c)
                    renderActiveTab()
                }
            },
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(8) }
        )

        for ((orig, corr) in KaonaConfigStore.getDictionary(this)) {
            val row = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                setPadding(dp(12), 0, 0, 0)
                background = GradientDrawable().apply {
                    cornerRadius = dp(12).toFloat()
                    setColor(0xFF0E1018.toInt())
                    setStroke(1, 0xFF212738.toInt())
                }
            }
            val label = TextView(this).apply {
                text = "$orig  →  $corr"
                setTextColor(0xFFE2E8F0.toInt())
                setTextSize(TypedValue.COMPLEX_UNIT_SP, KaonaUi.BODY)
            }
            val del = KaonaUi.iconButton(
                this, R.drawable.ic_delete_subtle, KaonaUi.DANGER, KaonaI18n.t(this, "common_delete")
            ) {
                KaonaConfigStore.removeDictionaryEntry(this, orig)
                renderActiveTab()
            }
            row.addView(label, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
            row.addView(del, LinearLayout.LayoutParams(dp(KaonaUi.CONTROL), dp(KaonaUi.CONTROL)))
            dictCard.addView(row, fieldLayoutParams())
        }
        col.addView(dictCard, cardLayoutParams())

        // 2. Voice Snippets Card
        val snipCard = createCard()
        snipCard.addView(sectionTitle(KaonaI18n.t(this, "snippets_title")))

        val trigInput = createStyledEditText(KaonaI18n.t(this, "snip_trigger_hint"))
        val expInput = createStyledEditText(KaonaI18n.t(this, "snip_expand_hint"), multiLine = true)
        snipCard.addView(trigInput, fieldLayoutParams())
        snipCard.addView(expInput, fieldLayoutParams())
        snipCard.addView(
            createPrimaryActionButton(KaonaI18n.t(this, "snip_add_btn")) {
                val t = trigInput.text?.toString()?.trim().orEmpty()
                val e = expInput.text?.toString()?.trim().orEmpty()
                if (t.isNotEmpty() && e.isNotEmpty()) {
                    KaonaConfigStore.addOrUpdateSnippet(this, t, e)
                    KaonaIdClient.syncAll(this)
                    renderActiveTab()
                }
            },
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(8) }
        )

        for (snip in KaonaConfigStore.getSnippets(this)) {
            val row = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                setPadding(dp(12), 0, 0, 0)
                background = GradientDrawable().apply {
                    cornerRadius = dp(12).toFloat()
                    setColor(0xFF0E1018.toInt())
                    setStroke(1, 0xFF212738.toInt())
                }
            }
            val txt = TextView(this).apply {
                text = "${snip.trigger}  →  ${snip.expansion}"
                setTextColor(0xFFE2E8F0.toInt())
                setTextSize(TypedValue.COMPLEX_UNIT_SP, KaonaUi.BODY)
            }
            val del = KaonaUi.iconButton(
                this, R.drawable.ic_delete_subtle, KaonaUi.DANGER, KaonaI18n.t(this, "common_delete")
            ) {
                KaonaConfigStore.removeSnippet(this, snip.id)
                renderActiveTab()
            }
            row.addView(txt, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
            row.addView(del, LinearLayout.LayoutParams(dp(KaonaUi.CONTROL), dp(KaonaUi.CONTROL)))
            snipCard.addView(row, fieldLayoutParams())
        }
        col.addView(snipCard, cardLayoutParams())

        return col
    }

    // =========================================================================
    // TAB 4 — CONTINUITYMIC PAIRING & KAONA ID CLOUD SYNC
    // =========================================================================

    private fun buildTab4ContinuityAndKaonaId(): View {
        val col = createPageColumn()
        val app = KaonaConfigStore.getAppearance(this)

        // 1. Kaolu Account Cloud Sync Card
        val idCard = createCard()
        idCard.addView(sectionTitle(KaonaI18n.t(this, "kaona_id_title")))
        idCard.addView(sectionCaption(KaonaI18n.t(this, "kaona_id_desc")))

        val signedToken = KaonaConfigStore.getKaonaIdToken(this)
        val savedEmail = KaonaConfigStore.getKaonaIdEmail(this)
        val syncStatusLabel = TextView(this).apply {
            setTextColor(0xFF5EEAD4.toInt())
            setTextSize(TypedValue.COMPLEX_UNIT_SP, KaonaUi.SMALL)
            setPadding(0, dp(8), 0, dp(4))
            visibility = View.GONE
        }

        val showAccountStatus = { message: String, good: Boolean ->
            syncStatusLabel.visibility = if (message.isEmpty()) View.GONE else View.VISIBLE
            syncStatusLabel.setTextColor(if (good) 0xFF5EEAD4.toInt() else KaonaUi.DANGER)
            syncStatusLabel.text = message
        }

        if (signedToken.isNotBlank()) {
            val lastMs = KaonaConfigStore.getLastSyncMs(this)
            val synced = if (lastMs > 0L) {
                savedEmail + "\n" + KaonaI18n.t(this, "sync_done_at").replace("%s", KaonaI18n.date(this, "dMMMHm", lastMs))
            } else {
                savedEmail
            }
            showAccountStatus(synced, true)
            idCard.addView(syncStatusLabel)

            idCard.addView(
                buildSwitchRow(
                    KaonaI18n.t(this, "opt_meetings_notes"),
                    KaonaConfigStore.getAccountChoice(this).meetingsNotes == true
                ) { on ->
                    KaonaConfigStore.answerMeetingsNotes(this, on)
                    if (on) KaonaIdClient.syncAll(this)
                }
            )
            idCard.addView(
                buildSwitchRow(
                    KaonaI18n.t(this, "opt_history"),
                    KaonaConfigStore.getAccountChoice(this).history
                ) { on ->
                    KaonaConfigStore.setHistorySync(this, on)
                    if (on) KaonaIdClient.syncAll(this)
                }
            )
            idCard.addView(sectionCaption(KaonaI18n.t(this, "opt_history_note")))
            idCard.addView(sectionCaption(KaonaI18n.t(this, "opt_off_note")))

            idCard.addView(
                createPrimaryActionButton(KaonaI18n.t(this, "sync_now_btn")) {
                    showAccountStatus(KaonaI18n.t(this, "meeting_sync_running"), true)
                    KaonaIdClient.syncAll(this) { res ->
                        Toast.makeText(this, res.message, Toast.LENGTH_SHORT).show()
                        renderActiveTab()
                    }
                },
                fieldLayoutParams()
            )
            idCard.addView(
                createSecondaryButton(KaonaI18n.t(this, "sign_out_btn")) {
                    showAccountStatus("…", true)
                    KaonaIdClient.signOut(this) { renderActiveTab() }
                },
                fieldLayoutParams()
            )
        } else {
            val emailInput = createStyledEditText(KaonaI18n.t(this, "email_hint")).apply {
                inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS
                if (savedEmail.isNotBlank()) setText(savedEmail)
            }
            val codeInput = createStyledEditText(KaonaI18n.t(this, "code_hint")).apply {
                inputType = InputType.TYPE_CLASS_NUMBER
            }
            idCard.addView(emailInput, fieldLayoutParams())
            idCard.addView(
                createSecondaryButton(KaonaI18n.t(this, "send_code_btn")) {
                    val em = emailInput.text?.toString()?.trim().orEmpty()
                    showAccountStatus("…", true)
                    KaonaIdClient.requestMagicLink(this, em) { res ->
                        showAccountStatus(if (res.ok) KaonaI18n.t(this, "code_sent").replace("%s", em) else res.message, res.ok)
                    }
                },
                fieldLayoutParams()
            )
            idCard.addView(codeInput, fieldLayoutParams())
            idCard.addView(
                createPrimaryActionButton(KaonaI18n.t(this, "verify_code_btn")) {
                    val em = emailInput.text?.toString()?.trim().orEmpty()
                    val cd = codeInput.text?.toString()?.trim().orEmpty()
                    showAccountStatus("…", true)
                    KaonaIdClient.verifyMagicCode(this, em, cd) { res ->
                        // What was typed stays on screen when the code is refused.
                        if (res.ok) {
                            Toast.makeText(this, res.message, Toast.LENGTH_SHORT).show()
                            renderActiveTab()
                            askWhatIsNotAnswered()
                        } else {
                            showAccountStatus(res.message, false)
                        }
                    }
                },
                fieldLayoutParams()
            )
            idCard.addView(syncStatusLabel)
            if (KaonaConfigStore.hasKaonaIdSessionEnded(this)) {
                showAccountStatus(KaonaI18n.t(this, "account_session_ended"), false)
            }
        }
        col.addView(idCard, cardLayoutParams())

        // 2. PC ContinuityMic Gateway Pairing Card
        val pcCard = createCard()
        val cont = KaonaConfigStore.getContinuityConfig(this)
        pcCard.addView(
            sectionTitle(
                if (cont.pcName.isNotBlank()) {
                    "${KaonaI18n.t(this, "continuity_title")} · ${cont.pcName}"
                } else {
                    KaonaI18n.t(this, "continuity_title")
                }
            )
        )

        val pairUriInput = createStyledEditText(KaonaI18n.t(this, "pair_uri_hint"))
        pcCard.addView(pairUriInput, fieldLayoutParams())
        pcCard.addView(
            createSecondaryButton(KaonaI18n.t(this, "pair_apply_btn")) {
                val raw = pairUriInput.text?.toString().orEmpty()
                when (val link = KaonaConfigStore.parsePairingUri(raw)) {
                    // Lien v3 : même confirmation et inscription que par le QR Code.
                    is KaonaConfigStore.PairingLink.V3 -> showV3PairingDialog(link)
                    is KaonaConfigStore.PairingLink.V2 -> {
                        val parsed = KaonaConfigStore.applyPairing(this, link.pairing)
                        if (parsed == null) {
                            // Appairage v3 en place, l'ancien format est refusé.
                            showLegacyPairingBlocked()
                        } else {
                            Toast.makeText(this, KaonaI18n.t(this, "pair_done"), Toast.LENGTH_SHORT).show()
                            renderActiveTab()
                        }
                    }
                    null -> Toast.makeText(this, KaonaI18n.t(this, "pair_invalid_or_untrusted"), Toast.LENGTH_LONG).show()
                }
            },
            fieldLayoutParams()
        )

        val pingResultView = TextView(this).apply {
            setTextColor(0xFF5EEAD4.toInt())
            setTextSize(TypedValue.COMPLEX_UNIT_SP, KaonaUi.SMALL)
            setPadding(0, dp(6), 0, dp(4))
            visibility = View.GONE
        }
        val showPing = { message: String, color: Int ->
            pingResultView.visibility = View.VISIBLE
            pingResultView.setTextColor(color)
            pingResultView.text = message
        }
        val v3Fingerprint = if (cont.secure) KaonaConfigStore.storedGatewayV3Fingerprint(this) else null
        if (v3Fingerprint != null) {
            // Appairage v3 : adresses et secret viennent de l'inscription ; pas de champs modifiables
            // (une saisie manuelle mélangerait l'ancien format et le nouveau).
            pcCard.addView(TextView(this).apply {
                text = KaonaI18n.t(this@MainActivity, "pair_v3_status")
                    .replace("{pc}", cont.pcName.ifBlank { cont.host })
                    .replace("{endpoint}", "${cont.host}:${cont.port}")
                    .replace("{fp}", KaonaGatewayTls.shortFingerprint(v3Fingerprint))
                setTextColor(0xFF5EEAD4.toInt())
                setTextSize(TypedValue.COMPLEX_UNIT_SP, KaonaUi.SMALL)
                setPadding(0, dp(8), 0, dp(4))
            })
            pcCard.addView(
                createPrimaryActionButton(KaonaI18n.t(this, "ping_btn")) {
                    showPing(KaonaI18n.t(this, "ping_progress"), KaonaUi.SOFT)
                    KaonaSpeechEngine.pingPcGateway(this) { ok, msg ->
                        showPing(msg, if (ok) 0xFF34D399.toInt() else KaonaUi.DANGER)
                    }
                },
                fieldLayoutParams()
            )
            pcCard.addView(
                createSecondaryButton(KaonaI18n.t(this, "pair_v3_unpair")) {
                    KaonaConfigStore.clearGatewayV3(this)
                    renderActiveTab()
                },
                fieldLayoutParams()
            )
        } else {
            val hostInput = createStyledEditText("").apply {
                setText(cont.host)
            }
            val portInput = createStyledEditText("").apply {
                inputType = InputType.TYPE_CLASS_NUMBER
                setText(cont.port.toString())
            }
            val tokenInput = createStyledEditText("").apply {
                setText(cont.token)
            }
            addLabelledField(pcCard, KaonaI18n.t(this, "pc_host_hint"), hostInput)
            addLabelledField(pcCard, KaonaI18n.t(this, "pc_port_hint"), portInput)
            addLabelledField(pcCard, KaonaI18n.t(this, "pc_token_hint"), tokenInput)

            pcCard.addView(
                createPrimaryActionButton(KaonaI18n.t(this, "save_ping_btn")) {
                    val updated = cont.copy(
                        host = hostInput.text?.toString()?.trim().orEmpty(),
                        port = portInput.text?.toString()?.toIntOrNull() ?: 18766,
                        token = tokenInput.text?.toString()?.trim().orEmpty()
                    )
                    KaonaConfigStore.saveContinuityConfig(this, updated)
                    showPing(KaonaI18n.t(this, "ping_progress"), KaonaUi.SOFT)
                    KaonaSpeechEngine.pingPcGateway(this) { ok, msg ->
                        showPing(msg, if (ok) 0xFF34D399.toInt() else KaonaUi.DANGER)
                    }
                },
                fieldLayoutParams()
            )
        }
        pcCard.addView(pingResultView)

        // Continuity Action Mode selector
        val actionTitle = TextView(this).apply {
            text = KaonaI18n.t(this@MainActivity, "continuity_action_label")
            setTextColor(0xFFCBD5E1.toInt())
            setTextSize(TypedValue.COMPLEX_UNIT_SP, KaonaUi.SMALL)
            paint.isFakeBoldText = true
            setPadding(0, dp(12), 0, dp(4))
        }
        pcCard.addView(actionTitle)

        val actions = listOf(
            "android_cursor" to KaonaI18n.t(this, "action_android_cursor"),
            "inject_pc" to KaonaI18n.t(this, "action_inject_pc"),
            "save_note" to KaonaI18n.t(this, "action_save_note")
        )
        for ((actId, actLabel) in actions) {
            val selected = cont.continuityAction == actId
            val btn = KaonaUi.choiceRow(this, actLabel, selected, app.secondaryColorInt) {
                KaonaConfigStore.setContinuityAction(this, actId)
                renderActiveTab()
            }
            pcCard.addView(btn, fieldLayoutParams())
        }

        col.addView(pcCard, cardLayoutParams())

        return col
    }

    // =========================================================================
    // TAB 5 — STUDIO BULLE & PARAMÈTRES (Appearance, 15 Languages, Keys, Shield, Backup)
    // =========================================================================

    private fun buildTab5BubbleStudioAndSettings(): View {
        val col = createPageColumn()
        var currentApp = KaonaConfigStore.getAppearance(this)

        // 1. Bubble Appearance Studio Card
        val studioCard = createCard()
        studioCard.addView(sectionTitle(KaonaI18n.t(this, "studio_title")))

        // Live Preview Pill
        val previewFrame = FrameLayout(this).apply {
            setPadding(dp(16), dp(16), dp(16), dp(16))
            background = GradientDrawable().apply {
                cornerRadius = dp(18).toFloat()
                setColor(0xFF08090D.toInt())
                setStroke(1, 0xFF1F2536.toInt())
            }
        }
        val previewPill = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(14), dp(10), dp(14), dp(10))
        }
        val previewOrb = KaonaOverlayBubbleService.SoftKaonaOrbView(this)
        val previewTargetBadge = TextView(this).apply {
            text = "Messages"
            setTextSize(TypedValue.COMPLEX_UNIT_SP, KaonaUi.SMALL)
            setPadding(dp(8), dp(2), dp(8), dp(2))
        }
        val previewWave = WaveformBarsView(this).apply {
            resetIdle()
        }
        previewPill.addView(previewOrb, LinearLayout.LayoutParams(dp(28), dp(28)).apply { marginEnd = dp(8) })
        previewPill.addView(previewTargetBadge, LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        ).apply { marginEnd = dp(10) })
        previewPill.addView(previewWave, LinearLayout.LayoutParams(0, dp(24), 1f))
        previewFrame.addView(previewPill)
        studioCard.addView(previewFrame, fieldLayoutParams())

        fun refreshLivePreview() {
            previewPill.background = KaonaConfigStore.buildBubbleBackground(currentApp, dp(24).toFloat(), true)
            previewOrb.setColors(currentApp.primaryColorInt, currentApp.secondaryColorInt, currentApp.glowEnabled)
            previewWave.setAccentColors(currentApp.primaryColorInt, currentApp.secondaryColorInt)
            previewTargetBadge.visibility = if (currentApp.showTargetApp) View.VISIBLE else View.GONE
            previewTargetBadge.setTextColor(currentApp.textColorPrimary)
            previewTargetBadge.background = GradientDrawable().apply {
                cornerRadius = dp(9).toFloat()
                setColor(KaonaConfigStore.withAlpha(currentApp.primaryColorInt, 0.24f))
            }
        }
        refreshLivePreview()

        // 5 Surface Modes
        studioCard.addView(subLabel(KaonaI18n.t(this, "surface_mode_label")))
        val surfaceRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        for (modeKey in KaonaConfigStore.SURFACE_MODES) {
            val active = currentApp.surfaceMode == modeKey
            val pill = TextView(this).apply {
                text = KaonaI18n.t(this@MainActivity, "surface_$modeKey")
                setTextSize(TypedValue.COMPLEX_UNIT_SP, KaonaUi.SMALL)
                paint.isFakeBoldText = active
                setTextColor(if (active) 0xFF0B0C10.toInt() else 0xFFCBD5E1.toInt())
                gravity = Gravity.CENTER
                minHeight = dp(KaonaUi.CHIP)
                setPadding(dp(14), dp(6), dp(14), dp(6))
                background = GradientDrawable().apply {
                    cornerRadius = dp(20).toFloat()
                    setColor(if (active) currentApp.secondaryColorInt else 0xFF1A1F2E.toInt())
                }
                setOnClickListener {
                    currentApp = currentApp.copy(surfaceMode = modeKey)
                    KaonaConfigStore.saveAppearance(this@MainActivity, currentApp)
                    renderActiveTab()
                }
            }
            surfaceRow.addView(pill, LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { marginEnd = dp(8) })
        }
        studioCard.addView(
            HorizontalScrollView(this).apply {
                isHorizontalScrollBarEnabled = false
                addView(surfaceRow)
            },
            fieldLayoutParams()
        )

        // Opacity SeekBar (20% - 100%)
        val opPctInitial = (currentApp.opacity * 100).toInt()
        val opLabel = subLabel("${KaonaI18n.t(this, "opacity_label")} · $opPctInitial %")
        studioCard.addView(opLabel)
        val opacitySeek = SeekBar(this).apply {
            max = 80 // maps 0..80 -> 20%..100%
            progress = (opPctInitial - 20).coerceIn(0, 80)
            setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                override fun onProgressChanged(sb: SeekBar?, progress: Int, fromUser: Boolean) {
                    val pct = (progress + 20).coerceIn(20, 100)
                    opLabel.text = "${KaonaI18n.t(this@MainActivity, "opacity_label")} · $pct %"
                    currentApp = currentApp.copy(opacity = pct / 100f)
                    KaonaConfigStore.saveAppearance(this@MainActivity, currentApp)
                    refreshLivePreview()
                }

                override fun onStartTrackingTouch(sb: SeekBar?) {}
                override fun onStopTrackingTouch(sb: SeekBar?) {}
            })
        }
        studioCard.addView(opacitySeek, fieldLayoutParams())

        // 6 Colored Accent Pill Buttons (Violet, Mint, Gold, Coral, Sky, Rose)
        studioCard.addView(subLabel(KaonaI18n.t(this, "accent_label")))
        val accentRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        for (preset in KaonaConfigStore.ACCENT_PRESETS) {
            val pColor = KaonaConfigStore.parseHexColor(preset.primaryHex, Color.MAGENTA)
            val isSelected = currentApp.accentPrimary.equals(preset.primaryHex, ignoreCase = true)

            val colorPill = TextView(this).apply {
                text = KaonaI18n.t(this@MainActivity, "accent_${preset.id}")
                KaonaUi.leadingDot(this, pColor)
                setTextColor(if (isSelected) 0xFFF8FAFC.toInt() else 0xFFCBD5E1.toInt())
                setTextSize(TypedValue.COMPLEX_UNIT_SP, KaonaUi.SMALL)
                paint.isFakeBoldText = isSelected
                gravity = Gravity.CENTER
                minHeight = dp(KaonaUi.CHIP)
                setPadding(dp(14), dp(6), dp(14), dp(6))
                background = GradientDrawable().apply {
                    cornerRadius = dp(20).toFloat()
                    setColor(0xFF1A1F2E.toInt())
                    if (isSelected) setStroke(dp(2), 0xFFF8FAFC.toInt())
                }
                setOnClickListener {
                    currentApp = currentApp.copy(
                        accentPrimary = preset.primaryHex,
                        accentSecondary = preset.secondaryHex
                    )
                    KaonaConfigStore.saveAppearance(this@MainActivity, currentApp)
                    rebuildFullScreen()
                }
            }
            accentRow.addView(
                colorPill,
                LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply { marginEnd = dp(8) }
            )
        }
        studioCard.addView(
            HorizontalScrollView(this).apply {
                isHorizontalScrollBarEnabled = false
                addView(accentRow)
            },
            fieldLayoutParams()
        )

        // Glow Switch & Show Target App Switch
        studioCard.addView(
            buildSwitchRow(
                label = KaonaI18n.t(this, "glow_label"),
                checked = currentApp.glowEnabled
            ) { enabled ->
                currentApp = currentApp.copy(glowEnabled = enabled)
                KaonaConfigStore.saveAppearance(this, currentApp)
                refreshLivePreview()
            }
        )
        studioCard.addView(
            buildSwitchRow(
                label = KaonaI18n.t(this, "target_app_label"),
                checked = currentApp.showTargetApp
            ) { enabled ->
                currentApp = currentApp.copy(showTargetApp = enabled)
                KaonaConfigStore.saveAppearance(this, currentApp)
                refreshLivePreview()
            }
        )
        col.addView(studioCard, cardLayoutParams())

        // 2. 15-Language Selector Card (kaona:locale)
        val langCard = createCard()
        langCard.addView(sectionTitle(KaonaI18n.t(this, "lang_title")))

        val langCodes = mutableListOf("auto")
        val langLabels = mutableListOf(KaonaI18n.t(this, "lang_auto"))
        for (opt in KaonaI18n.SUPPORTED_LANGUAGES) {
            langCodes.add(opt.code)
            langLabels.add(opt.nativeName)
        }

        val currentPref = KaonaI18n.getRawLocalePref(this)
        val initialIdx = langCodes.indexOf(currentPref).coerceAtLeast(0)

        val spinner = Spinner(this).apply {
            adapter = ArrayAdapter(
                this@MainActivity,
                android.R.layout.simple_spinner_dropdown_item,
                langLabels
            )
            setSelection(initialIdx, false)
            background = GradientDrawable().apply {
                cornerRadius = dp(12).toFloat()
                setColor(0xFF1E2436.toInt())
                setStroke(1, 0xFF334155.toInt())
            }
            minimumHeight = dp(KaonaUi.CONTROL)
            setPadding(dp(10), 0, dp(10), 0)
            onItemSelectedListener = object : AdapterView.OnItemSelectedListener {
                override fun onItemSelected(parent: AdapterView<*>?, view: View?, pos: Int, id: Long) {
                    (view as? TextView)?.setTextColor(0xFFF8FAFC.toInt())
                    val chosen = langCodes.getOrElse(pos) { "auto" }
                    if (chosen != KaonaI18n.getRawLocalePref(this@MainActivity)) {
                        KaonaI18n.setLocalePref(this@MainActivity, chosen)
                    }
                }

                override fun onNothingSelected(parent: AdapterView<*>?) {}
            }
        }
        langCard.addView(spinner, fieldLayoutParams())
        col.addView(langCard, cardLayoutParams())

        // 3. 100% Strict Local Mode Shield Card
        val shieldCard = createCard()
        shieldCard.addView(sectionTitle(KaonaI18n.t(this, "strict_shield_title")))
        shieldCard.addView(sectionCaption(KaonaI18n.t(this, "strict_shield_desc")))
        shieldCard.addView(
            buildSwitchRow(
                label = KaonaI18n.t(this, "strict_local_badge"),
                checked = KaonaConfigStore.isStrictLocalOnly(this)
            ) { enabled ->
                KaonaConfigStore.setStrictLocalOnly(this, enabled)
                rebuildFullScreen()
            }
        )
        col.addView(shieldCard, cardLayoutParams())

        // 4. Autonomous Mobile AI API Keys Card
        val keysCard = createCard()
        keysCard.addView(sectionTitle(KaonaI18n.t(this, "keys_title")))

        val geminiInput = createStyledEditText("AIza…", secret = true).apply {
            setText(KaonaConfigStore.getApiKey(this@MainActivity, "gemini"))
        }
        val geminiModelInput = createStyledEditText(KaonaCloudModels.GEMINI).apply {
            setText(KaonaConfigStore.getGeminiModel(this@MainActivity))
        }
        val groqInput = createStyledEditText("gsk_…", secret = true).apply {
            setText(KaonaConfigStore.getApiKey(this@MainActivity, "groq"))
        }
        val openaiInput = createStyledEditText("sk-…", secret = true).apply {
            setText(KaonaConfigStore.getApiKey(this@MainActivity, "openai"))
        }

        val keyLabel = { service: String -> KaonaI18n.t(this, "key_hint").replace("%s", service) }
        addLabelledField(keysCard, keyLabel("Gemini"), geminiInput)
        addLabelledField(keysCard, KaonaI18n.t(this, "key_model_hint"), geminiModelInput)
        addLabelledField(keysCard, keyLabel("Groq"), groqInput)
        addLabelledField(keysCard, keyLabel("OpenAI"), openaiInput)
        keysCard.addView(sectionCaption(KaonaI18n.t(this, "cloud_ai_key_note")))
        keysCard.addView(
            createPrimaryActionButton(KaonaI18n.t(this, "keys_save")) {
                val before = KaonaCloudAi.PROVIDERS.map { KaonaConfigStore.getApiKey(this, it) }
                KaonaConfigStore.setApiKey(this, "gemini", geminiInput.text?.toString().orEmpty())
                KaonaConfigStore.setGeminiModel(this, geminiModelInput.text?.toString().orEmpty())
                KaonaConfigStore.setApiKey(this, "groq", groqInput.text?.toString().orEmpty())
                KaonaConfigStore.setApiKey(this, "openai", openaiInput.text?.toString().orEmpty())
                val answer = KaonaConfigStore.getCloudAiAnswer(this)
                val saved = KaonaCloudAi.PROVIDERS.map { KaonaConfigStore.getApiKey(this, it) }
                val now = KaonaCloudAi.answerAfterSaving(answer, before, saved)
                if (now != null && now != answer) KaonaConfigStore.answerCloudAi(this, now)
                KaonaIdClient.syncAll(this)
                Toast.makeText(this, KaonaI18n.t(this, "keys_saved"), Toast.LENGTH_SHORT).show()
                renderActiveTab()
            },
            fieldLayoutParams()
        )
        if (KaonaConfigStore.hasCloudKey(this)) {
            keysCard.addView(
                buildSwitchRow(
                    KaonaI18n.t(this, "cloud_ai_switch"),
                    KaonaConfigStore.getCloudAiAnswer(this) == true
                ) { on -> KaonaConfigStore.answerCloudAi(this, on) }
            )
        }
        col.addView(keysCard, cardLayoutParams())

        // 5. Vault Backup Export / Import (.kaona-backup)
        val backupCard = createCard()
        backupCard.addView(sectionTitle(KaonaI18n.t(this, "backup_title")))
        val backupBtnRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }

        val exportBtn = createSecondaryButton(KaonaI18n.t(this, "export_vault_btn")) {
            val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
                addCategory(Intent.CATEGORY_OPENABLE)
                type = "application/json"
                putExtra(Intent.EXTRA_TITLE, "kaona-speech-vault.kaona-backup")
            }
            try {
                startActivityForResult(intent, REQ_EXPORT_VAULT)
            } catch (_: Exception) {
                copyTextWithToast(KaonaConfigStore.exportVaultJson(this))
            }
        }

        val importBtn = createSecondaryButton(KaonaI18n.t(this, "import_vault_btn")) {
            AlertDialog.Builder(this)
                .setTitle(KaonaI18n.t(this, "import_vault_btn"))
                .setItems(arrayOf(KaonaI18n.t(this, "import_merge"), KaonaI18n.t(this, "import_replace"))) { _, which ->
                    pendingImportMergeMode = (which == 0)
                    val openIntent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                        addCategory(Intent.CATEGORY_OPENABLE)
                        type = "*/*"
                    }
                    try {
                        startActivityForResult(openIntent, REQ_IMPORT_VAULT)
                    } catch (_: Exception) {
                        Toast.makeText(this, KaonaI18n.t(this, "file_picker_none"), Toast.LENGTH_LONG).show()
                    }
                }
                .show()
        }

        backupBtnRow.addView(exportBtn, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
            marginEnd = dp(8)
        })
        backupBtnRow.addView(importBtn, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
        backupCard.addView(backupBtnRow, fieldLayoutParams())
        col.addView(backupCard, cardLayoutParams())

        return col
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (resultCode != RESULT_OK || data?.data == null) return
        val uri = data.data ?: return

        when (requestCode) {
            REQ_EXPORT_VAULT -> {
                try {
                    val json = KaonaConfigStore.exportVaultJson(this)
                    contentResolver.openOutputStream(uri)?.use { os ->
                        os.write(json.toByteArray(Charsets.UTF_8))
                    }
                    Toast.makeText(this, KaonaI18n.t(this, "backup_exported"), Toast.LENGTH_SHORT).show()
                } catch (_: Exception) {
                    Toast.makeText(this, KaonaI18n.t(this, "backup_export_failed"), Toast.LENGTH_LONG).show()
                }
            }
            REQ_IMPORT_VAULT -> {
                try {
                    val raw = contentResolver.openInputStream(uri)?.bufferedReader(Charsets.UTF_8)?.readText().orEmpty()
                    val ok = KaonaConfigStore.importVaultJson(this, raw, merge = pendingImportMergeMode)
                    Toast.makeText(
                        this,
                        KaonaI18n.t(this, if (ok) "backup_imported" else "backup_import_failed"),
                        Toast.LENGTH_SHORT
                    ).show()
                    if (ok) rebuildFullScreen()
                } catch (_: Exception) {
                    Toast.makeText(this, KaonaI18n.t(this, "backup_import_failed"), Toast.LENGTH_LONG).show()
                }
            }
        }
    }

    // --- Reusable Dark Kaolu Suite UI Builders ---

    private fun createPageColumn(): LinearLayout {
        return LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(14), dp(14), dp(14), dp(28))
        }
    }

    private fun createCard(): LinearLayout {
        return LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(16), dp(16), dp(16), dp(16))
            background = GradientDrawable().apply {
                cornerRadius = dp(20).toFloat()
                setColor(0xFF141720.toInt())
                setStroke(1, 0xFF232838.toInt())
            }
        }
    }

    private fun cardLayoutParams(): LinearLayout.LayoutParams {
        return LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        ).apply { bottomMargin = dp(14) }
    }

    private fun fieldLayoutParams(): LinearLayout.LayoutParams {
        return LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        ).apply { topMargin = dp(8) }
    }

    private fun sectionTitle(textStr: String): TextView {
        return TextView(this).apply {
            text = textStr
            setTextColor(0xFFF8FAFC.toInt())
            setTextSize(TypedValue.COMPLEX_UNIT_SP, KaonaUi.TITLE)
            textAlignment = View.TEXT_ALIGNMENT_VIEW_START
            paint.isFakeBoldText = true
        }
    }

    private fun sectionCaption(textStr: String): TextView {
        return TextView(this).apply {
            text = textStr
            setTextColor(0xFF8E99B0.toInt())
            setTextSize(TypedValue.COMPLEX_UNIT_SP, KaonaUi.SMALL)
            setPadding(0, dp(4), 0, dp(4))
        }
    }

    private fun subLabel(textStr: String): TextView {
        return TextView(this).apply {
            text = textStr
            setTextColor(0xFFCBD5E1.toInt())
            setTextSize(TypedValue.COMPLEX_UNIT_SP, KaonaUi.SMALL)
            paint.isFakeBoldText = true
            setPadding(0, dp(10), 0, dp(2))
        }
    }

    private fun emptyHintLabel(textStr: String): TextView {
        return TextView(this).apply {
            text = textStr
            setTextColor(KaonaUi.SOFT)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, KaonaUi.SMALL)
            setPadding(0, dp(12), 0, dp(4))
        }
    }

    private fun createStyledEditText(
        hint: String,
        multiLine: Boolean = false,
        secret: Boolean = false
    ): EditText {
        return EditText(this).apply {
            this.hint = hint
            setHintTextColor(0xFF64748B.toInt())
            setTextColor(0xFFF8FAFC.toInt())
            setTextSize(TypedValue.COMPLEX_UNIT_SP, KaonaUi.BODY)
            minimumHeight = dp(KaonaUi.CONTROL)
            setPadding(dp(14), dp(8), dp(14), dp(8))
            inputType = when {
                secret -> InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
                multiLine -> InputType.TYPE_CLASS_TEXT or
                    InputType.TYPE_TEXT_FLAG_MULTI_LINE or
                    InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
                else -> InputType.TYPE_CLASS_TEXT
            }
            if (multiLine) {
                minLines = 2
                maxLines = 5
                gravity = Gravity.TOP or Gravity.START
            } else {
                setSingleLine(true)
            }
            background = GradientDrawable().apply {
                cornerRadius = dp(14).toFloat()
                setColor(0xFF0B0C10.toInt())
                setStroke(1, 0xFF262D40.toInt())
            }
        }
    }

    private fun createPrimaryActionButton(label: String, onClick: () -> Unit): TextView {
        val app = KaonaConfigStore.getAppearance(this)
        return TextView(this).apply {
            text = label
            gravity = Gravity.CENTER
            setTextColor(0xFF0B0C10.toInt())
            setTextSize(TypedValue.COMPLEX_UNIT_SP, KaonaUi.BODY)
            paint.isFakeBoldText = true
            minHeight = dp(KaonaUi.CONTROL)
            setPadding(dp(16), dp(8), dp(16), dp(8))
            background = GradientDrawable().apply {
                cornerRadius = dp(16).toFloat()
                setColor(app.secondaryColorInt)
            }
            setOnClickListener { onClick() }
        }
    }

    private fun createSecondaryButton(label: String, onClick: () -> Unit): TextView {
        return TextView(this).apply {
            text = label
            gravity = Gravity.CENTER
            setTextColor(0xFFE2E8F0.toInt())
            setTextSize(TypedValue.COMPLEX_UNIT_SP, KaonaUi.BODY)
            paint.isFakeBoldText = true
            minHeight = dp(KaonaUi.CONTROL)
            setPadding(dp(16), dp(8), dp(16), dp(8))
            background = GradientDrawable().apply {
                cornerRadius = dp(16).toFloat()
                setColor(0xFF1C2233.toInt())
                setStroke(1, 0xFF2E364D.toInt())
            }
            setOnClickListener { onClick() }
        }
    }

    /** A quiet action next to a title: text only, with a full touch area. */
    private fun createTextButton(label: String, onClick: () -> Unit): TextView {
        return TextView(this).apply {
            text = label
            gravity = Gravity.CENTER
            setTextColor(0xFFCBD5E1.toInt())
            setTextSize(TypedValue.COMPLEX_UNIT_SP, KaonaUi.BODY)
            minHeight = dp(KaonaUi.CONTROL)
            minWidth = dp(KaonaUi.CONTROL)
            setPadding(dp(12), 0, dp(4), 0)
            setOnClickListener { onClick() }
        }
    }

    /** A field whose name stays readable once it is filled. */
    private fun addLabelledField(card: LinearLayout, label: String, field: EditText) {
        if (field.id == View.NO_ID) field.id = View.generateViewId()
        card.addView(subLabel(label).apply { labelFor = field.id })
        card.addView(field, fieldLayoutParams().apply { topMargin = dp(4) })
    }

    private fun buildSwitchRow(
        label: String,
        checked: Boolean,
        onToggle: (Boolean) -> Unit
    ): View {
        val row = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            minimumHeight = dp(KaonaUi.CONTROL)
            setPadding(0, dp(4), 0, dp(4))
        }
        val tv = TextView(this).apply {
            text = label
            setTextColor(0xFFE2E8F0.toInt())
            setTextSize(TypedValue.COMPLEX_UNIT_SP, KaonaUi.BODY)
        }
        val sw = Switch(this).apply {
            isChecked = checked
            setOnCheckedChangeListener { _, isChecked -> onToggle(isChecked) }
        }
        row.addView(tv, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
            marginEnd = dp(8)
        })
        row.addView(sw)
        // The whole line answers, not only the switch.
        row.setOnClickListener { sw.toggle() }
        return row
    }

    private fun copyTextWithToast(text: String) {
        val cm = getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
        cm?.setPrimaryClip(ClipData.newPlainText("Kaolu Voice", text))
        Toast.makeText(this, KaonaI18n.t(this, "copied_toast"), Toast.LENGTH_SHORT).show()
    }

    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()
}
