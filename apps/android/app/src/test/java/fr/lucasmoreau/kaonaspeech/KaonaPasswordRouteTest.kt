package fr.lucasmoreau.kaonaspeech

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** What is dictated into a password field goes to no AI service, whatever was agreed to. */
class KaonaPasswordRouteTest {

    private fun source(name: String) =
        File("src/main/java/fr/lucasmoreau/kaonaspeech/$name.kt").readText(Charsets.UTF_8).replace("\r\n", "\n")

    private val engine = source("KaonaSpeechEngine")
    private fun body(name: String) = engine.substringAfter("fun $name(").substringBefore("\n    }\n")
    private fun count(what: String, where: String = engine) = where.split(what).size - 1

    @Test
    fun itsSoundOnlyGoesToTheComputer() {
        assertTrue(
            body("transcribeRecorded").contains(
                "if (isPrivate) transcribePasswordBlocking(appCtx, recorded.wavBytes, recorded.targetApp, t0)\n" +
                    "            else routeAndTranscribeBlocking("
            )
        )
        val password = body("transcribePasswordBlocking")
        assertEquals(1, count("transcribeViaPcGateway(", password))
        assertTrue(password.contains("isPrivate = true"))
        for (service in listOf("transcribeViaAutonomousCloudAi(", "transcribeWith", "getApiKey", "cloudReady", "noEngine(")) {
            assertFalse(service, password.contains(service))
        }
        assertEquals("nowhere else", 1, count(" routeAndTranscribeBlocking(") - count("fun routeAndTranscribeBlocking("))
    }

    @Test
    fun whatTalksToTheServicesKnowsNoPassword() {
        for (name in listOf("routeAndTranscribeBlocking", "transcribeViaAutonomousCloudAi", "transcribeWithGemini", "transcribeWithMultipartWhisper")) {
            assertFalse(name, body(name).contains("isPrivate"))
        }
        val calls = count("transcribeViaAutonomousCloudAi(") - 1
        val known = listOf("routeAndTranscribeBlocking", "transcribeMeetingPassageBlocking").sumOf { count("transcribeViaAutonomousCloudAi(", body(it)) }
        assertEquals("a dictation or a meeting", calls, known)
    }

    @Test
    fun itIsSaidBeforeTheDictationWhenNothingCanListen() {
        val start = engine.substringAfter("fun startRecording(").substringBefore("AudioRecord.getMinBufferSize(")
        val asks = start.substringAfter("val engine = if (isPrivate) {", "").substringBefore("} else {")
        assertTrue(asks.contains("KaonaDictationPlan.engineOfPassword("))
        assertFalse(asks.contains("cloudReady"))
        val none = start.substringAfter("if ((isPrivate || !strictLocal) && engine == KaonaDictationPlan.Engine.NONE) {").substringBefore("}")
        assertTrue(none.contains("if (isPrivate) KaonaI18n.t(appCtx, \"password_engine\")") && none.contains("return false"))
        val recording = body("startRecording").substringAfter("activeRecording = true")
        assertTrue(recording.contains("if ((isPrivate || !strictLocal) && engine == KaonaDictationPlan.Engine.ONLY_COMPUTER) {"))
        val problem = body("computerProblem").substringAfter("val auth = ")
        assertFalse("neither a key nor a send is proposed", problem.contains("noEngine("))
        assertTrue(problem.contains("passwordProblem("))
        assertFalse(body("passwordProblem").contains("noEngine("))
    }

    @Test
    fun thePhoneListensOnItsOwn() {
        val recognition = source("KaonaPhoneRecognition")
        assertTrue(recognition.contains("SpeechRecognizer.isOnDeviceRecognitionAvailable(context)"))
        assertTrue(recognition.contains("SpeechRecognizer.createOnDeviceSpeechRecognizer(context)"))
        assertTrue(recognition.contains("!onDevice -> SpeechRecognizer.createSpeechRecognizer(context)"))
        val listen = body("startAndroidOfflineRecognizer")
        assertTrue(listen.contains("val listens = if (isPrivate) KaonaPhoneRecognition.listensOnDevice(appCtx) else"))
        assertTrue(listen.contains("KaonaPhoneRecognition.create(appCtx, onDevice = isPrivate)"))
        assertFalse(engine.contains("SpeechRecognizer.create"))
        val others = File("src/main/java/fr/lucasmoreau/kaonaspeech").listFiles().orEmpty()
            .filter { it.name != "KaonaPhoneRecognition.kt" && it.readText(Charsets.UTF_8).contains("createSpeechRecognizer(") }
        assertEquals(emptyList<File>(), others)
    }

    @Test
    fun theTextsSayItAndProposeNoSend() {
        val computer = mapOf("en" to "computer", "fr" to "ordinateur", "de" to "Computer", "ar" to "حاسوب")
        val password = mapOf("en" to "password field", "fr" to "champ de mot de passe", "de" to "Passwortfeld", "ar" to "كلمة مرور")
        for (lang in listOf("en", "fr", "de", "ar")) {
            val texts = KaonaI18n.texts(lang)
            for (key in listOf("password_engine", "password_phone_next")) {
                val text = texts[key].orEmpty()
                assertTrue("$lang $key", text.contains(computer.getValue(lang)))
                for (word in listOf("Gemini", "Groq", "OpenAI", "Settings", "Paramètres", "Einstellungen", "الإعدادات")) assertFalse(text, text.contains(word))
            }
            assertTrue(lang, texts.getValue("cloud_ai_body").contains(password.getValue(lang)))
        }
    }
}
