package fr.lucasmoreau.kaonaspeech

import android.text.InputType
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** The accessibility service leaves password fields alone, and says exactly what it reads. */
class KaonaSensitiveFieldTest {

    private fun read(path: String) = File(path).readText(Charsets.UTF_8)
    private val service = read("src/main/java/fr/lucasmoreau/kaonaspeech/KaonaAccessibilityInjectorService.kt")

    @Test
    fun passwordFieldsAreRecognisedByFlagOrByType() {
        assertTrue(KaonaSensitiveField.isPassword(true, 0))
        for (variation in listOf(
            InputType.TYPE_TEXT_VARIATION_PASSWORD,
            InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD,
            InputType.TYPE_TEXT_VARIATION_WEB_PASSWORD
        )) {
            assertTrue(KaonaSensitiveField.isPassword(false, InputType.TYPE_CLASS_TEXT or variation))
            assertTrue(
                KaonaSensitiveField.isPassword(
                    false, InputType.TYPE_CLASS_TEXT or variation or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
                )
            )
        }
        assertTrue(KaonaSensitiveField.isPassword(false, InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_VARIATION_PASSWORD))
    }

    @Test
    fun otherFieldsAreNotTakenForPasswords() {
        for (type in listOf(
            0,
            InputType.TYPE_CLASS_TEXT,
            InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI,
            InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS,
            InputType.TYPE_CLASS_NUMBER,
            InputType.TYPE_CLASS_PHONE
        )) assertFalse("$type", KaonaSensitiveField.isPassword(false, type))
    }

    @Test
    fun aPasswordFieldIsLeftBeforeAnythingIsReadOrWritten() {
        val inject = service.substringAfter("fun injectTextIntoFocusedField(").substringBefore("private fun findFocusedEditableNode")
        val guard = inject.indexOf("if (isPasswordField(targetNode))")
        assertTrue(guard >= 0)
        for (use in listOf("readNodeActualText(", "ACTION_SET_TEXT,", "ACTION_PASTE)")) {
            assertTrue(use, inject.indexOf(use) > guard)
        }
        assertEquals("one place decides", 1, Regex("(?<!KaonaSensitiveField)\\.isPassword\\b").findAll(service).count())
    }

    @Test
    fun afterADictationOnlyThatFieldIsRead() {
        val change = service.substringAfter("AccessibilityEvent.TYPE_VIEW_TEXT_CHANGED ->").substringBefore("private fun shouldIgnorePackage")
        assertTrue(change.contains("source == dictatedNode"))
        assertTrue(change.contains("!isPasswordField(source)"))
        assertFalse("text of an unknown field", change.contains("event.text"))
        val evaluate = service.substringAfter("private fun evaluatePostDictationCorrection()")
        assertFalse(evaluate.contains("findFocusedEditableNode"))
    }

    @Test
    fun theOfflineRecognizerKeepsNoHistoryOfAPasswordField() {
        val engine = read("src/main/java/fr/lucasmoreau/kaonaspeech/KaonaSpeechEngine.kt")
        assertTrue(engine.contains("val keeps = saveToHistory && !isPrivate"))
        assertTrue(engine.contains("offlineSaveToHistory = keeps"))
        val saves = engine.split("KaonaConfigStore.addHistory(").dropLast(1)
        assertEquals(5, saves.size)
        val guards = listOf("offlineSaveToHistory", "&& keeps", "&& keeps", "again.toHistory", "recorded.toHistory")
        for ((before, guard) in saves.zip(guards)) assertTrue(before.takeLast(160), before.takeLast(160).contains(guard))
    }

    @Test
    fun nothingIsCopiedForAPasswordField() {
        val inject = service.substringAfter("fun injectTextIntoFocusedField(").substringBefore("private fun findFocusedEditableNode")
        val afterGuard = "if (isPasswordField(targetNode)) return InjectResult.PASSWORD_FIELD"
        assertTrue(inject.contains(afterGuard))
        val before = inject.substringBefore(afterGuard)
        assertEquals("only without a field", 1, Regex("copyToClipboardOnly\\(|setPrimaryClip\\(").findAll(before).count())
        assertTrue(before.substringBefore("copyToClipboardOnly(").trimEnd().endsWith("if (targetNode == null) {"))
        val unknown = service.substringAfter("private fun copyToClipboardOnly(").substringBefore("private fun clipOf(")
        assertTrue("a copy for an unknown field is hidden in the preview", unknown.contains("sensitive = true"))
    }

