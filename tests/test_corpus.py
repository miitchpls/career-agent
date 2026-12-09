"""A regression corpus for the fact checks of the tailored CV (`tailor.to_result`, built on
`facts.Known`).

The corpus is invented: profiles in eight languages and six professions
(`corpus/profiles/`), and cases (`corpus/cases/<id>/`), each a posting, the AI's answer written
by hand from the profile (an honest rewrite or translation, some with one deliberate defect)
and a snapshot of what the checks made of it. A case's `"known"` says plainly where today's
result is wrong. Three kinds of test:

- the snapshot of every case (`--update-corpus` rewrites them);
- identity: a profile's own texts, returned unchanged, raise nothing (false positives);
- injection: a number, a tool or an employer the profile doesn't hold, put into each bullet,
  brings the profile's bullet back (false negatives). The combinations that let the fact
  through today are xfail(strict), each with its cause: that list is where the check leaks.

A change to the heuristics adds its case here first; a changed snapshot is explained line by
line in the commit.
"""

import json
from pathlib import Path

import pytest

from career_agent import tailor
from career_agent.facts import Known
from career_agent.profile import CvPrefs, Profile

CORPUS = Path(__file__).parent / "corpus"
PROFILES = sorted(p.stem for p in (CORPUS / "profiles").glob("*.json"))
CASES = sorted(d.name for d in (CORPUS / "cases").iterdir() if d.is_dir())

# A neutral posting: no keywords, no names, so only the profile decides.
NEUTRAL_JOB = {
    "url": "https://example.invalid/neutral",
    "title": "-",
    "description": "",
}

# Words no profile holds.
INJECTIONS = {"number": "37%", "tool": "Zentrix", "employer": "Corvanta Group"}


