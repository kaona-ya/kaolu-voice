"""Flow never reads the words, the dictations or the sounds of another dictation app."""

import re
import unittest
from pathlib import Path

ENGINE = Path(__file__).resolve().parents[1]


class OtherDictationAppTests(unittest.TestCase):
    def test_no_engine_file_opens_its_database(self):
        for path in ENGINE.rglob("*.py"):
            if "tests" in path.relative_to(ENGINE).parts:
                continue
            source = path.read_text(encoding="utf-8", errors="ignore")
            self.assertIsNone(re.search(r"(?<!kaona_)flow\.sqlite|wispr_import", source), path.name)


if __name__ == "__main__":
    unittest.main()
