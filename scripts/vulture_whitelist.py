"""Names vulture can't see used: read by name by a library, or sent as JSON. Add one here
only with its reason; a name nothing reads is deleted, not listed."""

# ruff: noqa: B018
from types import SimpleNamespace

_ = SimpleNamespace()

main  # the `career-agent` command (pyproject.toml, [project.scripts])
model_config  # Pydantic's settings
_.row_factory  # sqlite3 reads it
# openpyxl reads what is set on its cells and sheets (export.py).
_.font, _.data_type, _.number_format, _.freeze_panes, _.ref, _.hyperlink, _.alignment

# Fields sent as JSON (the UI's types) or asked of the AI (its answer schema).
command, install_url  # ai.py: an engine as the UI lists it
employment, certificate, expires, credential_id, associated_with  # profile.py
profile_evidence, risk, confidence  # score.py
ran_at, finished, phase, pause_seconds  # scraper.py: the search's status
_.ran_at, _.finished, _.phase, _.pause_seconds
