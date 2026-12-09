"""The posting's and the profile's language (career_agent.lang)."""

import itertools

import pytest
from fastapi.testclient import TestClient

from career_agent import db, lang
from career_agent.app import app
from career_agent.cv_render import CvLanguage
from career_agent.facts import Known
from career_agent.profile import Profile

POLISH = (
    "Szukamy programisty do zespołu backendowego. Oferujemy pracę zdalną, prywatną opiekę "
    "medyczną oraz budżet szkoleniowy. Wymagamy znajomości Pythona, baz danych oraz dobrej "
    "organizacji pracy własnej w naszym team."
)

# One invented posting line in each language a CV can be written in.
EVERY: dict[CvLanguage, str] = {
    "it": "Cerchiamo una persona con esperienza per il team della piattaforma",
    "en": "You will join the team and work with our engineers",
    "de": "Wir suchen eine Person mit Erfahrung und Freude an der Arbeit für das Team",
    "ko": "백엔드 개발자를 모집합니다. Python 및 FastAPI 경험이 있는 분을 찾습니다.",
    "zh": "我们正在招聘后端工程师，需要 Python 经验",
    "es": "Buscamos una persona con experiencia para el equipo de producto",
    "fr": "Nous cherchons une personne avec de l'expérience pour les équipes",
    "ja": "バックエンドエンジニアを募集しています。Python の経験がある方",
    "pt": "Procuramos uma pessoa com experiência para a equipe dos produtos",
    "ru": "Мы ищем backend-разработчика с опытом работы на Python",
    "id": "Kami mencari kandidat dengan pengalaman untuk tim yang dinamis dan",
    "nl": "Wij zoeken een collega met ervaring voor het team van de afdeling",
    "tr": "Ekibimiz için deneyimli bir yazılım geliştirici arıyoruz ve bu iş",
}


@pytest.mark.parametrize("language", EVERY)
def test_every_language_a_cv_can_be_written_in(language):
    assert lang.detect(EVERY[language])[0] == language


@pytest.mark.parametrize(
    ("text", "language"),
    [
        ("Wir suchen eine Person mit Erfahrung und Freude an der Arbeit für das Team", "de"),
        ("Siamo alla ricerca di un ingegnere di software in grado di gestire progetti di sviluppo", "it"),
        ("Buscamos desarrollador de software de backend en Madrid", "es"),
        ("Wij zoeken developers en testers en designers voor ons team", "nl"),
        # An English posting with a Korean company name stays English.
        ("You will join 네이버 and work with our engineers on the team", "en"),
        # Japanese: kana among the Han; Chinese: Han alone.
        ("東京本社でバックエンド開発を担当していただきます", "ja"),
        ("负责后端服务的设计与开发", "zh"),
    ],
)  # fmt: skip
def test_the_most_frequent_common_words_or_the_script_win(text, language):
    assert lang.detect(text)[0] == language


def test_sure_only_when_the_text_is_plainly_in_it():
    assert lang.detect("You will join the team and work with our engineers") == (
        "en",
        True,
    )
    it = "Cerchiamo una persona con esperienza che entri nel team della piattaforma"
    assert lang.detect(it) == ("it", True)
    # Too little to go by: a title, a line.
    assert lang.detect("Buscamos desarrollador de software de backend en Madrid") == (
        "es",
        False,
    )
    assert lang.detect("Мы ищем backend-разработчика с опытом работы на Python") == (
        "ru",
        True,
    )
    # A language no CV is written in, with the stray English word a posting has.
    assert lang.detect(POLISH) == ("en", False)
    assert lang.detect(None) == (None, False)
    assert lang.detect("") == (None, False)
    assert lang.detect("Python, FastAPI, PostgreSQL, Docker") == (None, False)


def test_a_cv_in_the_postings_language_is_in_english_when_unclear():
    assert lang.cv_language(EVERY["fr"]) == "fr"
    assert (
        lang.cv_language(POLISH) == "en"
    )  # unsure, but its only common word is English
    assert lang.cv_language("Python, FastAPI") == "en"
    assert lang.cv_language(None) == "en"
    assert lang.posting_language(EVERY["de"]) == {"language": "de", "sure": True}
    assert lang.posting_language(None) == {"language": None, "sure": False}


