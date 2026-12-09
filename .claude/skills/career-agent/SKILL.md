---
name: career-agent
description: "Use the career-agent app from the terminal: search LinkedIn and Indeed, open a posting from a link, score it against the profile, write a tailored CV and its PDF, track applications and their status, import or review the profile. Use when the user asks for any of these in this repository, pastes a LinkedIn or Indeed link, or mentions an application's progress (sent, interview, offer, rejection)."
---

# career-agent from the terminal

You drive the app through its API; the server does the searching, the AI work and the checks. The ground rules
in [AGENTS.md](../../../AGENTS.md) apply to every mode below: read them first if they aren't in your context.

## The command

Run everything from the repository root:

```bash
uv run career-agent api METHOD PATH [BODY] [options]
```

- `BODY` is JSON, `@file.json`, or `-` for standard input. Prefer `@file` (in `/tmp`) for anything with quotes
  or newlines, such as a posting's pasted text.
- Query strings go in `PATH`, URL-encoded: `"/api/jobs/score?url=$(python3 -c 'import sys, urllib.parse; print(urllib.parse.quote(sys.argv[1], safe=""))' "$URL")"`.
- It starts the server in the background when nothing answers on `127.0.0.1:8000` (`HOST`/`PORT` change it;
  the log is `data/server.log`). The UI is optional: the API works without `npm run build`.
- Only one server runs on a `data/` directory. If one is running but doesn't answer at that address (the user
  started it on another port), the command says so and exits `5`: ask the user for its `HOST`/`PORT` and set
  them; never start another one yourself.

| Option | |
|---|---|
| `--wait` | After a request that starts a background job, follow it until it ends and print its final state: `POST /api/search`, `/api/saved/{id}/run`, `/api/jobs/score`, `/api/jobs/cv`, `/api/profile/import`, `/api/profile/draft/retry`, `/api/profile/review`. `--timeout` (seconds, default 900) bounds it. Not with `--out` or `--fields`. |
| `--fields a,b` | Keep only these keys of every object in the answer's lists. Use it on `/api/feed` and `/api/applications`: their items carry whole posting texts. A key no object has is named on standard error. |
| `--out FILE` | Write the answer to a file, making its directories. Required when the answer is a file (the CV's PDF, a photo). |
| `--file PATH` / `--text-file PATH` | The multipart `file` or `text` field: the profile import, a photo. |
| `--lang it` | Language of the server's messages and of the AI's prose (verdicts, notes, review). Default: Italian, like the UI. `CAREER_AGENT_LANG` sets it for the session. |
| `--no-start` | Fail instead of starting the server. |

Exit codes: `0` done, `1` HTTP error (the body, with `detail`, is printed), `2` bad usage, `3` the job it waited
for failed or was cancelled (its state is printed, with `error`; after a cancellation that state is the last
finished run's, not a new result), `4` still running at the timeout or no answer in time, `5` no server, or it
went away.

## First, once per session

1. `uv run career-agent api GET /api/status` starts the server if needed and shows whether a search is running.
2. Before a score, a CV, an import or a review: `GET /api/ai` must show a connected engine (`claude` or `codex`).
   If none is, tell the user to sign in to Claude Code or Codex, and stop.
3. Before a score or a CV: `GET /api/profile` must have a `profile`. If it's `null`, the profile comes first
   ([modes/profile.md](modes/profile.md)).

## Modes

Read the mode's file before acting.

| The user wants to | Mode |
|---|---|
| Search the boards, see more results, rerun or save a search, hide a posting | [modes/search.md](modes/search.md) |
| Open a posting from a link or pasted text, see how it meets a search, score it | [modes/posting.md](modes/posting.md) |
| A CV for a posting, its PDF, the CV settings | [modes/cv.md](modes/cv.md) |
| Track an application, change its status, add notes, see the pipeline, export them to Excel or CSV | [modes/applications.md](modes/applications.md) |
| Import a CV into the profile, edit it, review it with AI, set the score's dealbreakers | [modes/profile.md](modes/profile.md) |

A pasted LinkedIn or Indeed link with nothing else: open it, show it, and offer the score and the CV
([modes/posting.md](modes/posting.md)). "Do everything for this link": open, score, and if the decision isn't
`skip`, write the CV and offer to track the application; stop and ask after the score if it's `skip`.

## Reporting back

- Summarise, don't dump JSON. A list of postings is a short table: title, company, place, work mode, salary when
  stated, age, score when there is one, and a number to refer to it by.
- Give the UI address of what you worked on, so the user can look at it there: `http://127.0.0.1:8000/jobs/<site>-<id>`
  (`/fit`, `/cv` for the score and CV tabs) and `/applications/<site>-<id>`, where `<site>-<id>` is the board and
  its id, as in `linkedin-4458087343` (an application without a board link: `app-<number>`).
- Report the server's errors and pauses as they are, with when a pause ends. A `409` means something is already
  running or on hold (a search already running is a `400` whose `detail` says so): say what, don't retry in a
  loop.
- A score or a CV marked `stale` was made before the profile, the posting or the settings changed: say so, and
  offer to run it again.
