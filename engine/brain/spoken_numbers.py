"""Reads the numbers of a French or English sentence, so "deux mille vingt-six" and "2026" compare equal."""
import re
from decimal import Decimal, InvalidOperation
from typing import List, Optional, Tuple

# "un", "une", "one", "premier", "first": a number or a plain article, only the comparison can tell.
MAYBE_ONE = "?1"

_ONE = {"un", "une", "one"}
_FIRST = {"premier", "premiere", "first"}
_UNITS = {
    "deux": 2, "trois": 3, "quatre": 4, "cinq": 5, "six": 6, "sept": 7, "huit": 8, "neuf": 9, "dix": 10,
    "onze": 11, "douze": 12, "treize": 13, "quatorze": 14, "quinze": 15, "seize": 16,
    "two": 2, "three": 3, "four": 4, "five": 5, "seven": 7, "eight": 8, "nine": 9, "ten": 10,
    "eleven": 11, "twelve": 12, "thirteen": 13, "fourteen": 14, "fifteen": 15, "sixteen": 16,
    "seventeen": 17, "eighteen": 18, "nineteen": 19,
    "deuxieme": 2, "troisieme": 3, "quatrieme": 4, "cinquieme": 5, "sixieme": 6, "septieme": 7, "huitieme": 8,
    "neuvieme": 9, "dixieme": 10, "onzieme": 11, "douzieme": 12, "treizieme": 13, "quatorzieme": 14,
    "quinzieme": 15, "seizieme": 16, "vingtieme": 20, "trentieme": 30,
    "third": 3, "fourth": 4, "fifth": 5, "sixth": 6, "seventh": 7, "eighth": 8, "ninth": 9, "tenth": 10,
}
_TENS = {
    "vingt": 20, "trente": 30, "quarante": 40, "cinquante": 50, "soixante": 60, "septante": 70, "huitante": 80,
    "octante": 80, "nonante": 90, "twenty": 20, "thirty": 30, "forty": 40, "fifty": 50, "sixty": 60,
    "seventy": 70, "eighty": 80, "ninety": 90,
}
# "cents" multiplies a French word only: "five cents" is money.
_BEFORE_CENT = {"deux", "trois", "quatre", "cinq", "six", "sept", "huit", "neuf", "onze", "douze", "treize",
                "quatorze", "quinze", "seize"}
_CENT = {"cent", "cents"}
_LARGE = {
    "mille": 10**3, "thousand": 10**3, "million": 10**6, "millions": 10**6,
    "milliard": 10**9, "milliards": 10**9, "billion": 10**9,
}

_TOKEN_RE = re.compile(
    r"(?P<phone>(?<!\d)0\d(?:[ .\u00a0\u202f-]?\d\d){4}(?!\d))"
    r"|(?P<grouped>(?<![\d.,])(?!0)\d{1,3}(?:(?:[ \u00a0\u202f]\d{3})+|(?:,\d{3})+|(?:\.\d{3})+)(?:[.,]\d{1,2})?(?![\d]|[.,]\d))"
    r"|(?P<digits>\d+(?:[.,]\d+)*)"
    r"|(?P<percent>%)"
    r"|(?P<minus>(?<!\S)[-−](?=\d))"
    r"|(?P<word>[^\W\d_]+)"
)
_JOINT_RE = re.compile(r"[ \t\u00a0\u202f‑-]+")


class _Reader:
    def __init__(self, text: str):
        self.tokens: List[Tuple[str, str]] = []
        self.joined: List[bool] = []
        end = 0
        for m in _TOKEN_RE.finditer(text):
            self.tokens.append((m.lastgroup or "", m.group(0)))
            self.joined.append(bool(_JOINT_RE.fullmatch(text[end:m.start()])))
            end = m.end()

    def word(self, i: int, *, first: bool = False) -> str:
        """The word at `i`, if only a space or a hyphen separates it from the one before."""
        if i >= len(self.tokens) or self.tokens[i][0] != "word" or not (first or self.joined[i]):
            return ""
        return self.tokens[i][1]

    def below_100(self, i: int, *, first: bool = False, allow_one: bool = False) -> Tuple[Optional[int], int]:
        w = self.word(i, first=first)
        after = self.word(i + 1)
        if w == "quatre" and after in ("vingt", "vingts"):
            value, i = 80, i + 2
        elif w == "dix":
            if after in ("sept", "huit", "neuf"):
                return 10 + _UNITS[after], i + 2
            return 10, i + 1
        elif w in _TENS:
            value, i = _TENS[w], i + 1
        elif w in _UNITS:
            return _UNITS[w], i + 1
        elif allow_one and w in _ONE:
            return 1, i + 1
        else:
            return None, i
        after, then = self.word(i), self.word(i + 1)
        if after == "et":
            if then in _ONE:
                return value + 1, i + 2
            if then == "onze" and value == 60:
                return 71, i + 2
            return value, i
        if after in _ONE and (value == 80 or after == "one"):
            return value + 1, i + 1
        if value in (60, 80) and after == "dix" and then in ("sept", "huit", "neuf"):
            return value + 10 + _UNITS[then], i + 2
        unit = _UNITS.get(after, 0)
        if 2 <= unit <= 9 or (value in (60, 80) and 10 <= unit <= 16):
            return value + unit, i + 1
        return value, i

    def below_1000(self, i: int, *, first: bool = False, allow_one: bool = False) -> Tuple[Optional[int], int]:
        w = self.word(i, first=first)
        if w in _CENT or w == "hundred":
            value, i = 100, i + 1
        else:
            starts_hundred = self.word(i + 1) == "hundred"
            value, end = self.below_100(i, first=first, allow_one=allow_one or starts_hundred)
            if value is None:
                return None, i
            after = self.word(end)
            if after == "hundred" or (after in _CENT and end == i + 1 and w in _BEFORE_CENT):
                value, i = value * 100, end + 1
            else:
                return value, end
        start = i + 1 if self.word(i) == "and" else i
        rest, end = self.below_100(start, allow_one=True)
        if rest is None or self.word(end) in _CENT | {"hundred"}:
            return value, i
        return value + rest, end

    def number(self, i: int) -> Tuple[Optional[int], int]:
        total, limit, begin = 0, 10**12, i
        while True:
            first = i == begin
            large = _LARGE.get(self.word(i, first=first), 0)
            if large == 1000 and first:
                total, limit, i = 1000, 1000, i + 1
                continue
            part, end = self.below_1000(i, first=first, allow_one=not first or self.word(i + 1) in _LARGE)
            large = _LARGE.get(self.word(end), 0) if part is not None else 0
            if large and large < limit:
                total, limit, i = total + part * large, large, end + 1
                continue
            if part is None or (large and not first):
                return (None if first else total), i
            return total + part, end

    def number_follows(self, i: int) -> bool:
        if i >= len(self.tokens) or not self.joined[i]:
            return False
        return self.tokens[i][0] in ("grouped", "digits") or self.number(i)[0] is not None

    def decimals(self, i: int) -> Tuple[str, int]:
        """The digits after "virgule" or "point"."""
        digits = ""
        while self.word(i) == "zero":
            digits, i = digits + "0", i + 1
        if i < len(self.tokens) and self.joined[i] and self.tokens[i][1].isdigit():
            return digits + self.tokens[i][1], i + 1
        value, end = self.below_1000(i, allow_one=True)
        return (digits, i) if value is None else (digits + str(value), end)


