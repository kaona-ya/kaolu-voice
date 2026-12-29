"""Spelling variants confirmed by the user's own corrections.

A correction counts only when it was read back from the edited field (or made in
the history), maps a short misheard form to a term already in the dictionary,
and sounds like it. A dictation counts once at most. Two distinct dictations
confirm it. In the automatic mode, a confirmed pair that is not ambiguous becomes
an ordinary dictionary rule at once; an ambiguous one, or any pair in the manual
mode, waits for the user's validation. Words with digits, negations, quantities
or function words are never learned. Only the two terms and a counter are
stored, never a sentence or a recording.
"""
import re
from difflib import SequenceMatcher
from typing import Any, Dict, Iterable, Optional, Set, Tuple

from .lexicon import COMMON_FRENCH_STOPWORDS, phonetic_fr_key

CONFIRMATIONS_NEEDED = 2
LEARNING_MODES = ("auto", "manual", "off")
# Below this phonetic similarity a pair still counts, but is never activated without a click.
AUTO_MIN_SIMILARITY = 0.85
# A heard form kept as is in this many other dictations is a word the user really says.
WORD_IN_USE_MIN = 3
_WORD = re.compile(r"[^\W\d_]+(?:-[^\W\d_]+)*")
_BLOCKED = COMMON_FRENCH_STOPWORDS | set(
    "non pardon sans ni aucun aucune pas jamais rien euros pourcent demain hier avant après "
    "lundi mardi mercredi jeudi vendredi samedi dimanche un deux trois quatre cinq six sept huit neuf "
    "dix onze douze treize quatorze quinze seize vingt trente quarante cinquante soixante cent mille".split()
)


def valid_term(term: Any) -> bool:
    """One to three plain words, 4 to 32 characters, no number, no function word."""
    return (
        isinstance(term, str)
        and 4 <= len(term) <= 32
        and 1 <= len(term.split(" ")) <= 3
        and all(_WORD.fullmatch(w) and w.casefold() not in _BLOCKED for w in term.split(" "))
    )


def known_terms(rows: Iterable[Dict[str, Any]]) -> Tuple[Set[str], Set[str]]:
    """(every word or target in the dictionary, casefolded; capitalised active targets)."""
    reserved: Set[str] = set()
    targets: Set[str] = set()
    for row in rows:
        word = (row.get("word") or "").strip()
        term = (row.get("replacement") or word).strip()
        # A disabled entry is still the user's: never reuse or reactivate its word.
        reserved.update((word.casefold(), term.casefold()))
        if row.get("is_active", 1) and valid_term(term) and any(c.isupper() for c in term):
            targets.add(term)
    return reserved, targets


def learning_mode(settings: Dict[str, Any]) -> str:
    if settings.get("auto_learn_dictionary", True) is not True:
        return "off"
    mode = settings.get("variant_learning", "auto")
    return mode if mode in LEARNING_MODES else "auto"


def similarity(old: str, new: str) -> float:
    """1.0 for a split name joined back ("Kaolu Voice" heard as two words), else the phonetic ratio.

    0.0 when the forms are not comparable (invalid term, different first sound, too short).
    """
    if not valid_term(new) or not isinstance(old, str):
        return 0.0
    # Joining a split name is safe even when one part is a common word: the joined form must equal the target.
    if (
        1 <= old.count(" ") <= 2
        and all(_WORD.fullmatch(w) for w in old.split(" "))
        and old.replace(" ", "").casefold() == new.replace(" ", "").casefold()
    ):
        return 1.0
    if not valid_term(old):
        return 0.0
    a, b = phonetic_fr_key(old), phonetic_fr_key(new)
    if min(len(a), len(b)) < 4 or a[:1] != b[:1]:
        return 0.0
    return SequenceMatcher(None, a, b).ratio()


def sounds_alike(old: str, new: str) -> bool:
    return similarity(old, new) >= 0.80


def ambiguity(old: str, new: str, rows: Iterable[Dict[str, Any]], conflicted: bool = False, uses: int = 0) -> str:
    """Why a confirmed pair needs the user's validation, or "" when it can be activated alone."""
    if conflicted:
        return "conflicting_targets"  # the same heard form was corrected into something else before
    if similarity(old, new) < AUTO_MIN_SIMILARITY:
        return "loosely_similar"  # close enough to count, not enough to act alone
    _, targets = known_terms(rows)
    if sum(1 for t in targets if sounds_alike(old, t)) > 1:
        return "several_targets"  # several dictionary terms sound like it
    if uses >= WORD_IN_USE_MIN:
        return "word_in_use"  # the heard form is a word the user keeps elsewhere: replacing it may change meaning
    return ""


def _word_uses(db: Any, word: str, dictation_id: str) -> int:
    """Other dictations that kept the heard form as is (whole word, any case)."""
    try:
        pattern = re.compile(r"(?<!\w)" + re.escape(word) + r"(?!\w)", re.I)
        rows = db.list_history(limit=50, search=word)
    except Exception:
        return 0
    return sum(1 for r in rows if r.get("id") != dictation_id and pattern.search(r.get("polished_text") or ""))


def confirmable_pair(original: str, corrected: str, rows: Iterable[Dict[str, Any]]) -> Optional[Tuple[str, str]]:
    """The pair to count, or None when it is not a misheard form of a known term."""
    old = " ".join((original or "").split()).strip(".,!?;:«»()")
    new = " ".join((corrected or "").split()).strip(".,!?;:«»()")
    if not old or not new or old.casefold() == new.casefold():
        return None
    if re.search(r"[@/\\]|https?:|\d", old + new, re.I):
        return None
    reserved, targets = known_terms(rows)
    if new not in targets or old.casefold() in reserved or not sounds_alike(old, new):
        return None
    return old, new


def observe_correction(
    db: Any,
    settings: Dict[str, Any],
    original: str,
    corrected: str,
    dictation_id: Optional[str],
    verified: bool,
) -> Optional[Dict[str, Any]]:
    """Count a verified correction.

    Returns None when nothing was counted, else {"status": ...}: "counting" (seen once),
    "pending" (confirmed, waits for validation, with a "reason") or "learned" (with the new
    dictionary "rule").
    """
    if not (verified and dictation_id):
        return None
    mode = learning_mode(settings)
    if mode == "off":
        return None
    rows = db.list_dictionary()
    pair = confirmable_pair(original, corrected, rows)
    if not pair:
        return None
    seen = db.record_variant_observation(pair[0], pair[1], dictation_id)
    if not seen:
        return None
    if seen["confirmations"] < CONFIRMATIONS_NEEDED:
        return {"status": "counting", "original": pair[0], "corrected": pair[1]}
    if mode == "manual":
        reason = "manual_mode"
    else:
        reason = ambiguity(pair[0], pair[1], rows, seen["conflicted"], _word_uses(db, pair[0], dictation_id))
    if reason:
        db.set_variant_pending(pair[0], reason)
        return {"status": "pending", "original": pair[0], "corrected": pair[1], "reason": reason}
    return {"status": "learned", "original": pair[0], "corrected": pair[1], "rule": activate(db, pair[0], pair[1])}


def activate(db: Any, original: str, corrected: str) -> Dict[str, Any]:
    """Turn a variant into a dictionary rule. Manual entries stay first: their word is never overwritten."""
    saved = db.upsert_dictionary_word(word=original, replacement=corrected, category="auto_learn", source="auto_learn")
    db.forget_variant_observations(original)
    return saved
