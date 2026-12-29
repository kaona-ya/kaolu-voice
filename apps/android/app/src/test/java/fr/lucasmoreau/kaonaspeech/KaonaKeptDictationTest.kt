package fr.lucasmoreau.kaonaspeech

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class KaonaKeptDictationTest {

    private val kept = KaonaKeptDictation()
    private val sound = byteArrayOf(1, 2, 3)

    @Test
    fun aSoundWaitsUntilItIsSentAgain() {
        assertFalse(kept.waits)
        assertTrue(kept.keepSound(1, sound, "Notes", toHistory = true))
        assertTrue(kept.waits)
        val again = kept.take()!!
        assertArrayEquals(sound, again.sound)
        assertEquals("Notes", again.targetApp)
        assertTrue(again.toHistory)
        assertFalse(kept.waits)
        assertNull(kept.take())
    }

    @Test
    fun theLastWordsOfThePhoneCompleteTheFirst() {
        kept.keepWords(3, "bonjour", "Notes", complete = false)
        assertTrue(kept.lastWords(3, "bonjour Camille"))
        val again = kept.take()!!
        assertNull(again.sound)
        assertEquals("bonjour Camille", again.words)
        assertEquals("Notes", again.targetApp)
    }

    @Test
    fun withoutLastWordsTheFirstStay() {
        kept.keepWords(3, "bonjour", "Notes", complete = false)
        assertTrue(kept.lastWords(3, ""))
        assertFalse("told once", kept.lastWords(3, ""))
        assertEquals("bonjour", kept.take()!!.words)
    }

    @Test
    fun nothingWaitsUntilThePhoneGivesWords() {
        kept.keepWords(3, "", "Notes", complete = false)
        assertFalse(kept.waits)
        assertTrue(kept.lastWords(3, "bonjour"))
        assertTrue(kept.waits)
    }

    @Test
    fun wordsThatComeAfterItWasSentOrForgottenChangeNothing() {
        kept.keepWords(3, "bonjour", "Notes", complete = false)
        kept.take()
        assertFalse(kept.lastWords(3, "bonjour Camille"))
        kept.keepWords(4, "bonsoir", "Notes", complete = false)
        assertFalse("another dictation", kept.lastWords(3, "bonjour Camille"))
        kept.forget()
        assertFalse(kept.lastWords(4, "bonsoir Camille"))
        assertFalse(kept.waits)
    }

    @Test
    fun wordsAlreadyWrittenDownGoToTheHistoryOnce() {
        kept.keepWritten(2, "bonjour", "Notes")
        val again = kept.take()!!
        assertEquals("bonjour", again.words)
        assertFalse(again.toHistory)
    }

    @Test
    fun wordsAlreadyInTheHistoryDoNotTakeThePlaceOfAnotherOne() {
        kept.keepSound(2, sound, "Mail", toHistory = true)
        kept.keepWritten(1, "bonjour", "Notes")
        assertArrayEquals(sound, kept.take()!!.sound)
        kept.keepWords(4, "", "Notes", complete = false)
        kept.keepWritten(3, "bonjour", "Notes")
        assertTrue("its last words still come", kept.lastWords(4, "bonsoir"))
        assertEquals("bonsoir", kept.take()!!.words)
    }

    @Test
    fun noOrdinaryDictationStartsWhileAnotherOneWaits() {
        assertFalse(kept.refuses(isPrivate = false))
        val waiting = listOf<() -> Unit>(
            { kept.keepSound(1, sound, "Notes", toHistory = true) },
            { kept.keepWords(2, "bonjour", "Notes", complete = false) },
            { kept.keepWords(3, "bonjour", "Notes", complete = true) },
            { kept.keepWritten(4, "bonjour", "Notes") }
        )
        for (wait in waiting) {
            wait()
            assertTrue(kept.refuses(isPrivate = false))
            assertFalse("a password field dictates", kept.refuses(isPrivate = true))
            assertTrue("asking takes nothing away", kept.waits)
            kept.take()
            assertFalse("sent again", kept.refuses(isPrivate = false))
            wait()
            kept.forget()
            assertFalse("taken away by the person", kept.refuses(isPrivate = false))
        }
    }

    @Test
    fun aStartIsRefusedOnlyUntilThePhoneIsDone() {
        kept.keepWords(2, "", "Notes", complete = false)
        assertFalse(kept.waits)
        assertTrue("its last words may still come", kept.refuses(isPrivate = false))
        assertTrue(kept.lastWords(2, ""))
        assertFalse("nothing was said", kept.refuses(isPrivate = false))
        kept.keepWords(3, "", "Notes", complete = true)
        assertFalse("no word will come", kept.refuses(isPrivate = false))
    }

    @Test
    fun theKeyboardAndTheBubbleAreToldWhenItBeginsOrStopsToWait() {
        val told = mutableListOf<Boolean>()
        kept.onChange = { told += kept.waits }
        kept.keepSound(1, sound, "Notes", toHistory = true)
        kept.take()
        assertEquals("sent again, at once", listOf(true, false), told)
        kept.keepSound(1, sound, "Notes", toHistory = true)
        kept.forget()
        kept.forget()
        assertEquals("taken away, once", listOf(true, false, true, false), told)
        kept.keepWords(2, "", "Notes", complete = false)
        assertEquals("nothing waits yet", 4, told.size)
        kept.lastWords(2, "Hello.")
        kept.keepWords(3, "Hello again.", "Notes", complete = true)
        assertEquals("another one took its place", listOf(true), told.drop(4))
    }

    @Test
    fun theOtherOneNoLongerOffersToSendAgain() {
        val source = { name: String -> File("src/main/java/fr/lucasmoreau/kaonaspeech/$name.kt").readText(Charsets.UTF_8).replace("\r\n", "\n") }
        for (name in listOf("KaonaSpeechIMEService", "KaonaOverlayBubbleService")) {
            val code = source(name)
            assertTrue(name, code.substringAfter("fun onCreate()").substringBefore("\n    }").contains("registerKeptListener(keptListener)"))
            assertTrue(name, code.substringAfter("fun onDestroy()").substringBefore("\n    }").contains("unregisterKeptListener(keptListener)"))
        }
        assertTrue(source("KaonaSpeechIMEService").contains("private val keptListener: () -> Unit = { showState() }"))
        val bubble = source("KaonaOverlayBubbleService").substringAfter("private val keptListener").substringBefore("\n    }")
        assertTrue(bubble.contains("if (offersAgain() && !KaonaSpeechEngine.hasKeptDictation) transitionToMode(BubbleMode.COLLAPSED_IDLE)"))
        assertTrue("on the main thread", source("KaonaSpeechEngine").contains("onChange = { mainHandler.post { keptListeners.forEach { it() } } }"))
    }

    @Test
    fun theMostRecentOneWaits() {
        assertTrue(kept.keepSound(1, sound, "Notes", toHistory = true))
        assertTrue(kept.keepSound(2, sound, "Mail", toHistory = true))
        assertFalse(kept.keepSound(1, sound, "Notes", toHistory = true))
        assertEquals("Mail", kept.take()!!.targetApp)
        kept.keepWords(4, "", "Notes", complete = false)
        assertFalse("its last words may still come", kept.keepSound(3, sound, "Mail", toHistory = true))
    }
}
