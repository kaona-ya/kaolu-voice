"""Engine tests. They run without the tokens, keys and passwords of this computer: a failure can show a variable.
On Linux, the Windows modules are stubbed first, as engine/linux/run.py does
before the engine imports anything: shared code such as engine/linux/hotkeys.py reaches
engine/win32/*, which calls ctypes.windll at import. (.github/workflows/linux-deb.yml)"""
import os
import sys


def drop_secrets(env):
    for name in list(env):
        if any(part in name.upper() for part in ("TOKEN", "KEY", "SECRET", "PASS")):
            del env[name]


drop_secrets(os.environ)

if sys.platform.startswith("linux"):
    from engine.linux.run import _stub_windows_modules

    _stub_windows_modules()
