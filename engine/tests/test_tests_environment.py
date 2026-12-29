"""The tests never hold the secrets of the computer that runs them, and none compares the environment as a whole:
a failure shows one variable at most. All values here are invented."""

import ast
import os
import re
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from engine.tests import drop_secrets

ROOT = Path(__file__).resolve().parents[2]
JS_TESTS = ("apps/desktop/scripts/check-*.mjs", "apps/desktop/scripts/*test*.mjs", "apps/desktop/tests/*.mjs",
            "apps/ios/scripts/*.mjs", "installer/*.test.mjs", "scripts/verify-local.mjs")


def whole_environment(source):
    """The lines that use os.environ other than for one variable, or to replace some for a while."""
    tree = ast.parse(source)
    parent = {child: node for node in ast.walk(tree) for child in ast.iter_child_nodes(node)}

    def one_variable(node):
        up = parent[node]
        if isinstance(up, ast.Subscript):
            return up.value is node
        if isinstance(up, ast.Attribute):
            return up.attr in ("get", "pop", "setdefault")
        if isinstance(up, ast.Call):
            return up.args[:1] == [node] and ast.unparse(up.func).endswith("patch.dict")
        if isinstance(up, ast.Compare):
            while up in parent and not isinstance(up, ast.Assert):
                up = parent[up]
            return not isinstance(up, ast.Assert)
        return False

    lines = [n.lineno for n in ast.walk(tree) if isinstance(n, ast.ImportFrom) and n.module == "os"
             and any(a.name.startswith("environ") for a in n.names)]
    return lines + [n.lineno for n in ast.walk(tree) if isinstance(n, ast.Attribute)
                    and n.attr in ("environ", "environb") and ast.unparse(n.value) == "os" and not one_variable(n)]


class TestsEnvironmentTests(unittest.TestCase):
    def test_no_python_test_uses_the_whole_environment(self):
        found = [f"{path.name}:{line}" for path in sorted((ROOT / "engine/tests").glob("test_*.py"))
                 for line in whole_environment(path.read_text(encoding="utf-8"))]
        self.assertEqual(found, [])

    def test_what_is_refused_and_what_is_not(self):
        for line in ('self.assertNotIn("A", os.environ)', 'assert "A" not in os.environ', "print(os.environ)",
                     "self.assertEqual(dict(os.environ), {})", "env = os.environ.copy()", "env = {**os.environ}",
                     "from os import environ"):
            self.assertEqual(whole_environment(line), [1], line)
        for line in ('found = "A" in os.environ', 'os.environ["A"] = "b"', 'os.environ.get("A")', 'os.environ.pop("A", None)',
                     'mock.patch.dict(os.environ, {"A": "b"})'):
            self.assertEqual(whole_environment(line), [], line)

    def test_no_javascript_test_uses_the_whole_environment(self):
        whole = re.compile(r"process\.env(?![\w.\[])")
        found = [f"{path.name}:{number}" for pattern in JS_TESTS for path in sorted(ROOT.glob(pattern))
                 for number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1) if whole.search(line)]
        self.assertEqual(found, [])

    def test_secrets_are_dropped_by_name(self):
        env = {"EXAMPLE_TOKEN": "a", "example_api_key": "b", "EXAMPLE_SECRET": "c", "EXAMPLE_PASSWORD": "d", "PATH": "e"}
        drop_secrets(env)
        self.assertEqual(env, {"PATH": "e"})

    def test_a_failure_does_not_show_a_secret(self):
        env = {k: os.environ[k] for k in ("PATH", "SYSTEMROOT", "TEMP") if k in os.environ}
        env.update(EXAMPLE_TOKEN="invented-secret", EXAMPLE_NAME="invented-name", PYTHONPATH=str(ROOT))
        failing = ("import os, unittest\nimport engine.tests\n\nclass Failing(unittest.TestCase):\n"
                   "    def test_it(self):\n        self.assertIn('ABSENT', os.environ)\n")
        with tempfile.TemporaryDirectory() as tmp:
            Path(tmp, "test_failing.py").write_text(failing, encoding="utf-8")
            done = subprocess.run([sys.executable, "-m", "unittest", "test_failing"], cwd=tmp, env=env,
                                  capture_output=True, text=True, timeout=60)
        # Plain yes or no: what the child wrote is not shown here.
        self.assertEqual(done.returncode, 1)
        self.assertTrue("invented-name" in done.stderr)
        self.assertFalse("invented-secret" in done.stdout + done.stderr)


if __name__ == "__main__":
    unittest.main()
