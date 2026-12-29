package fr.lucasmoreau.kaonaspeech

import fr.lucasmoreau.kaonaspeech.KaonaDictationRule.Next
import fr.lucasmoreau.kaonaspeech.KaonaDictationRule.State
import fr.lucasmoreau.kaonaspeech.KaonaFieldDictation.Field
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class KaonaFieldDictationTest {

    private val dictation = KaonaFieldDictation()
    private val company = Field("com.example.contacts", 17, 8193)
    private val name = Field("com.example.contacts", 8, 8289)
    private val nowhere = Field("com.example.launcher", 0, 0)

    /** What Android says of the fields of a web page, all shown by one view. */
    private val webText = Field("com.example.browser", -1, 0xc0a1)
    private val webTypes = listOf(0xc0a1, 0x2c0a1, 0x40a1, 0xd1, 0x4003, 0x6002)
    private val emptyPartOfThePage = Field("com.example.browser", 0, 0)

    private fun enters(restarting: Boolean, isPassword: Boolean, to: Field = company, now: Long = 0L) =
        dictation.entersField(restarting, isPassword, to, now)

    private fun starts(isPrivate: Boolean) {
        dictation.begins(isPrivate)
        dictation.listens(true)
    }

    private fun leaves(toPassword: Boolean = false, another: Boolean = false) = dictation.leavesField(toPassword, another)

    /** The words of a dictation that was stopped in the field [from]. */
    private fun words(from: Int, isPrivate: Boolean, inPassword: Boolean = isPrivate) =
        dictation.wordsCome(State.STOPPED, from, isPrivate, inPassword, hasField = true)

    /** The keyboard goes to another field, as the service does it. */
    private fun moves(to: Field, restarting: Boolean = true): Next? =
        if (enters(restarting, isPassword = false, to = to)) leaves() else null

    @Test
    fun leavingTheFieldKeepsTheDictationUnderWayAndForgetsAPrivateOne() {
        for (toPassword in listOf(false, true)) {
            for ((isPrivate, next) in listOf(false to Next.KEEP, true to Next.FORGET)) {
                starts(isPrivate)
                assertEquals(next, leaves(toPassword))
                assertEquals("once", Next.GO_ON, leaves(toPassword))
            }
        }
    }

    @Test
    fun afterTheCrossLatePrivateWordsAreForgotten() {
        starts(true)
        val first = dictation.awaitsWords(true)
        starts(true)
        dictation.forget()
        // Another password field of the same web page may be in front now.
        assertEquals(Next.FORGET, words(first, isPrivate = true))
        starts(false)
        val ordinary = dictation.awaitsWords(false)
        dictation.forget()
        assertEquals("ordinary ones stay", Next.KEEP, words(ordinary, isPrivate = false))
    }

    @Test
    fun theDictationOfTheBubbleStopsWhenAPasswordFieldOpens() {
        assertEquals("the bubble writes there", Next.GO_ON, leaves(toPassword = false, another = true))
        assertEquals(Next.KEEP, leaves(toPassword = true, another = true))
    }

    @Test
    fun ordinaryWordsWaitInFrontOfAPasswordField() {
        starts(false)
        val field = dictation.awaitsWords(false)
        assertTrue(dictation.expectsWords(inPassword = false))
        assertEquals(Next.GO_ON, leaves(toPassword = true))
        assertFalse("nothing to wait for here", dictation.expectsWords(inPassword = true))
        assertEquals(Next.KEEP, words(field, isPrivate = false, inPassword = true))
        // Sent again, then a password field opens before its words come.
        val again = dictation.awaitsWords(false)
        assertEquals(Next.GO_ON, leaves(toPassword = true))
        assertEquals(Next.KEEP, dictation.wordsCome(State.KEPT, again, false, true, hasField = true))
        assertFalse(dictation.expectsWords(inPassword = false))
    }

    @Test
    fun ordinaryWordsThatComeLateChangeNothingForAPassword() {
        starts(false)
        val first = dictation.awaitsWords(false)
        assertTrue(enters(restarting = false, isPassword = true))
        leaves(toPassword = true)
        starts(true)
        assertFalse("it listens", dictation.expectsWords(inPassword = true))
        val field = dictation.awaitsWords(true)
        assertEquals(Next.KEEP, words(first, isPrivate = false, inPassword = true))
        assertTrue(dictation.expectsWords(inPassword = true))
        assertTrue("still another field of the same page", enters(restarting = true, isPassword = true))
        assertEquals(Next.FORGET, leaves(toPassword = true))
        assertEquals(Next.FORGET, words(field, isPrivate = true))
    }

    @Test
    fun nothingToKeepWithoutADictation() {
        assertEquals(Next.GO_ON, leaves())
        starts(false)
        // The engine refused, or stopped by itself.
        dictation.listens(false)
        assertEquals(Next.GO_ON, leaves())
    }

    @Test
    fun aPasswordIsWrittenInItsFieldOnly() {
        starts(true)
        val field = dictation.awaitsWords(true)
        assertEquals(Next.WRITE, words(field, true))
        assertEquals("written: nothing left to forget", Next.GO_ON, leaves())

        starts(true)
        val left = dictation.awaitsWords(true)
        assertEquals("its words are still expected", Next.FORGET, leaves())
        assertEquals(Next.FORGET, words(left, true))
    }

    @Test
    fun otherWordsAreWrittenInTheirFieldOrWait() {
        starts(false)
        assertEquals(Next.WRITE, words(dictation.awaitsWords(false), false))
        starts(false)
        val field = dictation.awaitsWords(false)
        assertEquals(Next.GO_ON, leaves())
        assertTrue("still expected", dictation.expectsWords(inPassword = false))
        assertEquals(Next.KEEP, words(field, false))
        assertFalse(dictation.expectsWords(inPassword = false))
        assertEquals("sent again where the person is", Next.WRITE, dictation.wordsCome(State.KEPT, field, false, false, hasField = true))
    }

    @Test
    fun anotherFieldOfTheSamePageIsAnotherField() {
        val drawnByTheApp = Field("com.example.notes", -1, 8193)
        val fields = listOf(webText.id, 21).flatMap { id -> webTypes.map { Field("com.example.browser", id, it) } } + drawnByTheApp
        for (to in fields) {
            enters(restarting = false, isPassword = false, to = webText)
            starts(false)
            assertEquals("$to while dictating", Next.KEEP, moves(to))
            starts(false)
            val field = dictation.awaitsWords(false)
            assertEquals("$to after Stop", Next.GO_ON, moves(to))
            assertEquals("$to after Stop", Next.KEEP, words(field, false))
        }
    }

    @Test
    fun anAppMayRestartItsOwnField() {
        for (type in listOf(1, 2, 3, 8193, 0x4001, 0x20001, 0x2002)) {
            val own = company.copy(type = type)
            enters(restarting = false, isPassword = false, to = own)
            starts(false)
            assertNull("$type", moves(own))
            val field = dictation.awaitsWords(false)
            assertNull("$type", moves(own))
            assertEquals("$type", Next.WRITE, words(field, false))
        }
    }

    /** Capitals after a space, a text put in form as it comes: the app restarts its field after a key. */
    @Test
    fun anAppMayAnswerWhatTheKeyboardWrites() {
        val drawnByTheApp = Field("com.example.notes", -1, 0x20001)
        for (own in listOf(company, drawnByTheApp, Field("com.example.notes", 0, 2))) {
            for (to in listOf(own, own.copy(type = own.type or 0x1000), own.copy(type = own.type or 0x80000), own)) {
                enters(restarting = false, isPassword = false, to = own)
                starts(false)
                dictation.writes(1000L)
                assertFalse("$to while dictating", enters(restarting = true, isPassword = false, to = to, now = 1000L + KaonaFieldDictation.ANSWERS_MS - 1))
                assertFalse("more than once", enters(restarting = true, isPassword = false, to = own, now = 1100L))
                val field = dictation.awaitsWords(false)
                dictation.writes(2000L)
                assertFalse("$to after Stop", enters(restarting = true, isPassword = false, to = to, now = 2100L))
                assertEquals(Next.WRITE, words(field, false))
            }
        }
    }

    @Test
    fun onlyAnAnswerIsTheSameField() {
        val drawn = Field("com.example.notes", -1, 0x20001)
        fun after(from: Field, to: Field, restarting: Boolean = true, delay: Long = 100L, isPassword: Boolean = false): Boolean {
            enters(restarting = false, isPassword = false, to = from)
            starts(false)
            dictation.writes(1000L)
            return enters(restarting, isPassword, to, 1000L + delay)
        }
        assertTrue("too late", after(drawn, drawn, delay = KaonaFieldDictation.ANSWERS_MS))
        assertTrue("another view", after(drawn, drawn, restarting = false))
        assertTrue("another kind of text", after(drawn, drawn.copy(type = 33)))
        assertTrue("a number", after(drawn, drawn.copy(type = 2)))
        assertTrue("another id", after(drawn, drawn.copy(id = 5)))
        assertTrue("another app", after(drawn, drawn.copy(app = "com.example.mail")))
        assertTrue("no field", after(drawn, drawn.copy(type = 0)))
        assertTrue("no field either", after(emptyPartOfThePage, emptyPartOfThePage))
        assertTrue("a password", after(drawn, drawn, isPassword = true))
        for (type in webTypes) for (id in listOf(-1, 21)) {
            val page = Field("com.example.browser", id, type)
            assertTrue("a page: $page", after(page, page))
        }
        assertTrue("options that change by themselves", after(company, company.copy(type = company.type or 0x1000), delay = 600L))
    }

    @Test
    fun aPrivateDictationStopsAtARestartEvenAfterAKey() {
        enters(restarting = false, isPassword = true)
        starts(true)
        dictation.writes(1000L)
        assertTrue(enters(restarting = true, isPassword = true, now = 1010L))
        assertEquals(Next.FORGET, leaves())
    }

    @Test
    fun theKeyboardSaysAllThatItWrites() {
        val keyboard = source("KaonaSpeechIMEService")
        val write = keyboard.substringAfter("private fun write(").substringBefore("\n    }")
        assertTrue(write.contains("dictation.writes(SystemClock.uptimeMillis())"))
        assertTrue("before the app can answer", write.indexOf("dictation.writes(") < write.indexOf("currentInputConnection?.change()"))
        val changes = Regex("(commitText|deleteSurroundingText)\\(").findAll(keyboard).count()
        assertEquals("nothing else writes", changes, Regex("write \\{ (commitText|deleteSurroundingText)\\(").findAll(keyboard).count())
        assertEquals(4, changes)
    }

    /** A browser that gives its view an id and says nothing of a page. */
    @Test
    fun aRestartWithAnotherTypeIsAnotherField() {
        val email = company.copy(type = 33)
        enters(restarting = false, isPassword = false, to = company)
        starts(false)
        assertEquals("while dictating", Next.KEEP, moves(email))
        starts(false)
        val field = dictation.awaitsWords(false)
        assertEquals("after Stop", Next.GO_ON, moves(company))
        assertEquals("after Stop", Next.KEEP, words(field, false))
    }

    @Test
    fun wordsWaitWhenAnEmptyPartOfThePageWasTouched() {
        for (page in listOf(webText, company)) {
            enters(restarting = false, isPassword = false, to = page)
            starts(false)
            val field = dictation.awaitsWords(false)
            assertEquals(Next.GO_ON, moves(emptyPartOfThePage))
            assertEquals(Next.KEEP, dictation.wordsCome(State.STOPPED, field, false, false, hasField = false))
            enters(restarting = true, isPassword = false, to = page)
            val again = dictation.awaitsWords(false)
            moves(emptyPartOfThePage)
            assertEquals("sent again, then nowhere", Next.KEEP, dictation.wordsCome(State.KEPT, again, false, false, hasField = false))
            assertFalse(dictation.expectsWords(inPassword = false))
        }
    }

    @Test
    fun aPrivateWordIsNeverKeptForLackOfAField() {
        for (inPassword in listOf(false, true)) {
            starts(true)
            val field = dictation.awaitsWords(true)
            assertEquals(Next.FORGET, dictation.wordsCome(State.STOPPED, field, true, inPassword, hasField = false))
        }
        assertFalse("nothing more is awaited", dictation.expectsWords(inPassword = true))
    }

    @Test
    fun onlyWhatHasItsOwnConnectionTakesText() {
        val text = 0x20001
        assertTrue("a field", KaonaFieldDictation.takesText(ownConnection = true, shown = true, type = text))
        assertTrue("a field, the keyboard just closed", KaonaFieldDictation.takesText(ownConnection = true, shown = false, type = text))
        assertTrue("a terminal", KaonaFieldDictation.takesText(ownConnection = true, shown = true, type = 0))
        assertFalse("an empty part of a page", KaonaFieldDictation.takesText(ownConnection = true, shown = false, type = 0))
        for (shown in listOf(false, true)) for (type in listOf(0, text)) {
            assertFalse("not a field", KaonaFieldDictation.takesText(ownConnection = false, shown, type))
        }
        val keyboard = source("KaonaSpeechIMEService")
        assertTrue(keyboard.contains("ownConnection = connection != null && connection !== currentInputBinding?.connection,"))
        assertEquals("asked for all the words", 2, Regex("\\bhasField\\(\\)").findAll(keyboard).count())
        val written = keyboard.substringAfter("private fun showOutcome(").substringBefore("\n    }\n")
        val refused = written.substringAfter("if (!write { commitText(written, 1) }) {").substringBefore("return")
        assertTrue("a refused text waits, never a password", refused.contains("if (!isPassword) keepWords(outcome)"))
        assertTrue("said once it is there", written.indexOf("commitText(") < written.indexOf("\"injected_ok\""))
    }

    @Test
    fun wordsThatComeLateDoNotStopTheNextDictation() {
        starts(true)
        val field = dictation.awaitsWords(true)
        starts(false)
        assertEquals(Next.WRITE, words(field, true))
        assertEquals("the next one is still under way", Next.KEEP, leaves())
    }

    @Test
    fun privateWordsThatComeLateAreNotWrittenWhenTheNextDictationIsKept() {
        starts(true)
        val field = dictation.awaitsWords(true)
        starts(false)
        assertEquals(Next.KEEP, leaves())
        assertEquals(Next.FORGET, words(field, true))
    }

    @Test
    fun aRestartInAnOrdinaryFieldIsTheSameField() {
        assertTrue(enters(restarting = false, isPassword = false))
        starts(false)
        assertFalse(enters(restarting = true, isPassword = false))
        assertTrue(enters(restarting = false, isPassword = false))
    }

    @Test
    fun goingInOrOutOfAPasswordFieldOfAWebPageChangesTheField() {
        enters(restarting = false, isPassword = false)
        starts(false)
        assertTrue(enters(restarting = true, isPassword = true))
        assertEquals(Next.KEEP, leaves())
        assertFalse(enters(restarting = true, isPassword = true))
        assertTrue(enters(restarting = true, isPassword = false))
    }

    @Test
    fun aPrivateDictationDoesNotFollowToAnotherPasswordFieldOfTheSamePage() {
        enters(restarting = false, isPassword = true)
        starts(true)
        assertTrue(enters(restarting = true, isPassword = true))
        assertEquals(Next.FORGET, leaves())
        starts(true)
        val field = dictation.awaitsWords(true)
        assertTrue(enters(restarting = true, isPassword = true))
        assertEquals(Next.FORGET, leaves())
        assertEquals(Next.FORGET, words(field, true))
    }

    @Test
    fun aClosedKeyboardKeepsWhatWasSaidAndForgetsAPassword() {
        assertNull("no dictation", dictation.closes(0L))
        assertEquals(Next.GO_ON, dictation.staysClosed())
        starts(false)
        assertEquals("it may open again at once", KaonaFieldDictation.REOPENS_MS, dictation.closes(0L))
        assertEquals(Next.KEEP, dictation.staysClosed())
        assertNull("once", dictation.closes(0L))
        starts(true)
        assertEquals("a password does not wait", 0L, dictation.closes(0L))
        assertEquals(Next.FORGET, dictation.staysClosed())
    }

    @Test
    fun closingAfterStopChangesNothing() {
        for (isPrivate in listOf(false, true)) {
            starts(isPrivate)
            val field = dictation.awaitsWords(isPrivate)
            assertNull(dictation.closes(0L))
            assertEquals(Next.GO_ON, dictation.staysClosed())
            assertEquals(Next.WRITE, words(field, isPrivate))
        }
    }

    /** What Android says when an app is built again, then gives its field back. */
    @Test
    fun theDictationGoesOnWhenTheScreenTurns() {
        enters(restarting = false, isPassword = false)
        starts(false)
        dictation.screenChanges(1000L)
        assertFalse(enters(restarting = true, isPassword = false, now = 1040L))
        assertEquals("until the app is there again", 3700L, dictation.closes(1300L))
        assertTrue("the field is expected back", dictation.mayComeBack(3270L))
        assertFalse("the same field", enters(restarting = false, isPassword = false, now = 3500L))
        assertEquals("then a closed keyboard waits no longer", KaonaFieldDictation.REOPENS_MS, dictation.closes(3600L))
        assertTrue("it comes back once", enters(restarting = false, isPassword = false, now = 3700L))
    }

    @Test
    fun theDictationGoesOnInAWebPageWhenTheScreenTurns() {
        enters(restarting = false, isPassword = false, to = webText)
        starts(false)
        dictation.screenChanges(1000L)
        assertFalse("the same view starts again", enters(restarting = true, isPassword = false, to = webText, now = 1200L))
        assertTrue("once", enters(restarting = true, isPassword = false, to = webText, now = 1300L))
        starts(false)
        dictation.screenChanges(2000L)
        assertTrue(enters(restarting = true, isPassword = false, to = webText.copy(type = 0xd1), now = 2100L))
    }

    @Test
    fun afterTheScreenTurnedAnotherFieldIsAnotherField() {
        for (to in listOf(name, nowhere, company.copy(app = "com.example.mail"))) {
            enters(restarting = false, isPassword = false)
            starts(false)
            dictation.screenChanges(0L)
            assertTrue("$to", enters(restarting = false, isPassword = false, to = to, now = 100L))
            assertEquals(Next.KEEP, leaves())
        }
    }

    @Test
    fun aFieldWithoutAnIdIsNotRecognized() {
        for (id in listOf(-1, 0)) {
            enters(restarting = false, isPassword = false, to = company.copy(id = id))
            starts(false)
            dictation.screenChanges(0L)
            assertTrue("$id", enters(restarting = false, isPassword = false, to = company.copy(id = id), now = 100L))
            assertEquals(Next.KEEP, leaves())
        }
    }

    @Test
    fun aFieldThatComesBackTooLateIsAnotherOne() {
        enters(restarting = false, isPassword = false)
        starts(false)
        dictation.screenChanges(0L)
        val late = KaonaFieldDictation.REBUILT_MS
        assertFalse(dictation.mayComeBack(late))
        assertTrue(enters(restarting = false, isPassword = false, now = late))
    }

    @Test
    fun aPasswordIsForgottenWhenTheScreenTurns() {
        enters(restarting = false, isPassword = true)
        starts(true)
        dictation.screenChanges(0L)
        assertFalse(dictation.mayComeBack(10L))
        assertEquals(0L, dictation.closes(10L))
        assertTrue(enters(restarting = true, isPassword = true, now = 10L))
        assertEquals(Next.FORGET, leaves())
    }

    @Test
    fun theScreenThatTurnedBeforeTheDictationDoesNotCount() {
        enters(restarting = false, isPassword = false)
        dictation.screenChanges(0L)
        assertTrue("nothing is under way", enters(restarting = false, isPassword = false, now = 10L))
        dictation.screenChanges(20L)
        starts(false)
        assertEquals(KaonaFieldDictation.REOPENS_MS, dictation.closes(30L))
    }

    @Test
    fun everyWayToCloseTheKeyboardStopsItsMicrophone() {
        val keyboard = source("KaonaSpeechIMEService")
        val body = { name: String -> keyboard.substringAfter("fun $name(").substringBefore("\n    }") }
        assertTrue("back key, page left", body("onFinishInputView").contains("stopIfStaysClosed()"))
        assertTrue("other app, screen off", body("onFinishInput").contains("stopIfStaysClosed() else leaveField(toPassword = false)"))
        val destroy = body("onDestroy")
        assertTrue("other keyboard", destroy.contains("closeDictation()"))
        assertFalse("what was said is not thrown away", destroy.contains("cancelRecording"))
        assertTrue(destroy.indexOf("closeDictation()") < destroy.indexOf("removeCallbacksAndMessages"))
        assertTrue("open again", body("onStartInputView").contains("removeCallbacks(staysClosedRunnable)"))
        assertTrue(body("onConfigurationChanged").contains("dictation.screenChanges("))
        val close = body("closeDictation")
        assertTrue(close.contains("Next.KEEP -> keepDictation()") && close.contains("Next.FORGET -> forgetDictation()"))
        assertTrue("the bubble keeps its own dictation", close.trimStart().substringAfter("{").trimStart().startsWith("knowWhoListens()"))
        assertTrue(body("knowWhoListens").contains("startedHere != KaonaSpeechEngine.underWay"))
    }

    @Test
    fun theKeyboardStopsTheMicrophoneAndOffersToSendAgain() {
        val leave = source("KaonaSpeechIMEService").substringAfter("private fun leaveField(").substringBefore("override fun")
        assertTrue(leave.contains("Next.KEEP -> keepDictation()"))
        assertTrue(leave.contains("Next.FORGET -> forgetDictation()"))
        val keep = source("KaonaSpeechEngine").substringAfter("fun keepRecording(").substringBefore("private fun keptWordsEnded")
        assertTrue("a private one is forgotten first", keep.contains("if (privateRecording || !isRecording) {"))
        assertTrue("the microphone is released", keep.contains("cancelRecording()") && keep.contains("sr?.stopListening()"))
    }

    private fun source(name: String) =
        File("src/main/java/fr/lucasmoreau/kaonaspeech/$name.kt").readText(Charsets.UTF_8).replace("\r\n", "\n")
}
