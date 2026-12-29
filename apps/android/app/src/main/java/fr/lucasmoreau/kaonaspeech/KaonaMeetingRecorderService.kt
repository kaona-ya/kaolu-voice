package fr.lucasmoreau.kaonaspeech

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.graphics.drawable.Icon
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import java.io.ByteArrayOutputStream
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.UUID
import java.util.concurrent.CopyOnWriteArraySet
import java.util.concurrent.Executors
import kotlin.math.abs
import kotlin.math.sqrt

/**
 * Records a meeting (Réunions tab), screen off or app in the background, as a foreground service
 * of type microphone with its notification and a Stop button. Started only from the Réunions tab,
 * by the user, while the app is on screen.
 *
 * The audio is cut into passages of [PASSAGE_SEC] seconds; each one is transcribed as soon as it
 * is cut (paired computer or the phone's own keys, same rules as the dictation) and added to the
 * meeting, which is saved after every passage. A passage that could not be transcribed is kept in
 * the app's private files and can be transcribed later from the meeting. Silent passages are dropped.
 */
class KaonaMeetingRecorderService : Service() {

    companion object {
        const val ACTION_START = "fr.lucasmoreau.kaonaspeech.meeting.START"
        const val ACTION_STOP = "fr.lucasmoreau.kaonaspeech.meeting.STOP"
        const val EXTRA_TITLE = "title"
        const val EXTRA_OPEN_TAB = "open_tab"
        const val MEETINGS_TAB_INDEX = 5

        private const val CHANNEL_ID = "kaona_meetings"
        private const val NOTIF_ID = 4202
        private const val SAMPLE_RATE = 16000
        private const val PASSAGE_SEC = 30
        private const val MIN_LAST_PASSAGE_SEC = 1
        private const val MAX_MEETING_SEC = 3 * 60 * 60
        /** Peak below which a whole passage is taken as silence (16-bit samples). */
        private const val SILENCE_PEAK = 600

        data class LiveState(
            val meetingId: String?,
            val elapsedSec: Int,
            val level: Float,
            val transcribing: Int,
            val stopping: Boolean
        )

        @Volatile
        var live: LiveState = LiveState(null, 0, 0f, 0, false)
            private set

        val isActive: Boolean get() = live.meetingId != null

        private val liveListeners = CopyOnWriteArraySet<() -> Unit>()
        fun registerLiveListener(l: () -> Unit) { liveListeners.add(l) }
        fun unregisterLiveListener(l: () -> Unit) { liveListeners.remove(l) }

        /** Starts a meeting; call it from the screen, once the microphone permission is granted. */
        fun start(context: Context, title: String) {
            val i = Intent(context, KaonaMeetingRecorderService::class.java)
                .setAction(ACTION_START)
                .putExtra(EXTRA_TITLE, title)
            context.startForegroundService(i)
        }

        fun stop(context: Context) {
            context.startService(Intent(context, KaonaMeetingRecorderService::class.java).setAction(ACTION_STOP))
        }
    }

    private val mainHandler = Handler(Looper.getMainLooper())
    private val transcriber = Executors.newSingleThreadExecutor()
    private val readerThread = Executors.newSingleThreadExecutor()

