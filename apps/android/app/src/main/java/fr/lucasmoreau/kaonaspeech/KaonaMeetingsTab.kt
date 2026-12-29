package fr.lucasmoreau.kaonaspeech

import android.app.Activity
import android.app.AlertDialog
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.graphics.drawable.GradientDrawable
import android.text.InputType
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import java.util.Locale

/**
 * The Réunions tab: record a meeting, the past meetings, one meeting's detail, and the state of
 * the Kaolu Account sync. Built with the same plain views and colours as the other tabs.
 *
 * [requestMic] asks for the microphone (and notification) permission, [openAccount] shows the
 * Continuity & ID tab, [rerender] rebuilds the tab.
 */
class KaonaMeetingsTab(
    private val activity: Activity,
    private val requestMic: () -> Unit,
    private val openAccount: () -> Unit,
    private val rerender: () -> Unit
) {

    private var selectedId: String? = null

    /** Which page is on screen (the list or one meeting), so a repaint can keep the scroll. */
    val pageKey: String get() = selectedId ?: "list"
    private var liveTimer: TextView? = null
    private var liveLevel: View? = null
    private var liveInfo: TextView? = null

    private val accent = 0xFF8FE5D6.toInt()
    private val textMain = 0xFFF8FAFC.toInt()
    private val textSoft = 0xFF94A3B8.toInt()
    private val textFaint = 0xFF64748B.toInt()

    private fun t(key: String) = KaonaI18n.t(activity, key)
    private fun dp(v: Int): Int = (v * activity.resources.displayMetrics.density).toInt()

    // ------------------------------------------------------------------ listeners

    private val storeListener: () -> Unit = { rerender() }
    private val liveListener: () -> Unit = { onLiveChanged() }
    private var lastLiveId: String? = KaonaMeetingRecorderService.live.meetingId
    private var attached = false

    /** Called when the tab comes on screen. */
    fun attach() {
        if (attached) return
        attached = true
        KaonaMeetingStore.registerListener(storeListener)
        KaonaMeetingSync.registerStatusListener(storeListener)
        KaonaMeetingRecorderService.registerLiveListener(liveListener)
        // Opening the tab fetches the meetings recorded elsewhere, at most once a minute.
        val status = KaonaMeetingSync.status(activity)
        if (KaonaMeetingSync.canSync(activity) && !status.running &&
            System.currentTimeMillis() - status.lastSyncMs > 60_000L
        ) {
            KaonaMeetingSync.syncAsync(activity)
        }
    }

    /** Called when another tab is shown or the screen goes away. */
    fun detach() {
        if (!attached) return
        attached = false
        KaonaMeetingStore.unregisterListener(storeListener)
        KaonaMeetingSync.unregisterStatusListener(storeListener)
        KaonaMeetingRecorderService.unregisterLiveListener(liveListener)
        liveTimer = null
        liveLevel = null
        liveInfo = null
    }

    /** Back gesture: closes the detail first. Returns true when it did. */
    fun onBack(): Boolean {
        if (selectedId == null) return false
        selectedId = null
        rerender()
        return true
    }

    private fun onLiveChanged() {
        val live = KaonaMeetingRecorderService.live
        // Start and end of a recording change the whole page; the rest only the live line.
        if (live.meetingId != lastLiveId) {
            lastLiveId = live.meetingId
            rerender()
            return
        }
        liveTimer?.text = formatDuration(live.elapsedSec.toDouble())
        liveLevel?.let { bar ->
            val lp = bar.layoutParams as? LinearLayout.LayoutParams ?: return@let
            lp.weight = 0.04f + live.level * 0.96f
            bar.layoutParams = lp
        }
        liveInfo?.text = liveInfoText(live)
    }

    // ------------------------------------------------------------------ page

    fun build(): View {
        KaonaMeetingStore.closeInterrupted(activity, KaonaMeetingRecorderService.live.meetingId)
        val col = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(14), dp(14), dp(14), dp(28))
        }
        val selected = selectedId?.let { KaonaMeetingStore.get(activity, it) }
        if (selected != null) {
            buildDetail(col, selected)
        } else {
            selectedId = null
            col.addView(buildRecordCard(), cardParams())
            col.addView(buildSyncRow(), cardParams())
            buildList(col)
        }
        return col
    }

    private fun buildRecordCard(): View {
        val card = card()
        val live = KaonaMeetingRecorderService.live
        if (live.meetingId == null) {
            card.addView(title(t("meeting_new_title")))
            card.addView(caption(t("meeting_new_desc")))
            if (!KaonaSpeechEngine.hasMeetingTranscriptionRoute(activity)) {
                card.addView(caption(KaonaSpeechEngine.cloudRefusal(activity) ?: t("meeting_no_route")).apply { setTextColor(0xFFFBBF24.toInt()) })
            }
            val nameInput = editText(t("meeting_title_hint"))
            card.addView(nameInput, fieldParams())
            card.addView(primaryButton(t("meeting_start")) {
                if (activity.checkSelfPermission(android.Manifest.permission.RECORD_AUDIO) !=
                    android.content.pm.PackageManager.PERMISSION_GRANTED
                ) {
                    requestMic()
                    return@primaryButton
                }
                if (KaonaSpeechEngine.isRecording) {
                    Toast.makeText(activity, t("meeting_busy"), Toast.LENGTH_SHORT).show()
                    return@primaryButton
                }
                KaonaMeetingRecorderService.start(activity, nameInput.text?.toString().orEmpty())
            }, fieldParams(12))
            return card
        }

        val meeting = KaonaMeetingStore.get(activity, live.meetingId)
        val row = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        row.addView(View(activity).apply {
            background = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                setColor(0xFFF87171.toInt())
            }
        }, LinearLayout.LayoutParams(dp(10), dp(10)).apply { marginEnd = dp(10) })
        row.addView(title(meeting?.title ?: t("meeting_default_title")).apply {
            maxLines = 1
            ellipsize = android.text.TextUtils.TruncateAt.END
        }, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
        val timer = TextView(activity).apply {
            text = formatDuration(live.elapsedSec.toDouble())
            setTextColor(textMain)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, KaonaUi.TITLE)
            typeface = android.graphics.Typeface.MONOSPACE
        }
        liveTimer = timer
        row.addView(timer)
        card.addView(row)

        // Microphone level, as a thin bar.
        val track = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            background = GradientDrawable().apply {
                cornerRadius = dp(3).toFloat()
                setColor(0x14FFFFFF)
            }
        }
        val bar = View(activity).apply {
            background = GradientDrawable().apply {
                cornerRadius = dp(3).toFloat()
                setColor(accent)
            }
        }
        track.addView(bar, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.MATCH_PARENT, 0.04f + live.level * 0.96f))
        track.addView(View(activity), LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.MATCH_PARENT, 1f))
        liveLevel = bar
        card.addView(track, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(6)).apply { topMargin = dp(12) })

        val info = caption(liveInfoText(live))
        liveInfo = info
        card.addView(info)

        val lastText = meeting?.segments?.lastOrNull()?.text
        if (!lastText.isNullOrBlank()) {
            card.addView(TextView(activity).apply {
                text = lastText
                setTextColor(0xFFCBD5E1.toInt())
                setTextSize(TypedValue.COMPLEX_UNIT_SP, KaonaUi.BODY)
                maxLines = 4
                ellipsize = android.text.TextUtils.TruncateAt.START
                setPadding(0, dp(6), 0, 0)
            })
        }
        card.addView(primaryButton(if (live.stopping) t("meeting_finishing") else t("meeting_stop")) {
            if (!live.stopping) KaonaMeetingRecorderService.stop(activity)
        }, fieldParams(12))
        return card
    }

    private fun liveInfoText(live: KaonaMeetingRecorderService.Companion.LiveState): String = when {
        live.stopping -> t("meeting_finishing")
        live.transcribing > 0 -> t("meeting_transcribing")
        else -> t("meeting_recording_hint")
    }

    /** Kaolu Account state for the meetings, with a button to sync now or to sign in. */
    private fun buildSyncRow(): View {
        val row = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(14), dp(10), dp(8), dp(10))
            background = GradientDrawable().apply {
                cornerRadius = dp(16).toFloat()
                setColor(0x0FFFFFFF)
                setStroke(1, 0x1AFFFFFF)
            }
        }
        val signedIn = KaonaConfigStore.getKaonaIdToken(activity).isNotBlank()
        val strict = KaonaConfigStore.isStrictLocalOnly(activity)
        val agreed = KaonaConfigStore.getAccountChoice(activity).allows(KaonaMeetingModel.KIND)
        val status = KaonaMeetingSync.status(activity)
        val count = KaonaMeetingStore.all(activity).size
        val waiting = KaonaMeetingStore.all(activity).count { it.dirty } + KaonaMeetingStore.pendingTombstones(activity).size

        val label = when {
            KaonaIdClient.BASE_URL.isEmpty() -> t("meeting_sync_unavailable")
            strict -> t("meeting_sync_strict")
            !signedIn -> t("meeting_sync_signed_out")
            !agreed -> t("meeting_sync_off")
            status.running -> t("meeting_sync_running")
            status.lastError.isNotEmpty() -> t("meeting_sync_error") +
                if (status.lastError == "too_long") " · " + t("meeting_sync_too_long") else ""
            waiting > 0 -> t("meeting_sync_waiting").replace("%d", waiting.toString())
            status.lastSyncMs > 0 -> t("meeting_sync_done").replace(
                "%s", KaonaI18n.date(activity, "Hm", status.lastSyncMs)
            )
            else -> t("meeting_sync_ready")
        }
        val dotColor = when {
            !signedIn || strict || !agreed || KaonaIdClient.BASE_URL.isEmpty() -> textFaint
            status.lastError.isNotEmpty() -> 0xFFFBBF24.toInt()
            else -> accent
        }
        row.addView(View(activity).apply {
            background = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                setColor(dotColor)
            }
        }, LinearLayout.LayoutParams(dp(8), dp(8)).apply { marginEnd = dp(10) })

        val texts = LinearLayout(activity).apply { orientation = LinearLayout.VERTICAL }
        texts.addView(TextView(activity).apply {
            text = KaonaBrand.accountName(activity)
            textAlignment = View.TEXT_ALIGNMENT_VIEW_START
            setTextColor(textMain)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, KaonaUi.BODY)
            paint.isFakeBoldText = true
        })
        texts.addView(TextView(activity).apply {
            text = label + " · " + t("meeting_count").replace("%d", count.toString())
            setTextColor(textSoft)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, KaonaUi.SMALL)
        })
        row.addView(texts, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))

        if (KaonaIdClient.BASE_URL.isNotEmpty() && !strict) {
            if (signedIn && !agreed) {
                row.addView(smallButton(t("meeting_sync_change")) { openAccount() })
            } else if (signedIn) {
                row.addView(iconButton(R.drawable.ic_sync_subtle, t("meeting_sync_now")) {
                    KaonaMeetingSync.syncAsync(activity)
                }, LinearLayout.LayoutParams(dp(44), dp(44)))
            } else {
                row.addView(smallButton(t("meeting_sign_in")) { openAccount() })
            }
        }
        return row
    }

    private fun buildList(col: LinearLayout) {
        val meetings = KaonaMeetingStore.all(activity).filter { it.status == "completed" }
        col.addView(title(t("meeting_past_title")).apply { setPadding(dp(4), dp(6), 0, dp(8)) })
        if (meetings.isEmpty()) {
            col.addView(caption(t("meeting_empty")).apply { setPadding(dp(4), 0, dp(4), 0) })
            return
        }
        for (m in meetings) {
            val row = LinearLayout(activity).apply {
                orientation = LinearLayout.VERTICAL
                setPadding(dp(16), dp(13), dp(16), dp(13))
                background = GradientDrawable().apply {
                    cornerRadius = dp(16).toFloat()
                    setColor(0xFF141720.toInt())
                    setStroke(1, 0xFF232838.toInt())
                }
                isClickable = true
                isFocusable = true
                contentDescription = m.title
                setOnClickListener {
                    selectedId = m.id
                    rerender()
                }
            }
            row.addView(TextView(activity).apply {
                text = m.title.ifBlank { t("meeting_default_title") }
                setTextColor(textMain)
                textAlignment = View.TEXT_ALIGNMENT_VIEW_START
                setTextSize(TypedValue.COMPLEX_UNIT_SP, KaonaUi.BODY)
                paint.isFakeBoldText = true
                maxLines = 1
                ellipsize = android.text.TextUtils.TruncateAt.END
            })
            val parts = mutableListOf(
                KaonaI18n.date(activity, "EEEdMMMHm", m.timestampMs),
                formatDuration(m.durationSec),
                t("meeting_words").replace("%d", m.wordCount.toString())
            )
            if (m.origin == "cloud") parts += t("meeting_from_account")
            if (m.pendingPassages > 0) parts += t("meeting_pending_short").replace("%d", m.pendingPassages.toString())
            row.addView(TextView(activity).apply {
                text = parts.joinToString(" · ")
                setTextColor(textSoft)
                setTextSize(TypedValue.COMPLEX_UNIT_SP, KaonaUi.SMALL)
                setPadding(0, dp(3), 0, 0)
            })
            val preview = m.summary.ifBlank { m.segments.firstOrNull()?.text.orEmpty() }
            if (preview.isNotBlank()) {
                row.addView(TextView(activity).apply {
                    text = preview
                    textAlignment = View.TEXT_ALIGNMENT_VIEW_START
                    setTextColor(textSoft)
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, KaonaUi.SMALL)
                    maxLines = 2
                    ellipsize = android.text.TextUtils.TruncateAt.END
                    setPadding(0, dp(5), 0, 0)
                })
            }
            col.addView(row, LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { bottomMargin = dp(8) })
        }
    }

    // ------------------------------------------------------------------ detail

    private fun buildDetail(col: LinearLayout, m: KaonaMeetingModel.Meeting) {
        // Top row: back, then copy / share / delete as icon buttons.
        val top = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        top.addView(smallButton("‹  " + t("meeting_back")) {
            selectedId = null
            rerender()
        })
        top.addView(View(activity), LinearLayout.LayoutParams(0, 1, 1f))
        top.addView(iconButton(R.drawable.ic_copy_subtle, t("meeting_copy")) {
            val cm = activity.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
            cm.setPrimaryClip(ClipData.newPlainText("Kaolu Voice", exportText(m)))
            Toast.makeText(activity, t("copied_toast"), Toast.LENGTH_SHORT).show()
        }, LinearLayout.LayoutParams(dp(44), dp(44)).apply { marginEnd = dp(8) })
        top.addView(iconButton(R.drawable.ic_share_subtle, t("meeting_share")) {
            val send = Intent(Intent.ACTION_SEND).apply {
                type = "text/plain"
                putExtra(Intent.EXTRA_SUBJECT, m.title)
                putExtra(Intent.EXTRA_TEXT, exportText(m))
            }
            activity.startActivity(Intent.createChooser(send, t("meeting_share")))
        }, LinearLayout.LayoutParams(dp(44), dp(44)).apply { marginEnd = dp(8) })
        top.addView(iconButton(R.drawable.ic_delete_subtle, t("meeting_delete")) {
            val synced = KaonaConfigStore.getAccountChoice(activity).allows(KaonaMeetingModel.KIND)
            AlertDialog.Builder(activity)
                .setTitle(t("meeting_delete_title"))
                .setMessage(t(if (synced) "meeting_delete_body" else "meeting_delete_body_local"))
                .setNegativeButton(t("common_cancel"), null)
                .setPositiveButton(t("meeting_delete")) { _, _ ->
                    KaonaMeetingStore.delete(activity, m.id)
                    selectedId = null
                    KaonaMeetingSync.syncAsync(activity)
                    rerender()
                }
                .show()
        }, LinearLayout.LayoutParams(dp(44), dp(44)))
        col.addView(top, LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT
        ).apply { bottomMargin = dp(12) })

        // Title and facts.
        val head = card()
        head.addView(TextView(activity).apply {
            text = m.title.ifBlank { t("meeting_default_title") }
            setTextColor(textMain)
            textAlignment = View.TEXT_ALIGNMENT_VIEW_START
            setTextSize(TypedValue.COMPLEX_UNIT_SP, KaonaUi.HEADER)
            paint.isFakeBoldText = true
            setOnClickListener { editTitle(m) }
        })
        val facts = mutableListOf(
            KaonaI18n.date(activity, "EEEEdMMMMyyyyHm", m.timestampMs),
            formatDuration(m.durationSec),
            t("meeting_words").replace("%d", m.wordCount.toString())
        )
        if (m.origin == "cloud") facts += t("meeting_from_account")
        head.addView(caption(facts.joinToString(" · ")))
        head.addView(smallButton(t("meeting_rename")) { editTitle(m) }, fieldParams(8).apply {
            width = LinearLayout.LayoutParams.WRAP_CONTENT
        })
        col.addView(head, cardParams())

        // Passages waiting for a transcription.
        if (m.pendingPassages > 0) {
            val pending = card()
            pending.addView(title(t("meeting_pending_title")))
            pending.addView(caption(t("meeting_pending_desc").replace("%d", m.pendingPassages.toString())))
            pending.addView(primaryButton(t("meeting_pending_retry")) {
                Toast.makeText(activity, t("meeting_transcribing"), Toast.LENGTH_SHORT).show()
                KaonaMeetingRetry.retry(activity, m.id) { done, left ->
                    val msg = t("meeting_pending_result").replace("%1", done.toString()).replace("%2", left.toString())
                    Toast.makeText(activity, msg, Toast.LENGTH_SHORT).show()
                }
            }, fieldParams(10))
            col.addView(pending, cardParams())
        }

        // Summary and enriched notes, when the desktop wrote them.
        if (m.summary.isNotBlank()) col.addView(textCard(t("meeting_summary"), m.summary), cardParams())
        if (m.enrichedNotes.isNotBlank()) col.addView(textCard(t("meeting_enriched"), m.enrichedNotes), cardParams())

        // The user's own notes.
        val notes = card()
        notes.addView(title(t("meeting_notes")))
        notes.addView(TextView(activity).apply {
            text = m.humanNotes.ifBlank { t("meeting_notes_empty") }
            setTextColor(if (m.humanNotes.isBlank()) textFaint else 0xFFE2E8F0.toInt())
            setTextSize(TypedValue.COMPLEX_UNIT_SP, KaonaUi.BODY)
            setTextIsSelectable(m.humanNotes.isNotBlank())
            setPadding(0, dp(6), 0, 0)
        })
        notes.addView(smallButton(t("meeting_notes_edit")) { editNotes(m) }, fieldParams(10).apply {
            width = LinearLayout.LayoutParams.WRAP_CONTENT
        })
        col.addView(notes, cardParams())

        // Transcript.
        val tr = card()
        tr.addView(title(t("meeting_transcript")))
        if (m.segments.isEmpty()) {
            tr.addView(caption(t("meeting_transcript_empty")))
        } else {
            val manySpeakers = m.segments.map { it.speaker }.distinct().size > 1
            for (seg in m.segments) {
                val line = LinearLayout(activity).apply {
                    orientation = LinearLayout.VERTICAL
                    setPadding(0, dp(10), 0, 0)
                }
                val stamp = buildString {
                    append(formatDuration(seg.startSec))
                    if (manySpeakers) append(" · ").append(seg.speaker)
                }
                line.addView(TextView(activity).apply {
                    text = stamp
                    setTextColor(accent)
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, KaonaUi.SMALL)
                })
                line.addView(TextView(activity).apply {
                    text = seg.text
                    setTextColor(0xFFE2E8F0.toInt())
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, KaonaUi.BODY)
                    setLineSpacing(0f, 1.15f)
                    setTextIsSelectable(true)
                    setPadding(0, dp(2), 0, 0)
                })
                tr.addView(line)
            }
        }
        col.addView(tr, cardParams())
    }

    private fun editTitle(m: KaonaMeetingModel.Meeting) {
        val input = editText(t("meeting_title_hint")).apply { setText(m.title) }
        dialogWith(t("meeting_rename"), input) { value ->
            val clean = value.trim()
            if (clean.isNotEmpty() && clean != m.title) {
                KaonaMeetingStore.edit(activity, m.id) { it.copy(title = clean.take(200)) }
                KaonaMeetingSync.syncAsync(activity)
            }
        }
    }

    private fun editNotes(m: KaonaMeetingModel.Meeting) {
        val input = editText(t("meeting_notes_hint"), multiLine = true).apply { setText(m.humanNotes) }
        dialogWith(t("meeting_notes"), input) { value ->
            if (value != m.humanNotes) {
                KaonaMeetingStore.edit(activity, m.id) { it.copy(humanNotes = value.take(KaonaMeetingModel.MAX_NOTES_CHARS)) }
                KaonaMeetingSync.syncAsync(activity)
            }
        }
    }

    private fun dialogWith(titleStr: String, input: EditText, onSave: (String) -> Unit) {
        val box = FrameLayout(activity).apply { setPadding(dp(20), dp(8), dp(20), 0) }
        box.addView(input)
        AlertDialog.Builder(activity)
            .setTitle(titleStr)
            .setView(box)
            .setNegativeButton(t("common_cancel"), null)
            .setPositiveButton(t("meeting_save")) { _, _ -> onSave(input.text?.toString().orEmpty()) }
            .show()
    }

    private fun exportText(m: KaonaMeetingModel.Meeting): String = buildString {
        append(m.title).append('\n')
        append(KaonaI18n.date(activity, "dMMMMyyyyHm", m.timestampMs))
        append(" · ").append(formatDuration(m.durationSec)).append("\n\n")
        if (m.summary.isNotBlank()) append(t("meeting_summary")).append('\n').append(m.summary).append("\n\n")
        if (m.humanNotes.isNotBlank()) append(t("meeting_notes")).append('\n').append(m.humanNotes).append("\n\n")
        if (m.segments.isNotEmpty()) {
            append(t("meeting_transcript")).append('\n')
            for (s in m.segments) append('[').append(formatDuration(s.startSec)).append("] ").append(s.text).append('\n')
        }
    }.trim()

    // ------------------------------------------------------------------ small views

    private fun formatDuration(sec: Double): String {
        val total = sec.toLong().coerceAtLeast(0)
        val h = total / 3600
        val m = (total % 3600) / 60
        val s = total % 60
        return if (h > 0) String.format(Locale.ROOT, "%d:%02d:%02d", h, m, s) else String.format(Locale.ROOT, "%d:%02d", m, s)
    }

    private fun card() = LinearLayout(activity).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(dp(16), dp(16), dp(16), dp(16))
        background = GradientDrawable().apply {
            cornerRadius = dp(20).toFloat()
            setColor(0xFF141720.toInt())
            setStroke(1, 0xFF232838.toInt())
        }
    }

    private fun textCard(titleStr: String, body: String): View = card().apply {
        addView(title(titleStr))
        addView(TextView(activity).apply {
            text = body
            setTextColor(0xFFE2E8F0.toInt())
            setTextSize(TypedValue.COMPLEX_UNIT_SP, KaonaUi.BODY)
            setLineSpacing(0f, 1.15f)
            setTextIsSelectable(true)
            setPadding(0, dp(6), 0, 0)
        })
    }

    private fun cardParams() = LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT
    ).apply { bottomMargin = dp(14) }

    private fun fieldParams(top: Int = 8) = LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT
    ).apply { topMargin = dp(top) }

    private fun title(s: String) = TextView(activity).apply {
        text = s
        setTextColor(textMain)
        setTextSize(TypedValue.COMPLEX_UNIT_SP, KaonaUi.TITLE)
        textAlignment = View.TEXT_ALIGNMENT_VIEW_START
        paint.isFakeBoldText = true
    }

    private fun caption(s: String) = TextView(activity).apply {
        text = s
        setTextColor(0xFF8E99B0.toInt())
        setTextSize(TypedValue.COMPLEX_UNIT_SP, KaonaUi.SMALL)
        setPadding(0, dp(4), 0, dp(4))
    }

    private fun editText(hint: String, multiLine: Boolean = false) = EditText(activity).apply {
        this.hint = hint
        setHintTextColor(textFaint)
        setTextColor(textMain)
        setTextSize(TypedValue.COMPLEX_UNIT_SP, KaonaUi.BODY)
        minimumHeight = dp(KaonaUi.CONTROL)
        setPadding(dp(14), dp(8), dp(14), dp(8))
        inputType = if (multiLine) {
            InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
        } else {
            InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
        }
        if (multiLine) {
            minLines = 4
            maxLines = 10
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

    private fun primaryButton(label: String, onClick: () -> Unit) = TextView(activity).apply {
        text = label
        gravity = Gravity.CENTER
        setTextColor(0xFF0B0C10.toInt())
        setTextSize(TypedValue.COMPLEX_UNIT_SP, KaonaUi.BODY)
        paint.isFakeBoldText = true
        minHeight = dp(KaonaUi.CONTROL)
        setPadding(dp(16), dp(8), dp(16), dp(8))
        background = GradientDrawable().apply {
            cornerRadius = dp(16).toFloat()
            setColor(KaonaConfigStore.getAppearance(activity).secondaryColorInt)
        }
        setOnClickListener { onClick() }
    }

    /** Text button in the style of the header's icon buttons (light fill, thin border, 44 dp high). */
    private fun smallButton(label: String, onClick: () -> Unit) = TextView(activity).apply {
        text = label
        gravity = Gravity.CENTER
        setTextColor(0xFFE2E8F0.toInt())
        setTextSize(TypedValue.COMPLEX_UNIT_SP, KaonaUi.SMALL)
        paint.isFakeBoldText = true
        minHeight = dp(KaonaUi.CONTROL)
        setPadding(dp(14), dp(8), dp(14), dp(8))
        background = GradientDrawable().apply {
            cornerRadius = dp(11).toFloat()
            setColor(0x0FFFFFFF)
            setStroke(1, 0x1AFFFFFF)
        }
        setOnClickListener { onClick() }
    }

    /** Square icon button, 44 dp touch area, same look as the header's. */
    private fun iconButton(iconRes: Int, description: String, onClick: () -> Unit): View {
        val button = FrameLayout(activity).apply {
            background = GradientDrawable().apply {
                cornerRadius = dp(11).toFloat()
                setColor(0x0FFFFFFF)
                setStroke(1, 0x1AFFFFFF)
            }
            contentDescription = description
            isClickable = true
            isFocusable = true
            setOnClickListener { onClick() }
        }
        button.addView(ImageView(activity).apply { setImageResource(iconRes) },
            FrameLayout.LayoutParams(dp(18), dp(18), Gravity.CENTER))
        return button
    }
}
