from typing import Literal

import pytest

from career_agent.schema import Clip, Model, answer_schema, parse


class Item(Model):
    title: Clip(5)
    kind: Literal["a", "b"]
    note: str | None


class Answer(Model):
    items: list[Item]
    first: Item


def test_the_answer_schema_is_flat_and_strict():
    item = {
        "type": "object",
        "properties": {
            "title": {"type": "string"},
            "kind": {"enum": ["a", "b"], "type": "string"},
            "note": {"anyOf": [{"type": "string"}, {"type": "null"}]},
        },
        "required": ["title", "kind", "note"],
        "additionalProperties": False,
    }
    assert answer_schema(Answer) == {
        "type": "object",
        "properties": {"items": {"type": "array", "items": item}, "first": item},
        "required": ["items", "first"],
        "additionalProperties": False,
    }


def test_an_answer_is_read_by_field_name_with_its_text_clipped():
    item = {"title": "  a   long title ", "kind": "a", "note": None}
    a = parse(Answer, {"items": [item], "first": item | {"title": 3}})
    assert a.items[0].title == "a lon" and a.first.title == ""


@pytest.mark.parametrize(
    "bad",
    [
        {"items": [], "first": {"title": "x", "kind": "c", "note": None}},
        {"items": {}, "first": {"title": "x", "kind": "a", "note": None}},
        {"items": []},
    ],
)
def test_a_wrong_shape_raises_value_error(bad):
    with pytest.raises(ValueError):
        parse(Answer, bad)
