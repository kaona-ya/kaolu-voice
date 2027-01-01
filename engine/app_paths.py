"""Folders of the app in the user's profile, and its entries in the system keyring.

One rule for the folders, shared with the interface (apps/desktop/electron/app-paths.cjs): the folder at
the current name is used once its migration is complete (MARKER), or when there is nothing at a
former name; until then the former folder stays in use. Only the interface copies the data
(apps/desktop/electron/legacy-migration.cjs).

Microsoft Store build: the interface gives the folder in use (KAONA_VAULT_DIR, data and token), because
the engine runs outside the package and does not see its files under %LOCALAPPDATA%."""

from __future__ import annotations

import os
import sys
from pathlib import Path
from typing import List, Mapping, NamedTuple, Optional, Tuple

from .brand import APP_NAME, FOLDER, SLUG

MARKER = "migration.json"
KEYRING_SERVICE = APP_NAME


class Former(NamedTuple):
    name: str  # folder of the interface, and service in the system keyring
    folder: str  # Windows, macOS
    unix: str  # Linux


# Former names of the app, latest first.
FORMER = (Former("Kao Speak", "KaoSpeak", "kao-speak"), Former("Kaona Speech", "KaonaSpeech", "kaona-speech"))
_DATABASE = Path("runtime") / "data" / "kaona_flow.sqlite"


def _has_content(folder: Path) -> bool:
    try:
        return next(folder.iterdir(), None) is not None
    except OSError:
        return False


def _last_used(vault: Path) -> int:
    """Last time the database of this folder was written; 0 without one."""
    times = [0]
    for suffix in ("", "-wal"):
        try:
            # Whole milliseconds, as the interface compares them.
            times.append((vault / _DATABASE.with_name(_DATABASE.name + suffix)).stat().st_mtime_ns // 1_000_000)
        except OSError:
            pass
    return max(times)


def _bases(platform: str, env: Mapping[str, str], home: Path) -> Tuple[Path, Path, Path]:
    """(folder of the data, of the token, of the interface)."""
    if platform == "win32":
        local = Path(env.get("LOCALAPPDATA") or home / "AppData" / "Local")
        return local, local, Path(env.get("APPDATA") or home / "AppData" / "Roaming")
    if platform == "darwin":
        support = home / "Library" / "Application Support"
        return support, support, support
    config = home / ".config"
    return Path(env.get("XDG_DATA_HOME") or home / ".local" / "share"), config, Path(env.get("XDG_CONFIG_HOME") or config)


def _given(env: Optional[Mapping[str, str]]) -> Optional[Path]:
    folder = (os.environ if env is None else env).get("KAONA_VAULT_DIR")
    return Path(folder) if folder else None


class _Folders(NamedTuple):
    data: Path
    token: Path
    name: str  # folder name in use
    former: bool  # still a former one
    source: Former  # former name the data comes from
    former_names: Tuple[str, ...]


def _resolve(platform: Optional[str], env: Optional[Mapping[str, str]], home: Optional[Path]) -> _Folders:
    platform = platform or sys.platform
    env = os.environ if env is None else env
    data, token, interface = _bases(platform, env, home or Path.home())
    mac_or_windows = platform in ("win32", "darwin")

    def folder(f: Former) -> str:
        return f.folder if mac_or_windows else f.unix

    def used(f: Former) -> bool:
        return _has_content(data / folder(f)) or _has_content(interface / f.name)

    # The latest name counts once its own migration was complete (before that, it worked on the
    # folders of the older name); when both hold data, the one used last. Same rule as pickFormer.
    latest, oldest = FORMER
    complete = (data / folder(latest) / MARKER).exists()
    if not used(oldest):
        source = latest if complete or used(latest) else oldest
    else:
        newer = _last_used(data / folder(latest)) >= _last_used(data / folder(oldest))
        source = latest if complete and newer else oldest
    name = FOLDER if mac_or_windows else SLUG
    former = not (data / name / MARKER).exists() and used(source)
    return _Folders(data, token, folder(source) if former else name, former, source, tuple(folder(f) for f in FORMER))


def vault_dir(platform: Optional[str] = None, env: Optional[Mapping[str, str]] = None, home: Optional[Path] = None) -> Path:
    given = _given(env)
    if given:
        return given
    f = _resolve(platform, env, home)
    return f.data / f.name


def token_dir(platform: Optional[str] = None, env: Optional[Mapping[str, str]] = None, home: Optional[Path] = None) -> Path:
    given = _given(env)
    if given:
        return given
    f = _resolve(platform, env, home)
    return f.token / f.name


def former_token_dirs(platform: Optional[str] = None, env: Optional[Mapping[str, str]] = None, home: Optional[Path] = None) -> List[Path]:
    """The former token folders that exist and are not the one in use: programs installed before the
    change of name (administrator bridge, MCP client, other apps) still read the token there."""
    f = _resolve(platform, env, home)
    return [f.token / name for name in f.former_names if name != f.name and (f.token / name).is_dir()]


def keyring_get(entry: str) -> Optional[str]:
    """Reads a secret; one still under a former name only is copied to the current one, and kept.

    The former name the data comes from is read first. An error of the keyring goes to the caller:
    it never means that the secret does not exist."""
    import keyring

    value = keyring.get_password(KEYRING_SERVICE, entry)
    if value:
        return value
    source = _resolve(None, None, None).source
    for former in (source, *(f for f in FORMER if f != source)):
        value = keyring.get_password(former.name, entry)
        if value:
            try:
                keyring.set_password(KEYRING_SERVICE, entry, value)
            except Exception:
                pass  # still readable under the former name: tried again next time
            return value
    return None


def keyring_set(entry: str, value: str) -> None:
    import keyring

    keyring.set_password(KEYRING_SERVICE, entry, value)
