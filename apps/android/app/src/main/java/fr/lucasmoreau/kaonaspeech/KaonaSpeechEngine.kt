package fr.lucasmoreau.kaonaspeech

import android.content.Context
import android.content.Intent
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.DataOutputStream
import java.io.IOException
import java.net.HttpURLConnection
import java.net.InetSocketAddress
import java.net.Socket
import java.net.URL
import java.util.Locale
import java.util.UUID
import java.util.concurrent.Callable
import java.util.concurrent.CopyOnWriteArraySet
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * Core Kaolu Voice Audio Capture, Spectrum Analyzer, Deterministic Rules,
 * Post-Dictation Auto-Learn Diff Detector & Triple Transcription Router:
 *  1. PC ContinuityMic Gateway (LAN / VPN Whisper GPU)
 *  2. Autonomous Mobile Cloud AI (Gemini 2.5 Flash / Groq Whisper / OpenAI Whisper)
 *  3. 100% Strict Local Mode (LAN/VPN PC GPU or Android offline SpeechRecognizer)
 */
object KaonaSpeechEngine {

    /** How long the paired computer has to answer, before a dictation as when it is sent. */
    private const val PC_CONNECT_MS = 1500
    private const val SAMPLE_RATE = 16000

    /** How long the paired computer, or the phone itself, is left aside after it could not write a password down. */
    private const val ASIDE_MS = 5 * 60_000L

    /** About 0.12 s of 16 kHz 16-bit sound: nothing is said in less. */
    private const val MIN_SOUND_BYTES = 4000
    private val mainHandler = Handler(Looper.getMainLooper())
    private val worker = Executors.newCachedThreadPool()

    @Volatile
    private var activeRecording: Boolean = false
    private var audioRecord: AudioRecord? = null
    private val pcmStream = ByteArrayOutputStream()

    // Used when Strict Local falls back to Android on-device offline SpeechRecognizer
    @Volatile
    private var usingOfflineSpeechRecognizer: Boolean = false
    private var speechRecognizer: SpeechRecognizer? = null
    private var offlinePartialText: String = ""
    private var offlineFinalCallback: ((TranscriptionOutcome) -> Unit)? = null
    private var offlineStartMs: Long = 0L
    private var offlineTargetApp: String = "Android"
    private var offlineSaveToHistory: Boolean = false

    private val dismissedAutoLearnOriginals = HashSet<String>()

    data class TranscriptionOutcome(
        val ok: Boolean,
        val text: String,
        val routeUsed: String,
        val latencyMs: Int,
        val deliveredToPc: Boolean = false,
        val errorMessage: String = "",
        /** No engine received it: [sendAgain] sends the same dictation. */
        val kept: Boolean = false,
        /** The status the online service refused with, 0 otherwise. */
        val refusedCode: Int = 0
    )

    /** Also true when the recognition of the phone ended by itself: its words wait for [stopAndTranscribe]. */
    val isRecording: Boolean
        get() = activeRecording || offlineEndedEarly != null

    private class Recorded(val number: Int, val wavBytes: ByteArray, val targetApp: String, val toHistory: Boolean)

    /** The last dictation that was not written down. */
    private val kept = KaonaKeptDictation().apply {
        onChange = { mainHandler.post { keptListeners.forEach { it() } } }
    }
    private val keptListeners = CopyOnWriteArraySet<() -> Unit>()

    /** The keyboard and the bubble offer the same dictation: each one is told when the other sends or removes it. */
    fun registerKeptListener(listener: () -> Unit) {
        keptListeners.add(listener)
    }

    fun unregisterKeptListener(listener: () -> Unit) {
        keptListeners.remove(listener)
    }

    val hasKeptDictation: Boolean
        get() = kept.waits

    fun forgetKeptDictation() = kept.forget()

    /** The words of an ordinary dictation came in front of a password field: they wait for [sendAgain]. */
    fun keepWords(outcome: TranscriptionOutcome, targetApp: String) {
        if (!outcome.ok || outcome.deliveredToPc || outcome.text.isBlank()) return
        kept.keepWritten(dictationNumber.get(), outcome.text, targetApp)
    }

    /** The app the dictation under way started in. */
    private var recordingTargetApp: String = "Android"

    @Volatile
    private var offlineEndedEarly: TranscriptionOutcome? = null

    /** The dictation under way started in a password field. */
    @Volatile
    private var privateRecording: Boolean = false

    val isPrivateRecording: Boolean
        get() = privateRecording

    private val starts = AtomicInteger()

    /** Which dictation is under way, or null: the one that began it may not be the one that stops it. */
    val underWay: Int?
        get() = if (isRecording) starts.get() else null

    /** When the paired computer could not write a password down, and the phone could do it instead. */
    @Volatile
    private var computerAsideSince: Long? = null

    /** When the phone did not have the language of a password. */
    @Volatile
    private var phoneAsideSince: Long? = null

    private fun isAside(since: Long?): Boolean = since != null && SystemClock.elapsedRealtime() - since < ASIDE_MS

    /** The phone can write a password down with its on-device recognition. */
    private fun phoneListens(context: Context): Boolean =
        !isAside(phoneAsideSince) && KaonaPhoneRecognition.listensOnDevice(context)

    /** Changes at each dictation: an answer that comes late never stops the next one. */
    private val dictationNumber = AtomicInteger()

    /**
     * Checks whether a host belongs strictly to RFC1918 LAN, loopback, mDNS (.local),
     * or mesh-VPN (100.64.0.0/10) address — safe for 100% Strict Local Mode.
     */
    fun isPrivateLanOrTailscaleHost(hostOrUrl: String): Boolean {
        val raw = hostOrUrl.trim().lowercase(Locale.ROOT)
        if (raw.isEmpty()) return false
        val host = try {
            if (raw.startsWith("http://") || raw.startsWith("https://")) {
                Uri.parse(raw).host?.lowercase(Locale.ROOT).orEmpty()
            } else {
                raw.substringBefore(':').substringBefore('/')
            }
        } catch (_: Exception) {
            raw
        }
        if (host.isEmpty()) return false
        if (host == "localhost" || host == "127.0.0.1" || host.endsWith(".local") || host.endsWith(".ts.net")) {
            return true
        }
        val parts = host.split('.')
        if (parts.size == 4 && parts.all { it.toIntOrNull() in 0..255 }) {
            val a = parts[0].toInt()
            val b = parts[1].toInt()
            if (a == 10) return true
            if (a == 192 && b == 168) return true
            if (a == 172 && b in 16..31) return true
            // Seule la plage 100.64.0.0/10 (CGNAT, VPN maillé) est privée ; le reste de
            // 100.0.0.0/8 est routé sur Internet.
            if (a == 100 && b in 64..127) return true
        }
        return false
    }