    @Volatile private var recording = false
    private var audioRecord: AudioRecord? = null
    private var meetingId: String? = null
    private var startedAtMs = 0L
    private val pendingTranscriptions = java.util.concurrent.atomic.AtomicInteger(0)

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_START -> startMeeting(intent.getStringExtra(EXTRA_TITLE).orEmpty())
            ACTION_STOP -> stopMeeting()
            else -> if (!recording) stopSelf()
        }
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        if (recording) stopMeeting()
        super.onDestroy()
    }

    // ------------------------------------------------------------------ start / stop

    private fun startMeeting(rawTitle: String) {
        createChannel()
        // A foreground service must call startForeground quickly, even when it then refuses.
        if (!startInForeground()) {
            stopSelf()
            return
        }
        if (recording) return
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED ||
            KaonaSpeechEngine.isRecording
        ) {
            finishService()
            return
        }

        val minBuf = AudioRecord.getMinBufferSize(SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
        val rec = try {
            AudioRecord(
                MediaRecorder.AudioSource.MIC,
                SAMPLE_RATE,
                AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT,
                maxOf(minBuf * 4, 16384)
            )
        } catch (_: Exception) {
            null
        }
        if (rec == null || rec.state != AudioRecord.STATE_INITIALIZED) {
            rec?.release()
            finishService()
            return
        }

        val now = System.currentTimeMillis()
        val id = UUID.randomUUID().toString()
        val title = rawTitle.trim().ifEmpty { defaultTitle(now) }
        // Live first: the screen closes any "recording" meeting that is not the live one.
        publish(LiveState(id, 0, 0f, 0, false))
        KaonaMeetingStore.upsert(
            this,
            KaonaMeetingModel.Meeting(
                id = id,
                title = title,
                createdAt = KaonaMeetingModel.isoFromMs(now),
                timestampMs = now,
                durationSec = 0.0,
                participants = listOf(KaonaMeetingModel.DEFAULT_SPEAKER),
                segments = emptyList(),
                updatedAtMs = now,
                dirty = false,
                status = "recording",
                origin = "android"
            )
        )

        meetingId = id
        startedAtMs = now
        audioRecord = rec
        recording = true
        try {
            rec.startRecording()
        } catch (_: Exception) {
            recording = false
            rec.release()
            audioRecord = null
            KaonaMeetingStore.update(this) { list -> list.filter { it.id != id } }
            meetingId = null
            publish(LiveState(null, 0, 0f, 0, false))
            finishService()
            return
        }
        readerThread.execute { readLoop(rec, id) }
    }

    private fun stopMeeting() {
        val id = meetingId
        if (!recording || id == null) {
            if (!isActive) finishService()
            return
        }
        recording = false // the read loop cuts the last passage and stops
        publish(live.copy(stopping = true))
    }

    /** Runs on the reader thread: reads the microphone, cuts passages, hands them to the transcriber. */
    private fun readLoop(rec: AudioRecord, id: String) {
        val buf = ShortArray(1600) // 100 ms
        val passage = ByteArrayOutputStream(SAMPLE_RATE * 2 * PASSAGE_SEC)
        var passageStartSamples = 0L
        var totalSamples = 0L
        var peak = 0
        var lastPublish = 0L
        val bytes = ByteArray(buf.size * 2)

        while (recording) {
            val n = try {
                rec.read(buf, 0, buf.size)
            } catch (_: Exception) {
                -1
            }
            if (n < 0) break
            if (n == 0) continue
            var sumSq = 0.0
            var bi = 0
            for (i in 0 until n) {
                val s = buf[i].toInt()
                bytes[bi++] = (s and 0xFF).toByte()
                bytes[bi++] = ((s shr 8) and 0xFF).toByte()
                val a = abs(s)
                if (a > peak) peak = a
                sumSq += (s * s).toDouble()
            }
            passage.write(bytes, 0, bi)
            totalSamples += n

            val nowMs = System.currentTimeMillis()
            if (nowMs - lastPublish > 250) {
                lastPublish = nowMs
                val level = (sqrt(sumSq / n) / 6000.0).coerceIn(0.0, 1.0).toFloat()
                publish(live.copy(elapsedSec = (totalSamples / SAMPLE_RATE).toInt(), level = level))
            }

            if (totalSamples - passageStartSamples >= SAMPLE_RATE.toLong() * PASSAGE_SEC) {
                handOver(id, passage.toByteArray(), passageStartSamples, totalSamples, peak)
                passage.reset()
                passageStartSamples = totalSamples
                peak = 0
            }
            if (totalSamples >= SAMPLE_RATE.toLong() * MAX_MEETING_SEC) {
                recording = false
            }
        }

        try {
            rec.stop()
        } catch (_: Exception) {
        }
        rec.release()
        audioRecord = null
        if (totalSamples - passageStartSamples >= SAMPLE_RATE.toLong() * MIN_LAST_PASSAGE_SEC) {
            handOver(id, passage.toByteArray(), passageStartSamples, totalSamples, peak)
        }
        val durationSec = totalSamples.toDouble() / SAMPLE_RATE
        // Closes the meeting once every passage is transcribed (the transcriber runs them in order).
        transcriber.execute {
            KaonaMeetingStore.update(this) { list ->
                list.map { m ->
                    if (m.id == id) {
                        m.copy(
                            status = "completed",
                            durationSec = maxOf(durationSec, m.segments.lastOrNull()?.endSec ?: 0.0),
                            updatedAtMs = System.currentTimeMillis(),
                            dirty = true
                        )
                    } else {
                        m
                    }
                }
            }
            KaonaMeetingSync.syncAsync(this)
            mainHandler.post {
                meetingId = null
                publish(LiveState(null, 0, 0f, 0, false))
                finishService()
            }
        }
    }

    private fun handOver(id: String, pcm: ByteArray, startSamples: Long, endSamples: Long, peak: Int) {
        if (peak < SILENCE_PEAK) return
        val startSec = startSamples.toDouble() / SAMPLE_RATE
        val endSec = endSamples.toDouble() / SAMPLE_RATE
        val clock = SimpleDateFormat("HH:mm:ss", Locale.ROOT).format(Date(startedAtMs + (startSec * 1000).toLong()))
        publish(live.copy(transcribing = pendingTranscriptions.incrementAndGet()))
        transcriber.execute {
            val wav = KaonaSpeechEngine.buildWavHeader(pcm, SAMPLE_RATE)
            val outcome = try {
                KaonaSpeechEngine.transcribeMeetingPassageBlocking(this, wav)
            } catch (_: Exception) {
                null
            }
            val text = outcome?.text?.trim().orEmpty()
            if (outcome != null && outcome.ok && text.isNotEmpty()) {
                // Not saved (full storage): keep the audio, like a passage that was not transcribed.
                if (!appendSegment(this, id, startSec, endSec, clock, text)) keepPassage(this, id, (startSec * 1000).toLong(), wav)
            } else if (outcome == null || outcome.errorMessage != KaonaI18n.t(this, "no_speech")) {
                keepPassage(this, id, (startSec * 1000).toLong(), wav)
            }
            publish(live.copy(transcribing = pendingTranscriptions.decrementAndGet()))
        }
    }

    private fun finishService() {
        try {
            stopForeground(STOP_FOREGROUND_REMOVE)
        } catch (_: Exception) {
        }
        stopSelf()
    }

    private fun publish(state: LiveState) {
        live = state
        mainHandler.post { for (l in liveListeners) l() }
    }

    private fun defaultTitle(ms: Long): String {
        val date = KaonaI18n.date(this, "dMMMHm", ms)
        return "${KaonaI18n.t(this, "meeting_default_title")} · $date"
    }

    // ------------------------------------------------------------------ notification

    private fun createChannel() {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.createNotificationChannel(
            NotificationChannel(CHANNEL_ID, KaonaI18n.t(this, "meeting_notif_channel"), NotificationManager.IMPORTANCE_LOW)
                .apply { setShowBadge(false) }
        )
    }

    private fun startInForeground(): Boolean {
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        val open = PendingIntent.getActivity(
            this, 300,
            Intent(this, MainActivity::class.java)
                .putExtra(EXTRA_OPEN_TAB, MEETINGS_TAB_INDEX)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP),
            flags
        )
        val stop = PendingIntent.getService(
            this, 301, Intent(this, KaonaMeetingRecorderService::class.java).setAction(ACTION_STOP), flags
        )
        val icon = Icon.createWithResource(this, R.drawable.ic_kaona_orb)
        val notif = Notification.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_kaona_orb)
            .setContentTitle(KaonaI18n.t(this, "meeting_notif_title"))
            .setContentText(KaonaI18n.t(this, "meeting_notif_body"))
            .setContentIntent(open)
            .setOngoing(true)
            .addAction(Notification.Action.Builder(icon, KaonaI18n.t(this, "meeting_stop"), stop).build())
            .build()
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                startForeground(NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
            } else {
                startForeground(NOTIF_ID, notif)
            }
            true
        } catch (_: Exception) {
            false
        }
    }
}

