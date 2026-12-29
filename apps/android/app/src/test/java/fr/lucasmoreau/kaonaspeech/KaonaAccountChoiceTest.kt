package fr.lucasmoreau.kaonaspeech

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** What goes to the Kaolu Account beyond the dictionary and the snippets is the person's choice. */
class KaonaAccountChoiceTest {

    /** The languages with every text of their own. */
    private val asked = listOf("en", "fr", "de", "ar")

    private val account = "camille@example.com"

    private fun source(name: String) =
        File("src/main/java/fr/lucasmoreau/kaonaspeech/$name").readText(Charsets.UTF_8)

    @Test
    fun withoutAnAnswerMeetingsAndNotesStayOnThePhone() {
        val choice = KaonaAccountChoice.read("", account)
        assertNull(choice.meetingsNotes)
        assertFalse(choice.allows("note"))
        assertFalse(choice.allows("conference"))
        assertTrue(choice.allows("dictionary"))
        assertTrue(choice.allows("snippet"))
    }

    @Test
    fun theAnswerIsKeptBothWays() {
        val yes = KaonaAccountChoice.read(KaonaAccountChoice.read("", account).copy(meetingsNotes = true).toJson(), account)
        assertEquals(true, yes.meetingsNotes)
        assertTrue(yes.allows("note") && yes.allows("conference"))

        val no = KaonaAccountChoice.read(yes.copy(meetingsNotes = false).toJson(), account)
        assertEquals("a refusal is an answer: the question does not come back", false, no.meetingsNotes)
        assertFalse(no.allows("note") || no.allows("conference"))
    }

    @Test
    fun anotherAccountStartsWithoutAnAnswer() {
        val saved = KaonaAccountChoice.read("", account).copy(meetingsNotes = true).toJson()
        assertNull(KaonaAccountChoice.read(saved, "alex@example.com").meetingsNotes)
        assertEquals(true, KaonaAccountChoice.read(saved, " Camille@Example.com ").meetingsNotes)
        assertFalse("the address itself is not stored again", saved.contains("example.com"))
    }

    @Test
    fun anUnreadableOrMissingAccountNeverCountsAsAYes() {
        assertNull(KaonaAccountChoice.read("{not json", account).meetingsNotes)
        val signedOut = KaonaAccountChoice.read(KaonaAccountChoice.read("", "").copy(meetingsNotes = true).toJson(), "")
        assertFalse(signedOut.allows("conference"))
    }

    @Test
    fun dictationHistoryStaysOnThePhoneUntilItIsTurnedOn() {
        assertFalse(KaonaAccountChoice.read("", account).allows("history"))
        assertFalse(KaonaAccountChoice.read("", account).copy(meetingsNotes = true).allows("history"))
        assertFalse(KaonaAccountChoice.read("{\"account\":\"${KaonaMeetingModel.keyId(account)}\"}", account).allows("history"))
        val on = KaonaAccountChoice.read(KaonaAccountChoice.read("", account).copy(history = true).toJson(), account)
        assertTrue(on.allows("history"))
        assertFalse("it says nothing about meetings and notes", on.allows("note") || on.allows("conference"))
        assertNull(on.meetingsNotes)
        assertFalse(KaonaAccountChoice.read(on.toJson(), "alex@example.com").allows("history"))
        assertFalse(KaonaAccountChoice("", history = true).allows("history"))
        val main = source("MainActivity.kt")
        assertTrue(main.contains("KaonaConfigStore.setHistorySync(this, on)"))
        for (lang in asked) for (key in listOf("opt_history", "opt_history_note")) {
            assertTrue("$lang $key", KaonaI18n.texts(lang)[key].orEmpty().isNotBlank())
        }
    }

    @Test
    fun voiceprintsAreNeverAllowed() {
        assertFalse(KaonaAccountChoice.read("", account).copy(meetingsNotes = true).allows("voiceprint"))
    }

    @Test
    fun theKeysOfTheAiServicesAreOnlyThoseTypedOnThePhone() {
        val sources = File("src/main/java/fr/lucasmoreau/kaonaspeech").listFiles().orEmpty().filter { it.extension == "kt" }
        assertTrue(sources.size > 30)
        val savers = sources.filter { it.readText(Charsets.UTF_8).contains("KaonaConfigStore.setApiKey(") }.map { it.name }
        assertEquals(listOf("MainActivity.kt"), savers)
        for (file in sources) assertFalse(file.name, file.readText(Charsets.UTF_8).contains("/speech/keys"))
        val screen = source("MainActivity.kt")
        val card = screen.substringAfter("t(this, \"keys_title\")").substringBefore("t(this, \"backup_title\")")
        assertEquals("only the fields of the screen", screen.split("KaonaConfigStore.setApiKey(").size, card.split("KaonaConfigStore.setApiKey(").size)
        assertEquals("the three services", 3, card.split("KaonaConfigStore.setApiKey(").size - 1)
    }

    @Test
    fun theMeetingSyncAsksBeforeEveryRequest() {
        val sync = source("KaonaMeetingSync.kt")
        val gate = sync.substringAfter("fun canSync(").substringBefore("/** Runs a sync")
        assertTrue(gate.contains("getAccountChoice(context).allows(KaonaMeetingModel.KIND)"))
        val requests = sync.substringAfter("private fun syncBlocking(").split("KaonaIdClient.httpJson(")
        assertEquals(4, requests.size)
        for (before in requests.dropLast(1)) {
            assertTrue(before.contains("canSync(context)"))
        }
    }

    @Test
    fun aDeletionReachesTheAccountOnlyWhenMeetingsAreSynced() {
        val delete = source("KaonaMeetingStore.kt").substringAfter("fun delete(").substringBefore("fun clearTombstones(")
        assertTrue(delete.substringBefore("KaonaMeetingModel.Tombstone(").contains("allows(KaonaMeetingModel.KIND)"))
        val answer = source("KaonaConfigStore.kt").substringAfter("fun answerMeetingsNotes(").substringBefore("\n    }")
        assertTrue(answer.contains("KaonaMeetingSync.startOver(context)"))
    }

    @Test
    fun theQuestionIsWordedInEveryCompleteLanguage() {
        for (lang in asked) for (key in listOf(
            "ask_sync_title", "ask_sync_what", "ask_sync_until", "ask_sync_yes", "ask_sync_no",
            "opt_meetings_notes", "opt_history", "opt_history_note", "opt_off_note", "meeting_sync_off", "meeting_sync_change", "meeting_delete_body_local"
        )) {
            assertTrue("$lang $key", KaonaI18n.texts(lang)[key].orEmpty().isNotBlank())
        }
        for (lang in asked) {
            val texts = KaonaI18n.texts(lang)
            assertTrue(lang, texts.getValue("ask_sync_what").contains("%s"))
            assertTrue("$lang names the tab", texts.getValue("ask_sync_until").contains(texts.getValue("tab_sync")))
        }
    }
}