    /**
     * Starts 16 kHz mono PCM voice capture (or Android offline SpeechRecognizer if Strict Local
     * is active without a reachable LAN/VPN PC gateway).
     * [isPrivate]: started in a password field. Android's recognizer can end by itself, before
     * [stopAndTranscribe] says so. While a dictation waits, an ordinary one does not start: [onError] says why.
     */
    fun startRecording(
        context: Context,
        targetApp: String,
        isPrivate: Boolean = false,
        onLevels: (FloatArray) -> Unit,
        onError: (String) -> Unit
    ): Boolean {
        if (activeRecording) return true
        // Words the phone recognized, for which Stop was not pressed, wait too.
        if (!isPrivate && offlineEndedEarly != null && !kept.waits) keepRecording(context) {}
        if (kept.refuses(isPrivate)) {
            onError(KaonaI18n.t(context, if (kept.waits) "dictation_kept" else "transcribing"))
            return false
        }
        starts.incrementAndGet()
        offlineEndedEarly = null
        privateRecording = isPrivate
        recordingTargetApp = targetApp
        val appCtx = context.applicationContext
        val strictLocal = KaonaConfigStore.isStrictLocalOnly(appCtx)
        val cont = KaonaConfigStore.getContinuityConfig(appCtx)

        val hasLocalPcCandidate = cont.hasGateway && (
            isPrivateLanOrTailscaleHost(cont.host) || isPrivateLanOrTailscaleHost(cont.tailscaleUrl)
            )

        // Nothing can write it down: said before they speak.
        val engine = if (isPrivate) {
            KaonaDictationPlan.engineOfPassword(
                hasComputer = if (strictLocal) hasLocalPcCandidate else cont.hasGateway,
                computerFailed = isAside(computerAsideSince),
                phoneListens = phoneListens(appCtx)
            )
        } else {
            KaonaDictationPlan.engine(KaonaConfigStore.getRoutingMode(appCtx), cont.hasGateway, cloudReady(appCtx))
        }
        if ((isPrivate || !strictLocal) && engine == KaonaDictationPlan.Engine.NONE) {
            onError(if (isPrivate) KaonaI18n.t(appCtx, "password_engine") else noEngine(appCtx, computerSilent = false))
            return false
        }

        // If Strict Local is ON and no LAN/VPN PC is configured, use Android Offline SpeechRecognizer directly
        if (engine == KaonaDictationPlan.Engine.ONLY_PHONE || (!isPrivate && strictLocal && !hasLocalPcCandidate)) {
            return startAndroidOfflineRecognizer(appCtx, targetApp, isPrivate, onLevels, onError)
        }

        val number = dictationNumber.incrementAndGet()

        // If Strict Local is ON and PC is configured, verify fast TCP reachability (450 ms);
        // if PC is asleep/away, gracefully fall back to Android Offline SpeechRecognizer!
        if (!isPrivate && strictLocal && hasLocalPcCandidate) {
            // Start AudioRecord immediately so zero initial syllables are clipped,
            // and if PC turns out unreachable at stop-time we notify cleanly — OR if SpeechRecognizer is available,
            // check fast socket in background right now.
            worker.execute {
                val reachable = quickTcpCheck(cont)
                if (!reachable && activeRecording && !usingOfflineSpeechRecognizer) {
                    mainHandler.post {
                        if (activeRecording && dictationNumber.get() == number) {
                            activeRecording = false
                            stopRawAudioRecordQuietly()
                            startAndroidOfflineRecognizer(appCtx, targetApp, false, onLevels, onError)
                        }
                    }
                }
            }
        }

        val minBuf = AudioRecord.getMinBufferSize(
            SAMPLE_RATE,
            AudioFormat.CHANNEL_IN_MONO,
            AudioFormat.ENCODING_PCM_16BIT
        )
        if (minBuf <= 0) {
            onError(KaonaI18n.t(appCtx, "mic_failed"))
            return false
        }

        return try {
            val rec = AudioRecord(
                MediaRecorder.AudioSource.VOICE_RECOGNITION,
                SAMPLE_RATE,
                AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT,
                max(minBuf * 2, 8192)
            )
            if (rec.state != AudioRecord.STATE_INITIALIZED) {
                rec.release()
                onError(KaonaI18n.t(appCtx, "mic_failed"))
                return false
            }

            synchronized(pcmStream) {
                pcmStream.reset()
            }
            usingOfflineSpeechRecognizer = false
            rec.startRecording()
            audioRecord = rec
            activeRecording = true
            if ((isPrivate || !strictLocal) && engine == KaonaDictationPlan.Engine.ONLY_COMPUTER) {
                stopIfComputerCannot(appCtx, cont, isPrivate, number, onError)
            }

            worker.execute {
                val shortBuf = ShortArray(512) // ~32 ms @ 16 kHz -> ~31 fps spectrum
                val byteChunk = ByteArray(1024)
                while (activeRecording && !usingOfflineSpeechRecognizer) {
                    val readShorts = try {
                        rec.read(shortBuf, 0, shortBuf.size)
                    } catch (_: Exception) {
                        -1
                    }
                    if (readShorts > 0) {
                        var bi = 0
                        for (i in 0 until readShorts) {
                            val s = shortBuf[i].toInt()
                            byteChunk[bi++] = (s and 0xFF).toByte()
                            byteChunk[bi++] = ((s shr 8) and 0xFF).toByte()
                        }
                        synchronized(pcmStream) {
                            pcmStream.write(byteChunk, 0, bi)
                        }
                        val bars = compute16BandLevels(shortBuf, readShorts)
                        mainHandler.post { onLevels(bars) }
                    }
                }
            }
            true
        } catch (se: SecurityException) {
            onError(KaonaI18n.t(appCtx, "mic_missing"))
            false
        } catch (_: Exception) {
            onError(KaonaI18n.t(appCtx, "mic_failed"))
            false
        }
    }

    /**
     * Only the computer can write this dictation down: asks it while the person starts speaking, so that
     * nothing is cut when it answers, and stops at once when it does not.
     */
    private fun stopIfComputerCannot(
        appCtx: Context,
        cont: KaonaConfigStore.ContinuityConfig,
        isPrivate: Boolean,
        number: Int,
        onError: (String) -> Unit
    ) {
        worker.execute {
            val problem = computerProblem(appCtx, cont, isPrivate) ?: return@execute
            mainHandler.post {
                if (activeRecording && dictationNumber.get() == number) {
                    cancelRecording()
                    onError(problem)
                }
            }
        }
    }

    /** Why the paired computer cannot write a dictation down now, or null when it can. */
    private fun computerProblem(context: Context, cont: KaonaConfigStore.ContinuityConfig, isPrivate: Boolean): String? {
        val urls = buildPcCandidateUrls(cont, strictLocalOnly = KaonaConfigStore.isStrictLocalOnly(context))
        if (!isPrivate) {
            val answers = atOnce(urls) { answersOnNetwork(it, cont, PC_CONNECT_MS) }.any { it }
            return if (answers) null else noEngine(context, computerSilent = true)
        }
        val auth = gatewayAuth(context, cont) ?: return passwordProblem(context, mustUpdate = false)
        val pings = atOnce(urls) { pingBlocking(context, it, auth, PC_CONNECT_MS) }.filterNotNull()
        if (pings.any { KaonaPcDictation.keepsNothingOfPrivateDictations(it) }) {
            computerAsideSince = null
            return null
        }
        return passwordProblem(context, mustUpdate = pings.isNotEmpty())
    }

    /**
     * What to say when the paired computer cannot write a password down. The phone listens the next time, if it
     * can: what was already said is not guessed. [mustUpdate]: the computer answers, and would keep it.
     */
    private fun passwordProblem(context: Context, mustUpdate: Boolean): String {
        if (phoneListens(context)) {
            computerAsideSince = SystemClock.elapsedRealtime()
            return KaonaI18n.t(context, "password_phone_next")
        }
        return KaonaI18n.t(context, if (mustUpdate) "pc_private_update" else "password_engine")
    }

    private fun <T> atOnce(urls: List<String>, ask: (String) -> T): List<T> =
        urls.map { url -> worker.submit(Callable { ask(url) }) }.map { it.get() }

    /** What to do so that a dictation can be written down. [computerSilent]: the paired computer was asked. */
    private fun noEngine(context: Context, computerSilent: Boolean): String {
        val cloud = cloudRefusal(context)
        if (!computerSilent) return cloud ?: KaonaI18n.t(context, "engine_none")
        return KaonaI18n.t(context, "pc_no_answer") + " " + (cloud ?: KaonaI18n.t(context, "engine_add_key"))
    }

