package fr.lucasmoreau.kaonaspeech

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** After a dictation the keyboard reads the field dictated into, for 45 seconds, and never a password field. */
class KaonaDictatedFieldTest {

    private val ime = File("src/main/java/fr/lucasmoreau/kaonaspeech/KaonaSpeechIMEService.kt").readText(Charsets.UTF_8)

    @Test
    fun theFieldIsReadFor45Seconds() {
        val field = KaonaDictatedField()
        assertFalse(field.mayRead(1_000L, isPassword = false))
        field.received("hello", 3, 1_000L, isPassword = false)
        assertTrue(field.mayRead(46_000L, isPassword = false))
        assertFalse(field.mayRead(46_001L, isPassword = false))
        assertEquals("world", field.region("hi world"))
        assertEquals("", field.region("hi"))
    }

    @Test
    fun aPasswordFieldIsNeverFollowed() {
        val field = KaonaDictatedField()
        field.received("hello", 0, 1_000L, isPassword = true)
        assertFalse(field.mayRead(1_100L, isPassword = false))
        assertEquals("", field.text)
        field.received("hello", 0, 1_000L, isPassword = false)
        assertFalse("the field became a password field", field.mayRead(1_100L, isPassword = true))
        // A password after a text: the text is no longer followed either.
        field.received("secret", 0, 1_200L, isPassword = true)
        assertFalse(field.mayRead(1_300L, isPassword = false))
    }

    @Test
    fun anotherFieldIsNotRead() {
        val field = KaonaDictatedField()
        field.received("hello", 0, 1_000L, isPassword = false)
        field.forget()
        assertFalse(field.mayRead(1_100L, isPassword = false))
        assertEquals("", field.text)
    }

    @Test
    fun theKeyboardForgetsTheFieldItLeaves() {
        val start = ime.substringAfter("override fun onStartInput(").substringBefore("\n    }")
        assertTrue(start.contains("val isPassword = isPasswordField(attribute)"))
        assertTrue(start.contains("if (dictation.entersField(restarting, isPassword, to, SystemClock.uptimeMillis())) leaveField(isPassword)"))
        val finish = ime.substringAfter("override fun onFinishInput()").substringBefore("\n    }")
        assertTrue(finish.contains("leaveField(toPassword = false)"))
        val forget = ime.substringAfter("private fun leaveField(").substringBefore("\n    }")
        for (step in listOf("when (dictation.leavesField(toPassword, another = KaonaSpeechEngine.isRecording))", "dictated.forget()", "pendingCandidate = null", "removeCallbacks(evalAutoLearnRunnable)")) {
            assertTrue(step, forget.contains(step))
        }
    }

    @Test
    fun everyReadComesAfterTheCheck() {
        val reads = ime.split("getExtractedText(").dropLast(1)
        assertEquals(2, reads.size)
        val result = reads[0].substringAfterLast("if (outcome.ok")
        assertTrue(result, result.contains("if (isPassword) 0 else"))
        val later = reads[1].substringAfterLast("private fun ")
        assertTrue(later, later.contains("if (!dictated.mayRead(System.currentTimeMillis(), isPasswordField(currentInputEditorInfo))) return"))
        assertFalse(ime.contains("getTextBeforeCursor") || ime.contains("getTextAfterCursor") || ime.contains("getSurroundingText"))
    }
}
