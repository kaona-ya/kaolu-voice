"""engine/main.py is too heavy to import in a test: a missing import would only show when its function runs."""
import builtins
import symtable
import unittest

from engine.tests.test_password_field_dictation import MAIN


def missing_names(code):
    top = symtable.symtable(code, "main.py", "exec")
    known = {s.get_name() for s in top.get_symbols() if s.is_assigned() or s.is_imported() or s.is_namespace()}
    known |= set(dir(builtins)) | {"__file__", "__name__"}
    missing = set()

    def walk(table):
        for s in table.get_symbols():
            if s.is_global() and s.is_assigned():
                known.add(s.get_name())
        for s in table.get_symbols():
            if s.is_referenced() and (s.is_global() or table is top) and s.get_name() not in known:
                missing.add(s.get_name())
        for child in table.get_children():
            walk(child)

    walk(top)
    return missing - known


class MainNames(unittest.TestCase):
    def test_every_name_used_exists(self):
        self.assertEqual(missing_names(MAIN.read_text(encoding="utf-8")), set())

    def test_a_forgotten_import_is_seen(self):
        self.assertEqual(missing_names("def f():\n    return base64.b64encode(b'')\n"), {"base64"})


if __name__ == "__main__":
    unittest.main()