    @Test
    fun theBubbleNeitherListensNorWritesInAPasswordField() {
        val bubble = read("src/main/java/fr/lucasmoreau/kaonaspeech/KaonaOverlayBubbleService.kt")
        fun body(name: String) = bubble.substringAfter("private fun $name(").substringBefore("\n    }")
        val rule = bubble.substringAfter("private fun next(state: State): Next = KaonaDictationRule.next(").substringBefore("\n    )")
        assertTrue(rule.contains("inPassword = KaonaAccessibilityInjectorService.isFocusedFieldPassword()"))
        for ((name, asks, step) in listOf(
            Triple("beginLiveDictation", "KaonaAccessibilityInjectorService.isFocusedFieldPassword()", "KaonaSpeechEngine.startRecording("),
            Triple("sendDictationAgain", "if (next(State.KEPT) != Next.WRITE)", "KaonaSpeechEngine.sendAgain("),
            Triple("finishAndInjectDictation", "KaonaDictationRule.next(State.UNDER_WAY, inPassword", "KaonaSpeechEngine.stopAndTranscribe(")
        )) {
            val steps = body(name)
            assertTrue(name, steps.indexOf(asks) in 0 until steps.indexOf(step))
            assertTrue(name, steps.substringAfter(asks).substringBefore(step).contains("return"))
        }
        assertTrue(body("stopInPasswordField").contains("KaonaSpeechEngine.keepRecording("))
        assertTrue(service.contains("KaonaOverlayBubbleService.onFocusMoved()"))
        val outcome = body("showOutcome")
        assertTrue(outcome.indexOf("if (next(state) == Next.WRITE)") in 0 until outcome.indexOf("KaonaAccessibilityInjectorService.injectText("))
        assertTrue(outcome.contains("KaonaSpeechEngine.keepWords("))
        assertFalse(bubble.contains("ClipboardManager"))
        for (lang in KaonaI18n.SUPPORTED_LANGUAGES.map { it.code }) {
            assertTrue(lang, KaonaI18n.texts(lang).getValue("bubble_password").replace("-", " ").contains("Kaolu Voice"))
        }
    }

    @Test
    fun theServiceOnlyDeclaresWhatItUses() {
        val config = read("src/main/res/xml/accessibility_service_config.xml")
        assertFalse(config.contains("typeViewTextSelectionChanged"))
        assertFalse(config.contains("flagReportViewIds"))
    }

    @Test
    fun theTextsSayWhatIsRead() {
        val en = read("src/main/res/values/strings.xml").substringAfter("accessibility_service_description\">").substringBefore("</string>")
        val fr = read("src/main/res/values-fr/strings.xml").substringAfter("accessibility_service_description\">").substringBefore("</string>")
        val dialogs = listOf("en", "fr", "de", "ar").map { KaonaI18n.texts(it).getValue("a11y_disclosure_body") }
        for (text in listOf(en, dialogs[0])) {
            for (fact in listOf("name of the app", "Kaolu Account if you sync your history", "at the cursor", "45 seconds", "same field", "marks as password fields", "paired computer")) {
                assertTrue(fact, text.contains(fact))
            }
            assertFalse(text.contains("always"))
            assertFalse(text.contains("dictation accuracy"))
        }
        for (text in listOf(fr, dialogs[1])) {
            for (fact in listOf("nom de l", "Compte Kaolu si tu synchronises ton historique", "au curseur", "45 secondes", "même champ", "mots de passe", "ordinateur jumelé")) {
                assertTrue(fact, text.contains(fact))
            }
            assertFalse(text.contains("toujours"))
        }
        for (fact in listOf("Namen der App", "Kaolu Account, falls du deinen Verlauf synchronisierst", "am Cursor", "45 Sekunden", "in diesem Feld", "Passwortfelder", "gekoppelten Computer")) {
            assertTrue(fact, dialogs[2].contains(fact))
        }
        for (fact in listOf("اسم التطبيق", "حساب Kaolu Account إن كنت تزامن سجلّك", "عند المؤشر", "45 ثانية", "الحقل نفسه", "كلمات مرور", "حاسوبك المقترن")) {
            assertTrue(fact, dialogs[3].contains(fact))
        }
    }

    @Test
    fun bothLanguagesHaveTheSameSystemStrings() {
        fun names(path: String) = Regex("<string name=\"([a-z_]+)\"").findAll(read(path)).map { it.groupValues[1] }.toSet()
        assertEquals(names("src/main/res/values/strings.xml"), names("src/main/res/values-fr/strings.xml"))
    }
}
