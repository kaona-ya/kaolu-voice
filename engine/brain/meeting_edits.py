"""What a change made by hand leaves in place in a meeting: its written summary, its translations, its title."""

from __future__ import annotations

import functools
import re
from typing import Any, Callable, Dict, Iterable, List, Optional, Tuple

# The people the engine names itself, before anybody renames them.
_SELF = "Vous"
_NUMBERED = re.compile(r"^Interlocuteur (\d+)$")
_NUMBERED_WORDS = (
    "Interlocuteur|Interlocutrice|Interlocutor|Interlocutore|Personne|Person|Persona|Pessoa|Speaker|Sprecher|"
    "Gesprächspartner|Participant|Participante"
)

# Written by a language model, or translated from it: never rebuilt from the text alone.
_WRITTEN = (
    "auto_title", "context_overview", "topics", "key_points", "by_speaker", "action_items", "compacted_turns",
    "ai_deep_synthesis", "ai_summary",
)
_TRANSLATED = ("translated_summary", "translated_lang", "translations")


def one_at_a_time(method: Callable[..., Any]) -> Callable[..., Any]:
    """A saved meeting is read, changed and written again as a whole: two changes never cross."""

    @functools.wraps(method)
    def run(self: Any, *args: Any, **kwargs: Any) -> Any:
        with self._meetings_lock:
            return method(self, *args, **kwargs)

    return run


def written_by_ai(meeting: Dict[str, Any]) -> bool:
    data = meeting.get("compacted_data") or {}
    # Summaries saved before `ai_summary` existed start with the title of the meeting.
    return bool(
        data.get("ai_summary") or data.get("ai_deep_synthesis") or (meeting.get("compacted_summary") or "").startswith("# ")
    )


def _renamer(old: str, new: str) -> Callable[[str], str]:
    numbered = _NUMBERED.match(old)
    if old == _SELF:
        # Also an ordinary French word: only where it marks who speaks.
        pattern = re.compile(r"(?<=\*\*)Vous(?=\*\*)|(?<=\[)Vous(?=\])|^Vous$|^Vous(?= ?:)")
    elif numbered:
        pattern = re.compile(rf"\b(?:{_NUMBERED_WORDS}) {numbered.group(1)}\b")
    else:
        pattern = re.compile(rf"(?<!\w){re.escape(old)}(?!\w)")
    return lambda text: pattern.sub(lambda _: new, text)


def rename_everywhere(value: Any, old: str, new: str) -> Any:
    """The same value with the new name of a person, in the texts and in the names of the lists by person."""
    rename = _renamer(old, new)

    def walk(v: Any) -> Any:
        if isinstance(v, str):
            return rename(v)
        if isinstance(v, list):
            return [walk(x) for x in v]
        if isinstance(v, dict):
            out: Dict[str, Any] = {}
            for key, item in v.items():
                name, item = rename(key), walk(item)
                # Two people who turn out to be one: their lists are put together.
                out[name] = out[name] + item if isinstance(out.get(name), list) and isinstance(item, list) else item
            return out
        return v

    return walk(value)


def keep_summary(
    before: Dict[str, Any], rebuilt: Dict[str, Any], rename: Optional[Tuple[str, str]] = None, same_text: bool = True
) -> Dict[str, Any]:
    """
    `rebuilt` (build_compacted_conference) with what a language model had written for this meeting. A summary made
    from the text alone follows the new text; its translation only stays while the text is the same.
    """
    old = before.get("compacted_data") or {}
    data = dict(rebuilt["compacted_data"])
    ai = written_by_ai(before)
    kept = {k: old[k] for k in (_WRITTEN if ai else ()) + (_TRANSLATED if ai or same_text else ()) if k in old}
    summary = (before.get("compacted_summary") or "") if ai else None
    if rename:
        kept = rename_everywhere(kept, *rename)
        summary = summary and rename_everywhere(summary, *rename)
    data.update(kept)
    if old.get("title_by_user"):
        data["title_by_user"] = True
    return {**rebuilt, "compacted_data": data, "compacted_summary": summary or rebuilt["compacted_summary"]}


def same_content(a: Dict[str, Any], b: Dict[str, Any]) -> bool:
    """Nothing a summary is built from differs."""
    marks = [[(m.get("compacted_data") or {}).get(k) or [] for k in ("bookmarks", "dismissed_suggestions")] for m in (a, b)]
    return marks[0] == marks[1] and all(a.get(k) == b.get(k) for k in ("title", "participants", "segments", "duration_sec"))


def follow_renames(
    written: Dict[str, Any], before: Iterable[Dict[str, Any]], after: Iterable[Dict[str, Any]]
) -> Dict[str, Any]:
    """A summary just written, with the names given to people in the meantime."""
    now = {s.get("id"): s.get("speaker") for s in after}
    names: Dict[str, set] = {}
    for seg in before:
        if seg.get("speaker") and now.get(seg.get("id")):
            names.setdefault(seg["speaker"], set()).add(now[seg["id"]])
    # Lines given to several people are corrections, not a new name.
    renames = [(old, next(iter(new))) for old, new in names.items() if len(new) == 1 and old not in new]
    out = dict(written)
    # By way of a mark: someone may have taken the name another person had before.
    marks = [(old, f"\0{i}\0", new) for i, (old, new) in enumerate(renames)]
    for old, new in [(old, mark) for old, mark, _ in marks] + [(mark, new) for _, mark, new in marks]:
        for key in ("title", "compacted_summary", "compacted_data"):
            out[key] = rename_everywhere(out[key], old, new)
    return out


