package fr.lucasmoreau.kaonaspeech

import android.speech.SpeechRecognizer
import fr.lucasmoreau.kaonaspeech.KaonaDictationPlan.Engine
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class KaonaDictationPlanTest {

    @Test
    fun anAiServiceThatMayBeUsedIsEnough() {
        for (mode in listOf("auto_hybrid", "standalone_cloud")) {
            for (computer in listOf(true, false)) assertEquals(Engine.ANY, KaonaDictationPlan.engine(mode, computer, true))
        }
    }

    @Test
    fun withoutOneTheComputerMustAnswer() {
        assertEquals(Engine.ONLY_COMPUTER, KaonaDictationPlan.engine("auto_hybrid", hasComputer = true, cloudReady = false))
    }

    @Test
    fun nothingIsSaidBeforeTheDictation() {
        assertEquals(Engine.NONE, KaonaDictationPlan.engine("auto_hybrid", hasComputer = false, cloudReady = false))
        // The computer is not used in this mode.
        assertEquals(Engine.NONE, KaonaDictationPlan.engine("standalone_cloud", hasComputer = true, cloudReady = false))
    }

    @Test
    fun aPasswordGoesToTheComputerOrStaysOnThePhone() {
        fun engine(computer: Boolean, failed: Boolean, phone: Boolean) = KaonaDictationPlan.engineOfPassword(computer, failed, phone)
        for (phone in listOf(true, false)) assertEquals(Engine.ONLY_COMPUTER, engine(computer = true, failed = false, phone = phone))
        assertEquals("the phone when the computer just could not", Engine.ONLY_PHONE, engine(computer = true, failed = true, phone = true))
        assertEquals("nothing else to try", Engine.ONLY_COMPUTER, engine(computer = true, failed = true, phone = false))
        for (failed in listOf(true, false)) {
            assertEquals(Engine.ONLY_PHONE, engine(computer = false, failed = failed, phone = true))
            assertEquals(Engine.NONE, engine(computer = false, failed = failed, phone = false))
        }
    }

    @Test
    fun aLanguageThePhoneLacksIsKnown() {
        for (error in listOf(SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED, SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE)) {
            assertTrue(KaonaPhoneRecognition.lacksLanguage(error))
        }
        for (error in listOf(SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT)) assertFalse(KaonaPhoneRecognition.lacksLanguage(error))
    }

    @Test
    fun aDictationNoEngineReceivedIsKeptUnlessItIsAPassword() {
        assertTrue(KaonaDictationPlan.keeps(ok = false, heardNothing = false, isPrivate = false))
        assertFalse(KaonaDictationPlan.keeps(ok = false, heardNothing = false, isPrivate = true))
        assertFalse(KaonaDictationPlan.keeps(ok = false, heardNothing = true, isPrivate = false))
        assertFalse(KaonaDictationPlan.keeps(ok = true, heardNothing = false, isPrivate = false))
    }

    @Test
    fun theWordsOfAPasswordFieldNeverWaitForAnyone() {
        assertTrue(KaonaDictationPlan.waitsForStop(isPrivate = false))
        assertFalse(KaonaDictationPlan.waitsForStop(isPrivate = true))
        assertFalse(KaonaDictationPlan.handsOver(startedPrivate = true, stoppedPrivate = false))
        assertTrue(KaonaDictationPlan.handsOver(startedPrivate = true, stoppedPrivate = true))
        assertTrue(KaonaDictationPlan.handsOver(startedPrivate = false, stoppedPrivate = false))
        assertTrue(KaonaDictationPlan.handsOver(startedPrivate = false, stoppedPrivate = true))
    }

    /** Each of these phrases exists in the 15 languages. */
    @Test
    fun thePhrasesExistInEveryLanguage() {
        val text = File("src/main/java/fr/lucasmoreau/kaonaspeech/KaonaI18n.kt").readText()
        for (key in listOf("engine_none", "engine_add_key", "pc_no_answer", "recognizer_none", "recognizer_failed", "dictation_kept", "send_again")) {
            assertEquals(key, 15, Regex("\"$key\" to \"[^\"]+\"").findAll(text).count())
        }
    }
}
