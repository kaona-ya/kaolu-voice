package fr.lucasmoreau.kaonaspeech

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class KaonaVaultSyncCoreTest {

    /**
     * An account that follows the rules of the account server's /v1/me/speech: a numeric `at` is
     * required and one bad item refuses the whole request; the newest `at` wins; pages of
     * [pageSize] rows, `more` when a page is full, `now` = where to read next. The account has its own
     * clock, [now]: an item is never dated more than a minute after it.
     */
    private class FakeAccount(private val pageSize: Int = 1000, var now: Long = Long.MAX_VALUE / 2) : KaonaVaultSyncCore.Account {
        data class Row(val kind: String, val id: String, val data: JSONObject?, val at: Long, val deleted: Boolean, val savedAt: Long)

        val rows = LinkedHashMap<String, Row>()
        private var lastSaved = 0L
        var failPuts = 0
        var failGetsAtCall = -1
        var getCalls = 0
        val sinceAsked = mutableListOf<Long>()
        val accepted = mutableListOf<JSONObject>()

        fun seed(kind: String, id: String, data: JSONObject?, at: Long, deleted: Boolean = false) {
            lastSaved++
            rows["$kind|$id"] = Row(kind, id, data, at, deleted, lastSaved)
        }

        override fun page(since: Long): JSONObject? {
            getCalls++
            sinceAsked += since
            if (getCalls == failGetsAtCall) return null
            val after = rows.values.filter { it.savedAt > since }.sortedBy { it.savedAt }
            val slice = after.take(pageSize)
            val more = slice.size == pageSize
            val cursor = slice.lastOrNull()?.savedAt ?: since
            val items = JSONArray()
            for (r in slice) {
                items.put(
                    JSONObject().put("kind", r.kind).put("id", r.id).put("at", r.at).put("deleted", r.deleted)
                        .put("data", r.data ?: JSONObject.NULL)
                )
            }
            return JSONObject().put("items", items).put("now", if (more) cursor else maxOf(cursor, lastSaved, since))
                .put("more", more)
        }

        var beforePut: () -> Unit = {}

        override fun put(items: JSONArray): Int? {
            beforePut()
            if (failPuts > 0) {
                failPuts--
                return null
            }
            var taken = 0
            for (i in 0 until items.length()) {
                val it = items.getJSONObject(i)
                if (it.optString("kind") !in setOf("dictionary", "snippet", "style", "note", "history", "setting", "conference", "voiceprint")) return null
                if (!Regex("^[A-Za-z0-9:_.@+-]{1,128}$").matches(it.optString("id"))) return null
                val at = it.opt("at")
                if (at !is Number || at.toLong() <= 0) return null
            }
            for (i in 0 until items.length()) {
                val it = items.getJSONObject(i)
                val k = "${it.getString("kind")}|${it.getString("id")}"
                val cur = rows[k]
                if (cur != null && cur.at >= it.getLong("at")) continue
                lastSaved++
                rows[k] = Row(it.getString("kind"), it.getString("id"), it.optJSONObject("data"),
                    minOf(it.getLong("at"), now + 60_000L), it.optBoolean("deleted", false), lastSaved)
                accepted += it
                taken++
            }
            return taken
        }
    }

    /** A phone that keeps the account's data as it is, and the newest [room] notes and dictations. */
    private class FakePhone(private val room: Int = Int.MAX_VALUE) : KaonaVaultSyncCore.Phone {
        val local = LinkedHashMap<String, JSONObject>()
        override fun items(): Map<String, JSONObject> = LinkedHashMap(local)
        var afterApply: () -> Unit = {}

        override fun apply(items: List<KaonaVaultSyncCore.RemoteItem>): Map<String, JSONObject> {
            for (it in items) {
                val k = KaonaVaultSyncCore.key(it.kind, it.id)
                if (it.deleted || it.data == null) local.remove(k) else local[k] = JSONObject(it.data.toString())
            }
            return items().also { afterApply() }
        }

        override fun keepLatest(waiting: (Map<String, JSONObject>) -> Set<String>) {
            val stays = waiting(items())
            for (kind in listOf("note", "history")) {
                val keys = local.keys.filter { it.startsWith("$kind|") }.sortedByDescending { local[it]!!.getLong("timestamp_ms") }
                val kept = KaonaVaultSyncCore.latest(keys, room) { it in stays }.toSet()
                keys.filter { it !in kept }.forEach { local.remove(it) }
            }
        }

        fun note(id: String, at: Long) {
            local["note|$id"] = KaonaVaultSyncFormat.noteData(id, "note $id", at)
        }

        fun dictation(id: String, at: Long) {
            local["history|$id"] = KaonaVaultSyncFormat.historyData(id, "words $id", "App", "local", at)
        }

        fun ids(kind: String) = local.keys.filter { it.startsWith("$kind|") }.map { it.substringAfter('|') }.toSet()

        fun word(word: String, replacement: String) {
            local[KaonaVaultSyncCore.key("dictionary", KaonaVaultSyncCore.keyId(word))] =
                KaonaVaultSyncFormat.dictionaryData(word, replacement)
        }
    }

    /** A person who agreed to everything. */
    private val everything = { KaonaVaultSyncCore.KINDS }

    /** A person who has not agreed to sync notes. */
    private val withoutNotes = { KaonaVaultSyncCore.KINDS - "note" }

    private fun dictKey(word: String) = KaonaVaultSyncCore.key("dictionary", KaonaVaultSyncCore.keyId(word))

    @Test
    fun everySentItemCarriesTheDateTheAccountRequires() {
        val account = FakeAccount()
        val phone = FakePhone().apply { word("Kaona", "Kaona"); word("flo", "Flow") }
        val res = KaonaVaultSyncCore.sync(account, phone, KaonaVaultSyncCore.State.EMPTY, 1_700_000_000_000L, everything)
        assertTrue(res.ok)
        assertEquals(2, account.accepted.size)
        for (it in account.accepted) {
            assertEquals("dictionary", it.getString("kind"))
            assertEquals(1_700_000_000_000L, it.getLong("at"))
            assertTrue(Regex("^[0-9a-f]{40}$").matches(it.getString("id")))
        }
        assertEquals(KaonaVaultSyncCore.keyId("kaona"), account.accepted[0].getString("id"))
    }

    @Test
    fun readsEveryPageFollowingTheAccountsCursor() {
        val account = FakeAccount(pageSize = 2)
        for (i in 1..5) account.seed("note", "n$i", KaonaVaultSyncFormat.noteData("n$i", "note $i", 1000L * i), 10L * i)
        val phone = FakePhone()
        val res = KaonaVaultSyncCore.sync(account, phone, KaonaVaultSyncCore.State.EMPTY, 2_000L, everything)
        assertTrue(res.ok)
        assertEquals(5, phone.local.size)
        assertEquals(5, res.pulled)
        // since=0, then the `now` of each full page.
        assertEquals(listOf(0L, 2L, 4L), account.sinceAsked.take(3))
        assertEquals(5L, res.state.cursor)
        // Nothing read from the account goes back to it.
        assertEquals(0, res.pushed)
    }

    @Test
    fun aRefusedSendIsSentAgainAtTheNextSync() {
        val account = FakeAccount().apply { failPuts = 1 }
        val phone = FakePhone().apply { word("Kaona", "Kaona") }
        val first = KaonaVaultSyncCore.sync(account, phone, KaonaVaultSyncCore.State.EMPTY, 1_000L, everything)
        assertFalse(first.ok)
        assertNull(first.state.seen[dictKey("Kaona")])
        assertTrue(account.rows.isEmpty())

        val second = KaonaVaultSyncCore.sync(account, phone, first.state, 2_000L, everything)
        assertTrue(second.ok)
        assertEquals(1, account.rows.size)
        assertEquals(2_000L, account.rows.values.single().at)
    }

    @Test
    fun aReadErrorKeepsThePagesAlreadyReadAndSendsNothing() {
        val account = FakeAccount(pageSize = 2)
        for (i in 1..4) account.seed("note", "n$i", KaonaVaultSyncFormat.noteData("n$i", "note $i", 1000L * i), 10L * i)
        account.failGetsAtCall = 2
        val phone = FakePhone().apply { word("local", "Local") }
        val first = KaonaVaultSyncCore.sync(account, phone, KaonaVaultSyncCore.State.EMPTY, 5_000L, everything)
        assertFalse(first.ok)
        assertEquals(2, phone.local.count { it.key.startsWith("note|") })
        assertEquals(2L, first.state.cursor)
        assertTrue(account.accepted.isEmpty())

        val second = KaonaVaultSyncCore.sync(account, phone, first.state, 6_000L, everything)
        assertTrue(second.ok)
        assertEquals(2L, account.sinceAsked[2]) // resumes after the last page read
        assertEquals(4, phone.local.count { it.key.startsWith("note|") })
        assertEquals(1, account.accepted.size)
    }

    @Test
    fun firstSyncAfterTheUpdateCatchesUpWithoutDuplicateNorOverwrite() {
        val account = FakeAccount()
        // On the account: a word changed on the computer, newer than anything the phone sends.
        account.seed("dictionary", KaonaVaultSyncCore.keyId("kaona"), KaonaVaultSyncFormat.dictionaryData("Kaona", "Kaolu Suite"), 500L)
        // On the phone since earlier versions (never accepted by the account): the same word, another value, and a new one.
        val phone = FakePhone().apply { word("kaona", "KAONA"); word("Flow", "Kaolu Voice") }

        val res = KaonaVaultSyncCore.sync(account, phone, KaonaVaultSyncCore.State.EMPTY, 9_000L, everything)
        assertTrue(res.ok)
        assertEquals("Kaolu Suite", phone.local[dictKey("kaona")]!!.getString("replacement"))
        assertEquals("Kaolu Suite", account.rows["dictionary|${KaonaVaultSyncCore.keyId("kaona")}"]!!.data!!.getString("replacement"))
        assertEquals(listOf(KaonaVaultSyncCore.keyId("flow")), account.accepted.map { it.getString("id") })

        // Next sync: nothing left to send, nothing applied twice.
        val again = KaonaVaultSyncCore.sync(account, phone, res.state, 10_000L, everything)
        assertTrue(again.ok)
        assertEquals(0, again.pushed)
        assertEquals(0, again.pulled)
        assertEquals(2, account.rows.size)
    }

    @Test
    fun aWordDeletedOnThePhoneIsDeletedOnTheAccountButNotANote() {
        val account = FakeAccount()
        val phone = FakePhone().apply { word("Kaona", "Kaona") }
        phone.local["note|n1"] = KaonaVaultSyncFormat.noteData("n1", "x", 1L)
        val first = KaonaVaultSyncCore.sync(account, phone, KaonaVaultSyncCore.State.EMPTY, 1_000L, everything)
        phone.local.clear()
        val second = KaonaVaultSyncCore.sync(account, phone, first.state, 2_000L, everything)
        assertTrue(second.ok)
        assertTrue(account.rows[dictKey("Kaona")]!!.deleted)
        assertFalse(account.rows["note|n1"]!!.deleted)
    }

    @Test
    fun withoutAnAgreementNotesNeitherLeaveNorArrive() {
        val account = FakeAccount()
        account.seed("note", "n9", KaonaVaultSyncFormat.noteData("n9", "from elsewhere", 1L), 10L)
        val phone = FakePhone().apply { word("Kaona", "Kaona") }
        phone.local["note|n1"] = KaonaVaultSyncFormat.noteData("n1", "x", 1L)
        val res = KaonaVaultSyncCore.sync(account, phone, KaonaVaultSyncCore.State.EMPTY, 1_000L, withoutNotes)
        assertTrue(res.ok)
        assertEquals(listOf("dictionary"), account.accepted.map { it.getString("kind") })
        assertNull(phone.local["note|n9"])
        assertNull(res.state.seen["note|n9"])
        assertNull(res.state.seen["note|n1"])
    }

    @Test
    fun anAgreementReadsTheAccountAgainAndSendsWhatWaited() {
        val account = FakeAccount()
        account.seed("note", "n9", KaonaVaultSyncFormat.noteData("n9", "from elsewhere", 1L), 10L)
        val phone = FakePhone()
        phone.local["note|n1"] = KaonaVaultSyncFormat.noteData("n1", "x", 1L)
        val before = KaonaVaultSyncCore.sync(account, phone, KaonaVaultSyncCore.State.EMPTY, 1_000L, withoutNotes)
        val saved = KaonaVaultSyncCore.State.fromJson(before.state.toJson())
        val after = KaonaVaultSyncCore.sync(account, phone, saved, 2_000L, everything)
        assertTrue(after.ok)
        assertEquals("from elsewhere", phone.local["note|n9"]!!.getString("content"))
        assertEquals(listOf("n1"), account.accepted.map { it.getString("id") })
        // Read again from the start once only.
        val again = KaonaVaultSyncCore.sync(account, phone, after.state, 3_000L, everything)
        assertEquals(after.state.cursor, account.sinceAsked.last())
        assertEquals(0, again.pushed)
    }

    @Test
    fun aRefusalLeavesTheAccountAsItIs() {
        val account = FakeAccount()
        val phone = FakePhone()
        phone.local["note|n1"] = KaonaVaultSyncFormat.noteData("n1", "x", 1L)
        val first = KaonaVaultSyncCore.sync(account, phone, KaonaVaultSyncCore.State.EMPTY, 1_000L, everything)
        phone.local.clear()
        phone.local["note|n2"] = KaonaVaultSyncFormat.noteData("n2", "y", 2L)
        val second = KaonaVaultSyncCore.sync(account, phone, first.state, 2_000L, withoutNotes)
        assertTrue(second.ok)
        assertEquals(setOf("note|n1"), account.rows.keys)
        assertFalse(account.rows["note|n1"]!!.deleted)
    }

    @Test
    fun aRefusalDuringASyncStopsWhatHasNotLeft() {
        val account = FakeAccount()
        val phone = FakePhone().apply { word("Kaona", "Kaona") }
        phone.local["note|n1"] = KaonaVaultSyncFormat.noteData("n1", "x", 1L)
        var agreed = true
        val refusing = object : KaonaVaultSyncCore.Account by account {
            override fun page(since: Long): JSONObject? = account.page(since).also { agreed = false }
        }
        val res = KaonaVaultSyncCore.sync(refusing, phone, KaonaVaultSyncCore.State.EMPTY, 1_000L) {
            if (agreed) everything() else withoutNotes()
        }
        assertTrue(res.ok)
        assertEquals(listOf("dictionary"), account.accepted.map { it.getString("kind") })
        assertFalse("note" in res.state.kinds)
    }

    @Test
    fun aNoteLeavesTheFullListOnlyOnceTheAccountHasIt() {
        val account = FakeAccount()
        for (i in 1..4) account.seed("note", "r$i", KaonaVaultSyncFormat.noteData("r$i", "note r$i", 1_000L + i), 10L + i)
        val phone = FakePhone(room = 3)
        for (i in 1..5) phone.note("n$i", i.toLong()) // older than everything on the account

        account.failPuts = 1
        val offline = KaonaVaultSyncCore.sync(account, phone, KaonaVaultSyncCore.State.EMPTY, 5_000L, everything)
        assertFalse(offline.ok)
        assertEquals(setOf("n1", "n2", "n3", "n4", "n5", "r2", "r3", "r4"), phone.ids("note"))

        val sent = KaonaVaultSyncCore.sync(account, phone, offline.state, 6_000L, everything)
        assertTrue(sent.ok)
        assertEquals(setOf("n1", "n2", "n3", "n4", "n5"), account.accepted.map { it.getString("id") }.toSet())
        assertEquals(setOf("r2", "r3", "r4"), phone.ids("note"))
        assertTrue(account.rows.values.none { it.deleted })

        // Nothing leaves nor comes back at the next sync.
        val again = KaonaVaultSyncCore.sync(account, phone, sent.state, 7_000L, everything)
        assertEquals(0, again.pushed + again.pulled)
        assertEquals(3, phone.local.size)
    }

    @Test
    fun everyDictationThatWaitedIsSentBeforeTheListIsCut() {
        val account = FakeAccount()
        val phone = FakePhone(room = 3)
        for (i in 1..60) phone.dictation("h$i", i.toLong())
        val res = KaonaVaultSyncCore.sync(account, phone, KaonaVaultSyncCore.State.EMPTY, 5_000L, everything)
        assertTrue(res.ok)
        assertEquals(60, account.rows.size)
        assertEquals(setOf("h58", "h59", "h60"), phone.ids("history"))
    }

    @Test
    fun withoutAnAgreementNoNoteIsCut() {
        val account = FakeAccount()
        account.seed("dictionary", KaonaVaultSyncCore.keyId("kaona"), KaonaVaultSyncFormat.dictionaryData("Kaona", "Kaona"), 5L)
        val phone = FakePhone(room = 3)
        for (i in 1..5) phone.note("n$i", i.toLong())
        for (i in 1..5) phone.dictation("h$i", i.toLong())
        val res = KaonaVaultSyncCore.sync(account, phone, KaonaVaultSyncCore.State.EMPTY, 5_000L) { setOf("dictionary", "snippet") }
        assertTrue(res.ok)
        assertEquals(5, phone.ids("note").size)
        // Dictations that never go to the account: this phone keeps the latest, as when signed out.
        assertEquals(setOf("h3", "h4", "h5"), phone.ids("history"))
        assertTrue(account.accepted.isEmpty())
    }

    @Test
    fun aNoteTooLargeForTheAccountIsNotCut() {
        val account = FakeAccount()
        val phone = FakePhone(room = 1)
        phone.local["note|big"] = KaonaVaultSyncFormat.noteData("big", "x".repeat(KaonaVaultSyncCore.MAX_ITEM_CHARS), 1L)
        phone.note("n1", 2L)
        phone.note("n2", 3L)
        assertTrue(KaonaVaultSyncCore.sync(account, phone, KaonaVaultSyncCore.State.EMPTY, 5_000L, everything).ok)
        assertEquals(setOf("big", "n2"), phone.ids("note"))
    }

    @Test
    fun aStateOfAnEarlierVersionHadReadEveryKind() {
        assertEquals(KaonaVaultSyncCore.KINDS, KaonaVaultSyncCore.State.fromJson("{\"cursor\":5,\"seen\":{}}").kinds)
    }

    @Test
    fun aChangeOnTheAccountReplacesTheSeenVersion() {
        val account = FakeAccount()
        val phone = FakePhone().apply { word("Kaona", "Kaona") }
        val first = KaonaVaultSyncCore.sync(account, phone, KaonaVaultSyncCore.State.EMPTY, 1_000L, everything)
        account.seed("dictionary", KaonaVaultSyncCore.keyId("kaona"), KaonaVaultSyncFormat.dictionaryData("Kaona", "KAONA"), 3_000L)
        val second = KaonaVaultSyncCore.sync(account, phone, first.state, 4_000L, everything)
        assertTrue(second.ok)
        assertEquals("KAONA", phone.local[dictKey("Kaona")]!!.getString("replacement"))
        assertEquals(0, second.pushed)
    }

    /** Two phones on one account; the clock of the first one is [offMs] off, the second one's is right. */
    private inner class TwoPhones(private val offMs: Long) {
        val account = FakeAccount(now = 1_767_607_200_000L)
        val phones = listOf(FakePhone(), FakePhone())
        private val states = mutableListOf(KaonaVaultSyncCore.State.EMPTY, KaonaVaultSyncCore.State.EMPTY)

        /** Ten seconds later. */
        fun sync(i: Int): KaonaVaultSyncCore.Result {
            account.now += 10_000L
            val res = KaonaVaultSyncCore.sync(account, phones[i], states[i], account.now + (if (i == 0) offMs else 0L), everything)
            states[i] = KaonaVaultSyncCore.State.fromJson(res.state.toJson())
            return res
        }

        fun value(i: Int) = phones[i].local[dictKey("Kaona")]?.getString("replacement")
        fun onTheAccount() = account.rows[dictKey("Kaona")]!!.data?.getString("replacement")
    }

    @Test
    fun changesMadeInTurnAllArriveWhateverTheClocksSay() {
        for (minutes in listOf(0, -5, 5, -90, 90)) {
            val two = TwoPhones(minutes * 60_000L)
            for ((n, writer) in listOf(0, 1, 0, 1, 1, 0).withIndex()) {
                two.phones[writer].word("Kaona", "v$n")
                two.sync(writer)
                assertEquals("$minutes min", "v$n", two.onTheAccount())
                two.sync(1 - writer)
                assertEquals("$minutes min", "v$n", two.value(1 - writer))
                assertEquals("$minutes min", "v$n", two.value(writer))
            }
            two.phones[0].local.clear()
            two.sync(0)
            two.sync(1)
            assertNull("$minutes min", two.value(1))
        }
    }

    @Test
    fun whatTheAccountDidNotTakeIsReadAgain() {
        val account = FakeAccount()
        val phone = FakePhone().apply { word("Kaona", "one") }
        val first = KaonaVaultSyncCore.sync(account, phone, KaonaVaultSyncCore.State.EMPTY, 1_000L, everything)
        phone.word("Kaona", "mine")
        phone.word("flo", "Flow")
        account.beforePut = {
            account.seed("dictionary", KaonaVaultSyncCore.keyId("kaona"), KaonaVaultSyncFormat.dictionaryData("Kaona", "theirs"), 2_000L)
        }
        val second = KaonaVaultSyncCore.sync(account, phone, first.state, 2_000L, everything)
        account.beforePut = {}
        val third = KaonaVaultSyncCore.sync(account, phone, second.state, 3_000L, everything)
        assertTrue(third.ok)
        assertEquals("theirs", phone.local[dictKey("Kaona")]!!.getString("replacement"))
        assertEquals("Flow", account.rows[dictKey("flo")]!!.data!!.getString("replacement"))
        assertEquals(0, third.pushed)
    }

    @Test
    fun aChangeMadeWhileTheAccountIsBeingReadIsSent() {
        val account = FakeAccount()
        account.seed("dictionary", KaonaVaultSyncCore.keyId("kaona"), KaonaVaultSyncFormat.dictionaryData("Kaona", "account"), 500L)
        val phone = FakePhone()
        phone.afterApply = { phone.word("Kaona", "here") }
        val res = KaonaVaultSyncCore.sync(account, phone, KaonaVaultSyncCore.State.EMPTY, 1_000L, everything)
        assertTrue(res.ok)
        assertEquals("here", account.rows[dictKey("Kaona")]!!.data!!.getString("replacement"))
        assertEquals("here", phone.local[dictKey("Kaona")]!!.getString("replacement"))
    }

    @Test
    fun stateSurvivesItsJsonForm() {
        val s = KaonaVaultSyncCore.State(42L, mapOf("note|a" to KaonaVaultSyncCore.Seen("h", 7L, true)), setOf("dictionary"))
        assertEquals(s, KaonaVaultSyncCore.State.fromJson(s.toJson()))
        assertEquals(KaonaVaultSyncCore.State.EMPTY, KaonaVaultSyncCore.State.fromJson("not json"))
    }

    @Test
    fun hashDoesNotDependOnKeyOrder() {
        val a = JSONObject().put("word", "a").put("is_active", 1)
        val b = JSONObject().put("is_active", 1).put("word", "a")
        assertEquals(KaonaVaultSyncCore.hash(a), KaonaVaultSyncCore.hash(b))
    }

    @Test
    fun itemsUseTheDesktopColumns() {
        val dict = KaonaVaultSyncFormat.dictionaryData("w", "r")
        for (c in listOf("word", "replacement", "category", "source", "is_active")) assertTrue(c, dict.has(c))
        val snip = KaonaVaultSyncFormat.snippetData("t", "e")
        for (c in listOf("trigger_phrase", "expansion", "category", "is_active")) assertTrue(c, snip.has(c))
        val note = KaonaVaultSyncFormat.noteData("id", "Titre\nCorps", 1_000L)
        for (c in listOf("id", "title", "content", "created_at", "updated_at", "timestamp_ms")) assertTrue(c, note.has(c))
        assertEquals("Titre", note.getString("title"))
        val hist = KaonaVaultSyncFormat.historyData("h", "deux mots", "App", "cloud:groq", 1_000L)
        for (c in listOf("id", "created_at", "timestamp_ms", "raw_text", "polished_text", "mode", "llm_provider",
            "llm_model", "app_name", "window_title", "style_id", "duration_sec", "word_count", "wpm", "status")) {
            assertTrue(c, hist.has(c))
        }
        assertEquals(2, hist.getInt("word_count"))
        assertFalse(KaonaVaultSyncFormat.isActive(JSONObject().put("is_active", 0)))
        assertTrue(KaonaVaultSyncFormat.isActive(JSONObject()))
    }
}