    private fun startAndroidOfflineRecognizer(
        appCtx: Context,
        targetApp: String,
        isPrivate: Boolean,
        onLevels: (FloatArray) -> Unit,
        onError: (String) -> Unit
    ): Boolean {
        val listens = if (isPrivate) KaonaPhoneRecognition.listensOnDevice(appCtx) else SpeechRecognizer.isRecognitionAvailable(appCtx)
        if (!listens) {
            onError(KaonaI18n.t(appCtx, if (isPrivate) "password_engine" else "recognizer_none"))
            return false
        }
        activeRecording = true
        usingOfflineSpeechRecognizer = true
        offlinePartialText = ""
        offlineTargetApp = targetApp
        offlineStartMs = System.currentTimeMillis()
        val number = dictationNumber.incrementAndGet()

        mainHandler.post {
            try {
                speechRecognizer?.destroy()
                val sr = KaonaPhoneRecognition.create(appCtx, onDevice = isPrivate)
                speechRecognizer = sr
                sr.setRecognitionListener(object : RecognitionListener {
                    override fun onReadyForSpeech(params: Bundle?) {}
                    override fun onBeginningOfSpeech() {}
                    override fun onRmsChanged(rmsdB: Float) {
                        val norm = ((rmsdB + 2f) / 12f).coerceIn(0.08f, 1.0f)
                        val bars = FloatArray(16) { idx ->
                            val centerWeight = 1f - abs(idx - 7.5f) / 8.5f
                            val jitter = 0.78f + 0.28f * sin(System.currentTimeMillis() * 0.015 + idx * 0.7).toFloat()
                            (norm * (0.45f + 0.55f * centerWeight) * jitter).coerceIn(0.08f, 1.0f)
                        }
                        onLevels(bars)
                    }

                    override fun onBufferReceived(buffer: ByteArray?) {}
                    override fun onEndOfSpeech() {}
                    override fun onError(error: Int) {
                        if (dictationNumber.get() == number) {
                            val cannot = isPrivate && KaonaPhoneRecognition.lacksLanguage(error)
                            if (cannot) phoneAsideSince = SystemClock.elapsedRealtime()
                            val silent = if (cannot) "password_engine" else "no_speech"
                            offlineEnded(appCtx, sr, offlinePartialText, isPrivate, onError, silent)
                        } else {
                            keptWordsEnded(appCtx, sr, number, "")
                        }
                    }

                    override fun onResults(results: Bundle?) {
                        val words = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                            ?.firstOrNull()?.trim().orEmpty()
                        if (dictationNumber.get() == number) {
                            val said = words.ifBlank { offlinePartialText }
                            offlineEnded(appCtx, sr, said, isPrivate, onError)
                        } else {
                            keptWordsEnded(appCtx, sr, number, words)
                        }
                    }

                    override fun onPartialResults(partialResults: Bundle?) {
                        val p = partialResults?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                            ?.firstOrNull()?.trim().orEmpty()
                        if (p.isNotBlank() && dictationNumber.get() == number) offlinePartialText = p
                    }

                    override fun onEvent(eventType: Int, params: Bundle?) {}
                })

                val langCode = KaonaI18n.resolveLocale(appCtx)
                val bcp47 = localeToBcp47(langCode)
                val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                    putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                    putExtra(RecognizerIntent.EXTRA_LANGUAGE, bcp47)
                    putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
                    putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
                }
                sr.startListening(intent)
            } catch (_: Exception) {
                activeRecording = false
                usingOfflineSpeechRecognizer = false
                onError(KaonaI18n.t(appCtx, "recognizer_failed"))
            }
        }
        return true
    }

    /** The recognition of the phone is over: stopped by the person, or by itself. */
    private fun offlineEnded(
        appCtx: Context,
        sr: SpeechRecognizer,
        words: String,
        isPrivate: Boolean,
        onError: (String) -> Unit,
        silent: String = "no_speech"
    ) {
        val cb = offlineFinalCallback
        offlineFinalCallback = null
        activeRecording = false
        usingOfflineSpeechRecognizer = false
        offlinePartialText = ""
        try {
            sr.destroy()
        } catch (_: Exception) {
        }
        speechRecognizer = null
        val text = cleaned(appCtx, words, isPrivate)
        val outcome = TranscriptionOutcome(
            ok = text.isNotBlank(),
            text = text,
            routeUsed = "android-offline",
            latencyMs = (System.currentTimeMillis() - offlineStartMs).toInt(),
            errorMessage = if (text.isBlank()) KaonaI18n.t(appCtx, silent) else ""
        )
        when {
            cb != null -> {
                if (outcome.ok && offlineSaveToHistory) {
                    KaonaConfigStore.addHistory(appCtx, text, offlineTargetApp, outcome.routeUsed, outcome.latencyMs)
                }
                cb(outcome)
            }
            KaonaDictationPlan.waitsForStop(isPrivate) -> offlineEndedEarly = outcome
            else -> onError(outcome.errorMessage.ifBlank { KaonaI18n.t(appCtx, "recognizer_failed") })
        }
    }

    /** Called when the phone's recognition of a kept dictation is over, with or without more words. */
    private var onKeptWords: () -> Unit = {}

    /**
     * Stops listening before Stop was pressed: what was said waits for [sendAgain]. A dictation made in a
     * password field is forgotten. [onLastWords]: the phone's recognition is over.
     */
    fun keepRecording(context: Context, onLastWords: () -> Unit) {
        val appCtx = context.applicationContext
        val ended = offlineEndedEarly
        val number = dictationNumber.get()
        if (privateRecording || !isRecording) {
            cancelRecording()
        } else if (ended != null) {
            cancelRecording()
            kept.keepWords(number, ended.text, recordingTargetApp, complete = true)
        } else if (usingOfflineSpeechRecognizer) {
            kept.keepWords(number, applyLocalKaonaRules(appCtx, offlinePartialText), recordingTargetApp, complete = false)
            onKeptWords = onLastWords
            dictationNumber.incrementAndGet()
            activeRecording = false
            usingOfflineSpeechRecognizer = false
            offlinePartialText = ""
            offlineFinalCallback = null
            mainHandler.post {
                val sr = speechRecognizer
                try {
                    sr?.stopListening()
                } catch (_: Exception) {
                }
                mainHandler.postDelayed({ keptWordsEnded(appCtx, sr, number, "") }, 3500L)
            }
        } else {
            val sound = synchronized(pcmStream) { pcmStream.toByteArray() }
            cancelRecording()
            if (sound.size >= MIN_SOUND_BYTES) {
                kept.keepSound(number, buildWavHeader(sound, SAMPLE_RATE), recordingTargetApp, toHistory = true)
            }
        }
    }

    private fun keptWordsEnded(appCtx: Context, sr: SpeechRecognizer?, number: Int, words: String) {
        try {
            sr?.destroy()
        } catch (_: Exception) {
        }
        if (speechRecognizer === sr) speechRecognizer = null
        if (kept.lastWords(number, applyLocalKaonaRules(appCtx, words))) onKeptWords()
    }

    /** Stops the dictation under way and forgets all of it. */
    fun cancelRecording() {
        dictationNumber.incrementAndGet()
        activeRecording = false
        privateRecording = false
        offlineEndedEarly = null
        offlinePartialText = ""
        offlineFinalCallback = null
        stopRawAudioRecordQuietly()
        if (usingOfflineSpeechRecognizer) {
            usingOfflineSpeechRecognizer = false
            mainHandler.post {
                try {
                    speechRecognizer?.cancel()
                    speechRecognizer?.destroy()
                } catch (_: Exception) {
                }
                speechRecognizer = null
            }
        }
        synchronized(pcmStream) {
            pcmStream.reset()
        }
    }

    private fun stopRawAudioRecordQuietly() {
        val rec = audioRecord
        audioRecord = null
        if (rec != null) {
            try {
                rec.stop()
            } catch (_: Exception) {
            }
            try {
                rec.release()
            } catch (_: Exception) {
            }
        }
    }

    /**
     * Stops active recording and routes audio through the configured Kaolu Voice pipeline.
     * [isPrivate]: dictated into a password field. Kept neither here nor on the paired computer, and not
     * handed over when the caller does not know that it is private.
     */
    fun stopAndTranscribe(
        context: Context,
        targetApp: String,
        saveToHistory: Boolean = true,
        isPrivate: Boolean = false,
        onComplete: (TranscriptionOutcome) -> Unit
    ) {
        val appCtx = context.applicationContext
        val keeps = saveToHistory && !isPrivate
        if (!KaonaDictationPlan.handsOver(startedPrivate = privateRecording, stoppedPrivate = isPrivate)) cancelRecording()
        if (!activeRecording) {
            val ended = offlineEndedEarly
            offlineEndedEarly = null
            if (ended != null && ended.ok && keeps) {
                KaonaConfigStore.addHistory(appCtx, ended.text, targetApp, ended.routeUsed, ended.latencyMs)
            }
            mainHandler.post {
                onComplete(ended ?: TranscriptionOutcome(false, "", "none", 0, errorMessage = KaonaI18n.t(appCtx, "no_speech")))
            }
            return
        }

        if (usingOfflineSpeechRecognizer) {
            val number = dictationNumber.get()
            offlineSaveToHistory = keeps
            offlineFinalCallback = onComplete
            mainHandler.post {
                try {
                    speechRecognizer?.stopListening()
                } catch (_: Exception) {
                    onComplete(TranscriptionOutcome(false, "", "android-offline", 0, errorMessage = KaonaI18n.t(appCtx, "recognizer_failed")))
                }
                // Safety timeout in case OEM recognizer doesn't fire onResults promptly
                mainHandler.postDelayed({
                    val pendingCb = offlineFinalCallback
                    if (pendingCb != null && dictationNumber.get() == number) {
                        offlineFinalCallback = null
                        activeRecording = false
                        usingOfflineSpeechRecognizer = false
                        val txt = cleaned(appCtx, offlinePartialText, isPrivate)
                        offlinePartialText = ""
                        val elapsed = (System.currentTimeMillis() - offlineStartMs).toInt()
                        try {
                            speechRecognizer?.destroy()
                        } catch (_: Exception) {
                        }
                        speechRecognizer = null
                        if (txt.isNotBlank() && keeps) {
                            KaonaConfigStore.addHistory(appCtx, txt, targetApp, "android-offline", elapsed)
                        }
                        pendingCb(
                            TranscriptionOutcome(
                                ok = txt.isNotBlank(),
                                text = txt,
                                routeUsed = "android-offline",
                                latencyMs = elapsed,
                                errorMessage = if (txt.isBlank()) KaonaI18n.t(appCtx, "no_speech") else ""
                            )
                        )
                    }
                }, 3500L)
            }
            return
        }

        activeRecording = false
        stopRawAudioRecordQuietly()

        val pcmBytes: ByteArray
        synchronized(pcmStream) {
            pcmBytes = pcmStream.toByteArray()
            pcmStream.reset()
        }

        if (pcmBytes.size < MIN_SOUND_BYTES) {
            mainHandler.post {
                onComplete(
                    TranscriptionOutcome(
                        ok = false,
                        text = "",
                        routeUsed = "short",
                        latencyMs = 0,
                        errorMessage = KaonaI18n.t(appCtx, "no_speech")
                    )
                )
            }
            return
        }

        val number = dictationNumber.get()
        worker.execute {
            val recorded = Recorded(number, buildWavHeader(pcmBytes, SAMPLE_RATE), targetApp, keeps)
            transcribeRecorded(appCtx, recorded, isPrivate, onComplete)
        }
    }

    /** Sends again the dictation that waits. One the phone already wrote down is given as it is. */
    fun sendAgain(context: Context, onComplete: (TranscriptionOutcome) -> Unit) {
        val again = kept.take() ?: return
        val appCtx = context.applicationContext
        if (again.sound == null) {
            if (again.toHistory) KaonaConfigStore.addHistory(appCtx, again.words, again.targetApp, "android-offline", 0)
            mainHandler.post { onComplete(TranscriptionOutcome(true, again.words, "android-offline", 0)) }
            return
        }
        worker.execute {
            val recorded = Recorded(again.number, again.sound, again.targetApp, again.toHistory)
            transcribeRecorded(appCtx, recorded, false, onComplete)
        }
    }

    private fun transcribeRecorded(
        appCtx: Context,
        recorded: Recorded,
        isPrivate: Boolean,
        onComplete: (TranscriptionOutcome) -> Unit
    ) {
        val t0 = System.currentTimeMillis()
        val outcome =
            if (isPrivate) transcribePasswordBlocking(appCtx, recorded.wavBytes, recorded.targetApp, t0)
            else routeAndTranscribeBlocking(appCtx, recorded.wavBytes, recorded.targetApp, t0)
        if (outcome.ok && outcome.text.isNotBlank() && recorded.toHistory) {
            KaonaConfigStore.addHistory(appCtx, outcome.text, recorded.targetApp, outcome.routeUsed, outcome.latencyMs)
        }
        val heardNothing = outcome.errorMessage == KaonaI18n.t(appCtx, "no_speech")
        val stays = KaonaDictationPlan.keeps(outcome.ok, heardNothing, isPrivate) &&
            kept.keepSound(recorded.number, recorded.wavBytes, recorded.targetApp, recorded.toHistory)
        mainHandler.post { onComplete(outcome.copy(kept = stays)) }
    }

    /** The sound of a password goes to the paired computer, which keeps nothing of it, or to no one. */
    private fun transcribePasswordBlocking(
        context: Context,
        wavBytes: ByteArray,
        targetApp: String,
        t0: Long
    ): TranscriptionOutcome {
        val cont = KaonaConfigStore.getContinuityConfig(context)
        val lang = KaonaI18n.resolveLocale(context)
        var mustUpdate = false
        for (baseUrl in buildPcCandidateUrls(cont, strictLocalOnly = KaonaConfigStore.isStrictLocalOnly(context))) {
            val pcRes = transcribeViaPcGateway(
                context, baseUrl, cont, wavBytes, targetApp, lang, connectTimeoutMs = PC_CONNECT_MS, isPrivate = true
            ) ?: continue
            if (pcRes.routeUsed != "pc:update") return pcRes
            mustUpdate = true
        }
        return TranscriptionOutcome(
            ok = false,
            text = "",
            routeUsed = "password",
            latencyMs = (System.currentTimeMillis() - t0).toInt(),
            errorMessage = passwordProblem(context, mustUpdate)
        )
    }

    /** An ordinary dictation: see [transcribePasswordBlocking] for the other ones. */
    private fun routeAndTranscribeBlocking(
        context: Context,
        wavBytes: ByteArray,
        targetApp: String,
        t0: Long
    ): TranscriptionOutcome {
        val strictLocal = KaonaConfigStore.isStrictLocalOnly(context)
        val routingMode = KaonaConfigStore.getRoutingMode(context)
        val cont = KaonaConfigStore.getContinuityConfig(context)
        val lang = KaonaI18n.resolveLocale(context)

        // 1. Strict Local Mode: ONLY private LAN / VPN ContinuityMic PC allowed here (zero cloud)
        if (strictLocal || routingMode == "strict_local") {
            val candidateUrls = buildPcCandidateUrls(cont, strictLocalOnly = true)
            for (baseUrl in candidateUrls) {
                val pcRes = transcribeViaPcGateway(
                    context, baseUrl, cont, wavBytes, targetApp, lang, connectTimeoutMs = 2500
                )
                if (pcRes != null) return pcRes
            }
            return TranscriptionOutcome(
                ok = false,
                text = "",
                routeUsed = "strict_local",
                latencyMs = (System.currentTimeMillis() - t0).toInt(),
                errorMessage = KaonaI18n.t(context, "pc_no_answer")
            )
        }

        // 2. Hybrid Auto Mode: try PC ContinuityMic Gateway first (1500 ms fast connect timeout), then Cloud AI
        if (routingMode == "auto_hybrid" && cont.hasGateway) {
            val candidateUrls = buildPcCandidateUrls(cont, strictLocalOnly = false)
            for (baseUrl in candidateUrls) {
                val pcRes = transcribeViaPcGateway(
                    context, baseUrl, cont, wavBytes, targetApp, lang, connectTimeoutMs = PC_CONNECT_MS
                )
                if (pcRes != null && (pcRes.ok || pcRes.deliveredToPc)) {
                    return pcRes
                }
                // Pairing revoked on the PC (and forgotten here): no other address to try.
                if (pcRes?.routeUsed == "pc:unpaired") break
            }
        }

        // 3. Standalone Autonomous Mobile Cloud AI (Gemini -> Groq Whisper -> OpenAI Whisper)
        val cloud = transcribeViaAutonomousCloudAi(context, wavBytes, lang, t0)
        if (cloud.routeUsed !in setOf("unconfigured", "cloud:off")) return cloud
        val computerAsked = routingMode == "auto_hybrid" && cont.hasGateway
        return cloud.copy(errorMessage = noEngine(context, computerSilent = computerAsked))
    }

    /**
     * Transcribes one passage of a meeting (Réunions tab): same routes and same Strict Local rule
     * as a dictation, but the computer is only asked to transcribe, never to type the text or to
     * save it as a note, and nothing is added to the dictation history.
     */
    internal fun transcribeMeetingPassageBlocking(context: Context, wavBytes: ByteArray): TranscriptionOutcome {
        val appCtx = context.applicationContext
        val t0 = System.currentTimeMillis()
        val strictLocal = KaonaConfigStore.isStrictLocalOnly(appCtx)
        val routingMode = KaonaConfigStore.getRoutingMode(appCtx)
        val cont = KaonaConfigStore.getContinuityConfig(appCtx)
        val lang = KaonaI18n.resolveLocale(appCtx)
        val target = "Kaolu Voice · Réunion"

        if (strictLocal || routingMode == "strict_local") {
            for (baseUrl in buildPcCandidateUrls(cont, strictLocalOnly = true)) {
                val pcRes = transcribeViaPcGateway(appCtx, baseUrl, cont, wavBytes, target, lang, 2500, transcribeOnly = true)
                if (pcRes != null) return pcRes
            }
            return TranscriptionOutcome(false, "", "strict_local", (System.currentTimeMillis() - t0).toInt(), errorMessage = KaonaI18n.t(appCtx, "pc_no_answer"))
        }
        if (routingMode == "auto_hybrid" && cont.hasGateway) {
            for (baseUrl in buildPcCandidateUrls(cont, strictLocalOnly = false)) {
                val pcRes = transcribeViaPcGateway(appCtx, baseUrl, cont, wavBytes, target, lang, 1500, transcribeOnly = true)
                if (pcRes != null && pcRes.ok) return pcRes
                if (pcRes?.routeUsed == "pc:unpaired") break
            }
        }
        return transcribeViaAutonomousCloudAi(appCtx, wavBytes, lang, t0)
    }

    /** Whether a meeting passage has somewhere to be transcribed (a paired computer or a key). */
    fun hasMeetingTranscriptionRoute(context: Context): Boolean {
        val appCtx = context.applicationContext
        val cont = KaonaConfigStore.getContinuityConfig(appCtx)
        if (KaonaConfigStore.isStrictLocalOnly(appCtx) || KaonaConfigStore.getRoutingMode(appCtx) == "strict_local") {
            return cont.hasGateway
        }
        if (KaonaConfigStore.getRoutingMode(appCtx) == "auto_hybrid" && cont.hasGateway) return true
        return cloudReady(appCtx)
    }

    private fun cloudReady(context: Context): Boolean =
        KaonaConfigStore.hasCloudKey(context) && KaonaConfigStore.getCloudAiAnswer(context) == true

    /** Whether the sound of an ordinary dictation may go to an AI service, the first choice or not. */
    fun mayUseOnlineAi(context: Context): Boolean =
        !KaonaConfigStore.isStrictLocalOnly(context) && cloudReady(context)

    /** Why the audio may not go to an AI service with the saved key: null when it may, or without a key. */
    fun cloudRefusal(context: Context): String? {
        if (!KaonaConfigStore.hasCloudKey(context) || KaonaConfigStore.getCloudAiAnswer(context) == true) return null
        return KaonaI18n.t(context, if (KaonaConfigStore.getCloudAiAnswer(context) == null) "cloud_ai_ask" else "cloud_ai_off")
    }

    private fun buildPcCandidateUrls(
        cont: KaonaConfigStore.ContinuityConfig,
        strictLocalOnly: Boolean
    ): List<String> {
        val urls = mutableListOf<String>()
        val primary = cont.buildBaseUrl()
        if (primary.isNotBlank()) {
            if (!strictLocalOnly || isPrivateLanOrTailscaleHost(primary)) {
                urls.add(primary)
            }
        }
        val ts = cont.tailscaleUrl.trim().removeSuffix("/")
        if (ts.isNotBlank() && !urls.contains(ts)) {
            if (!strictLocalOnly || isPrivateLanOrTailscaleHost(ts)) {
                urls.add(ts)
            }
        }
        // Cleartext only to a private / mesh-VPN PC (see network_security_config.xml).
        // With a v3 pairing, https:// only (pinned), never a fallback to plain HTTP.
        return urls.filter {
            KaonaConfigStore.isCleartextAllowed(it) && (!cont.secure || it.startsWith("https://", ignoreCase = true))
        }
    }

    // --- Gateway requests: v3 (pinned TLS, KAONA-HMAC-V2, signed replies) or v1 (psk) ---

    /** Credentials for one request to the gateway. [v3] null = old v1 pairing (psk). */
    private class GatewayAuth(val v3: KaonaConfigStore.GatewayV3?, val psk: String) {
        val secret: String get() = v3?.secret ?: psk
        val deviceId: String? get() = v3?.deviceId
    }

    /** Null when the config announces v3 but its secret cannot be read (pairing then forgotten). */
    private fun gatewayAuth(context: Context, cont: KaonaConfigStore.ContinuityConfig): GatewayAuth? {
        if (!cont.secure) return GatewayAuth(null, cont.token)
        val v3 = KaonaConfigStore.getGatewayV3(context) ?: return null
        return GatewayAuth(v3, "")
    }

    /** Opens [url]; in v3 the connection is pinned on the PC's certificate (throws if not https). */
    private fun openGatewayConnection(url: String, auth: GatewayAuth): HttpURLConnection {
        val conn = URL(url).openConnection() as HttpURLConnection
        val v3 = auth.v3 ?: return conn
        try {
            KaonaGatewayTls.pin(conn, v3.fingerprint)
        } catch (e: Exception) {
            conn.disconnect()
            throw e
        }
        return conn
    }

    /**
     * [body]: raw 2xx body, only once its signature is verified; null otherwise.
     * [unpaired]: the PC no longer knows this phone (v3 pairing forgotten here).
     */
    private class GatewayReply(val status: Int, val body: ByteArray?, val unpaired: Boolean, val detail: String)

    private val UNPAIRED_REASONS = setOf("unknown_device", "pairing_upgrade_required")

    /** Reads the reply and checks its signature BEFORE anything uses its content. */
    private fun readGatewayReply(
        context: Context,
        conn: HttpURLConnection,
        nonce: String?,
        auth: GatewayAuth
    ): GatewayReply {
        val status = conn.responseCode
        if (status in 200..299) {
            val raw = conn.inputStream.use { it.readBytes() }
            if (!KaonaGatewaySigner.verifyResponse(conn, raw, nonce, auth.secret, auth.deviceId)) {
                return GatewayReply(status, null, false, "")
            }
            return GatewayReply(status, raw, false, "")
        }
        // Errors (401, 413, 429...) are not signed: read only for their reason.
        val err = try {
            conn.errorStream?.use { it.readBytes() }
        } catch (_: Exception) {
            null
        }
        val json = try {
            if (err != null) JSONObject(String(err, Charsets.UTF_8)) else null
        } catch (_: Exception) {
            null
        }
        val reason = json?.optString("reason", "").orEmpty()
        val detail = json?.optString("detail", "").orEmpty().take(300)
        val unpaired = auth.v3 != null && status == 401 && reason in UNPAIRED_REASONS
        if (unpaired) {
            // Device revoked on the PC, or old pairing: forget the v3 pairing and its addresses.
            KaonaConfigStore.clearGatewayV3(context)
            // Shown in every routing mode (auto_hybrid falls back to the cloud silently otherwise).
            val appCtx = context.applicationContext
            val text = detail.ifBlank { KaonaI18n.t(appCtx, "pair_v3_repair") }
            mainHandler.post { android.widget.Toast.makeText(appCtx, text, android.widget.Toast.LENGTH_LONG).show() }
        }
        return GatewayReply(status, null, unpaired, detail)
    }

    private fun quickTcpCheck(cont: KaonaConfigStore.ContinuityConfig): Boolean {
        return buildPcCandidateUrls(cont, strictLocalOnly = true).any { answersOnNetwork(it, cont, 450) }
    }

    private fun answersOnNetwork(url: String, cont: KaonaConfigStore.ContinuityConfig, timeoutMs: Int): Boolean = try {
        val parsed = Uri.parse(url)
        val port = if (parsed.port > 0) parsed.port else cont.port
        Socket().use { it.connect(InetSocketAddress(parsed.host.orEmpty().ifEmpty { throw IOException("no host") }, port), timeoutMs) }
        true
    } catch (_: Exception) {
        false
    }

    private fun serviceName(routeLabel: String): String = when (routeLabel) {
        "cloud:groq" -> "Groq"
        "cloud:openai" -> "OpenAI"
        else -> routeLabel
    }

    /** Why an online service did not answer, in the app's language; [code] 0 means it was not reached. */
    fun serviceError(context: Context, service: String, code: Int, body: String = ""): String {
        val key = when {
            code == 0 -> "service_offline"
            code == 401 || code == 403 || body.contains("API_KEY_INVALID") -> "service_refused"
            code == 429 -> "service_busy"
            else -> "service_failed"
        }
        return KaonaI18n.t(context, key).replace("%s", service).replace("%d", code.toString())
    }

    fun pingPcGateway(context: Context, onResult: (Boolean, String) -> Unit) {
        val appCtx = context.applicationContext
        val cont = KaonaConfigStore.getContinuityConfig(appCtx)
        val strictLocal = KaonaConfigStore.isStrictLocalOnly(appCtx)
        val urls = buildPcCandidateUrls(cont, strictLocal)
        if (urls.isEmpty()) {
            mainHandler.post { onResult(false, KaonaI18n.t(appCtx, "ping_no_host")) }
            return
        }
        worker.execute {
            // v3: GET /api/health over the pinned session, so the ping also proves
            // this is the paired PC. v1: bare TCP connect, as before.
            val v3 = if (cont.secure) KaonaConfigStore.getGatewayV3(appCtx) else null
            for (base in urls) {
                val start = System.currentTimeMillis()
                try {
                    if (v3 != null) {
                        val c = URL("$base/api/health").openConnection() as HttpURLConnection
                        try {
                            KaonaGatewayTls.pin(c, v3.fingerprint)
                            c.connectTimeout = 1800
                            c.readTimeout = 3000
                            if (c.responseCode != 200) throw java.io.IOException("health HTTP ${c.responseCode}")
                        } finally {
                            c.disconnect()
                        }
                    } else {
                        val parsed = Uri.parse(base)
                        val h = parsed.host.orEmpty()
                        val p = if (parsed.port > 0) parsed.port else cont.port
                        Socket().use { s ->
                            s.connect(InetSocketAddress(h, p), 1800)
                        }
                    }
                    val ms = System.currentTimeMillis() - start
                    mainHandler.post {
                        onResult(true, KaonaI18n.t(appCtx, "ping_ok").replace("%d", ms.toString()))
                    }
                    return@execute
                } catch (_: Exception) {
                }
            }
            mainHandler.post {
                onResult(false, KaonaI18n.t(appCtx, "pc_no_answer"))
            }
        }
    }

    /** The computer's reply to a signed ping, once its own signature is verified; null without one. */
    private fun pingBlocking(context: Context, baseUrl: String, auth: GatewayAuth, connectTimeoutMs: Int): JSONObject? {
        var conn: HttpURLConnection? = null
        return try {
            var nonce: String? = null
            conn = openGatewayConnection("$baseUrl${KaonaPcDictation.PING_PATH}", auth).apply {
                requestMethod = "GET"
                connectTimeout = connectTimeoutMs
                readTimeout = 3000
                nonce = KaonaGatewaySigner.sign(this, auth.secret, KaonaPcDictation.PING_PATH, ByteArray(0), auth.deviceId)
            }
            readGatewayReply(context, conn, nonce, auth).body?.let { JSONObject(String(it, Charsets.UTF_8)) }
        } catch (_: Exception) {
            null
        } finally {
            conn?.disconnect()
        }
    }

    private fun transcribeViaPcGateway(
        context: Context,
        baseUrl: String,
        cont: KaonaConfigStore.ContinuityConfig,
        wavBytes: ByteArray,
        targetApp: String,
        lang: String,
        connectTimeoutMs: Int,
        transcribeOnly: Boolean = false,
        isPrivate: Boolean = false
    ): TranscriptionOutcome? {
        val t0 = System.currentTimeMillis()
        val auth = gatewayAuth(context, cont) ?: return null
        if (isPrivate) {
            val ping = pingBlocking(context, baseUrl, auth, connectTimeoutMs) ?: return null
            if (!KaonaPcDictation.keepsNothingOfPrivateDictations(ping)) {
                return TranscriptionOutcome(
                    ok = false,
                    text = "",
                    routeUsed = "pc:update",
                    latencyMs = (System.currentTimeMillis() - t0).toInt(),
                    errorMessage = KaonaI18n.t(context, "pc_private_update")
                )
            }
        }
        val asked = KaonaPcDictation.request(
            audioBase64 = Base64.encodeToString(wavBytes, Base64.NO_WRAP),
            action = if (transcribeOnly) "transcribe" else cont.continuityAction,
            targetApp = targetApp,
            lang = lang,
            isPrivate = isPrivate
        )
        val endpoint = "$baseUrl${asked.path}"

        val bodyBytes = asked.payload.toString().toByteArray(Charsets.UTF_8)
        var conn: HttpURLConnection? = null
        return try {
            var nonce: String? = null
            conn = openGatewayConnection(endpoint, auth).apply {
                requestMethod = "POST"
                connectTimeout = connectTimeoutMs
                readTimeout = 28000
                doOutput = true
                setRequestProperty("Content-Type", "application/json; charset=utf-8")
                nonce = KaonaGatewaySigner.sign(this, auth.secret, asked.path, bodyBytes, auth.deviceId)
            }
            conn.outputStream.use { it.write(bodyBytes) }
            // Raw body, signature verified before any text is used.
            val reply = readGatewayReply(context, conn, nonce, auth)
            val raw = reply.body
            if (raw == null) {
                if (reply.unpaired) {
                    return TranscriptionOutcome(
                        ok = false,
                        text = "",
                        routeUsed = "pc:unpaired",
                        latencyMs = (System.currentTimeMillis() - t0).toInt(),
                        errorMessage = reply.detail.ifBlank { KaonaI18n.t(context, "pair_v3_repair") }
                    )
                }
                return null
            }
            val respStr = String(raw, Charsets.UTF_8)
            val json = JSONObject(respStr)
            val rawText = json.optString("polished_text", "")
                .ifBlank { json.optString("final_text", "") }
                .ifBlank { json.optString("raw_text", "") }
                .ifBlank { json.optString("text", "") }
            val cleaned = cleaned(context, rawText, isPrivate)
            val latency = json.optInt("total_latency_ms", (System.currentTimeMillis() - t0).toInt())

            if (asked.actsOnComputer) {
                TranscriptionOutcome(
                    ok = true,
                    text = cleaned,
                    routeUsed = "pc:${cont.continuityAction}",
                    latencyMs = latency,
                    deliveredToPc = true
                )
            } else {
                TranscriptionOutcome(
                    ok = cleaned.isNotBlank(),
                    text = cleaned,
                    routeUsed = "pc:continuity",
                    latencyMs = latency,
                    errorMessage = if (cleaned.isBlank()) KaonaI18n.t(context, "no_speech") else ""
                )
            }
        } catch (_: Exception) {
            null
        } finally {
            conn?.disconnect()
        }
    }

    /** Never for a password: see [transcribePasswordBlocking]. */
    private fun transcribeViaAutonomousCloudAi(
        context: Context,
        wavBytes: ByteArray,
        lang: String,
        t0: Long
    ): TranscriptionOutcome {
        // Hard guard: never invoke any external cloud host when Strict Local is enabled
        if (KaonaConfigStore.isStrictLocalOnly(context)) {
            return TranscriptionOutcome(
                ok = false,
                text = "",
                routeUsed = "strict_local",
                latencyMs = 0,
                errorMessage = KaonaI18n.t(context, "strict_local_on")
            )
        }

        cloudRefusal(context)?.let { reason ->
            return TranscriptionOutcome(
                ok = false,
                text = "",
                routeUsed = "cloud:off",
                latencyMs = (System.currentTimeMillis() - t0).toInt(),
                errorMessage = reason
            )
        }

        val geminiKey = KaonaConfigStore.getApiKey(context, "gemini")
        val groqKey = KaonaConfigStore.getApiKey(context, "groq")
        val openaiKey = KaonaConfigStore.getApiKey(context, "openai")

        val dictHints = buildVocabularyHintString(context)

        if (geminiKey.isNotBlank()) {
            val res = transcribeWithGemini(context, geminiKey, wavBytes, lang, dictHints, t0)
            if (res.ok || (groqKey.isBlank() && openaiKey.isBlank())) return res
        }
        if (groqKey.isNotBlank()) {
            val res = transcribeWithMultipartWhisper(
                context = context,
                endpoint = "https://api.groq.com/openai/v1/audio/transcriptions",
                apiKey = groqKey,
                model = KaonaCloudModels.GROQ_SPEECH,
                routeLabel = "cloud:groq",
                wavBytes = wavBytes,
                lang = lang,
                dictHints = dictHints,
                t0 = t0
            )
            if (res.ok || openaiKey.isBlank()) return res
        }
        if (openaiKey.isNotBlank()) {
            fun ask(speechModel: String) = transcribeWithMultipartWhisper(
                context = context,
                endpoint = "https://api.openai.com/v1/audio/transcriptions",  // /openai/ est le préfixe de Groq, pas d'OpenAI
                apiKey = openaiKey,
                model = speechModel,
                routeLabel = "cloud:openai",
                wavBytes = wavBytes,
                lang = lang,
                dictHints = dictHints,
                t0 = t0
            )
            val res = ask(KaonaCloudModels.OPENAI_SPEECH)
            val before = KaonaCloudModels.speechFallback(KaonaCloudModels.OPENAI_SPEECH, res.refusedCode)
            return if (before == null) res else ask(before)
        }

        return TranscriptionOutcome(
            ok = false,
            text = "",
            routeUsed = "unconfigured",
            latencyMs = (System.currentTimeMillis() - t0).toInt(),
            errorMessage = KaonaI18n.t(context, "engine_none")
        )
    }

    private fun buildVocabularyHintString(context: Context): String {
        val terms = LinkedHashSet<String>()
        terms.addAll(
            listOf(
                "Kaolu Voice",
                "Kaolu Files",
                "Kaolu Cam",
                "Kaolu Suite",
                "Kaolu Lab",
                "Kaolu Sample",
                "Kaolu Player",
                "Kaolu Capture",
                "Kaolu Ring",
                "Kaolu Clipboard",
                "Uppwind",
                "Uppwind Studio",
                "Claude Code",
                "Antigravity"
            )
        )
        for ((_, corr) in KaonaConfigStore.getDictionary(context)) {
            if (corr.isNotBlank()) terms.add(corr)
        }
        return terms.take(40).joinToString(", ")
    }

    private fun transcribeWithGemini(
        context: Context,
        apiKey: String,
        wavBytes: ByteArray,
        lang: String,
        dictHints: String,
        t0: Long
    ): TranscriptionOutcome {
        val model = KaonaConfigStore.getGeminiModel(context)
        // La clé passe dans l'en-tête x-goog-api-key, jamais dans l'URL.
        val url = "https://generativelanguage.googleapis.com/v1beta/models/${Uri.encode(model)}:generateContent"
        val b64 = Base64.encodeToString(wavBytes, Base64.NO_WRAP)

        val prompt = buildString {
            append("Transcribe the spoken audio faithfully with clean punctuation and capitalization. ")
            append("Output ONLY the final transcribed text, with zero commentary, quotes, or markdown. ")
            append("If the audio contains only silence or background noise with no speech, output an empty string. ")
            append("Preferred interface language hint: $lang (keep whichever language is actually spoken). ")
            if (dictHints.isNotBlank()) append("Preferred spelling for proper nouns and domains: $dictHints.")
        }

        val parts = JSONArray()
            .put(
                JSONObject().put(
                    "inline_data",
                    JSONObject()
                        .put("mime_type", "audio/wav")
                        .put("data", b64)
                )
            )
            .put(JSONObject().put("text", prompt))

        val body = JSONObject()
            .put("contents", JSONArray().put(JSONObject().put("parts", parts)))
            .put(
                "generationConfig",
                JSONObject()
                    .put("temperature", 0.1)
                    .put("maxOutputTokens", 1024)
                    .apply {
                        if (KaonaCloudModels.geminiThinks(model)) {
                            put("thinkingConfig", JSONObject().put("thinkingLevel", "MINIMAL"))
                        }
                    }
            )

        var conn: HttpURLConnection? = null
        return try {
            conn = (URL(url).openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = 8000
                readTimeout = 28000
                doOutput = true
                setRequestProperty("Content-Type", "application/json; charset=utf-8")
                setRequestProperty("x-goog-api-key", apiKey)
            }
            conn.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val respText = stream?.bufferedReader(Charsets.UTF_8)?.readText().orEmpty()
            if (code !in 200..299) {
                return TranscriptionOutcome(
                    ok = false,
                    text = "",
                    routeUsed = "cloud:gemini",
                    latencyMs = (System.currentTimeMillis() - t0).toInt(),
                    errorMessage = serviceError(context, "Gemini", code, respText)
                )
            }
            val json = JSONObject(respText)
            val rawOut = json.optJSONArray("candidates")
                ?.optJSONObject(0)
                ?.optJSONObject("content")
                ?.optJSONArray("parts")
                ?.optJSONObject(0)
                ?.optString("text", "")
                .orEmpty()
                .trim()

            val cleaned = applyLocalKaonaRules(context, rawOut)
            val elapsed = (System.currentTimeMillis() - t0).toInt()
            TranscriptionOutcome(
                ok = cleaned.isNotBlank(),
                text = cleaned,
                routeUsed = "cloud:gemini",
                latencyMs = elapsed,
                errorMessage = if (cleaned.isBlank()) KaonaI18n.t(context, "no_speech") else ""
            )
        } catch (e: Exception) {
            TranscriptionOutcome(
                ok = false,
                text = "",
                routeUsed = "cloud:gemini",
                latencyMs = (System.currentTimeMillis() - t0).toInt(),
                errorMessage = serviceError(context, "Gemini", 0)
            )
        } finally {
            conn?.disconnect()
        }
    }

    private fun transcribeWithMultipartWhisper(
        context: Context,
        endpoint: String,
        apiKey: String,
        model: String,
        routeLabel: String,
        wavBytes: ByteArray,
        lang: String,
        dictHints: String,
        t0: Long
    ): TranscriptionOutcome {
        val boundary = "----KaonaBoundary${UUID.randomUUID().toString().replace("-", "")}"
        val crlf = "\r\n"
        var conn: HttpURLConnection? = null
        return try {
            conn = (URL(endpoint).openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = 8000
                readTimeout = 28000
                doOutput = true
                setRequestProperty("Authorization", "Bearer $apiKey")
                setRequestProperty("Content-Type", "multipart/form-data; boundary=$boundary")
            }

            DataOutputStream(conn.outputStream).use { dos ->
                fun writeField(name: String, value: String) {
                    dos.writeBytes("--$boundary$crlf")
                    dos.writeBytes("Content-Disposition: form-data; name=\"$name\"$crlf$crlf")
                    dos.write(value.toByteArray(Charsets.UTF_8))
                    dos.writeBytes(crlf)
                }

                KaonaCloudModels.speechFields(model, lang, dictHints).forEach { (name, value) -> writeField(name, value) }

                dos.writeBytes("--$boundary$crlf")
                dos.writeBytes("Content-Disposition: form-data; name=\"file\"; filename=\"android.wav\"$crlf")
                dos.writeBytes("Content-Type: audio/wav$crlf$crlf")
                dos.write(wavBytes)
                dos.writeBytes(crlf)
                dos.writeBytes("--$boundary--$crlf")
                dos.flush()
            }

            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val respText = stream?.bufferedReader(Charsets.UTF_8)?.readText().orEmpty()
            if (code !in 200..299) {
                return TranscriptionOutcome(
                    ok = false,
                    text = "",
                    routeUsed = routeLabel,
                    latencyMs = (System.currentTimeMillis() - t0).toInt(),
                    errorMessage = serviceError(context, serviceName(routeLabel), code, respText),
                    refusedCode = code
                )
            }
            val json = JSONObject(respText)
            val rawOut = json.optString("text", "").trim()
            val cleaned = applyLocalKaonaRules(context, rawOut)
            val elapsed = (System.currentTimeMillis() - t0).toInt()
            TranscriptionOutcome(
                ok = cleaned.isNotBlank(),
                text = cleaned,
                routeUsed = routeLabel,
                latencyMs = elapsed,
                errorMessage = if (cleaned.isBlank()) KaonaI18n.t(context, "no_speech") else ""
            )
        } catch (e: Exception) {
            TranscriptionOutcome(
                ok = false,
                text = "",
                routeUsed = routeLabel,
                latencyMs = (System.currentTimeMillis() - t0).toInt(),
                errorMessage = serviceError(context, serviceName(routeLabel), 0)
            )
        } finally {
            conn?.disconnect()
        }
    }

    // --- Deterministic Kaona Rules, Domains, Proper Nouns & Snippets ---

    /** A private dictation meets neither the snippets nor the dictionary: it stays as heard. */
    private fun cleaned(context: Context, heard: String, isPrivate: Boolean): String =
        if (isPrivate) heard.trim() else applyLocalKaonaRules(context, heard)

    fun applyLocalKaonaRules(context: Context, rawText: String): String {
        var out = rawText.trim()
        if (out.isEmpty()) return ""

        // 0. Voice Snippet trigger expansion
        val snippets = KaonaConfigStore.getSnippets(context)
        if (snippets.isNotEmpty()) {
            val bare = out.trim { it.isWhitespace() || it in ".,!?;:\"'«»" }
            for (snip in snippets) {
                if (bare.equals(snip.trigger.trim(), ignoreCase = true)) {
                    return snip.expansion
                }
            }
            for (snip in snippets.sortedByDescending { it.trigger.length }) {
                val esc = Regex.escape(snip.trigger.trim())
                val inlineTrigger = Regex("""(?i)\b(?:insérer|insert|snippet)\s+$esc\b""")
                if (inlineTrigger.containsMatchIn(out)) {
                    out = inlineTrigger.replace(out, Regex.escapeReplacement(snip.expansion))
                }
            }
        }

        // 2. URL/dot-safe proper noun corrections
        val rules = listOf(
            Regex("""(?i)(?<![/\._\-\w])(?:Upwind|Up\s+Wind|Eupwind|Opwind|Appwind)\s+Studio(?![.\-_\w])""") to "Uppwind Studio",
            Regex("""(?i)(?<![/\._\-\w])(?:Upwind|Up\s+Wind|Eupwind|Opwind|Appwind)\s+Link(?![.\-_\w])""") to "Uppwind Link",
            Regex("""(?i)(?<![/\._\-\w])(?:Upwind|Up\s+Wind|Eupwind|Opwind|Appwind)\s+OS(?![.\-_\w])""") to "Uppwind OS",
            Regex("""(?i)(?<![/\._\-\w])(?:Upwind|Up\s+Wind|Eupwind|Opwind|Appwind)(?![.\-_\w])""") to "Uppwind",
            // Suite Kaona (fiches 02 et 05) : chaque nom garde le sien. « Kaolu Files » (ex-PDF) ne
            // doit jamais devenir « Kaolu Cam » (l'app photo iOS), ni l'inverse.
            Regex("""(?i)\b[KC]a[oh]\s?l(?:u|ou)\b""") to "Kaolu",
            Regex("""(?i)\b(?:Kona|Carina|Kahona|Kaona|Kaolu|Kao)\s+(?:Voice|Flow|Flot|Flo|Speak)\b""") to "Kaolu Voice",
            Regex("""(?i)\b(?:Kona|Carina|Kahona|Kaona)\s+(?:Speech|Speach|Spitch)\b""") to "Kaolu Voice",
            Regex("""(?i)\b(?:Kona|Carina|Kahona|Kaona)\s+(?:Files|File|Fils|Phile|Philes|PDF)\b""") to "Kaolu Files",
            Regex("""(?i)\b(?:Kona|Carina|Kahona|Kaona)\s+(?:Lens|Lense|Lenz)\b""") to "Kaolu Cam",
            Regex("""(?i)\b(?:Kona|Carina|Kahona|Kaona)\s+Studio\b""") to "Kaolu Suite",
            Regex("""(?i)\b(?:Kona|Carina|Kahona|Kaona)\s+Frame\b""") to "Kaolu Lab",
            Regex("""(?i)\b(?:Kona|Carina|Kahona|Kaona)\s+Samples?\b""") to "Kaolu Sample",
            Regex("""(?i)\b(?:Kona|Carina|Kahona|Kaona)\s+Player\b""") to "Kaolu Player",
            Regex("""(?i)\b(?:Kona|Carina|Kahona|Kaona|Kaolu|Kao)\s+(?:Capture|Clip)\b""") to "Kaolu Capture",
            Regex("""(?i)\b(?:Kona|Carina|Kahona|Kaona|Kaolu|Kao)\s+(?:Ring|Wheel)\b""") to "Kaolu Ring",
            Regex("""(?i)\b(?:Kona|Carina|Kahona|Kaona)\s+Clipboard\b""") to "Kaolu Clipboard",
            Regex("""(?i)\b(?:Cloud\s+Code|Claude\s+Code)\b""") to "Claude Code",
            Regex("""(?i)\b(?:anti-gravité|anti-gravity|anti\s+gravity)\b""") to "Antigravity"
        )
        for ((rx, repl) in rules) {
            out = rx.replace(out, repl)
        }

        // 3. Apply user custom dictionary entries (sorted longest-first)
        val dict = KaonaConfigStore.getDictionary(context)
        val sortedKeys = dict.keys.sortedByDescending { it.length }
        for (k in sortedKeys) {
            val repl = dict[k]?.ifBlank { k } ?: continue
            val esc = Regex.escape(k)
            val pat = if (k.contains(".")) {
                Regex("""(?i)(?<![/\_\-\w])$esc(?![_\-\w])""")
            } else {
                Regex("""(?i)(?<![/\._\-\w])$esc(?![.\-_\w])""")
            }
            out = pat.replace(out, Regex.escapeReplacement(repl))
        }

        return out
    }

    // --- Post-Dictation Auto-Learn Diff Detector ---

    fun detectAutoLearnCandidate(
        context: Context,
        originalDictatedText: String,
        editedRegionText: String
    ): Pair<String, String>? {
        val origToks = originalDictatedText.split(Regex("""\s+"""))
            .map { cleanToken(it) }
            .filter { it.isNotEmpty() }
        val currToks = editedRegionText.split(Regex("""\s+"""))
            .map { cleanToken(it) }
            .filter { it.isNotEmpty() }

        if (origToks.isEmpty() || currToks.isEmpty() || origToks == currToks) return null

        var p = 0
        while (p < origToks.size && p < currToks.size && origToks[p] == currToks[p]) p++
        var s = 0
        while (
            s < origToks.size - p &&
            s < currToks.size - p &&
            origToks[origToks.size - 1 - s] == currToks[currToks.size - 1 - s]
        ) {
            s++
        }

        val origMid = origToks.subList(p, origToks.size - s)
        val currMid = currToks.subList(p, currToks.size - s)
        if (origMid.isEmpty() || currMid.isEmpty() || currMid.size > 2) return null

        val corr = currMid.joinToString(" ")
        val maxOrig = if (corr.contains('.') && currMid.size == 1) 4 else 2
        if (origMid.size > maxOrig) return null

        val orig = origMid.joinToString(" ")
        if (orig.length !in 3..64 || corr.length !in 3..64 || orig == corr) return null
        if (dismissedAutoLearnOriginals.contains(orig.lowercase(Locale.ROOT))) return null
        if (orig.lowercase(Locale.ROOT).startsWith(corr.lowercase(Locale.ROOT)) && corr.length < orig.length) {
            return null
        }

        if (orig.contains('.') || corr.contains('.')) {
            val parts = corr.split('.')
            val tld = parts.lastOrNull().orEmpty()
            if (parts.size < 2 || tld.length !in 2..10 || !tld.all { it.isLetter() }) return null
        }
        if (isOrdinaryFrenchInflection(orig, corr)) return null
        if (levenshteinRatio(orig.replace(" point ", ".").replace(" dot ", "."), corr) < 0.48) return null

        val dict = KaonaConfigStore.getDictionary(context)
        if (dict[orig] == corr) return null

        return orig to corr
    }

    fun dismissAutoLearnCandidate(orig: String) {
        dismissedAutoLearnOriginals.add(orig.lowercase(Locale.ROOT))
    }

    fun acceptAutoLearnCandidate(context: Context, orig: String, corr: String) {
        val appCtx = context.applicationContext
        KaonaConfigStore.putDictionaryEntry(appCtx, orig, corr)

        // Sync to paired PC ContinuityMic Gateway if configured
        val cont = KaonaConfigStore.getContinuityConfig(appCtx)
        val strictLocal = KaonaConfigStore.isStrictLocalOnly(appCtx)
        val urls = buildPcCandidateUrls(cont, strictLocal)
        if (urls.isNotEmpty()) {
            worker.execute {
                // Keystore read off the main thread.
                val auth = gatewayAuth(appCtx, cont) ?: return@execute
                val body = JSONObject()
                    .put("word", orig)
                    .put("replacement", corr)
                    .put("category", "auto_learn")
                val bodyBytes = body.toString().toByteArray(Charsets.UTF_8)
                for (base in urls) {
                    var conn: HttpURLConnection? = null
                    try {
                        var nonce: String? = null
                        conn = openGatewayConnection("$base/api/mobile/dictionary", auth).apply {
                            requestMethod = "POST"
                            connectTimeout = 3000
                            readTimeout = 5000
                            doOutput = true
                            setRequestProperty("Content-Type", "application/json; charset=utf-8")
                            // Signée à chaque tentative : un nonce n'est jamais réutilisé.
                            nonce = KaonaGatewaySigner.sign(this, auth.secret, "/api/mobile/dictionary", bodyBytes, auth.deviceId)
                        }
                        conn.outputStream.use { it.write(bodyBytes) }
                        // Success only once the reply's signature is verified.
                        val reply = readGatewayReply(appCtx, conn, nonce, auth)
                        if (reply.body != null || reply.unpaired) break
                    } catch (_: Exception) {
                    } finally {
                        conn?.disconnect()
                    }
                }
            }
        }

        // Push to Kaolu Account Cloud Vault (automatically skipped if strictLocalOnly)
        KaonaIdClient.pushSingleDictionaryEntryAsync(appCtx, orig, corr)
    }

    private fun cleanToken(raw: String): String {
        var t = raw.trim { it.isWhitespace() || it in ".,!?;:()[]{}\"'«»" }
        val low = t.lowercase(Locale.ROOT)
        if (low.startsWith("https://")) t = t.substring(8)
        else if (low.startsWith("http://")) t = t.substring(7)
        val slash = t.indexOf('/')
        if (slash > 0 && t.substring(0, slash).contains('.')) {
            t = t.substring(0, slash)
        }
        return t.trim { it in ".,!?;:" }
    }

    private fun levenshteinRatio(a: String, b: String): Double {
        val s1 = a.lowercase(Locale.ROOT)
        val s2 = b.lowercase(Locale.ROOT)
        if (s1 == s2) return 1.0
        if (s1.isEmpty() || s2.isEmpty()) return 0.0
        var prev = IntArray(s2.length + 1) { it }
        var curr = IntArray(s2.length + 1)
        for (i in 1..s1.length) {
            curr[0] = i
            for (j in 1..s2.length) {
                val cost = if (s1[i - 1] == s2[j - 1]) 0 else 1
                curr[j] = min(min(prev[j] + 1, curr[j - 1] + 1), prev[j - 1] + cost)
            }
            val tmp = prev
            prev = curr
            curr = tmp
        }
        return max(0.0, 1.0 - prev[s2.length].toDouble() / max(s1.length, s2.length).toDouble())
    }

    private fun isOrdinaryFrenchInflection(orig: String, corr: String): Boolean {
        if (orig.contains('.') || corr.contains('.')) return false
        if (orig.any { it.isUpperCase() } || corr.any { it.isUpperCase() }) return false
        val a = orig.lowercase(Locale.ROOT)
        val b = corr.lowercase(Locale.ROOT)
        for (suf in listOf("s", "x", "e", "es", "nt")) {
            if (a + suf == b || b + suf == a) return true
        }
        for ((sa, sb) in listOf("é" to "er", "é" to "ée", "é" to "és", "é" to "ées", "er" to "ez")) {
            if (a.endsWith(sa) && a.dropLast(sa.length) + sb == b) return true
            if (b.endsWith(sa) && b.dropLast(sa.length) + sb == a) return true
        }
        return false
    }

    // --- 16-Bar Real-Time Voice Spectrum & RIFF WAV Encoder ---

    private val bandFreqsHz = floatArrayOf(
        110f, 165f, 235f, 320f, 430f, 570f, 750f, 980f,
        1280f, 1650f, 2100f, 2650f, 3300f, 4100f, 5100f, 6400f
    )

    private fun compute16BandLevels(samples: ShortArray, count: Int): FloatArray {
        val out = FloatArray(16)
        if (count <= 0) return out
        val n = min(count, 256)
        var sumSq = 0.0
        for (i in 0 until count) {
            val v = samples[i] / 32768.0
            sumSq += v * v
        }
        val rms = sqrt(sumSq / count).toFloat()

        // Goertzel-style 16-band energy across vocal frequencies (110 Hz .. 6400 Hz)
        for (b in 0 until 16) {
            val omega = (2.0 * Math.PI * bandFreqsHz[b] / SAMPLE_RATE)
            val coeff = (2.0 * cos(omega)).toFloat()
            var s1 = 0f
            var s2 = 0f
            for (i in 0 until n) {
                val x = samples[i] / 32768f
                val s0 = x + coeff * s1 - s2
                s2 = s1
                s1 = s0
            }
            val power = max(0f, s1 * s1 + s2 * s2 - coeff * s1 * s2)
            val mag = sqrt(power) / (n * 0.16f)
            val mixed = mag * 0.72f + rms * 1.45f
            out[b] = (0.08f + mixed * 1.35f).coerceIn(0.08f, 1.0f)
        }
        return out
    }

    fun buildWavHeader(pcmData: ByteArray, sampleRate: Int): ByteArray {
        val out = ByteArrayOutputStream(44 + pcmData.size)
        val dos = DataOutputStream(out)
        val byteRate = sampleRate * 2
        dos.writeBytes("RIFF")
        dos.writeInt(Integer.reverseBytes(36 + pcmData.size))
        dos.writeBytes("WAVEfmt ")
        dos.writeInt(Integer.reverseBytes(16))
        dos.writeShort(java.lang.Short.reverseBytes(1.toShort()).toInt())
        dos.writeShort(java.lang.Short.reverseBytes(1.toShort()).toInt())
        dos.writeInt(Integer.reverseBytes(sampleRate))
        dos.writeInt(Integer.reverseBytes(byteRate))
        dos.writeShort(java.lang.Short.reverseBytes(2.toShort()).toInt())
        dos.writeShort(java.lang.Short.reverseBytes(16.toShort()).toInt())
        dos.writeBytes("data")
        dos.writeInt(Integer.reverseBytes(pcmData.size))
        dos.write(pcmData)
        return out.toByteArray()
    }

    private fun localeToBcp47(code: String): String = when (code) {
        "fr" -> "fr-FR"
        "es" -> "es-ES"
        "de" -> "de-DE"
        "it" -> "it-IT"
        "pt" -> "pt-PT"
        "nl" -> "nl-NL"
        "pl" -> "pl-PL"
        "tr" -> "tr-TR"
        "ru" -> "ru-RU"
        "ar" -> "ar-SA"
        "sv" -> "sv-SE"
        "ja" -> "ja-JP"
        "ko" -> "ko-KR"
        "zh" -> "zh-CN"
        else -> "en-US"
    }
}