def test_each_languages_common_words_stay_its_own():
    for (a, wa), (b, wb) in itertools.combinations(lang.COMMON_WORDS.items(), 2):
        assert not wa & wb, (a, b, wa & wb)


def test_a_tie_goes_to_the_first_language_listed():
    assert lang.detect("the und") == ("en", False)  # en is listed before de


@pytest.mark.parametrize(
    ("summary", "language"),
    [
        ("Ingénieure logicielle avec cinq ans d'expérience dans les équipes produit, pour des clients bancaires.", "fr"),
        ("Ingeniera de software con experiencia en el equipo de pagos y en los sistemas de facturación.", "es"),
        ("Engenheira de software com experiência em equipe de pagamentos e uma paixão por dados.", "pt"),
        ("Software engineer met ervaring in het team van een bank en een passie voor data.", "nl"),
    ],
)  # fmt: skip
def test_the_profiles_language_is_the_same_rule(summary, language):
    """The fact check's "is the CV a translation" reads the profile's language this way: a
    French or Spanish profile is no longer taken for Italian, nor a Portuguese one for none."""
    p = Profile.model_validate({"name": "Ana Lopes", "summary": summary})
    assert Known(p).language == language


client = TestClient(app)


def test_the_cv_state_says_the_postings_language():
    url = "https://www.linkedin.com/jobs/view/4400000999"
    db.save_job(
        {
            "url": url,
            "site": "linkedin",
            "title": "Dev",
            "work_mode": "remote",
            "description": EVERY["nl"],
        }
    )
    state = client.get("/api/jobs/cv", params={"url": url}).json()
    assert state["postingLanguage"] == {"language": "nl", "sure": True}
    unknown = client.get("/api/jobs/cv", params={"url": url + "1"}).json()
    assert unknown["postingLanguage"] == {"language": None, "sure": False}


def test_a_trace_of_a_language_is_one_common_word_or_one_letter_of_its_script():
    assert lang.traces("Università degli Studi", "it")
    assert not lang.traces("You will join the team", "it")
    assert lang.traces("Kubernetes und Go", "de")
    assert lang.traces("Python の経験", "ja") and lang.traces("Опыт", "ru")
    assert not lang.traces(EVERY["en"], "ja")
    assert not lang.traces(None, "en")


def test_a_profile_is_a_translation_only_when_surely_in_another_language():
    italian = Profile.model_validate(
        {
            "name": "Ada Neri",
            # Read as English ("team" five times), yet plainly Italian too.
            "summary": "Sviluppatrice backend con esperienza nel team della banca, in un team piccolo.",
            "experiences": [
                {
                    "id": "x1",
                    "bullets": [
                        "Guida del team delle API.",
                        "Mentoring del team.",
                        "Team building.",
                    ],
                }
            ],
        }
    )
    known = Known(italian)
    assert known.language == "en"
    assert not known.translated_to("it")  # a CV in Italian: the strict check
    assert not known.translated_to("en")
    # Addresses don't vote: an English profile with ".com" links stays English.
    english = Profile.model_validate(
        {
            "name": "Sam Hale",
            "email": "sam@example.com",
            "links": [{"id": "k1", "url": "https://github.com/samhale"}],
            "summary": "Engineer for the payments team and the data platform.",
        }
    )
    assert Known(english).language == "en"
    assert Known(english).translated_to("de")


def test_a_terse_profile_with_a_foreign_place_name_is_not_a_translation():
    terse = Profile.model_validate(
        {
            "name": "Sam Hale",
            "summary": "Data engineer. Spark, Kafka, Airflow.",
            "experiences": [
                {
                    "id": "x1",
                    "bullets": ["Built Spark ETL pipelines in Los Angeles office."],
                }
            ],
        }
    )
    known = Known(terse)
    assert known.language == "es"  # "los": a stray word, not plainly Spanish
    assert not known.translated_to("en")
