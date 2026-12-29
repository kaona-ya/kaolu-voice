"""Conservative French repairs for final local dictation, never for commands."""
import re

DAY = r"(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)"
MONTH = r"(?:janvier|février|mars|avril|mai|juin|juillet|août|septembre|octobre|novembre|décembre)"
NUMBER = (r"(?:\d+(?:[.,]\d+)?|deux|trois|quatre|cinq|six|sept|huit|neuf|dix|"
          r"onze|douze|treize|quatorze|quinze|seize|vingt|trente|quarante|cinquante|soixante|cent|mille)")
_DOM = r"(?:1er|0?[1-9]|[12]\d|3[01])"
_DATE = rf"(?:{DAY}\s+)?{_DOM}\s+{MONTH}(?:\s+\d{{4}})?"
_SHORT_DATE = rf"(?:{DAY}\s+{_DOM}|{_DOM}/(?:0?[1-9]|1[0-2])(?:/\d{{2,4}})?)"
_TIME = r"(?:[01]?\d|2[0-3])(?:\s*h(?:eures?)?(?:\s*[0-5]\d)?|:[0-5]\d)"
_MARK = r"\s*,\s*(?:non|pardon|enfin\s+non|non\s+pardon|je\s+voulais\s+dire)\s*,?\s+"
_NAME = r"[A-ZÀ-ÖØ-Þ][a-zà-öø-ÿ]+(?:-[A-ZÀ-ÖØ-Þ][a-zà-öø-ÿ]+)?"
_RECIPIENT = re.compile(
    rf"\b(?P<prep>[àÀ]) +{_NAME}\s*,\s*(?i:enfin non|non pardon|pardon|je voulais dire)"
    rf"\s*,?\s+(?:à +)?(?P<new>{_NAME})(?=\s*(?:[.,!?;:]|$)|\s+(?:et|avant|demain|pour)\b)"
)
_UNCERTAIN = re.compile(
    r'[«»“”"„]|(?:^|\s)[‘\x27]|(?:\b(?:pas|jamais|surtout|sauf|ni|mais|ou|entre|hésite|'
    r'plutôt|exemple|cite|dis|dit|écris|répète|expression|signifie|seulement)\b)', re.I
)
# Match complete values only. Avoid consuming just the tail of 1 200, 21/04,
# a compound number, a clock time, a version, or a negative amount.
_DATE_PAIR, _SHORT_DATE_PAIR, _TIME_PAIR, _DAY_PAIR, _NUMBER_PAIR = [
    re.compile(rf"(?<![\w./:+−-]){kind}\b{_MARK}(?:{prefix})?(?P<new>{kind})\b(?![-/:\d]|[.,]\d)", re.I)
    for kind, prefix in ((_DATE, "le +"), (_SHORT_DATE, "le +"), (_TIME, "à +"), (DAY, "le +"), (NUMBER, ""))
]
_UNIT_PAIR = re.compile(
    rf"(?<![\w./:+−-]){NUMBER} +(?P<unit>licences?|euros?|places?|billets?|fichiers?|jours?|minutes?)"
    rf"{_MARK}(?P<new>{NUMBER} +(?P=unit))\b", re.I
)
_COMPOUND = re.compile(rf"\b(?:\d+|{NUMBER}|et|moins|plus|le|du|un|une|cent[s]?|mille|millions?)\s+$", re.I)
_FACTS = re.compile(rf"(?<!\w)(?:{_TIME}|{DAY}|{MONTH}|{NUMBER}|pas|jamais|rien|aucun[e]?|sans|ni)\b", re.I)
_ADDRESS = re.compile(r"\b(?:tu|toi|ton|ta|tes|te|on|vous|votre|vos|nous|me|moi|lui|leur|[mt](?=[’\x27]))\b", re.I)
_PLURAL = re.compile(r"\b\w{2,}ez\b", re.I)
_IRREGULAR = re.compile(r"\b(?:faites|dites|êtes|allez|avez)\b", re.I)


def repair_french(text: str) -> str:
    """Resolve unambiguous inline corrections. Preserve quoted and contrastive speech."""
    if not text or "," not in text:
        return text
    # Keep multi-sentence quotations intact. A negation in an unrelated
    # sentence must not block a correction in a previous sentence.
    if re.search(r'[«»“”"„]|(?:^|\s)[‘\x27]', text):
        return text
    return "".join(_repair_sentence(part) for part in re.split(r"(?<=[.!?])(?=\s)|(?<=\n)", text))


def _repair_sentence(text: str) -> str:
    if "," not in text or _UNCERTAIN.search(text):
        return text

    def replace(m):
        before = m.string[:m.start()]
        after = m.string[m.end():]
        if m.re is _NUMBER_PAIR or m.re is _UNIT_PAIR:
            if _COMPOUND.search(before) or re.match(rf"\s+(?:{NUMBER}|{MONTH}|ans?\b|et\s+un\b)\b", after, re.I):
                return m[0]
        if m.re is _SHORT_DATE_PAIR and re.match(rf"\s+{MONTH}\b", after, re.I):
            return m[0]
        if m.re is _DAY_PAIR and re.match(r"\s+\d", after):
            return m[0]
        if after and re.match(r"\s*,?\s*(?:non|pardon|enfin non)\b", after, re.I):
            return m[0]
        value = m["new"]
        return value[0].upper() + value[1:] if not before.strip() else value

    original = text
    text = re.sub(rf"\b(le) +{_DOM}{_MARK}le +({_DOM})\b(?![-/.,]\d)", r"\1 \2", text, flags=re.I)
    text = _RECIPIENT.sub(r"\g<prep> \g<new>", text)
    for pattern in (_DATE_PAIR, _SHORT_DATE_PAIR, _TIME_PAIR, _DAY_PAIR, _UNIT_PAIR, _NUMBER_PAIR):
        text = pattern.sub(replace, text)
    if text != original:
        text = re.sub(rf"({DAY}), (?=à \d)", r"\1 ", text, flags=re.I)
    return text


def faithful_local_result(source: str, output: str) -> bool:
    """Reject changed facts and switches of address, including bare imperatives."""
    def tokens(pattern, s):
        return [re.sub(r"\s+", "", m[0].casefold()) for m in pattern.finditer(s)]

    if _UNCERTAIN.search(source) and re.search(r"\b(non|pardon)\b", source, re.I):
        return source.casefold() == output.casefold()
    if tokens(_FACTS, source) != tokens(_FACTS, output):
        return False
    if tokens(_ADDRESS, source) != tokens(_ADDRESS, output):
        return False
    # In French a switch to the plural imperative usually adds an -ez ending.
    return all(tokens(p, source) == tokens(p, output) for p in (_PLURAL, _IRREGULAR))
