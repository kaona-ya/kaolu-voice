"""Checks on a cleanup model's output in plain dictation: it may tidy the sentence, never change it.

A rejection only means the locally cleaned text is pasted instead, so every doubt rejects.
"""
import re
import unicodedata
from collections import Counter
from typing import List

from .spoken_numbers import MAYBE_ONE, read_numbers, same_numbers

_LIST_MARKER_RE = re.compile(r"(?m)^[ \t]*\d{1,2}[.)][ \t]+")

# "can't", "cant", "cannot" and "can not" all read "can not". "dont" is a French word: only "don't" is read "do not".
_CONTRACTIONS = (
    (re.compile(r"\b(?:cannot|can'?t)\b"), "can not"),
    (re.compile(r"\bwon'?t\b"), "will not"),
    (re.compile(r"\b(does|did|is|are|was|were|has|have|had|could|would|should)n'?t\b"), r"\1 not"),
    (re.compile(r"(\w)n't\b"), r"\1 not"),
)

# Words whose disappearance (or appearance) flips a sentence.
_NEGATION_RE = re.compile(
    r"\b(pas|jamais|rien|aucune?|sans|ni|guere|non|never|nothing|none|without|neither|nor|nobody|no|not)\b"
)
# "ne" and "plus" may be added by a cleanup ("je sais pas" -> "je ne sais pas") but never dropped.
_SOFT_NEGATION_RES = (re.compile(r"\bne\b|\bn'(?=\w)"), re.compile(r"\bplus\b"))

_ANSWER_OPENER_RE = re.compile(
    r"^\W*(oui|non|bien sur|absolument|voici|voila|d'accord|avec plaisir|desolee?|je suis desolee?|"
    r"en tant qu|sure|yes|no|here|certainly|of course|absolutely|sorry|i'm sorry|as an)\b"
)


def _plain(text: str) -> str:
    """Lower case, no accents, straight apostrophes, contractions spelled out."""
    plain = unicodedata.normalize("NFD", text.casefold().replace("’", "'").replace("ʼ", "'"))
    plain = "".join(c for c in plain if not unicodedata.combining(c))
    for pattern, spelled_out in _CONTRACTIONS:
        plain = pattern.sub(spelled_out, plain)
    return plain.replace("€", " euros ").replace("$", " dollars ")


def spoken_length(text: str) -> int:
    """Number of words, where "deux mille vingt-six" and "2026" both count for one."""
    numbers, words = read_numbers(_plain(text))
    return len(numbers) + len(words)


def _negations(plain: str) -> Counter:
    return Counter("aucun" if w == "aucune" else w for w in _NEGATION_RE.findall(plain))


def _stems(words: List[str]) -> List[str]:
    """Four-letter beginnings, so agreement and spelling fixes still match."""
    return [w[:4] for w in words if len(w) >= 3]


def changes_meaning(source: str, output: str, *, retraction: bool = False) -> bool:
    """True when `output` is not a faithful copy of `source`.

    `retraction`: the speaker explicitly took words back ("non attends", "scratch that"), so words
    may disappear; nothing may be added.
    """
    src_plain, out_plain = _plain(source), _plain(output)
    src_numbers, src_words = read_numbers(_LIST_MARKER_RE.sub("", src_plain))
    out_numbers, out_words = read_numbers(_LIST_MARKER_RE.sub("", out_plain))
    src_neg, out_neg = _negations(src_plain), _negations(out_plain)
    if retraction:
        known = Counter("1" if n == MAYBE_ONE else n for n in src_numbers)
        if Counter(n for n in out_numbers if n != MAYBE_ONE) - known or out_neg - src_neg:
            return True
    else:
        if not same_numbers(src_numbers, out_numbers) or src_neg != out_neg:
            return True
        if any(len(p.findall(out_plain)) < len(p.findall(src_plain)) for p in _SOFT_NEGATION_RES):
            return True
        if "?" in source and "?" not in output:
            return True
    opener = _ANSWER_OPENER_RE.match(out_plain)
    if opener and opener.group(1) not in src_plain:
        return True
    src, out = _stems(src_words), _stems(out_words)
    if not src or not out:
        return False
    src_set, out_set = set(src), set(out)
    if sum(w in src_set for w in out) / len(out) < 0.6:
        return True
    return not retraction and sum(w in out_set for w in src) / len(src) < 0.6
