"""The language a text is written in, among those a CV can be in: the one rule for the posting's
language (the CV "in the posting's language", the note under a CV in another one) and the
profile's (whether a CV is a translation, for the fact check). No library: 13 known languages."""

import unicodedata

from .cv_render import CvLanguage

# Common words of the languages written in Latin letters, about ten each: the most frequent wins.
# Words common in one language's postings and in none of the others' (a test checks they stay
# apart): a word two languages share, like "de" or "di", would vote for the wrong one.
COMMON_WORDS: dict[CvLanguage, frozenset[str]] = {
    "it": frozenset(["della", "che", "sono", "nel", "delle", "degli", "gli", "anche", "esperienza", "nostro", "lavoro", "alla"]),
    "en": frozenset(["the", "and", "with", "you", "our", "for", "will", "are", "experience", "team", "your"]),
    "de": frozenset(["und", "der", "die", "mit", "für", "wir", "sie", "ist", "das", "erfahrung", "ihre", "eine"]),
    "es": frozenset(["el", "los", "las", "y", "experiencia", "equipo", "nuestro", "buscamos", "también", "conocimientos"]),
    "fr": frozenset(["le", "les", "des", "avec", "pour", "vous", "nous", "est", "dans", "expérience"]),
    "pt": frozenset(["os", "dos", "com", "uma", "você", "não", "experiência", "equipe", "também", "conhecimento"]),
    "nl": frozenset(["het", "een", "van", "voor", "wij", "ervaring", "zijn", "je", "jouw", "onze"]),
    "tr": frozenset(["ve", "bir", "için", "ile", "bu", "olarak", "deneyim", "olan", "iş"]),
    "id": frozenset(["yang", "untuk", "dengan", "kami", "anda", "pengalaman", "dalam", "akan", "kerja", "tim"]),
}  # fmt: skip

# A text in one of these languages has its common words every few words; another language's
# text has a stray one or two ("team", "and").
SURE_HITS = 3
SURE_SHARE = 0.03

# The letters of each script (Unicode's Script property, as code point ranges; only letters
# count, so a range may hold a few marks or numbers).
_HANGUL = ((0x1100, 0x11FF), (0x3130, 0x318F), (0xA960, 0xA97F), (0xAC00, 0xD7FF), (0xFFA0, 0xFFDC))  # fmt: skip
_KANA = (
    (0x3040, 0x309F),  # hiragana
    (0x30A0, 0x30FB),  # katakana; the long vowel mark (U+30FC) is in no script
    (0x30FD, 0x30FF),
    (0x31F0, 0x31FF),
    (0xFF66, 0xFF6F),  # half-width katakana
    (0xFF71, 0xFF9D),
    (0x1B000, 0x1B000),
    (0x1B164, 0x1B167),
)
_HAN = ((0x3005, 0x3005), (0x303B, 0x303B), (0x3400, 0x4DBF), (0x4E00, 0x9FFF), (0xF900, 0xFAFF), (0x20000, 0x323AF))  # fmt: skip
_CYRILLIC = ((0x0400, 0x052F), (0x1C80, 0x1C8F), (0x1D2B, 0x1D2B), (0x1D78, 0x1D78), (0xA640, 0xA69F), (0x1E030, 0x1E08F))  # fmt: skip


def _is_letter(c: str) -> bool:
    return unicodedata.category(c).startswith("L")


def _share(letters: list[str], ranges: tuple[tuple[int, int], ...]) -> float:
    n = sum(any(lo <= ord(c) <= hi for lo, hi in ranges) for c in letters)
    return n / (len(letters) or 1)


def _words(text: str) -> list[str]:
    """The runs of letters, lower case."""
    words, word = [], []
    for c in text.lower():
        if _is_letter(c):
            word.append(c)
        elif word:
            words.append("".join(word))
            word = []
    if word:
        words.append("".join(word))
    return words


def detect(text: str | None) -> tuple[CvLanguage | None, bool]:
    """The language `text` is written in and whether that's sure; (None, False) when nothing
    tells. Scripts first, as a share of its letters (postings mix in English tool names):
    Hangul is Korean, kana Japanese, Han without kana Chinese, Cyrillic Russian. Otherwise its
    most frequent common words (the first in COMMON_WORDS' order on a tie), sure when they are a
    fair share of the text: a posting in a language that isn't one of these still holds a
    stray "team" or "and"."""
    text = text or ""
    letters = [c for c in text if _is_letter(c)]
    if _share(letters, _HANGUL) >= 0.3:
        return "ko", True
    kana, han = _share(letters, _KANA), _share(letters, _HAN)
    if kana >= 0.1 and kana + han >= 0.3:
        return "ja", True
    if han >= 0.3:
        return "zh", True
    if _share(letters, _CYRILLIC) >= 0.3:
        return "ru", True
    words = _words(text)
    counts = {
        lang: sum(w in common for w in words) for lang, common in COMMON_WORDS.items()
    }
    best = max(counts, key=lambda lang: counts[lang])  # the first of the most frequent
    hits = counts[best]
    if not hits:
        return None, False
    return best, hits >= SURE_HITS and hits / len(words) >= SURE_SHARE


_SCRIPTS: dict[CvLanguage, tuple[tuple[int, int], ...]] = {
    "ko": _HANGUL,
    "ja": _KANA,
    "zh": _HAN,
    "ru": _CYRILLIC,
}


def shows(text: str | None, language: CvLanguage) -> bool:
    """Whether `language` shows in `text` beyond a stray word: a tenth of its letters in the
    language's script, or SURE_HITS of its common words. A text read as another language
    may still be in this one ("team" in an Italian CV, an English one in few words)."""
    text = text or ""
    if language in _SCRIPTS:
        letters = [c for c in text if _is_letter(c)]
        return _share(letters, _SCRIPTS[language]) >= 0.1
    common = COMMON_WORDS[language]
    return sum(w in common for w in _words(text)) >= SURE_HITS


def posting_language(text: str | None) -> dict:
    """The posting's language as the UI shows it: `language` None when nothing tells."""
    language, sure = detect(text)
    return {"language": language, "sure": sure}


def cv_language(text: str | None) -> CvLanguage:
    """The language of a CV "in the posting's language": the posting's, English when unclear."""
    return detect(text)[0] or "en"