/** Adds a transcribed passage to a meeting, in time order. Shared by the recorder and the retry. */
internal fun appendSegment(context: Context, meetingId: String, startSec: Double, endSec: Double, clock: String, text: String): Boolean =
    KaonaMeetingStore.update(context) { list ->
        list.map { m ->
            if (m.id != meetingId) {
                m
            } else {
                val seg = KaonaMeetingModel.Segment(
                    id = "${meetingId}_${(startSec * 1000).toLong()}",
                    startSec = startSec,
                    endSec = endSec,
                    clockTime = clock,
                    speaker = KaonaMeetingModel.DEFAULT_SPEAKER,
                    text = text
                )
                val segs = (m.segments.filter { it.id != seg.id } + seg).sortedBy { it.startSec }
                m.copy(
                    segments = segs,
                    durationSec = maxOf(m.durationSec, endSec),
                    updatedAtMs = maxOf(System.currentTimeMillis(), m.updatedAtMs + 1),
                    dirty = m.status == "completed" || m.dirty
                )
            }
        }
    }

/** Keeps a passage that could not be transcribed, to try again later from the meeting. */
internal fun keepPassage(context: Context, meetingId: String, startMs: Long, wav: ByteArray) {
    try {
        val dir = KaonaMeetingStore.audioDir(context, meetingId)
        dir.mkdirs()
        File(dir, "$startMs.wav").writeBytes(wav)
        KaonaMeetingStore.update(context) { list ->
            list.map { m -> if (m.id == meetingId) m.copy(pendingPassages = KaonaMeetingStore.pendingPassageFiles(context, meetingId).size) else m }
        }
    } catch (_: Exception) {
    }
}