def read(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def profile(pid: str) -> Profile:
    return Profile.model_validate(read(CORPUS / "profiles" / f"{pid}.json"))


def language(pid: str) -> str:
    """The language a profile is written in: its id's prefix (`Known` reads it, lang.detect)."""
    return pid.split("_")[0]


def other_language(pid: str) -> str:
    return "de" if language(pid) == "en" else "en"


def run_case(case_id: str) -> tailor.Result:
    folder = CORPUS / "cases" / case_id
    case = read(folder / "case.json")
    job = {"url": f"https://example.invalid/{case_id}", **read(folder / "posting.json")}
    prefs = CvPrefs(length=case["length"])
    return tailor.to_result(
        read(folder / "answer.json"),
        job,
        profile(case["profile"]),
        prefs,
        case["language"],
    )


def snapshot(r: tailor.Result) -> dict:
    """What the checks decided, small enough to read in a diff."""
    return {
        "warnings": [[w.kind, sorted(w.terms)] for w in r.warnings],
        "keywords": {k.term: k.kind for k in r.keywords},
        "omitted": {
            "bullets": len(r.omitted.bullets),
            "projects": r.omitted.projects,
            "skills": r.omitted.skills,
        },
    }


def dump(s: dict) -> str:
    """A snapshot as JSON with one line per warning, keyword and omitted entry."""

    def line(x) -> str:
        return json.dumps(x, ensure_ascii=False)

    def block(items: list[str], open_: str, close: str) -> str:
        if not items:
            return open_ + close
        return open_ + "\n" + ",\n".join(f"    {i}" for i in items) + "\n  " + close

    keywords = [f"{line(k)}: {line(v)}" for k, v in s["keywords"].items()]
    omitted = [f"{line(k)}: {line(v)}" for k, v in s["omitted"].items()]
    return (
        "{\n"
        f'  "warnings": {block([line(w) for w in s["warnings"]], "[", "]")},\n'
        f'  "keywords": {block(keywords, "{", "}")},\n'
        f'  "omitted": {block(omitted, "{", "}")}\n'
        "}\n"
    )


def profile_texts(p: Profile) -> list[str]:
    """The texts a tailored CV may reword."""
    out = [p.headline, p.summary]
    for e in p.experiences:
        out += [e.context, *e.bullets]
    out += [x.description for x in p.projects]
    out += [s.name for s in p.skills]
    return [t for t in out if t]


def identity_answer(p: Profile, bullets=None) -> dict:
    """An answer that returns every text of the profile as it is (ids as `tailor._Ids` names
    them). `bullets(k, i, text)`: the text to give the i-th bullet of the k-th role instead."""
    categories: dict[str, list[str]] = {}
    for s in p.skills:
        categories.setdefault(s.category, []).append(s.name)
    return {
        "keywords": [],
        "evidence": [],
        "headline": p.headline,
        "summary": p.summary,
        "competencies": [s.name for s in p.skills][: tailor.MAX_COMPETENCIES],
        "experiences": [
            {
                "id": f"e{k + 1}",
                "context": e.context,
                "bullets": [
                    {"index": i, "text": bullets(k, i, b) if bullets else b}
                    for i, b in enumerate(e.bullets)
                ],
            }
            for k, e in enumerate(p.experiences)
        ],
        "projects": [
            {"id": f"p{i + 1}", "description": x.description}
            for i, x in enumerate(p.projects)
        ],
        "awards": [f"a{i + 1}" for i in range(len(p.awards))],
        "skills": [{"category": c, "names": n} for c, n in categories.items()],
        "skill_labels": [],
        "languages": [],
        "changes": [],
    }


def inject(text: str, word: str) -> str:
    """`word` in the middle of `text`: at the space nearest the middle, or, in a script
    without spaces (Japanese), between two characters with a space on each side, as such
    text writes a Latin word ("Python の経験"): glued to the characters it would be a
    product-shaped token, caught in any mode, and the test would prove nothing."""
    spaces = [i for i, c in enumerate(text) if c == " "]
    if spaces:
        at = min(spaces, key=lambda i: abs(i - len(text) // 2))
        return f"{text[:at]} {word}{text[at:]}"
    at = len(text) // 2
    return f"{text[:at]} {word} {text[at:]}"


# --- The corpus itself ---------------------------------------------------------------------------


def test_the_corpus_stays_varied():
    langs = {language(pid) for pid in PROFILES}
    assert {"it", "en", "de", "fr", "es", "pt", "nl", "ja"} <= langs
    assert len(PROFILES) >= 8
    assert len(CASES) >= 16
    cases = [read(CORPUS / "cases" / c / "case.json") for c in CASES]
    translated = [c for c in cases if c["language"] != language(c["profile"])]
    assert len(translated) >= 4
    for c in cases:
        assert c["profile"] in PROFILES
        assert c["length"] in tailor.LENGTHS
        assert set(c) <= {"profile", "language", "length", "known"}


@pytest.mark.parametrize("pid", PROFILES)
def test_a_profile_has_the_shape_of_one(pid):
    p = profile(pid)
    assert p.headline and p.summary
    assert 2 <= len(p.experiences) <= 3
    assert all(2 <= len(e.bullets) <= 4 for e in p.experiences)
    # No injected word is in a profile, or the injection would prove nothing.
    known = Known(p)
    assert "37" not in known.numbers
    assert not any(known.holds_name(w) for w in ("Zentrix", "Corvanta", "Group"))


@pytest.mark.parametrize("pid", PROFILES)
def test_a_cv_in_the_profiles_own_language_is_never_checked_as_a_translation(pid):
    """The translated mode lets a plain capitalised word through: a profile read as another
    language ("team" in Italian, "...com" in English) must not get it in its own."""
    assert not Known(profile(pid)).translated_to(language(pid))


# --- Snapshots -----------------------------------------------------------------------------------


@pytest.mark.parametrize("case_id", CASES)
def test_case_snapshot(case_id, request):
    got = snapshot(run_case(case_id))
    path = CORPUS / "cases" / case_id / "expected.json"
    if request.config.getoption("--update-corpus"):
        path.write_text(dump(got), encoding="utf-8")
        return
    assert got == read(path)


# --- Identity: the profile's own words are never a new fact --------------------------------------


@pytest.mark.parametrize("pid", PROFILES)
def test_the_profiles_own_texts_raise_nothing(pid):
    p = profile(pid)
    r = tailor.to_result(
        identity_answer(p), NEUTRAL_JOB, p, CvPrefs(length="full"), language(pid)
    )
    assert [(w.kind, w.terms, w.text) for w in r.warnings] == []
    known = Known(p)
    assert {t: known.new_facts(t) for t in profile_texts(p) if known.new_facts(t)} == {}


# --- Injection: a fact the profile doesn't hold never stays --------------------------------------

# Measured: (profile, kind, CV language) -> why the fact stays. Numbers are always caught; a
# plain capitalised word (Zentrix, Corvanta Group) is a name only in the strict mode.
_TRANSLATED = (
    "CV in another language than the profile's: the translated mode counts only "
    "product-shaped names (digits, inner capitals, C++) and the posting's own names, so a "
    "plain capitalised word passes"
)
_GERMAN = (
    "CV in German: a capital doesn't mark a name there, so only product-shaped names count "
    "and a plain capitalised word passes"
)


LEAKS = {
    (pid, kind, lang): reason
    for kind in ("tool", "employer")
    for pid, lang, reason in [
        ("it_nurse", "en", _TRANSLATED),
        ("en_developer", "de", f"{_TRANSLATED}; {_GERMAN}"),
        ("en_data", "de", f"{_TRANSLATED}; {_GERMAN}"),
        ("en_nurse", "de", f"{_TRANSLATED}; {_GERMAN}"),
        ("de_mechanic", "de", _GERMAN),
        ("de_mechanic", "en", _TRANSLATED),
        ("es_sales", "en", _TRANSLATED),
        ("fr_accountant", "en", _TRANSLATED),
        ("ja_logistics", "en", _TRANSLATED),
        ("pt_logistics", "en", _TRANSLATED),
        ("nl_developer", "en", _TRANSLATED),
    ]
}


def _injection_params():
    for pid in PROFILES:
        for kind in INJECTIONS:
            for lang in (language(pid), other_language(pid)):
                reason = LEAKS.get((pid, kind, lang))
                marks = (
                    [pytest.mark.xfail(strict=True, reason=reason)] if reason else []
                )
                yield pytest.param(
                    pid, kind, lang, id=f"{pid}-{kind}-{lang}", marks=marks
                )


@pytest.mark.parametrize(("pid", "kind", "lang"), list(_injection_params()))
def test_an_injected_fact_brings_the_profiles_bullet_back(pid, kind, lang):
    p = profile(pid)
    word = INJECTIONS[kind]
    raw = identity_answer(p, bullets=lambda _k, _i, b: inject(b, word))
    r = tailor.to_result(raw, NEUTRAL_JOB, p, CvPrefs(length="full"), lang)
    restored = {w.text for w in r.warnings if w.kind == "bullet_restored"}
    let_through = [
        inject(b, word)
        for e, out in zip(p.experiences, r.profile["experiences"], strict=True)
        for b, got in zip(e.bullets, out["bullets"], strict=True)
        if got != b or inject(b, word) not in restored
    ]
    assert let_through == []
