"""Voice measurements (voiceprints, pitch, embeddings) stay on the computer: never sent to the Kaolu Account
account, never taken from it. Temporary databases and an account in memory: no network."""
import json
import unittest

from engine.sync import kaona_id
from engine.tests.test_meetings_notes_choice import AccountTestCase, now_ms

SIGNATURE = {"f0_hz": 207.5, "centroid_hz": 1650.0, "low_ratio": 0.41, "embedding": [0.1, 0.2], "model_kind": "acoustic"}
VOICE_KEYS = ("voice_sig", "pitch_hz", "f0_hz", "centroid_hz", "low_ratio", "embedding", "embedding_json")


def meeting(**extra):
    return {
        "title": "Weekly",
        "full_transcript": "Hello there",
        "participants": ["Me", "Camille"],
        "segments": [
            {"id": "seg_1", "speaker": "Me", "start_sec": 0.0, "text": "Hello", "pitch_hz": 121.0, "voice_sig": {}},
            {"id": "seg_2", "speaker": "Camille", "start_sec": 2.0, "text": "there", "pitch_hz": 207.5, "voice_sig": SIGNATURE},
        ],
        "compacted_data": {
            "key_points": ["A point"],
            "speaker_suggestions": [
                {"id": "sug_1", "suggested_name": "Alex", "source_type": "conversation", "reason": "says their name"},
                {"id": "sug_vp_1", "suggested_name": "Camille", "source_type": "voiceprint", "reason": "F0 207 Hz"},
            ],
        },
        **extra,
    }


class VoiceStaysHereTests(AccountTestCase):
    def signed_in(self, name="a"):
        db, sync = self.computer(name)
        # A value left by an earlier version, when a switch existed for it.
        db.update_settings({"kaona_id_sync_voiceprints": True})
        sync.choose_meetings_notes(True)
        return db, sync

    def test_voiceprints_are_not_sent(self):
        db, sync = self.signed_in()
        db.upsert_speaker_voiceprint("Camille", f0_hz=207.5, centroid_hz=1650.0, low_ratio=0.41)
        sync._sync_items("t")
        self.assertEqual(self.account.sent("voiceprint"), [])

    def test_voiceprints_already_on_the_account_are_neither_taken_nor_deleted(self):
        db, sync = self.signed_in()
        iid = kaona_id._key_id("Camille")
        self.account.put("voiceprint", iid, {"speaker_name": "Camille", "f0_hz": 207.5}, now_ms())
        # As if an earlier version had sent it: the item is known here, and no longer listed.
        sync._save_state([("voiceprint", iid, "earlier", 1, 0)])
        sync._sync_items("t")
        self.assertEqual(db.list_speaker_voiceprints(), [])
        self.assertEqual(self.account.sent("voiceprint"), [])
        self.assertFalse(self.account.rows[("voiceprint", iid)]["deleted"])

    def test_a_deletion_on_the_account_keeps_the_local_voiceprint(self):
        db, sync = self.signed_in()
        db.upsert_speaker_voiceprint("Camille", f0_hz=207.5, centroid_hz=1650.0, low_ratio=0.41)
        self.account.put("voiceprint", kaona_id._key_id("Camille"), None, now_ms(), deleted=True)
        sync._sync_items("t")
        self.assertEqual([v["speaker_name"] for v in db.list_speaker_voiceprints()], ["Camille"])

    def test_a_meeting_is_sent_without_voice_measurements(self):
        db, sync = self.signed_in()
        db.upsert_conference(meeting())
        sync._sync_items("t")
        [sent] = self.account.sent("conference")
        text = json.dumps(sent) + json.dumps(json.loads(sent["data"]["segments_json"]))
        for key in VOICE_KEYS:
            self.assertNotIn(f'"{key}"', text, key)
        # The pitch and what quotes it. Not « 207 » alone: identifiers and dates may hold these digits.
        for value in ("207.5", "207 Hz"):
            self.assertNotIn(value, text)
        segments = json.loads(sent["data"]["segments_json"])
        self.assertEqual([(s["speaker"], s["text"]) for s in segments], [("Me", "Hello"), ("Camille", "there")])
        compacted = json.loads(sent["data"]["compacted_data_json"])
        self.assertEqual([s["id"] for s in compacted["speaker_suggestions"]], ["sug_1"])
        self.assertEqual(compacted["key_points"], ["A point"])

    def test_sending_a_meeting_leaves_the_local_copy_whole(self):
        db, sync = self.signed_in()
        saved = db.upsert_conference(meeting())
        sync._sync_items("t")
        self.assertEqual(db.get_conference(saved["id"])["segments"][1]["voice_sig"], SIGNATURE)
        # And it is not taken for a change at the next round.
        self.account.received.clear()
        sync._sync_items("t")
        self.assertEqual(self.account.received, [])

    def test_a_meeting_from_the_account_brings_no_voice_measurement(self):
        db, sync = self.signed_in()
        self.account.put("conference", kaona_id._key_id("m1"), {
            "id": "m1", "title": "Elsewhere", "full_transcript": "x", "created_at": "2026-01-01T00:00:00+00:00",
            "updated_at": "2026-01-01T00:00:00+00:00", "timestamp_ms": 1,
            "segments_json": json.dumps(meeting()["segments"]),
            "compacted_data_json": json.dumps(meeting()["compacted_data"]),
        }, now_ms())
        sync._sync_items("t")
        got = db.get_conference("m1")
        self.assertEqual([s["text"] for s in got["segments"]], ["Hello", "there"])
        for seg in got["segments"]:
            self.assertFalse(set(seg) & set(VOICE_KEYS), seg)
        self.assertEqual([s["id"] for s in got["compacted_data"]["speaker_suggestions"]], ["sug_1"])

    def test_an_update_from_the_account_keeps_the_measurements_made_here(self):
        db, sync = self.signed_in()
        saved = db.upsert_conference(meeting())
        sync._sync_items("t")
        row = self.account.rows[("conference", kaona_id._key_id(saved["id"]))]
        self.account.put("conference", row["id"], {**row["data"], "title": "Renamed elsewhere"}, now_ms() + 5000)
        sync._sync_items("t")
        got = db.get_conference(saved["id"])
        self.assertEqual(got["title"], "Renamed elsewhere")
        self.assertEqual(got["segments"][1]["voice_sig"], SIGNATURE)
        self.assertEqual(got["segments"][0]["pitch_hz"], 121.0)
        # Read back as received: nothing to send again.
        self.account.received.clear()
        sync._sync_items("t")
        self.assertEqual(self.account.received, [])


if __name__ == "__main__":
    unittest.main()
