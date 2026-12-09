# Applications

The postings the user applies to, with their history of statuses, notes, a copy of the posting's text and the
CV sent.

| Status | The user says |
|---|---|
| `saved` | to send, "I want to apply" |
| `applied` | sent, "I applied" |
| `screening` | first contact, a recruiter call |
| `interview` | an interview |
| `offer` | an offer |
| `rejected` | a rejection |
| `ghosted` | no reply |
| `withdrawn` | they withdrew |

## List them

```bash
uv run career-agent api GET /api/applications --fields id,url,site,title,company,location,events,sentAt,origin,score,cv,notes
```

Newest first. `events` is the status history (`id`, `status`, `at`); the last one is the current status. Show a table
(company, position, status, since when) and, when asked for the pipeline, the counts per status. Find an
application by company or position in this list; ask when two match.

For the selection before applying (how many postings were opened, scored, hidden, and how many became
applications, or "which postings did I look at"): each application says where it came from (`origin.opened`: its
posting was opened in the app before it was sent; `origin.scored`: and scored then; neither: added by hand), and
`GET /api/applications/selection` lists the postings opened and never tracked (`title`, `company`, `location`, the
latest `decision` and `score`) with where each stopped (`exit`: `undecided` scored and left, `unscored`,
`dismissed` hidden). Those are the postings still to decide: the UI lists them on the Applications page, under
**To decide**.

## Track one

```bash
uv run career-agent api POST /api/applications @/tmp/application.json
```

```json
{"url": "<link>", "title": "...", "company": "...", "location": "...", "description": "", "status": "applied", "cv": "standard", "at": "2026-11-03T09:00:00+01:00"}
```

- With a LinkedIn or Indeed link, the posting is read as when it's opened (from the database when stored, else
  one request to the board) and its text is copied into the application. Take `title`, `company` and
  `location` from the stored posting; to read it first, `POST /api/jobs/open` with `"for_application": true`,
  so the application counts as added by hand, not as a posting opened before applying.
- Without a board link, `url` may be any link or empty, and `description` is the posting's text the user
  pastes: that copy is what survives the ad being taken down.
- `cv`: the template of the CV sent, when one was written for it.
- `at`: when it reached `status`, for one the user tracks after the fact ("I sent it on Monday"); leave it out
  for now. Never in the future.
- `created: false`: it was already tracked; that one comes back. Don't add it twice.

## Update one

```bash
uv run career-agent api PATCH /api/applications/<id> '{"status": "interview"}'
```

`status` adds an event to the history; `notes` replaces the notes (read them first and append, unless the user
wants them replaced); `posting` replaces the posting's copy; `cv` sets the template sent. Confirm the change in
one line, with the application's UI address: `http://127.0.0.1:8000/applications/<site>-<id>`.

A status reached on another day ("the interview was last Tuesday"): set the status, then date its event again,
using the `id` of the event in the answer:

```bash
uv run career-agent api PATCH /api/applications/<id>/events/<event_id> '{"at": "2026-12-01T10:00:00+01:00"}'
```

The date must fall between the statuses before and after it and not be in the future (422 otherwise: report the
message).

A status set by mistake ("I marked it as an offer by accident"): setting another status doesn't undo it, it adds
one after it, and the chart and the numbers count every status an application went through. Take it out of the
history instead, with the `id` of its event. Ask first, naming the status and its date:

```bash
uv run career-agent api DELETE /api/applications/<id>/events/<event_id>
```

The answer is the application as it is now. Two same statuses left next to each other become one; an
application's only status can't be removed (422: report the message).

`DELETE /api/applications/<id>` removes one with its history and notes: ask first.

## Export them

When the user asks for a file of their applications (for the employment office, a spreadsheet):

```bash
uv run career-agent api POST /api/applications/export @/tmp/export.json --out applications.xlsx --lang <lang>
```

```json
{"columns": ["sent", "company", "title", "location", "site", "url", "status", "status_at"], "format": "xlsx", "from": "2026-11-01", "to": "2026-11-30", "tz": "Europe/Rome"}
```

- `columns`, in the file's order: `sent`, `company`, `title`, `location`, `site`, `url`, `status`, `status_at`,
  `score`, `cv`, `notes`, `posting` (the posting's text, long). The example suits proof of the job search; give
  the columns the user asks for, every one when they don't say.
- `from` and `to`: the days sent, both included, in the user's time zone `tz`; leave either out for no bound.
- `statuses`: the current statuses to include; every one but `saved` when missing. `q`: only those whose position,
  company or place matches. `history: true` adds a sheet with every status (Excel only). `format: "csv"` for CSV.
- The headers and statuses are in `--lang`. A 404 means no application matches: say so with the dates used.

Give the path of the file saved. The UI does the same from **Export** on the applications page.

## Preparing

Before an interview, read the application's `posting` copy and its score (`GET "/api/jobs/score?url=<encoded>"`)
for the gaps and checks; the notes hold what the user recorded. Help them prepare from those; don't invent what
the company is like.
