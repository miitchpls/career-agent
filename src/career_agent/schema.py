"""Building blocks shared by the models and the AI prompts.

`Model` is the API's JSON shape (camelCase out, either case in). `answer_schema` writes, from
a model, the JSON schema the AI CLIs validate their answer against, and `parse` reads the
answer back with the same model. Both CLIs check the schema and OpenAI's strict mode wants
every property required (optional = nullable), no extra properties and no `$ref`, so the
generated schema is flattened to that. `obj` and `nullable` write the small ones by hand.
"""

from typing import Annotated, Any

from pydantic import BaseModel, BeforeValidator, ConfigDict
from pydantic.alias_generators import to_camel


class Model(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


def Clip(limit: int) -> Any:
    """A string with its spacing collapsed and cut at `limit`; anything else reads as ""."""
    return Annotated[
        str,
        BeforeValidator(
            lambda v: " ".join(v.split())[:limit] if isinstance(v, str) else ""
        ),
    ]


def answer_schema(model: type[BaseModel]) -> dict:
    """`model`'s JSON schema (field names, not aliases), in the strict form the CLIs take."""
    root = model.model_json_schema(by_alias=False)
    defs = root.pop("$defs", {})

    def walk(node):
        if isinstance(node, list):
            return [walk(n) for n in node]
        if not isinstance(node, dict):
            return node
        if "$ref" in node:
            return walk(defs[node["$ref"].rsplit("/", 1)[-1]])
        out = {
            k: {name: walk(v) for name, v in val.items()}
            if k == "properties"
            else walk(val)
            for k, val in node.items()
            if k not in ("title", "default", "description")
        }
        if out.get("type") == "object" and "properties" in out:
            out["required"] = list(out["properties"])
            out["additionalProperties"] = False
        return out

    return walk(root)


def parse[M: BaseModel](model: type[M], raw: Any) -> M:
    """The AI's answer as `model`, strictly: a wrong shape raises ValueError."""
    return model.model_validate(raw, strict=True, by_name=True)


def obj(props: dict) -> dict:
    return {
        "type": "object",
        "properties": props,
        "required": list(props),
        "additionalProperties": False,
    }


def nullable(schema: dict) -> dict:
    return {"anyOf": [schema, {"type": "null"}]}


# The UI's languages, as the prompts name them.
LANGUAGE_NAMES = {
    "it": "Italian",
    "en": "English",
    "de": "German",
    "ko": "Korean",
    "zh": "Simplified Chinese",
    "es": "Spanish",
    "fr": "French",
    "ja": "Japanese",
    "pt": "Portuguese",
    "ru": "Russian",
    "id": "Indonesian",
    "nl": "Dutch",
    "tr": "Turkish",
}
