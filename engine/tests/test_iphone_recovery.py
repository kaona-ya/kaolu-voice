"""iPhone, the single recovery slot, read from the Swift source: what may fill it, and when it is emptied."""
import re
import unittest
from pathlib import Path

SWIFT = Path(__file__).resolve().parents[2] / "apps/ios/KaonaSpeechApp/FlowAudioDaemon.swift"
LOWERED = "forgetPasswordField("
EMPTIED = "recordedSamples16k.removeAll()"


class IPhoneRecoveryTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.source = SWIFT.read_text(encoding="utf-8")

    def body(self, name):
        """The source of a function, up to its closing brace."""
        start = re.search(rf"^( +)(?:\w+ )*func {name}\(", self.source, re.M)
        rest = self.source[start.start() :]
        return rest[: re.search(rf"^{start.group(1)}}}\r?$", rest, re.M).end()]

    def test_the_password_field_flag_never_outlives_its_dictation(self):
        cancel = self.body("cancelRecording")
        self.assertLess(cancel.index("keepForRecovery("), cancel.index(LOWERED), "read before it is lowered")
        self.assertLess(self.body("retryRecoverable").index(LOWERED),
                        self.body("retryRecoverable").index("transcribeSavedFile("))
        for name in ("retryLastRecording", "sendKeptDictationAgain"):
            self.assertIn("retryRecoverable(", self.body(name))
        self.assertIn(LOWERED, self.body("stopAndTranscribe"), "too short")
        failure = self.body("transcribeSavedFile")
        failure = failure[failure.index("keepForRecovery(") :]
        self.assertIn(LOWERED, failure)
        self.assertIn("KaonaSharedConfig.dictationTargetIsSensitiveField = false", self.body("forgetPasswordField"))

    def test_the_flag_read_at_the_start_follows_the_dictation(self):
        body = self.body("transcribeSavedFile")
        self.assertLess(body.index("let sensitiveTarget = "), body.index("Task {"))
        self.assertEqual(body.count("sensitiveTarget: sensitiveTarget"), body.count("deliverFinalDictationResult("))

    def test_silence_and_cancellation_leave_a_kept_recording_alone(self):
        self.assertIn("afterFailure: false", self.body("cancelRecording"))
        self.assertIn("afterFailure: true", self.body("transcribeSavedFile"))
        keep = self.body("keepForRecovery")
        self.assertLess(keep.index("mayTakeRecoveryPlace("), keep.index(".write(to: recoveryWavURL"))
        self.assertEqual(self.source.count(".write(to: recoveryWavURL"), 1)

    def may_take(self, sound, after_failure, place_taken, kept_after_failure):
        """Evaluates the Swift decision, which is a list of `if … { return … }` ending with a `return`."""
        values = {"afterFailure": after_failure, "placeTaken": place_taken, "keptAfterFailure": kept_after_failure}
        for condition, result in re.findall(r"^ +(?:if (.+) \{ )?return (.+?)(?: \})?\r?$",
                                            self.body("mayTakeRecoveryPlace"), re.M):
            for swift, python in (("sound == .", "sound == "), ("||", " or "), ("!", " not "), ("true", "True"),
                                  ("false", "False")):
                condition, result = condition.replace(swift, python), result.replace(swift, python)
            names = {"sound": sound, "silence": "silence", "weak": "weak", **values}
            if not condition or eval(condition, {}, names):
                return eval(result, {}, names)
        self.fail("no decision")

    def test_who_may_take_the_recovery_place(self):
        # (sound, after a failure, place taken, the kept one comes from a failure) -> takes the place
        for case, expected in {
            ("voice", False, False, False): True,
            ("voice", False, True, False): True,
            ("voice", False, True, True): False,
            ("voice", True, True, False): True,
            ("voice", True, True, True): True,
            ("weak", False, False, False): True,
            ("weak", True, False, False): True,
            ("weak", False, True, False): False,
            ("weak", True, True, False): False,
            ("weak", True, True, True): False,
            ("silence", True, False, False): False,
            ("silence", True, True, False): False,
        }.items():
            with self.subTest(case=case):
                self.assertEqual(self.may_take(*case), expected)

    def test_the_origin_of_the_kept_recording_survives_a_restart(self):
        keep = self.body("keepForRecovery")
        origin = "KaonaSharedConfig.recoverableAudioIsCancelled = "
        write = keep.index(".write(to: recoveryWavURL")
        self.assertLess(keep.index(origin + "false"), write, "protected before the file changes")
        self.assertGreater(keep.index(origin + "true"), write, "replaceable once it is written")
        self.assertIn(origin + "false", self.body("dismissRecoverable"))
        self.assertIn(origin + "false", self.body("retryRecoverable"))
        config = (SWIFT.parents[1] / "Shared/KaonaSharedConfig.swift").read_text(encoding="utf-8")
        self.assertRegex(config, r"var recoverableAudioIsCancelled: Bool \{\s+get \{ sharedDefaults\.bool")

    def test_delivered_samples_are_not_kept_for_a_later_cancellation(self):
        for name in ("cancelRecording", "insertRawImmediatelyFromLiveHint", "releaseRecordedSamples"):
            with self.subTest(name=name):
                self.assertIn(EMPTIED, self.body(name))
        for name in ("deliverFinalDictationResult", "transcribeSavedFile"):
            with self.subTest(name=name):
                self.assertIn("releaseRecordedSamples()", self.body(name))


if __name__ == "__main__":
    unittest.main()
