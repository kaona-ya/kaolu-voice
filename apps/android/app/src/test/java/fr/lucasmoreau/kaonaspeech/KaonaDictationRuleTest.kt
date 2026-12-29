package fr.lucasmoreau.kaonaspeech

import fr.lucasmoreau.kaonaspeech.KaonaDictationRule.Button
import fr.lucasmoreau.kaonaspeech.KaonaDictationRule.Next
import fr.lucasmoreau.kaonaspeech.KaonaDictationRule.State
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class KaonaDictationRuleTest {

    private data class Case(val state: State, val madeInPassword: Boolean, val sameField: Boolean, val inPassword: Boolean)

    private val expected = mapOf(
        // Said in an ordinary field.
        Case(State.UNDER_WAY, false, true, false) to Next.GO_ON,
        Case(State.UNDER_WAY, false, true, true) to Next.KEEP,
        Case(State.UNDER_WAY, false, false, false) to Next.KEEP,
        Case(State.UNDER_WAY, false, false, true) to Next.KEEP,
        Case(State.KEPT, false, true, false) to Next.WRITE,
        Case(State.KEPT, false, true, true) to Next.KEEP,
        Case(State.KEPT, false, false, false) to Next.WRITE,
        Case(State.KEPT, false, false, true) to Next.KEEP,
        Case(State.STOPPED, false, true, false) to Next.WRITE,
        Case(State.STOPPED, false, true, true) to Next.KEEP,
        Case(State.STOPPED, false, false, false) to Next.KEEP,
        Case(State.STOPPED, false, false, true) to Next.KEEP,
        // Said in a password field.
        Case(State.UNDER_WAY, true, true, true) to Next.GO_ON,
        Case(State.UNDER_WAY, true, true, false) to Next.FORGET,
        Case(State.UNDER_WAY, true, false, true) to Next.FORGET,
        Case(State.UNDER_WAY, true, false, false) to Next.FORGET,
        Case(State.KEPT, true, true, true) to Next.FORGET,
        Case(State.KEPT, true, true, false) to Next.FORGET,
        Case(State.KEPT, true, false, true) to Next.FORGET,
        Case(State.KEPT, true, false, false) to Next.FORGET,
        Case(State.STOPPED, true, true, true) to Next.WRITE,
        Case(State.STOPPED, true, true, false) to Next.FORGET,
        Case(State.STOPPED, true, false, true) to Next.FORGET,
        Case(State.STOPPED, true, false, false) to Next.FORGET
    )

    private val both = listOf(false, true)

    private fun cases() = State.values().flatMap { state ->
        both.flatMap { made -> both.flatMap { same -> both.map { now -> Case(state, made, same, now) } } }
    }

    private fun next(case: Case) =
        KaonaDictationRule.next(case.state, case.madeInPassword, case.sameField, case.inPassword)

    @Test
    fun everyCombinationHasItsAnswer() {
        assertEquals(cases().toSet(), expected.keys)
        for ((case, next) in expected) assertEquals(case.toString(), next, next(case))
    }

    @Test
    fun wordsNeverGoBetweenAPasswordFieldAndAnotherOne() {
        for (case in cases()) {
            val next = next(case)
            if (case.madeInPassword != case.inPassword) assertFalse(case.toString(), next == Next.WRITE || next == Next.GO_ON)
            if (case.madeInPassword) assertFalse(case.toString(), next == Next.KEEP)
            else assertFalse(case.toString(), next == Next.FORGET)
        }
    }

    @Test
    fun theButtonDictatesInAPasswordFieldEvenIfADictationWaits() {
        fun button(underWay: Boolean, isPrivate: Boolean, waits: Boolean, inPassword: Boolean) =
            KaonaDictationRule.button(underWay, isPrivate, waits, inPassword)
        for (waits in both) {
            assertEquals(Button.DICTATE, button(false, false, waits, true))
            assertEquals("a private one ended before", Button.DICTATE, button(false, true, waits, true))
            assertEquals("its own dictation", Button.STOP, button(true, true, waits, true))
            assertEquals("the one of another field", Button.DICTATE, button(true, false, waits, true))
            val idle = if (waits) Button.SEND_AGAIN else Button.DICTATE
            for (isPrivate in both) assertEquals(idle, button(false, isPrivate, waits, false))
            assertEquals(Button.STOP, button(true, false, waits, false))
            assertEquals("never stopped to be written here", idle, button(true, true, waits, false))
        }
    }

    private fun source(name: String) =
        File("src/main/java/fr/lucasmoreau/kaonaspeech/$name.kt").readText(Charsets.UTF_8).replace("\r\n", "\n")

    private fun String.body(name: String) = substringAfter("private fun $name(").substringBefore("\n    }")

    @Test
    fun theKeyboardAsksBeforeItWrites() {
        val keyboard = source("KaonaSpeechIMEService")
        assertEquals("one place writes what was dictated", 1, Regex("commitText\\(written").findAll(keyboard).count())
        assertTrue(keyboard.body("showOutcome").contains("commitText(written"))
        val calls = Regex("(?<!fun )showOutcome\\(").findAll(keyboard).count()
        assertEquals("only after the rule", 1, calls)
        val come = keyboard.body("wordsCome")
        assertTrue(come.contains("dictation.wordsCome(state, from, isPrivate, isPasswordField(currentInputEditorInfo), hasField())"))
        assertTrue(come.contains("Next.WRITE -> showOutcome("))
        assertTrue(come.contains("Next.KEEP -> keepWords(outcome)"))
        assertTrue(keyboard.body("keepWords").contains("KaonaSpeechEngine.keepWords(outcome, "))
        assertTrue(keyboard.body("sendDictationAgain").contains("{ wordsCome(it, State.KEPT, field, false) }"))
        assertTrue(keyboard.body("finishImeDictation").contains("{ wordsCome(it, State.STOPPED, field, isPrivate) }"))
        assertTrue(source("KaonaFieldDictation").contains("KaonaDictationRule.next(state, isPrivate, from == field, inPassword)"))
    }

    @Test
    fun theKeyboardShowsItsStateEachTimeItOpens() {
        val keyboard = source("KaonaSpeechIMEService")
        val opens = keyboard.substringAfter("override fun onStartInputView(").substringBefore("\n    }")
        assertTrue(opens.contains("if (!restarting || mainButton() != shownButton) showState()"))
        assertTrue(keyboard.body("leaveField").contains("Next.GO_ON, Next.WRITE -> showState()"))
        assertTrue(keyboard.body("showState").contains("val button = mainButton()"))
        assertTrue(keyboard.body("mainButton").isNotEmpty() && keyboard.contains("private fun mainButton(): Button = KaonaDictationRule.button("))
        val tap = keyboard.substringAfter("dictateBtn = KaonaUi.IconLabelButton(this)").substringBefore("cancelBtn = ")
        assertTrue("asked again at the tap", tap.contains("val button = mainButton()"))
    }

    @Test
    fun theCrossTakesAwayOnlyWhatIsShown() {
        val cross = source("KaonaSpeechIMEService").substringAfter("cancelBtn = KaonaUi.iconButton(").substringBefore("}.apply")
        val kept = cross.substringAfter("if (shownButton == Button.SEND_AGAIN) {").substringBefore("} else {")
        assertTrue(kept.contains("KaonaSpeechEngine.forgetKeptDictation()"))
        assertFalse(cross.substringAfter("} else {").contains("forgetKeptDictation"))
        val bubble = source("KaonaOverlayBubbleService").body("abortLiveDictation")
        assertTrue(
            bubble.substringAfter("if (mode == BubbleMode.EXPANDED_RESULT) {").substringBefore("} else {")
                .contains("if (offersAgain()) KaonaSpeechEngine.forgetKeptDictation()")
        )
        assertFalse(bubble.substringAfter("} else {").contains("forgetKeptDictation"))
    }

    @Test
    fun theEngineRefusesToStartBeforeItTouchesAnything() {
        val engine = source("KaonaSpeechEngine")
        val start = engine.substringAfter("    fun startRecording(").substringBefore("\n    }")
        val refusal = start.indexOf("if (kept.refuses(isPrivate)) {")
        val words = start.indexOf("if (!isPrivate && offlineEndedEarly != null && !kept.waits) keepRecording(context) {}")
        assertTrue("the words that wait for Stop are kept first", words in 0 until refusal)
        for (change in listOf("offlineEndedEarly = null", "privateRecording = ", "recordingTargetApp = ", "dictationNumber", "AudioRecord(")) {
            assertTrue(change, start.indexOf(change) > refusal)
        }
        val refused = start.substring(refusal).substringBefore("}")
        assertTrue(refused.contains("\"dictation_kept\"") && refused.contains("return false"))
        assertEquals("only when the person asks", 1, Regex("kept\\.forget\\(\\)").findAll(engine).count())
        assertTrue(engine.contains("fun forgetKeptDictation() = kept.forget()"))
    }

    @Test
    fun theBubbleOffersTheDictationThatWaits() {
        val bubble = source("KaonaOverlayBubbleService")
        val begin = bubble.body("beginLiveDictation")
        assertTrue("what the engine refuses is shown", begin.substringAfter("onError = {").contains("showNotListening(errMsg)"))
        val shown = bubble.body("showNotListening")
        assertTrue(shown.contains("val kept = KaonaSpeechEngine.hasKeptDictation"))
        assertTrue(shown.contains("explain(reason, kept)"))
        assertTrue("stays open", shown.contains("if (!kept) mainHandler.postDelayed(collapseAfterResultRunnable"))
        val explain = bubble.body("explain")
        assertTrue(explain.contains("labelMainButton(sendAgain = kept)"))
        assertTrue(explain.contains("cancelDictBtn.visibility = if (kept) View.VISIBLE else View.GONE"))
        assertTrue(bubble.contains("if (mode == BubbleMode.EXPANDED_RESULT) sendDictationAgain() else finishAndInjectDictation()"))
        assertTrue("never in a password field", bubble.body("sendDictationAgain").contains("if (next(State.KEPT) != Next.WRITE) {"))
    }

    @Test
    fun theNotificationOfTheBubbleStartsLikeTheBubble() {
        val bubble = source("KaonaOverlayBubbleService")
        val toggle = bubble.substringAfter("ACTION_TOGGLE_DICTATION -> {").substringBefore("return START_STICKY")
        assertTrue(toggle.contains("beginLiveDictation()"))
        assertEquals("one place starts", 1, Regex("KaonaSpeechEngine\\.startRecording\\(").findAll(bubble).count())
        assertTrue(bubble.body("beginLiveDictation").contains("KaonaSpeechEngine.startRecording("))
        assertFalse(toggle.contains("forgetKeptDictation"))
    }

    @Test
    fun theTestButtonOffersTheDictationThatWaits() {
        val card = source("MainActivity").substringAfter("// 3. Live Dictation Sandbox Card").substringBefore("// 4. ")
        val idle = card.substringAfter("val showIdle = {").substringBefore("\n        }")
        assertTrue(idle.contains("offersAgain = KaonaSpeechEngine.hasKeptDictation"))
        assertTrue(idle.contains("if (offersAgain) \"send_again\" else \"test_dictate_btn\""))
        assertTrue(idle.contains("forgetBtn.visibility = if (offersAgain) View.VISIBLE else View.GONE"))
        assertTrue("asked when the page opens", card.contains("\n        showIdle()\n"))
        assertTrue("and when the engine refuses", card.substringAfter("onError = { err ->").substringBefore("}").contains("showIdle()"))
        val tap = card.substringAfter("testBtn.setOnClickListener {")
        val again = tap.indexOf("KaonaSpeechEngine.sendAgain(this, onOutcome)")
        assertTrue("before a new one", again in 0 until tap.indexOf("KaonaSpeechEngine.startRecording("))
        assertEquals(1, Regex("forgetKeptDictation").findAll(card).count())
        assertTrue(card.substringAfter("forgetBtn.setOnClickListener {").substringBefore("}").contains("forgetKeptDictation()"))
    }

    @Test
    fun theBubbleOnlyListensWhereItWouldKnowAPasswordField() {
        assertTrue(KaonaDictationRule.bubbleListens(seesFields = true, onlineAi = true))
        assertTrue(KaonaDictationRule.bubbleListens(seesFields = true, onlineAi = false))
        assertTrue("the sound stays with the phone or the computer", KaonaDictationRule.bubbleListens(seesFields = false, onlineAi = false))
        assertFalse(KaonaDictationRule.bubbleListens(seesFields = false, onlineAi = true))
    }

    @Test
    fun theBubbleAsksBeforeTheMicrophoneAndBeforeItSends() {
        val bubble = source("KaonaOverlayBubbleService")
        val asks = "if (!mayListen()) {"
        val begin = bubble.body("beginLiveDictation")
        assertTrue(begin.indexOf(asks) in 0 until begin.indexOf("KaonaSpeechEngine.startRecording("))
        assertTrue(begin.substringAfter(asks).substringBefore("}").trimEnd().endsWith("return"))
        val finish = bubble.body("finishAndInjectDictation")
        assertTrue(finish.indexOf(asks) in 0 until finish.indexOf("KaonaSpeechEngine.stopAndTranscribe("))
        val refused = finish.substringAfter(asks).substringBefore("}")
        assertTrue("nothing is kept to be sent later", refused.contains("KaonaSpeechEngine.cancelRecording()"))
        assertTrue(refused.trimEnd().endsWith("return"))
        val may = bubble.substringAfter("private fun mayListen()").substringBefore("\n    )\n")
        assertTrue("running, not only turned on", may.contains("seesFields = KaonaAccessibilityInjectorService.seesFields"))
        assertTrue(may.contains("onlineAi = KaonaSpeechEngine.mayUseOnlineAi(this)"))
        assertTrue(source("KaonaAccessibilityInjectorService").contains("get() = instance != null"))
        val online = source("KaonaSpeechEngine").substringAfter("fun mayUseOnlineAi(").substringBefore("\n\n")
        assertTrue(online.contains("!KaonaConfigStore.isStrictLocalOnly(context) && cloudReady(context)"))
    }

    @Test
    fun whyTheBubbleDoesNotListenIsSaidInEveryLanguage() {
        for (lang in KaonaI18n.SUPPORTED_LANGUAGES.map { it.code }) {
            val text = KaonaI18n.texts(lang)["bubble_needs_a11y"].orEmpty()
            assertTrue(lang, text.contains("Kaolu Voice"))
            assertTrue("$lang: five lines in the bubble", text.length <= 150)
        }
        assertTrue(source("MainActivity").substringAfter("if (!bubbleListens) {").substringBefore("}").contains("bubble_needs_a11y"))
    }
}
