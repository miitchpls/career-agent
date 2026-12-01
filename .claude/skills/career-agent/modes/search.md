# Searching the boards

A search reads the boards' own result pages, as the user would; nothing is stored until a posting is opened.
Search only when the user asks, with their query: every page is a request to a board.

## 1. Build the query

The UI turns a sentence into filters; here you build the same `Query` JSON yourself. Confirm it with the user in
one line ("Python developer in Zurich, hybrid or on-site, or remote anywhere, from 100k CHF, last week") before
the first search of a session, unless they were already that precise.

```json
{
  "scopes": [
    {"places": [{"city": "Zurich", "country": "ch", "region": "Zurich", "geo_id": 2657896}], "modes": ["hybrid", "onsite"]},
    {"anywhere": true, "modes": ["remote"]}
  ],
  "title_any": ["python developer"],
  "title_none": [],
  "salary_min": 100,
  "salary_currency": "CHF",
  "salary_unknown": true,
  "posted_within": 168,
  "job_types": [],
  "job_type_unknown": true,
  "sites": [],
  "search": ""
}
```

- **Where** (`scopes`, at most 6, OR-ed): each is places (OR-ed, at most 10) AND work modes (`onsite`, `hybrid`,
  `remote`; empty is any), or `"anywhere": true`. At least one place or `anywhere` is required.
- **Places** come from `GET /api/places?q=<city>`: copy `city`, `country`, `region` and `geo_id` from the
  suggestion the user means. Ask when the name is ambiguous (two Naples, two Londons). With `offline: true` the
  suggestion has no `geo_id`: it still works.
- **Titles** (`title_any`, OR-ed, at least one): every word of a phrase must be in the title. Keep the phrases
  the user said; don't add synonyms unless asked (each one is another search on each board). `title_none`
  excludes titles.
- **Salary**: `salary_min` in thousands a year, in `salary_currency` (any ISO code; postings are converted).
  `salary_unknown: false` drops postings that don't state one; say that LinkedIn cards never state one until
  opened.
- `posted_within` in hours (24 a day, 168 a week); `job_types` among `fulltime`, `parttime`, `contract`,
  `internship`, `volunteer`; `sites` `linkedin` and/or `indeed` (empty is both); `search` is free text over
  title, company and description, applied to the results only.
- One search runs per board × place × title phrase, at most 16. Indeed searches one country at a time, so an
  `anywhere` scope only searches LinkedIn.

## 2. Run it

```bash
uv run career-agent api POST '/api/search?order=relevant' @/tmp/query.json --wait
```

- `order=relevant` (the default) or `recent`, the boards' own two sorts.
- It prints `{"summary": ..., "run": ...}`. `summary` is what the search set out to do: `queries` to read,
  `recent` (already cached: no request), `held` with `held_reasons` (a board paused or over budget, and until
  when: always report these), `skipped` with `skip_reasons`. `run` is the finished run: each step's `status`
  (`done`, `error`, `recent`, `skipped`) and `error` text. `run` is `null` when `queries` is 0: everything was
  cached or on hold, and no board was asked.
- `400`: read the `detail`. Either the query is incomplete (it says what is missing), or a search is already
  running: then report that, and `POST /api/cancel` only if the user wants it stopped. Don't rebuild a query
  that was fine.

## 3. Show the results

```bash
uv run career-agent api POST /api/feed '{"query": <the query>, "order": "relevant"}' \
  --fields url,site,title,company,location,work_mode,date_posted,salary_converted,job_type,opened,score,has_cv,unmet
```

This never asks a board: it is what the cached pages show under the filters. Then:

- Leave out the postings the user hid: `GET /api/dismissed` lists their `urls`. Say how many were hidden.
- `unmet` non-empty: the posting was opened and its page misses those filters; mark it "outside filters".
- `boards` gives each board's requests `left` and its `hold` (why it's paused, until when).
- `more: true`: there are further pages. **Show more** is `POST /api/search?order=...&more=true` with the same
  query, then the feed again. **Refresh** (read the first pages again) is `force=true`. Do either only when the
  user asks for more or fresher results.
- The cache lasts 3 hours by relevance and 1 hour by date, and a server restart empties it: then the feed is
  empty until the search runs again.

## Saved searches

`GET /api/saved` lists them; `POST /api/saved` with `{"name": "...", "query": {...}}` saves one (`created: false`
when the same query was already saved); `POST /api/saved/{id}/run?order=relevant` runs it (with `--wait`), then
the feed with its `query`; `DELETE /api/saved/{id}` removes it (ask first).

## Hiding a posting

"Not interested in this one": `POST /api/dismissed` with `{"url", "site", "title", "company"}`. It leaves every
search's results, asks nothing of the board, and is undone with `DELETE "/api/dismissed?url=<encoded url>"`.
