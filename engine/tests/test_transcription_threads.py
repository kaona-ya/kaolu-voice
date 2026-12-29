"""Sans carte graphique, la transcription ne prend pas tout le processeur : au-delà de 8 fils elle ralentit."""

import unittest
from unittest.mock import patch

from engine.brain import asr_whisper as aw


class TranscriptionThreadsTests(unittest.TestCase):
    def test_threads_follow_the_processor_up_to_eight(self):
        for cores, want in ((None, 4), (2, 4), (4, 4), (6, 6), (8, 8), (28, 8), (64, 8)):
            with self.subTest(cores=cores), patch.object(aw.os, "cpu_count", return_value=cores):
                self.assertEqual(aw._transcription_threads(), want)


if __name__ == "__main__":
    unittest.main()
