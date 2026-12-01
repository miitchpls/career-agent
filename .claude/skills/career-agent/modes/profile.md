# The profile

What the score and the CV read. It follows LinkedIn's sections (experiences, education, skills, languages,
projects, certifications, awards, interests), plus a phone number, one line about each employer (`context`) and
skill categories. Every save is a new revision.

`GET /api/profile` returns `{"profile": ..., "saved_at": ..., "draft": ...}`: the saved profile (`null` before
the first save) and the open import draft, if any.

## Import a CV

```bash
uv run career-agent api POST /api/profile/import --file ~/path/to/cv.pdf --wait --lang it
# or a Markdown or text file: --text-file cv.md
```

A PDF with selectable text, Markdown or text; scanned PDFs are refused. The AI turns it into a draft; the final
state is the profile's, with `draft.status`:

- `ready`: the draft is in `draft.data`. Every entry the server couldn't trace to the CV word for word, or that
  the AI flagged, has a `review` note. Show the user the draft's outline (roles with dates, education, skills)
  and every entry with a `review` note, and fix what they tell you in the draft:
  `PUT /api/profile/draft` with `{"profile": <the edited draft.data>}`.
- `failed`: `draft.error` says why; `POST /api/profile/draft/retry --wait` runs it again on the same file.

Nothing reaches the profile until it's confirmed, and **confirming replaces the current profile** (earlier
revisions stay in the database). Only when the user says so:

```bash
uv run career-agent api POST /api/profile/draft/confirm @/tmp/draft.json   # {"profile": <draft.data>}
```

`DELETE /api/profile/draft` cancels a running import or discards the draft. A new import is refused (`409`) while
a draft waits for review.

## Edit it

Read the profile, change only what the user asked, and save the whole object back:

```bash
uv run career-agent api PUT /api/profile @/tmp/profile.json   # {"profile": <the profile with the change>}
```

Only facts the user states: a number, an employer, a tool, a date or a title comes from them, never from you or
from a posting. Show the change (before and after) and save after they agree. Keep ids, and every field you
didn't touch, as they were.

## Review it with AI

```bash
uv run career-agent api POST /api/profile/review --wait --lang it
```

The answer is `{"review": ..., "earlier": ...}`; a ready review holds suggestions, each a rewrite (same facts,
better wording), a question (a figure only the user knows, with blanks to fill) or a skill an entry names but
doesn't list, with its reason. Go through them with the user one at a time. To apply one, make the edit with
`PUT /api/profile`, then record it: `PATCH /api/profile/review/suggestions/<id>` with `{"state": "applied"}`
(`"dismissed"` when they reject it). A question is applied only with the user's own figures.

## What the score reads

`GET /api/score/preferences` and `PUT` with `{"dealbreakers": ["no body rental", ...], "note": "..."}`: hard no's
in the user's words (a posting that states one is `skip`) and anything else the score should know. They apply
whatever the search. Change them when the user says what they won't accept, then offer to score again.

## Start over

`DELETE /api/profile` deletes the profile, drafts, reviews, CVs and attachments (postings, applications and saved
searches stay). Only on an explicit request, after confirming.