/** Tries again the passages of a meeting that were not transcribed. Runs in the background. */
internal object KaonaMeetingRetry {
    private val executor = Executors.newSingleThreadExecutor()
    private val mainHandler = Handler(Looper.getMainLooper())

    fun retry(context: Context, meetingId: String, onDone: (done: Int, left: Int) -> Unit) {
        val appCtx = context.applicationContext
        executor.execute {
            var done = 0
            val startedAt = KaonaMeetingStore.get(appCtx, meetingId)?.let {
                KaonaMeetingModel.msFromIso(it.createdAt, it.timestampMs)
            } ?: 0L
            for (f in KaonaMeetingStore.pendingPassageFiles(appCtx, meetingId)) {
                val startMs = f.name.removeSuffix(".wav").toLongOrNull() ?: continue
                val wav = try {
                    f.readBytes()
                } catch (_: Exception) {
                    continue
                }
                val outcome = try {
                    KaonaSpeechEngine.transcribeMeetingPassageBlocking(appCtx, wav)
                } catch (_: Exception) {
                    null
                }
                val noSpeech = outcome != null && !outcome.ok && outcome.errorMessage == KaonaI18n.t(appCtx, "no_speech")
                if (outcome != null && outcome.ok && outcome.text.isNotBlank()) {
                    val startSec = startMs / 1000.0
                    val endSec = startSec + maxOf(0, wav.size - 44) / (2.0 * 16000)
                    val clock = SimpleDateFormat("HH:mm:ss", Locale.ROOT).format(Date(startedAt + startMs))
                    // The waiting audio goes only once its text is on disk.
                    if (appendSegment(appCtx, meetingId, startSec, endSec, clock, outcome.text.trim())) {
                        f.delete()
                        done++
                    }
                } else if (noSpeech) {
                    f.delete()
                }
            }
            val left = KaonaMeetingStore.pendingPassageFiles(appCtx, meetingId).size
            KaonaMeetingStore.update(appCtx) { list ->
                list.map { m -> if (m.id == meetingId && m.pendingPassages != left) m.copy(pendingPassages = left) else m }
            }
            if (done > 0) KaonaMeetingSync.syncAsync(appCtx)
            mainHandler.post { onDone(done, left) }
        }
    }
}
