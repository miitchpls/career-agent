# One posting: open it, match it, score it

A posting is stored when it is opened; the score and the CV work only on stored postings.

## Open it

From a search result or a link the user pastes (LinkedIn `/jobs/view/<id>`, `?currentJobId=<id>`; Indeed any
page with `?jk=` or `?vjk=`):

```bash
uv run career-agent api POST /api/jobs/open '{"url": "<link>", "currency": "CHF"}'
```

- `currency` is the one salaries are converted to for display; use the search's, else CHF.
- The answer is `{"job": ..., "known": true|false}`. `known`: it was already stored, and no board was asked.
- Otherwise it costs one request to the board, within the same budgets and pauses as a search. `409`: the board
  is paused or over budget (the `detail` says until when). A login wall or a removed posting fails once, with
  no workaround.
- When the board won't show it, ask the user to copy the posting's title, company, place and text from their
  browser, then store it without any request:

```bash
uv run career-agent api POST /api/jobs/paste @/tmp/paste.json
# {"url": "<link>", "title": "...", "company": "...", "location": "...", "description": "<the text>", "currency": "CHF"}
```

- To read a stored posting again without asking the board: `GET "/api/jobs/saved?url=<encoded>"` (`job` is
  `null` when it isn't stored).

Show the posting briefly: title, company, place, work mode, salary and type when stated, posted date, and a
summary of the description (responsibilities, requirements, anything about language, visa, on-call or travel).

## How it meets a search

With a search in play, `POST /api/jobs/match` with `{"url": "<link>", "query": {...}}` returns one check per
condition the query sets (`place`, `mode`, `salary`, `job_type`, `posted`), each `ok`, `unknown` (the posting
doesn't say) or `no`, and `excludes` when it keeps the posting out of the results. No AI, no request.

## Score it

The fit score answers "how well does the profile fit this job", whatever the search. It needs a stored posting
with text, a profile and a connected AI engine.

```bash
uv run career-agent api POST /api/jobs/score '{"url": "<link>"}' --wait --lang it
```

It takes a minute or two. The final state is `{"score": ..., "earlier": ...}`:

- `score.status` `ready`: `score.value` (1.0-5.0), `score.decision` (`strong_apply`, `apply`, `consider`,
  `skip`) and `score.result`: the verdict, the confidence, the dimensions (CV match, pay, company; one without
  evidence has no score), the requirements with their importance, the profile line covering each or the gap,
  red flags (a hard stop is a dealbreaker the posting states, and forces `skip`), gaps with how to prepare,
  and the checks that could change the score.
- `failed`: `score.error` says why; `earlier` is the last finished score, if any.
- `stale: true` on a ready score: the profile, the dealbreakers or the posting changed since.

Report it as: the number and decision, the verdict, then the critical and high requirements with covered or
missing, the red flags, and the two or three gaps most worth preparing. Don't rescore it yourself or argue
with it; if the user thinks it's wrong, the fix is in what it reads: the profile (a missing skill or result),
or the dealbreakers and note ([profile.md](profile.md)). Then score again.

`GET "/api/jobs/score?url=<encoded>"` reads the last score without running one; `DELETE` on the same path stops
a running one.

## Next

Offer the CV when the decision isn't `skip` ([cv.md](cv.md)), and to track the application when the user means
to apply ([applications.md](applications.md)). The UI shows it all at
`http://127.0.0.1:8000/jobs/<site>-<id>/fit`.
