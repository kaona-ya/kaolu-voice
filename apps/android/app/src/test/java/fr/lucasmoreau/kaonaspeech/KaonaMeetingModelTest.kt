package fr.lucasmoreau.kaonaspeech

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class KaonaMeetingModelTest {

    private fun meeting(
        id: String = "6F1C2A40-0000-4000-8000-000000000001",
        segments: List<KaonaMeetingModel.Segment> = listOf(
            KaonaMeetingModel.Segment("s1", 0.0, 30.0, "10:00:00", KaonaMeetingModel.DEFAULT_SPEAKER, "Bonjour à tous"),
            KaonaMeetingModel.Segment("s2", 30.0, 60.0, "10:00:30", KaonaMeetingModel.DEFAULT_SPEAKER, "On commence par le budget")
        ),
        updatedAtMs: Long = 1_700_000_100_000L,
        dirty: Boolean = true,
        origin: String = "android",
        remoteData: String = ""
    ) = KaonaMeetingModel.Meeting(
        id = id,
        title = "Point d'équipe",
        createdAt = "2026-12-20T10:00:00Z",
        timestampMs = 1_782_036_000_000L,
        durationSec = 60.0,
        participants = listOf(KaonaMeetingModel.DEFAULT_SPEAKER),
        segments = segments,
        humanNotes = "Relancer le devis",
        updatedAtMs = updatedAtMs,
        dirty = dirty,
        origin = origin,
        remoteData = remoteData
    )

    @Test
    fun keyIdIsSha1OfTrimmedLowercasedId() {
        // sha1("abc"), the FIPS 180 test vector.
        assertEquals("a9993e364706816aba3e25717850c26c9cd0d89d", KaonaMeetingModel.keyId("  ABC "))
        assertEquals(40, KaonaMeetingModel.keyId("6F1C2A40-0000-4000-8000-000000000001").length)
    }

    @Test
    fun cloudItemCarriesEveryDesktopColumnAndTheAccountEnvelope() {
        val m = meeting()
        val item = KaonaMeetingModel.toCloudItem(m)!!
        assertEquals("conference", item.getString("kind"))
        assertEquals(KaonaMeetingModel.keyId(m.id), item.getString("id"))
        assertEquals(m.updatedAtMs, item.getLong("at"))
        val data = item.getJSONObject("data")
        for (col in KaonaMeetingModel.CONFERENCE_COLS) assertTrue("missing $col", data.has(col))
        // The desktop stores these two as JSON text, not arrays.
        assertTrue(data.get("participants_json") is String)
        assertTrue(data.get("segments_json") is String)
        assertEquals(2, JSONArray(data.getString("segments_json")).length())
        assertEquals(8, data.getInt("word_count"))
        assertEquals("completed", data.getString("status"))
    }

    @Test
    fun cloudDataRoundTrip() {
        val m = meeting()
        val data = KaonaMeetingModel.toCloudData(m)!!
        val back = KaonaMeetingModel.fromCloudData(JSONObject(data.toString()), "x", m.updatedAtMs)!!
        assertEquals(m.id, back.id)
        assertEquals(m.title, back.title)
        assertEquals(m.segments.map { it.text }, back.segments.map { it.text })
        assertEquals(m.humanNotes, back.humanNotes)
        assertEquals(m.timestampMs, back.timestampMs)
        assertEquals("cloud", back.origin)
        assertFalse(back.dirty)
    }

    @Test
    fun oversizeMeetingIsCutUnderTheAccountLimit() {
        val longText = "mot ".repeat(400)
        val segs = (0 until 2000).map {
            KaonaMeetingModel.Segment("s$it", it * 30.0, it * 30.0 + 30, "", KaonaMeetingModel.DEFAULT_SPEAKER, longText)
        }
        val data = KaonaMeetingModel.toCloudData(meeting(segments = segs))!!
        assertTrue(data.toString().length <= KaonaMeetingModel.MAX_ITEM_CHARS)
        assertTrue(data.getString("segments_json").toByteArray().size <= KaonaMeetingModel.MAX_SEGMENTS_JSON_BYTES)
        assertTrue(data.getString("full_transcript").length <= KaonaMeetingModel.MAX_TRANSCRIPT_CHARS)
    }

    @Test
    fun meetingFromAnotherDeviceKeepsItsFieldsWhenEditedHere() {
        val remote = JSONObject()
            .put("id", "desk-1")
            .put("title", "Old title")
            .put("segments_json", "[]")
            .put("full_transcript", "Alice: Salut\nBob: Bonjour")
            .put("compacted_data_json", "{\"context_overview\":\"x\"}")
            .put("granola_summary", "Notes du bureau")
            .put("created_at", "2026-12-19T09:00:00Z")
        val m = KaonaMeetingModel.fromCloudData(remote, "k", 1000L)!!
        assertEquals(listOf("Alice", "Bob"), m.segments.map { it.speaker })
        val edited = m.copy(title = "New title", humanNotes = "à faire", updatedAtMs = 2000L)
        val sent = KaonaMeetingModel.toCloudData(edited)!!
        assertEquals("New title", sent.getString("title"))
        assertEquals("à faire", sent.getString("human_notes"))
        assertEquals("{\"context_overview\":\"x\"}", sent.getString("compacted_data_json"))
        assertEquals("Notes du bureau", sent.getString("granola_summary"))
    }

    @Test
    fun noVoiceMeasurementGoesToTheAccountNorIsKept() {
        val measured = JSONObject().put("id", "s1").put("speaker", "Camille").put("text", "Bonjour")
            .put("start_sec", 0.0).put("end_sec", 2.0).put("voice_sig", JSONArray(listOf(0.1, 0.2))).put("pitch_hz", 210)
        val suggestions = JSONArray()
            .put(JSONObject().put("name", "Camille").put("source_type", "voiceprint"))
            .put(JSONObject().put("name", "Alex").put("source_type", "transcript"))
        val remote = JSONObject()
            .put("id", "m-voice")
            .put("title", "Point")
            .put("segments_json", JSONArray().put(measured).toString())
            .put("compacted_data_json", JSONObject().put("topics", JSONArray(listOf("budget"))).put("speaker_suggestions", suggestions).toString())

        val kept = KaonaMeetingModel.fromCloudData(JSONObject(remote.toString()), "id", 10L)!!
        assertFalse(kept.remoteData.contains("voice_sig") || kept.remoteData.contains("pitch_hz"))

        // Kept by an earlier version of the app with the measurements still in it.
        val sent = KaonaMeetingModel.toCloudItem(
            meeting(id = "m-voice", origin = "cloud", remoteData = remote.toString())
        )!!.getJSONObject("data")
        val segment = JSONArray(sent.getString("segments_json")).getJSONObject(0)
        assertFalse(segment.has("voice_sig") || segment.has("pitch_hz"))
        assertEquals("Bonjour", segment.getString("text"))
        val compacted = JSONObject(sent.getString("compacted_data_json"))
        assertEquals("budget", compacted.getJSONArray("topics").getString(0))
        assertEquals(1, compacted.getJSONArray("speaker_suggestions").length())
        assertEquals("Alex", compacted.getJSONArray("speaker_suggestions").getJSONObject(0).getString("name"))

        // The same for a meeting recorded here that came back from the computer.
        val own = KaonaMeetingModel.toCloudData(meeting(origin = "android", remoteData = remote.toString()))!!
        assertFalse(own.toString().contains("voiceprint"))
    }

    @Test
    fun tombstoneRemovesTheMatchingMeeting() {
        val m = meeting(dirty = false, updatedAtMs = 1000L)
        val out = KaonaMeetingModel.applyRemoteItem(listOf(m), KaonaMeetingModel.keyId(m.id), 5000L, true, null)
        assertTrue(out.isEmpty())
        val item = KaonaMeetingModel.tombstoneItem(KaonaMeetingModel.Tombstone(KaonaMeetingModel.keyId(m.id), 7L))
        assertTrue(item.getBoolean("deleted"))
        assertEquals(7L, item.getLong("at"))
        assertFalse(item.has("data"))
    }

    @Test
    fun newerLocalChangeWinsOverAnOlderRemoteItem() {
        val m = meeting(dirty = true, updatedAtMs = 9000L)
        val remote = KaonaMeetingModel.toCloudData(m.copy(title = "Remote", updatedAtMs = 8000L))!!
        val same = listOf(m)
        val kept = KaonaMeetingModel.applyRemoteItem(same, KaonaMeetingModel.keyId(m.id), 8000L, false, remote)
        assertEquals("Point d'équipe", kept.single().title)
        val later = KaonaMeetingModel.toCloudData(m.copy(title = "Remote", updatedAtMs = 9400L))!!
        val newer = KaonaMeetingModel.applyRemoteItem(same, KaonaMeetingModel.keyId(m.id), 9500L, false, later)
        assertEquals("Remote", newer.single().title)
        // A meeting recorded here stays this phone's own after the account sends it back.
        assertEquals("android", newer.single().origin)
    }

    /** Changed on this phone at [here], then the account's copy arrives: changed at [there], sent at [sent]. */
    private fun changedInBothPlaces(here: String, there: String, sent: String): KaonaMeetingModel.Meeting {
        val mine = meeting(updatedAtMs = ms(here)).copy(title = "Here")
        val data = KaonaMeetingModel.toCloudData(mine.copy(title = "There"))!!.put("updated_at", there)
        return KaonaMeetingModel.applyRemoteItem(listOf(mine), KaonaMeetingModel.keyId(mine.id), ms(sent), false, data).single()
    }

    private fun ms(iso: String) = KaonaMeetingModel.msFromIso(iso, -1L)

    @Test
    fun theLaterChangeStaysWhateverTheOrderOfTheSends() {
        val nine = "2026-12-20T09:00:00Z"
        val ten = "2026-12-20T10:00:00Z"
        val eleven = "2026-12-20T11:00:00Z"
        val mine = changedInBothPlaces(here = ten, there = nine, sent = eleven)
        assertEquals("Here", mine.title)
        assertTrue(mine.dirty)
        // Sent after the account's copy, with its own date of change.
        val item = KaonaMeetingModel.toCloudItem(mine)!!
        assertTrue(item.getLong("at") > ms(eleven))
        assertEquals(ms(ten), ms(item.getJSONObject("data").getString("updated_at")))

        val theirs = changedInBothPlaces(here = nine, there = ten, sent = eleven)
        assertEquals("There", theirs.title)
        assertFalse(theirs.dirty)
        assertEquals(ms(ten), theirs.updatedAtMs)
    }

    @Test
    fun aDateThatCannotBeReadLeavesTheDateOfTheSend() {
        val ten = "2026-12-20T10:00:00Z"
        val eleven = "2026-12-20T11:00:00Z"
        assertEquals("There", changedInBothPlaces(here = ten, there = "yesterday", sent = eleven).title)
        assertEquals("Here", changedInBothPlaces(here = eleven, there = "yesterday", sent = ten).title)
        // Never later than the send.
        assertEquals("Here", changedInBothPlaces(here = eleven, there = "2027-01-01T00:00:00Z", sent = ten).title)
    }

    @Test
    fun theDatesOfTheComputerAreRead() {
        val expected = java.time.Instant.parse("2026-12-20T10:00:00Z").toEpochMilli()
        for (iso in listOf("2026-12-20T10:00:00Z", "2026-12-20T10:00:00+00:00", "2026-12-20T11:00:00.000000+01:00",
            "2026-12-20T10:00:00", "2026-12-20 10:00:00")) {
            assertEquals(iso, expected, KaonaMeetingModel.msFromIso(iso, 0L))
        }
        // As the iPhone writes the date of a change.
        assertEquals(expected + 123, KaonaMeetingModel.msFromIso("2026-12-20T10:00:00.123Z", 0L))
        assertEquals(7L, KaonaMeetingModel.msFromIso("", 7L))
    }

    @Test
    fun aMeetingChangedAgainLeavesAfterTheCopyOfTheAccount() {
        // The account's clock is ahead of this phone's.
        val received = KaonaMeetingModel.applyRemoteItem(
            emptyList(), "k", 50_000L, false, KaonaMeetingModel.toCloudData(meeting(updatedAtMs = 1_000L))
        ).single()
        val edited = received.copy(title = "Edited", updatedAtMs = 2_000L, dirty = true)
        assertTrue(KaonaMeetingModel.toCloudItem(edited)!!.getLong("at") > 50_000L)
        val stored = KaonaMeetingModel.fromLocalJson(KaonaMeetingModel.toLocalJson(edited))!!
        assertTrue(KaonaMeetingModel.toCloudItem(stored)!!.getLong("at") > 50_000L)
    }

    @Test
    fun theListIsCutOnlyPastWhatTheAccountHas() {
        val waiting = meeting(id = "old", dirty = true).copy(timestampMs = 1L)
        val sent = (1..5).map { meeting(id = "m$it", dirty = false).copy(timestampMs = 100L + it) }
        val kept = KaonaMeetingModel.keep(sent + waiting, 3).map { it.id }
        assertEquals(listOf("m5", "m4", "m3", "old"), kept)
    }

    @Test
    fun recordingMeetingIsNeverTouchedByTheAccount() {
        val m = meeting(dirty = false).copy(status = "recording")
        val out = KaonaMeetingModel.applyRemoteItem(listOf(m), KaonaMeetingModel.keyId(m.id), Long.MAX_VALUE, true, null)
        assertEquals(1, out.size)
    }

    @Test
    fun aDeletionIsDatedAfterTheLastVersionSeen() {
        val seen = meeting().copy(accountAtMs = 5_000L)
        assertEquals(5_001L, KaonaMeetingModel.tombstoneOf(seen.id, seen, 1_000L).atMs)
        assertEquals(9_000L, KaonaMeetingModel.tombstoneOf(seen.id, seen, 9_000L).atMs)
        assertEquals(1_000L, KaonaMeetingModel.tombstoneOf(seen.id, null, 1_000L).atMs)
        assertEquals(KaonaMeetingModel.keyId(seen.id), KaonaMeetingModel.tombstoneOf(seen.id, seen, 1L).keyId)
    }

    @Test
    fun emptyRemoteMeetingIsIgnored() {
        assertNull(KaonaMeetingModel.fromCloudData(JSONObject().put("id", "e"), "e", 1L))
    }

    @Test
    fun localStorageRoundTrip() {
        val m = meeting().copy(pendingPassages = 2, enrichedNotes = "n", summary = "s")
        val back = KaonaMeetingModel.fromLocalJson(JSONObject(KaonaMeetingModel.toLocalJson(m).toString()))
        assertNotNull(back)
        assertEquals(m, back)
    }
}