def follow_edits(before: Iterable[Dict[str, Any]], after: List[Dict[str, Any]]) -> bool:
    """A corrected line loses its old translations; a corrected translation is kept. Returns whether a text changed."""
    known = {s.get("id"): s for s in before}
    changed = len(known) != len(after)
    for seg in after:
        old = known.get(seg.get("id"))
        if old is None:
            changed = True
        elif (seg.get("text") or "").strip() != (old.get("text") or "").strip():
            changed = True
            for key in ("translated_text", "translated_lang", "translations"):
                seg.pop(key, None)
        elif seg.get("translated_text") and seg.get("translated_text") != old.get("translated_text"):
            seg["translations"] = {**(seg.get("translations") or {}), seg.get("translated_lang"): seg["translated_text"]}
    return changed


# ---------------------------------------------------------------- translation

_BATCH_CHARS = 1500  # the answer has to fit in one reply of the model
_LINE = re.compile(r"^\s*\[(\d+)\]\s*(.*)$")


def batches(texts: List[str]) -> List[List[int]]:
    out: List[List[int]] = []
    size = 0
    for i, text in enumerate(texts):
        # A text of several lines goes alone, as it is.
        alone = "\n" in text
        if not out or alone or size + len(text) > _BATCH_CHARS:
            out.append([])
            size = 0
        out[-1].append(i)
        size += _BATCH_CHARS if alone else len(text)
    return out


def translate_all(
    texts: List[str],
    translate: Callable[[str], Tuple[Optional[str], Optional[str]]],
    done: Callable[[int], None] = lambda n: None,
) -> Tuple[List[Optional[str]], Optional[str]]:
    """
    Each text translated, None for those that are not, and why. `translate` gives (text, None) or (None, why).
    Texts go several at a time with their number; when the numbers do not all come back, one at a time.
    """
    flat = [t.strip() for t in texts]
    result: List[Optional[str]] = [None] * len(texts)
    why = None
    count = 0
    for group in batches(flat):
        if len(group) > 1:
            answer, why_now = translate("\n".join(f"[{n + 1}] {flat[i]}" for n, i in enumerate(group)))
            if answer is None:
                why = why_now
                if not any(result):
                    return result, why  # nothing answers: said at once
                continue
            read = {int(m.group(1)): m.group(2).strip() for m in map(_LINE.match, answer.splitlines()) if m}
            if all(read.get(n + 1) for n in range(len(group))) and len(read) == len(group):
                for n, i in enumerate(group):
                    result[i] = read[n + 1]
                count += len(group)
                done(count)
                continue
        for i in group:
            answer, why_now = translate(flat[i])
            if answer is None:
                why = why_now
                if not any(result):
                    return result, why
            result[i] = answer
            count += 1
            done(count)
    return result, why


def summary_texts(data: Dict[str, Any], ai: bool) -> List[Tuple[Tuple[Any, ...], str]]:
    """The texts of a summary with their place. Without a model, the short version repeats the text: left out."""
    out: List[Tuple[Tuple[Any, ...], str]] = []
    for key in ("context_overview", "ai_deep_synthesis"):
        if (data.get(key) or "").strip():
            out.append(((key,), data[key]))
    for key in ("key_points", "action_items"):
        out += [((key, i), t) for i, t in enumerate(data.get(key) or []) if t.strip()]
    for name, items in (data.get("by_speaker") or {}).items():
        out += [(("by_speaker", name, i), t) for i, t in enumerate(items) if t.strip()]
    if ai:
        out += [(("compacted_turns", i), t["text"]) for i, t in enumerate(data.get("compacted_turns") or []) if t.get("text")]
    return out


def put_translation(data: Dict[str, Any], places: List[Tuple[Any, ...]], texts: List[str]) -> Dict[str, Any]:
    """The summary in another language, in the shape of `compacted_data`."""
    out: Dict[str, Any] = {
        "key_points": [], "action_items": [], "by_speaker": {name: [] for name in data.get("by_speaker") or {}},
    }
    for place, text in zip(places, texts):
        if len(place) == 1:
            out[place[0]] = text
        elif place[0] == "by_speaker":
            out["by_speaker"][place[1]].append(text)
        elif place[0] == "compacted_turns":
            out.setdefault("compacted_turns", []).append({**data["compacted_turns"][place[1]], "text": text})
        else:
            out[place[0]].append(text)
    return out


def summary_markdown(part: Dict[str, Any]) -> str:
    lines = [part.get("context_overview") or "", part.get("ai_deep_synthesis") or ""]
    lines += [f"- {t}" for t in part["key_points"] + part["action_items"]]
    return "\n".join(line for line in lines if line)
