"""A conversation about a posting, with the user's AI CLI."""

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field

from .. import ai, applications, chat, db
from ..i18n import t
from ..workers import chatter

router = APIRouter()


class Ask(BaseModel):
    """A question about a saved posting (`url`) or an application (`application`)."""

    url: str | None = Field(None, max_length=2000)
    application: int | None = None
    text: str = Field(min_length=1, max_length=chat.MAX_QUESTION)


def _subject(url: str | None, application: int | None) -> chat.Subject:
    if bool(url) == (application is not None):
        raise HTTPException(400, t("chat_subject"))
    try:
        return chat.resolve(url or None, application, chatter.running)
    except LookupError as e:
        raise HTTPException(404, str(e)) from e


def _state(s: chat.Subject) -> dict:
    return chat.state(s.key, chatter.running(s.key))


@router.get("/api/chat")
def chat_get(
    url: str | None = Query(None, max_length=2000), application: int | None = None
):
    """The conversation about a posting, oldest first; `running` while an answer comes."""
    return _state(_subject(url, application))


@router.post("/api/chat", status_code=202)
def chat_ask(body: Ask):
    """Ask a question: it's recorded and its answer starts; follow it with GET."""
    s = _subject(body.url, body.application)
    try:
        chatter.ask(s, body.text)
    except (ValueError, ai.AiError) as e:
        raise HTTPException(400, str(e)) from e
    except RuntimeError as e:
        raise HTTPException(409, str(e)) from e
    return _state(s)


class Target(BaseModel):
    """A saved posting (`url`) or an application (`application`)."""

    url: str | None = Field(None, max_length=2000)
    application: int | None = None


@router.post("/api/chat/compact", status_code=202)
def chat_compact(body: Target):
    """Summarize the conversation so far: the next questions go with the summary instead of
    the messages before it. Follow it with GET."""
    s = _subject(body.url, body.application)
    try:
        chatter.compact(s)
    except (ValueError, ai.AiError) as e:
        raise HTTPException(400, str(e)) from e
    except RuntimeError as e:
        raise HTTPException(409, str(e)) from e
    return _state(s)


@router.delete("/api/chat/answer")
def chat_stop(
    url: str | None = Query(None, max_length=2000), application: int | None = None
):
    """Stop the answer on its way."""
    s = _subject(url, application)
    chatter.stop(s.key)
    return _state(s)


@router.delete("/api/chat")
def chat_clear(
    url: str | None = Query(None, max_length=2000), application: int | None = None
):
    """Delete the conversation (stopping an answer on its way). For an application, both its
    own and its saved posting's: one may still be under its own key while an answer runs."""
    s = _subject(url, application)
    keys = {s.key}
    if s.url:
        keys.add(s.url)
        keys |= {f"application:{i}" for i in applications.ids_for(s.url)}
    if application is not None:
        keys.add(f"application:{application}")
    for key in keys:
        chatter.stop(key)
        db.clear_chat(key)
    return _state(chat.resolve(url or None, application, chatter.running))
