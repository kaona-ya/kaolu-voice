package fr.lucasmoreau.kaonaspeech

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** What the paired computer is asked for, and what it is told about a password. */
class KaonaPcDictationTest {

    private fun source(name: String) =
        File("src/main/java/fr/lucasmoreau/kaonaspeech/$name").readText(Charsets.UTF_8)

    @Test
    fun aDictationSaysWhereItGoes() {
        val asked = KaonaPcDictation.request("QUJD", "transcribe", "Notes", "fr", isPrivate = false)
        assertEquals("/api/mobile/transcribe", asked.path)
        assertFalse(asked.actsOnComputer)
        assertEquals("Notes", asked.payload.getString("app_name"))
        assertEquals("QUJD", asked.payload.getString("audio_wav_base64"))
        assertFalse(asked.payload.has("private"))
        for (action in listOf("inject_pc", "save_note")) {
            val acts = KaonaPcDictation.request("QUJD", action, "Notes", "fr", isPrivate = false)
            assertEquals("/api/mobile/continuity", acts.path)
            assertEquals(action, acts.payload.getString("action"))
            assertTrue(acts.actsOnComputer)
        }
    }

    @Test
    fun aPrivateDictationIsMarkedAndOnlyTranscribed() {
        for (action in listOf("transcribe", "inject_pc", "save_note")) {
            val asked = KaonaPcDictation.request("QUJD", action, "My bank", "fr", isPrivate = true)
            assertEquals("/api/mobile/transcribe", asked.path)
            assertEquals(true, asked.payload.get("private"))
            assertFalse(asked.actsOnComputer)
            assertFalse(asked.payload.has("action"))
            assertFalse("the name of the app stays here", asked.payload.toString().contains("My bank"))
        }
    }

    @Test
    fun onlyAComputerThatSaysSoGetsIt() {
        assertTrue(KaonaPcDictation.keepsNothingOfPrivateDictations(JSONObject("{\"ok\":true,\"private_dictation\":true}")))
        for (ping in listOf("{\"ok\":true}", "{\"private_dictation\":false}", "{\"private_dictation\":\"true\"}", "{\"private_dictation\":1}")) {
            assertFalse(ping, KaonaPcDictation.keepsNothingOfPrivateDictations(JSONObject(ping)))
        }
        assertFalse(KaonaPcDictation.keepsNothingOfPrivateDictations(null))
    }

    @Test
    fun theEngineAsksBeforeItSendsAndSavesNothing() {
        val engine = source("KaonaSpeechEngine.kt")
        val send = engine.substringAfter("private fun transcribeViaPcGateway(").substringBefore("private fun transcribeViaAutonomousCloudAi(")
        val asks = send.indexOf("if (isPrivate)")
        assertTrue(asks >= 0)
        assertTrue(send.indexOf("KaonaPcDictation.request(") > asks)
        assertTrue(send.indexOf(".outputStream") > asks)
        val route = engine.substringAfter("private fun transcribePasswordBlocking(").substringBefore("private fun routeAndTranscribeBlocking(")
        assertEquals(1, Regex("transcribeViaPcGateway\\([^)]*isPrivate = true\\s*\\)").findAll(route).count())
        val stop = engine.substringAfter("fun stopAndTranscribe(").substringBefore("private fun transcribePasswordBlocking(")
        val keeps = "val keeps = saveToHistory && !isPrivate"
        assertTrue(stop.contains(keeps))
        assertFalse(stop.substringAfter(keeps).contains("saveToHistory"))
    }

    @Test
    fun androidsRecognizerKnowsItFromTheStart() {
        // It can end by itself, before anyone taps stop.
        val engine = source("KaonaSpeechEngine.kt")
        val start = engine.substringAfter("private fun startAndroidOfflineRecognizer(").substringBefore("private fun offlineEnded(")
        assertEquals(2, Regex("offlineEnded\\(appCtx, sr, \\w+, isPrivate, onError(, silent)?\\)").findAll(start).count())
        val ended = engine.substringAfter("private fun offlineEnded(").substringBefore("fun cancelRecording()")
        assertTrue(ended.contains("KaonaDictationPlan.waitsForStop(isPrivate) -> offlineEndedEarly = outcome"))
        assertEquals("the only place that keeps it", 1, Regex("offlineEndedEarly = outcome").findAll(engine).count())
        assertTrue(engine.contains("if (!KaonaDictationPlan.handsOver(startedPrivate = privateRecording, stoppedPrivate = isPrivate)) cancelRecording()"))
        val calls = engine.substringAfter("fun startRecording(").substringBefore("AudioRecord.getMinBufferSize(")
        assertEquals(1, Regex("startAndroidOfflineRecognizer\\(appCtx, targetApp, isPrivate, onLevels, onError\\)").findAll(calls).count())
        val ordinary = calls.substringAfter("if (!isPrivate && strictLocal && hasLocalPcCandidate) {")
        assertEquals(1, Regex("startAndroidOfflineRecognizer\\(appCtx, targetApp, false, onLevels, onError\\)").findAll(ordinary).count())
        assertEquals(3, Regex("startAndroidOfflineRecognizer\\(").findAll(engine).count())
        val call = source("KaonaSpeechIMEService.kt").substringAfter("KaonaSpeechEngine.startRecording(").substringBefore("onLevels")
        assertTrue(call.contains("isPrivate = dictation.isPrivate"))
    }

    @Test
    fun theKeyboardSaysWhenAFieldIsAPassword() {
        val keyboard = source("KaonaSpeechIMEService.kt")
        assertTrue(keyboard.substringAfter("private fun startImeDictation()").substringBefore("private fun finishImeDictation()")
            .contains("dictation.begins(isPasswordField(currentInputEditorInfo))"))
        val imeFinish = keyboard.substringAfter("private fun finishImeDictation()").substringBefore("override fun onUpdateSelection(")
        assertTrue(imeFinish.contains("val isPrivate = KaonaSpeechEngine.isPrivateRecording"))
        assertTrue(imeFinish.contains("isPrivate = isPrivate"))
    }
}
