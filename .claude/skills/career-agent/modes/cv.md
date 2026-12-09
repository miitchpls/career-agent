# A CV for a posting

The server writes it: the AI returns only what tailoring may change (keywords, headline, summary, competencies,
bullet order and wording, the projects to show), and the server builds the CV from the profile and undoes any
change that brings in a fact the profile doesn't hold. Never write or edit the CV's text yourself.

It needs a stored posting with text ([posting.md](posting.md)), a profile and a connected AI engine. It reads the
posting's finished fit score when there is one, so scoring first gives a better CV.

## 1. Settle the settings

The defaults are `GET /api/cv/preferences`. A posting's own settings are `GET "/api/jobs/cv/settings?url=<encoded>"`:
each of `language`, `format`, `style`, `photo`, `length` and `locked` that isn't `null` replaces the default for this
posting; `footer` `true` puts the footer on this CV wherever the posting is, `false` leaves it off; `notes` is
guidance added for this posting only. Then resolve each setting for this posting, as the UI does. The posting's
country is the end of its `location` ("Zurich, ZH, Switzerland" is Switzerland).

| Setting | Value | When it's automatic |
|---|---|---|
| `language` | `job`, or one of `it en de es fr pt nl tr ru id zh ja ko` | `job`: the language the description is written in, among those 13; English if it's another or unclear |
| `format` | `auto`, `a4`, `letter` | `letter` for the US and Canada, `a4` elsewhere |
| `style` | `standard`, `modern`, `compact`, `executive`, `leadership`, `jake`, `ats` | — |
| `photo` | `auto`, `always`, `never` | A photo only if the profile has one (`profile.photo`), and with `auto` not for the US, Canada, the UK or Ireland |
| `length` | `focused`, `compact`, `full` | — `focused` prints each role's most relevant bullets (6, 4, then 3), `compact` fewer (4, 3, 2), `full` every bullet and skill |
| `footer`, `footerCountries` | text, ISO codes | The footer only if it's set; when `footerCountries` isn't empty, only for postings in those countries (unless the posting's own `footer` says otherwise) |

`locked` sections (headline, summary, experience, projects, skills) are copied from the profile unchanged, and
`guidance` is the story and house rules every CV follows; the server applies both, you only pass them on.

Say which language, format and style you'll use. To change one for this posting only, `PUT /api/jobs/cv/settings`
with `{"url": "<link>", "settings": {...}}` (the object the GET returned, changed); for every CV,
`PUT /api/cv/preferences` with the whole preferences object, after asking. Language, length, locked sections and
guidance apply from the next CV written; the others only to the PDF.

## 2. Write it

```bash
uv run career-agent api POST /api/jobs/cv '{"url": "<link>", "language": "de"}' --wait --lang it
```

`language` is a code, or `job` for the posting's own: the server reads it from the text (English when it can't
tell) and `GET "/api/jobs/cv?url=<encoded>"` says which it reads (`postingLanguage`).

A few minutes. The final state is `{"cv": ..., "earlier": ...}`; with `cv.status` `ready`, `cv.result` holds:

- `changes`: what tailoring did, in a few lines. Pass them on.
- `warnings`: the fact check, every change the server undid (`kind`, the `terms` that triggered it, the `text`
  the AI had written). Always report these: they are where the AI tried to add something the profile doesn't
  say. When the user confirms such a fact is true, offer to add it to the profile ([profile.md](profile.md)) and
  write the CV again.
- `omitted`: the `bullets` (with their `role` and `company`), `projects` and `skills` the profile holds and this
  CV doesn't print, because of the length. Say how many were left out; if the user wants one back, a longer
  `length` for this posting prints it (`full`: everything).
- `keywords` (`term`, `kind`: listed in the skills, shown by the profile's text, or a gap; `in_cv`; `evidence`:
  the profile's text the AI quoted for a keyword the profile shows in other words) and
  `coverage`, the share of keywords the CV contains. Name the gaps the CV lacks (`in_cv` false): they're for the
  interview, not the CV.
- `profile`: the CV's content. Don't print it whole; quote the headline and summary if the user asks.

`failed`: `cv.error` says why. `stale: true`: the profile, the posting or the settings changed since.
`DELETE "/api/jobs/cv?url=<encoded>"` stops a running one.

## 3. The PDF

```bash
mkdir -p data/cv-pdfs
uv run career-agent api POST /api/jobs/cv/pdf \
  '{"url": "<link>", "template": "standard", "format": "a4", "photo": true, "footer": ""}' \
  --out "data/cv-pdfs/<Name>-CV-<Company>.pdf"
```

It prints the last finished CV with the settings from step 1 (`template` is the style). `503`: no Chromium-family
browser was found; tell the user to install Chrome or Chromium. Give the user the file's path; `data/` is
private and never committed. The UI shows the CV, with its changes highlighted, at
`http://127.0.0.1:8000/jobs/<site>-<id>/cv`; clicking its preview shows every page of the PDF.

How many pages the PDF has (tell the user with the path): the same body plus `"images": false`.

```bash
uv run career-agent api POST /api/jobs/cv/pages \
  '{"url": "<link>", "template": "standard", "format": "a4", "photo": true, "footer": "", "images": false}'
```

It answers `{"count": 2, ...}`, with the same errors as the PDF. Leave `images` out only for the UI: the pages
come back as images, about 250 KB each.