def _plain_digits(raw: str) -> str:
    whole, dot, rest = raw.replace(",", ".").partition(".")
    if len(whole) <= 2:  # "08 h" is 8 o'clock; in "0042" the zeros belong to a code
        whole = whole.lstrip("0") or "0"
    return whole + dot + rest


def _times(value: str, factor: int) -> str:
    try:
        product = Decimal(value) * factor
    except InvalidOperation:
        return value
    return str(int(product)) if product == product.to_integral_value() else format(product.normalize(), "f")


def read_numbers(text: str) -> Tuple[List[str], List[str]]:
    """(numbers in order, other words). `text` is lower case, without accents."""
    reader = _Reader(re.sub(r"(?<=\d)\s?[:h]\s?00\b", "h", text))
    numbers: List[str] = []
    words: List[str] = []
    i, last_end, hour_end, negative_at = 0, -1, -1, -1
    while i < len(reader.tokens):
        kind, raw = reader.tokens[i]
        follows_number = last_end == i and bool(numbers)
        value: Optional[str] = None
        end = i + 1
        if kind == "phone":
            digits = re.sub(r"\D", "", raw)
            for pair in re.findall("..", digits):
                numbers += [c for c in pair] if pair[0] == "0" else [pair]
        elif kind == "percent":
            numbers.append("%")
        elif kind == "minus" or (raw in ("moins", "minus") and reader.number_follows(i + 1)):
            negative_at = end
        elif kind in ("grouped", "digits"):
            if kind == "grouped":
                parts = re.split(r"[ \u00a0\u202f.,]", raw)
                tail = parts.pop() if len(parts[-1]) < 3 else ""
                value = _plain_digits("".join(parts)) + ("." + tail if tail else "")
            else:
                value = _plain_digits(raw)
        elif raw in ("pour", "per") and follows_number and reader.word(i + 1) in ("cent", "cents"):
            numbers.append("%")
            end = i + 2
        elif raw in ("pourcent", "pourcents", "percent"):
            numbers.append("%")
        elif raw == "zero":
            value = "0"
        elif raw == "et" and hour_end == i and reader.word(i + 1) in ("demie", "quart"):
            numbers.append("30" if reader.word(i + 1) == "demie" else "15")
            end = i + 2
        elif raw in ("demi", "demie", "half"):
            numbers.append("half")
        elif raw in _ONE and reader.word(i + 1) in ("virgule", "point") and reader.decimals(i + 2)[0]:
            value = "1"
        else:
            spoken, spoken_end = reader.number(i)
            if spoken is not None:
                value, end = str(spoken), spoken_end
            elif raw in _ONE or raw in _FIRST:
                numbers.append(MAYBE_ONE)
            elif raw in ("heure", "heures", "h") and follows_number:
                hour_end = i = end
                continue
            else:
                words.append(raw)
                i = end
                continue
        if value is not None:
            while reader.word(end) in ("virgule", "point"):
                decimals, decimals_end = reader.decimals(end + 1)
                if not decimals:
                    break
                value, end = f"{value}.{decimals}", decimals_end
            factor = _LARGE.get(reader.word(end), 0)
            if factor:
                value, end = _times(value, factor), end + 1
            numbers.append(f"-{value}" if negative_at == i else value)
        last_end = i = end
    return numbers, words


def same_numbers(left: List[str], right: List[str]) -> bool:
    """Same numbers in the same order. An article may stand for 1, or for nothing."""
    if "1" not in left and "1" not in right:
        return [n for n in left if n != MAYBE_ONE] == [n for n in right if n != MAYBE_ONE]
    reachable = {0}
    for j in range(len(right) + 1):
        for i in range(len(left)):
            if i in reachable and left[i] == MAYBE_ONE:
                reachable.add(i + 1)
        if j == len(right):
            break
        n = right[j]
        step = {i + 1 for i in reachable if i < len(left) and (left[i] == n or {left[i], n} == {MAYBE_ONE, "1"})}
        reachable = step | (reachable if n == MAYBE_ONE else set())
    return len(left) in reachable
