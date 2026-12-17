# career-agent reference

How each part works, and the numbers behind it. The [README](../README.md) is the overview.

## Running it

Requires Python 3.12+, [uv](https://docs.astral.sh/uv/) and Node.js 20+.

```bash
cd web && npm install && npm run build && cd ..   # builds the UI into src/career_agent/static
uv run career-agent                               # http://127.0.0.1:8000
```

| Variable | Default | |
|---|---|---|
| `HOST` | `127.0.0.1` | `0.0.0.0` exposes the app on the local network. There is no login: anyone on the network can use it. |
| `PORT` | `8000` | |
| `CAREER_AGENT_DATA` | `data` | The data folder, relative to the working directory. Another one holds a copy, to try a migration on |

Data goes to `data/` in the working directory (see [Data on disk](#data-on-disk)).

### From a terminal

`career-agent api METHOD PATH [BODY]` calls the API and prints its JSON, starting the server in the background
when nothing answers (log: `data/server.log`). `--wait` follows the job a request starts (a search, an import, a
review, a score, a CV) until it ends; `--out` saves a binary answer (the CV's PDF); `--fields` trims the objects
of long lists; `--file`/`--text-file` send the profile import's form; `--lang` sets the language of the messages
and of the AI's prose. Exit codes: 0 done, 1 HTTP error, 2 bad usage, 3 the job failed or was cancelled, 4 still
running at `--timeout`, 5 no server.

One server runs on a data directory: it holds `data/server.lock` while it lives, and a second one refuses to
start (at startup it would mark the first one's running scores, CVs, imports and reviews as interrupted). So
the command never starts a server while one holds the data, even if it doesn't answer at `HOST`:`PORT`.

An AI agent opened in the repository (Claude Code, Codex) uses the app this way: [AGENTS.md](../AGENTS.md) says
how to tell using the app from changing it, and the `career-agent` skill
([.claude/skills/career-agent/](../.claude/skills/career-agent/SKILL.md), also linked from `.agents/skills/`)
walks it through each task.

## Addresses

Every page and every open posting or application has its own address, so back and forward, a reload
or a bookmark return to it, on the same tab:

| Address | Shows |
|---|---|
| `/` | Postings; the search's filters are in the query string |
| `/jobs/linkedin-4458087343` · `/fit` · `/cv` · `/chat` | The same, with that posting's sheet open on a tab |
| `/applications` | Applications |
| `/applications/linkedin-4458087343` · `/fit` · `/notes` · `/posting` · `/cv` · `/chat` | With that application open; for a posting opened in the app and not tracked, its posting sheet over the page |
| `/profile` | Profile |

A LinkedIn or Indeed posting has the same id on both pages: its board and the board's own id. An application
with no such link uses its number (`/applications/app-12`). Opening a sheet adds a history entry and closing it
steps back; changing tab or switching to another posting replaces the entry. A posting address that isn't among
the saved postings offers to read it from the board or to paste its text. A posting opened from a link takes its
address at once, from the link's own id, so one that can't be read stays there. The old `?view=` addresses still
work.

A fit score, a CV or a chat answer goes on with its sheet closed or on another tab: the app keeps following it,
and when it ends (ready or failed; not a stop or a cancel) a toast names the posting with an **Open** button back
to the sheet and tab it was started from. No toast when that tab is already on screen.

## Searching

The page opens empty. In the search bar, what you type is turned into filters (title, place, work mode, salary,
employment type, date), shown as a sentence whose parts you click to edit. The query lives in the URL, so a link
reproduces it.

Running the query (Enter, or the arrow) searches the boards with it; what was read recently comes back without a
request. The results are the boards' own lists, page after page: nothing is stored until you open a posting.

### Opening a posting from a link

Under the search bar, **Open it from a link** takes a posting's address. The board is recognised as the link is
pasted, and Enter opens the posting in the same sheet as a search result, which shows at once and fills in when
the posting arrives. Nothing else starts: no search, no CV.

- A posting already opened opens from the database, without asking the board. So does an Indeed posting a
  recent search listed, since Indeed sends the text with the list.
- A new posting is read within the same limits as a search: refused while its board is paused, counted, and a
  sign of throttling pauses the board. Opening it is what stores it.
  - **LinkedIn**: from the posting's page, one request, counted in the budgets.
  - **Indeed**: by its key, through the app API JobSpy searches with (Indeed's web pages sit behind a bot
    check), for the country of the link's domain (`it.indeed.com` is Italy, `www` the US).
- When the board won't show it (a login wall, a pause, a removed posting), there's one attempt and no
  workaround: the sheet offers **Paste the text** instead. Title, company, place and the posting's text, copied
  from the page you see, are saved under the same link without any request.

Accepted LinkedIn forms: `/jobs/view/<id>`, `/jobs/view/<title>-<id>`, any country subdomain, and list pages with
`?currentJobId=<id>`. Indeed: any page with `?jk=` or `?vjk=`.

### Filters

Different filters are combined with AND. Where (places, remote only), title, date window and board are what the
boards are asked; the others filter what they returned, without a request. A LinkedIn list card has no salary,
employment type or text, so until the posting is opened what it doesn't state can't exclude it.
Once it's opened, it stays where it was even if its page says something against the filters (no salary when one
is required, a lower salary, another work mode): the row is marked **Outside filters**, and the posting's sheet
opens on a warning that says which filters it misses.

A posting you're not interested in can be hidden, from its row (the button at the end, shown on hover) or from its
sheet. It leaves every search's results, whichever search finds it again, with a few seconds to undo. The count of
hidden ones sits next to the results' count: click it to see them, dimmed, each with a button to restore it. Hiding
asks nothing of the board.

| Filter | URL parameter | Matches |
|---|---|---|
| Where | `where=Zurigo:ch:2657896:Zurigo~onsite.hybrid\|*~remote` | Scopes separated by `\|` are OR-ed. Inside a scope, places are OR-ed, modes are OR-ed, and places AND modes must both match. `*` is anywhere. |
| Title contains | `title=python developer,data engineer` | Any phrase; every word of a phrase must be in the title. |
| Salary | `salary=100&cur=EUR&nosalary=true` | Annual salary ≥ 100,000 in `cur` (default CHF), after converting the posting's currency. `nosalary` keeps postings without a salary. |
| Employment type | `jt=fulltime.parttime&jtnull=true` | Any of the types; `jtnull` keeps postings that don't state one. |
| Posted | `posted=168` | Posted in the last N hours. |
| Board | `sites=linkedin` | Any of the boards. |
| Free text | `q=fastapi` | Title, company or description. |

The work mode (on-site, hybrid, remote) is inferred from the posting's text, because LinkedIn's public endpoint
ignores its own work-type filter. The title and place are read first, then the description, sentence by
sentence. A mention of remote work counts as what the words around it make it: "fully remote" or "100% remote"
is remote, remote work for part of the time ("up to 25% of the working time", "2 days remote") is hybrid, and
remote work denied ("no remote work", "remote work is not possible") is not remote. Hybrid wins over remote,
remote over on-site.

Salaries in other currencies are converted with the day's ECB reference rates, or a bundled table when the ECB
is unreachable. A salary in a currency the ECB doesn't publish counts as "not stated".

What counts as a plausible salary depends on the currency (10 thousand to 10 million for most; more where one unit
is worth little, such as yen or won), so a typed year or phone number isn't read as one. Won can be typed as
Korean job sites write them: `연봉 6000만`, `6천만원`, `1억 2천만`, or a bare number in 만 once KRW is chosen; a
Korean UI shows them the same way.

### Running a search

A query becomes one board search per board × place × title phrase, capped at **16**. A query needs at least one
place (or "anywhere") and one title phrase: these are the boards' search terms. Indeed searches one country at a
time, so "anywhere" scopes skip Indeed.

- **Order**: **Most relevant** (the default) or **Most recent**, the boards' own two sort buttons (LinkedIn
  `sortBy=R` / `DD`, Indeed `sort: RELEVANCE` / `DATE`). Switching reads the other order.
- **Pages**: a run reads one list page of each search: LinkedIn 10 postings, Indeed 25 with their text. **Show
  more** reads the next page of each search that has one. The list shows them page after page, so what's shown
  never moves: newest first within a page, else the searches take turns, each in its board's own order.
- **Cache**: the pages read are kept in memory, from the first page, for **3 hours** by relevance and **1 hour**
  newest first. All the pages of a search expire together, so they always belong to one snapshot (a page read
  hours after the one before would repeat or skip postings that moved meanwhile). Past that, the pages stay on screen
  for 10 more minutes, but nothing builds on them: **Show more** then reads the whole query again from its first
  pages. **Refresh** reads the first pages again. A restart empties the cache.

### Staying under the boards' limits

- **One request per page**: a search's page is one request; a posting's own page (LinkedIn: description,
  employment type, salary) is read only when you open it. Indeed sends the text with the list.
- **Pacing**: before each request, the run waits until that board's last one is 3–7 s old (Indeed 2–4 s); the
  two boards take turns, so one's pause passes while the other is asked.
- **Budgets**: LinkedIn at most 70 requests in any hour and 150 in any 24 hours (list pages and opened postings),
  Indeed at most 100 a day. Searches over budget are postponed.
- **Back-off**: at the first sign of throttling (HTTP 403, 429 or 999, a redirect to the login page, a suspiciously
  empty list, or two LinkedIn postings in a row that load without their text) the board is paused for 45 minutes.
  Another block within a day of the last pause makes it 6 hours, then 24. The pause survives a restart; searches
  on the other board go on.
- **Indeed's date sort**: the app API is undocumented. If a page by date fails and the same page by relevance
  works, Indeed is asked by relevance until the next restart.

### Places

City suggestions come from the [Open-Meteo geocoding API](https://open-meteo.com/en/docs/geocoding-api) (GeoNames
data, no key), through the backend. Only the typed text is sent. Names are shown in the UI's language and sent to
the boards in English. When the API is unreachable, a small offline catalogue is used.

## Applications

**Applications**, beside Jobs and Profile, tracks the postings you apply to. **Add** takes a LinkedIn or Indeed
link (read as when opening a posting) or a posting's text from any site; a posting is tracked once, whatever the
form of its link. Each application keeps:

- its history of statuses (to send, sent, first contact, interview, offer, rejected, no reply, withdrawn), changed
  in place from the list or its sheet. A status is dated when it's set; **Add** takes an earlier date for the
  first one (an application tracked after it was sent), and each date in the sheet's history can be changed
  later, never past today and always between the statuses before and after it, so the history keeps its order.
  A status set by mistake can be removed from the sheet's history (after a confirmation): the application then
  reads as if it never reached it, the chart and the numbers included, since both count every status an
  application went through and not only the one it has now. Removing the latest puts it back at the one before;
  two same statuses left next to each other become one, with the earlier date; the only status stays;
- a **copy of the posting's text**, taken when it's added (from the text pasted, or the saved posting): it
  survives the posting being taken down and the saved postings being cleared;
- your notes, saved as you type;
- the posting's fit score and the tailored CV, on the same tabs as a posting's sheet.

At the top, the key numbers and a Sankey of the flow for a period; a click on a node or a band filters the list
below, which also has status groups, a search (position, company, place) and an order.

The list holds every posting looked at, not only the applications: a posting opened in the app (from the results
or a link) and not tracked is listed too, with its latest score and where it stands: undecided (scored and left),
not scored, or dismissed (hidden from the results). The ones still to decide have their own group, **To decide**,
before the applications' groups; a dismissed one counts as closed, as an application withdrawn before sending
does. Its row opens the posting's sheet over the page, at the address its application will have
(`/applications/linkedin-4458087343`): **I applied** there tracks it, and the sheet becomes the application's.
So a node of the selection in the chart (opened, scored, undecided...) lists every posting it counts.

The flow starts with the **selection**: the postings opened in the app, those scored, and where each stopped if it
wasn't sent (to send, undecided: scored and left, dismissed: hidden from the results or withdrawn before sending,
not scored). Applications added without opening their posting in the app join at "sent", from "added by hand":
one added with pasted text saves its posting then, which stays out of the selection until the posting is opened
for real (from a link or pasted on the postings' page). Reading a LinkedIn or Indeed link in **Add**, or from an
application's sheet, doesn't open it: a posting that read saves counts as added by hand, and one opened before
stays opened. A posting opened only after its application was sent leaves that application added by hand, and a
score from after it was sent doesn't count as scored in the selection. The server works each path out (when a
posting was first opened is stored with it); the chart only draws them.
Then the applications: sent → first contact → interview, and every ending in one column. Each posting follows one
path and the chart counts paths, so a band is as thick at both ends. An application counts as sent once it went
through a step past "to send", or ended rejected or without a reply (one tracked after the fact may hold only
that); withdrawn alone could be before sending.

A posting falls in the period by one date, so its whole path does: an application by when it was sent (or added),
a posting without one by its last decision (hidden, scored, opened). The button top right of the chart turns the
selection phase off (the chart then starts at "sent", as the numbers above do) and hides nodes: the hand-added
source, the exits, and every ending but the offer. Hiding a node takes the postings that end there out of the
chart all along their path, so every bar stays the sum of what flows through it; the chart gets shorter, the bars
keep their scale, and the numbers above stay complete. The choice is kept in the browser. The selection needs
postings opened in the app: one hidden from the results without opening isn't in it, and clearing the saved
postings clears their part of it. With postings opened in the period, the numbers lead with how many were scored
of those opened, and the sent ones say how many were added by hand.

### Exporting

**Export**, beside the period in the header, saves the applications as an Excel (`.xlsx`) or CSV file, for an
employment office asking for proof of the job search or for your own records. The dialog chooses:

- **the dates**, by the day each was sent (when added, for one not sent yet), both ends included: shortcuts (this
  month, last month, the page's periods, since ever), starting from the page's period, or any two days picked on
  the calendar; picking a day by hand turns the shortcut to **Custom**;
- **which ones**, by the status groups of the list (in progress, offers, closed, to send), the ones to send left
  out at first; with a search typed in the list, optionally only those matching it;
- **the columns** and their order: date sent, company, position, location, board, posting link, status, status
  date, score, CV sent, notes, posting text. All are ticked at first; each can be ticked off
  and dragged (or moved with the arrow keys) to change the order;
- **the format**, and for Excel an extra sheet with the history: every status of every application, one row each.

A preview shows the first rows as the file will have them, and the button the number of applications; the server
picks, counts and writes them for the dialog as for the file, so the two never differ. The columns,
their order and the format are kept in the browser; the dates and the statuses start again from the page each time.
The file is in the UI's language (headers, statuses): oldest sent first, dates as real dates (Excel) or
`YYYY-MM-DD` (CSV), the links clickable in Excel. The CSV is UTF-8 with a byte order mark, separated by `;` in the
languages that write decimals with a comma (as Excel there expects) and by `,` otherwise; a cell starting with `=`,
`+`, `-` or `@` gets a leading `'` so a spreadsheet never runs it, and scores take that language's decimal
separator. Its name says the dates:
`candidature_2026-11-07_2026-12-07.xlsx`.

## Profile

Optional: searching works without it. The profile follows LinkedIn's sections (experience, education, skills,
languages, projects, certifications, honors and awards, interests) and accepts a photo and attachments. It also
holds what career-ops' CV payload prints and LinkedIn doesn't: a phone number, one line about each employer under
the role (career-ops' `context`), and skill categories, one CV line each (`Frontend: Angular, React`).

You can fill it in by hand (every save is kept) or import a CV:

1. Upload a PDF, Markdown or text file, or paste the text. The file is kept and its text extracted locally. Scanned
   PDFs without selectable text are refused.
2. The selected AI CLI turns the text into a profile draft matching a JSON schema.
3. Every experience, education, project and certification must quote the CV verbatim. The server looks for that
   quote, and for the company, school or certificate name, in the extracted text. An entry it can't find is
   marked for review, as are entries the model itself flags (unclear dates, ambiguous roles) and skills it
   inferred.
4. You review and edit the draft. Nothing reaches the profile until you press **Confirm and save**. You can also
   discard the draft, retry a failed import, or cancel a running one.

A confirmed import replaces the current profile; earlier versions remain in the database.

An experience is one role. Consecutive roles at the same employer (compared ignoring case,
accents and the legal form, so "Acme S.p.A." and "ACME" match) are shown as LinkedIn does:
the company once, with its whole span, and its roles underneath. Leaving and coming back
makes two groups. The import is told to keep each role, including promotions, as its own
entry, and to keep projects or clients within a role in its bullets.

### Profile review

**Review with AI**, on the profile page, runs the same AI CLI as the import over bullets, descriptions,
summary and headline. It proposes, one by one, each with the reason:

- a **rewrite** with the same facts (active verb, no filler), shown as a word diff;
- a **question** where a figure only you know would help: the improved text with blanks you fill in;
- a **skill** an entry's own text names but its skills list lacks.

Nothing changes until you press **Apply**, which is an ordinary edit (a new revision). The server drops any
suggestion that points at text that isn't there, or that brings in a fact the profile doesn't hold: a number, or
a name such as a tool, product or employer that appears nowhere in the profile. A suggestion whose text you've
edited since the review is marked as no longer applying. Suggestions are stored with the review, so they survive a
restart; if a later review fails or is interrupted, the last finished one's open suggestions stay on screen
until a new one finishes.

The edit dialogs refuse an end date before the start date (and an expiry before the issue date).

### Fit score

A saved posting can be scored against the profile, the way career-ops scores an offer. The score answers
"how well do you fit this job", not "is it what you're looking for now": that depends on the search, and the
sheet checks it separately (below). The AI CLI reads only the saved posting, the profile (without name, email
and links) and two settings that hold whatever the search, on the profile page under **For the score**:
dealbreakers in your own words ("no body rental") and an optional note. Nothing is fetched. It returns:

- the posting's requirements (at most 12; every critical and high one is kept), each with its importance
  (critical, high, meaningful, preferred, low signal), what that rests on (the posting's words, its structure,
  or an estimate), whether the profile covers it, and the profile line that shows it;
- three dimensions scored 1-5: CV match, pay (against the market), company. One without evidence has no score
  and doesn't count; it never becomes a neutral 3;
- red flags, the gaps worth preparing for interviews, and up to three checks that could change the score;
- one score from 1.0 to 5.0 and a one-sentence verdict.

The server checks the answer rather than trusting it. The decision comes from the score through one table
(4.5 strong apply, 4.0 apply, 3.0 consider, below skip). A quote must be in the posting's text as whole words,
or it's dropped; an importance the posting doesn't back can't be critical or high; a hard stop (a posting that
states one of your dealbreakers) needs the posting's words, and it forces skip without changing the number.
Confidence (high, medium, low) follows how many dimensions rest on evidence. A score is stored per posting and
marked stale when the profile, the dealbreakers and note, or the posting change; the list shows each posting's
last one.

### Your search, on each posting

A posting opened from the results shows how it meets the active search, condition by condition: the place
group it was found in, the work mode that group asks for, the minimum pay (in the search's currency), the
employment type and the posting's age. Each is met, not met, or unknown (the posting doesn't say). It's the
filters' own rules, computed on the server: no AI and no request to a board.

### CV preferences

Set on the profile page and saved on the server. They decide how a tailored CV is laid out:

| Preference | Choices | Automatic value |
|---|---|---|
| Language | posting's language, or one of the 13 below | Korean, Japanese, Chinese or Russian when the description is mostly in that script; else guessed from its common words; English when unclear. The server reads it (`career_agent.lang`) and writes the CV in it |
| Format | automatic, A4, Letter | Letter for jobs in the US and Canada, A4 elsewhere |
| Style | one of the career-ops templates below | — |
| Photo | where usual, always, never | No photo for the US, Canada, the UK and Ireland, where CVs normally don't have one |
| Length | focused, short, complete | — Focused prints each role's bullets that serve the posting best (up to 6 for the latest role, 4 for the one before, 3 for the others), 3 projects in two lines each, and the skills worth showing; short prints 4, 3 and 2 bullets and 2 projects; complete prints every bullet and skill |
| Footer | free text, on every CV or only in the countries you pick | — (for example the data-processing consent Italian CVs end with, set to Italy, or a work-permit line) |
| Fixed sections | headline, summary, experience, projects, skills | Copied from the profile as they are (career-ops' `cv.locked_sections`) |
| Guidance | free text | The story to tell and house rules every CV follows (career-ops' `modes/_profile.md` and `_custom.md`) |

The country comes from the end of the posting's location, matched against country names in every UI language. The photo's shape (rounded, circle, square) is set on the photo itself, from its menu.

### Tailored CV

The **CV** tab of a posting (or of an application with a LinkedIn or Indeed posting) writes a CV for it, following
career-ops' `pdf` mode, with the AI CLI chosen in Preferences. Like career-ops' dashboard (`<<cv-json>>`), the AI
returns structured content and the server builds and checks the CV:

- The AI returns only what tailoring may change: 15-20 keywords copied from the posting, a headline, the summary,
  6-8 competency tags, each role's bullets (ranked within the role, reworded in the posting's vocabulary, each
  pointing at the bullet it rewrites), the most relevant projects, the awards worth showing, and the skills in
  lines. Names, employers, titles, dates, the roles' order, education and certifications come from the profile.
- The **length** decides how much is printed. The AI ranks every bullet of a role, told how many will print, and
  the server keeps that many from the top: a line that sets the scene (the product, a promotion) before the ones
  it introduces, a list of tools last. Projects' descriptions are tightened to about two lines; one that's still
  too long loses its last sentences, never half of one. Skills the AI leaves out as unrelated or repeated are
  left out, except those the posting names or that back one of its keywords (by name, or in the quote that shows
  the keyword); when it keeps very few, all stay.
  What isn't printed is listed under **Left out of this CV**, and stays in the profile. "Complete" prints all.
- The summary and the bullets are written without pronouns and never in the third person, the way CVs are in the
  CV's language.
- A CV in another language than the profile's also translates each role's line about the company, the skills that
  are phrases (tools keep their names) and the names of the languages spoken, checked like any other text. A
  role's line about the company that the AI reworded or translated is highlighted like a rewritten bullet. When
  the CV's language isn't the posting's, the CV tab says so: the keywords are the posting's own words. It says
  it only when the posting's language is plain from its text (its script, or enough of its common words). The
  profile's language is read by the same rule, from its sentences. A CV is a translation, and the fact check then
  lets a translated place or title through, only when the profile reads plainly as another language and holds no trace
  of the CV's (not one of its common words, not one letter of its script). Otherwise the stricter check applies.
- It reads the posting's fit score when one was finished for this profile (career-ops tailors from its evaluation
  report), and the CV guidance.
- A rewritten text that brings in a number or a name the profile doesn't hold goes back to the profile's wording
  (a bullet, a project) or is dropped (a sentence of the summary, a competency); so does a keyword the profile has
  no trace of. A headline that claims a seniority the profile doesn't show keeps the profile's. Every undone change
  is listed under **Fact check**. Locked sections are copied as they are, whatever the length.
- The keywords are classified without AI, as career-ops' `jd-skill-gap.mjs` does: a skill you list, one your
  profile's text shows, or a gap. Two spellings of one word are one word ("RESTful" and "REST"). A keyword that
  is a phrase of common words ("unit tests", "relational databases") and that the profile shows in other words
  isn't a gap when the AI quotes the profile's text that shows it and that quote is there: the chip shows the
  quote. A name (a tool, a product, an acronym, any word the posting never writes in lowercase) is never backed
  that way, and neither is a single word, which can be a tool's own name even in lowercase ("pandas", "git"):
  the profile holds it or it doesn't. A phrase may hold a name the profile itself holds ("AI-assisted
  engineering" for a profile's "AI-assisted development"), since the quote then brings in no new name, but not
  names alone ("Azure DevOps" is a product, whatever the profile holds of it). The coverage is how many of them the finished CV contains (`keyword-match.mjs`).
  A phrase counts as present when all its words stand in one same sentence, so a gap can be in the CV in the CV's
  own words ("backend" and "engineer" in one sentence, never as one phrase in the profile). The chips' colour
  says whether the CV holds the keyword: green, yellow when only the profile's text (not the skills) backs it,
  grey when the CV lacks it; the note under them names only the gaps the CV lacks.
- **Download PDF** prints the CV in the chosen template with a Chromium-family browser found on the computer
  (Chrome, Chromium, Edge, Brave, or Playwright's Chromium), headless, without network: the same engine career-ops
  prints with.
- **Preview** shows the CV's first page at once, drawn from its HTML, with the rewritten and moved texts
  highlighted, and next to its title how many pages the PDF has. Clicking it opens the **full preview**: every page
  of the PDF the download makes, one under the other, with the template picker and the Download button. Those pages
  are the PDF printed as above and drawn as images (PDFium), so the page breaks are the real ones; they carry no
  highlights. The count is asked when the tab shows the CV, the images when the full preview opens (or a moment
  before, when the pointer or focus reaches the preview). The server keeps nothing; the UI keeps each answer until
  the CV, the template, the format, the photo, its shape or the footer change.

**Settings** in the CV tab change the CV settings for that posting only (language, format, style, photo, length,
footer, fixed sections, plus guidance added to the default one); the defaults stay as set on the profile page. Language,
length, fixed sections and guidance apply from the next generation; the others change the preview and the PDF at once.

Each generation is a new version; a CV goes stale when the profile, the posting, the length or the guidance changes. A posting's own settings that steer the writing count too. A CV written before there was a length printed everything, as **Complete** does: it stays current under Complete, and is stale under the shorter ones.

### CV templates

The styles are [career-ops](https://github.com/career-ops-hq/career-ops)' HTML CV templates (MIT), copied unchanged
into `src/career_agent/cv_templates/`. `cv_render.py` fills them as career-ops' `build-cv-html.mjs` does: same
placeholders and section partials, contact row rebuilt from the fields present, empty sections removed. Profile
text is HTML-escaped; links keep only `http(s)`/`mailto` schemes; the photo must be one of the app's uploads.

| Template | Design | Suits |
|---|---|---|
| `standard` | career-ops' base: coloured headings, a rule under the header, sans-serif | Almost any application |
| `modern` | Oversized name, accent-bar headings, tinted summary panel, accent-coloured role titles | Product and tech roles |
| `compact` | Tight leading, small type, headings in a left column | Fitting a two-page history onto one page |
| `executive` | Serif, centred header, ruled small-caps headings, no colour | Banks, funds, traditional companies |
| `leadership` | Executive variant in sans-serif: name and companies in capitals | Senior and leadership applications |
| `jake` | HTML port of the "Jake's Resume" LaTeX layout | Engineering roles expecting that format |
| `ats` | One item per line, no grid, no photo | Boards that parse the CV |

All are single-column, so applicant tracking systems read them in order. **Compare styles**, on the profile page,
shows every template filled with your profile (or a sample) side by side; one opens large with its description
and can be set as the default. Previews are rendered by the server in one request and shown in sandboxed iframes,
scaled from the real page size. Profile data never reaches the template's `<head>`, so it can't end up in its CSS.

Roles at one employer are grouped the same way: the company and its span once, then each
role with its own dates; a place all the roles share is written once. The `ats` template
keeps one block per role, company included, for parsers.

Core competencies appear only in tailored CVs. Interests are printed by the `standard` template only, as in
career-ops; the `ats` template gets the competencies as a skills line, as career-ops' `ats-payload.mjs` folds them.
Text wrapped in `**…**` is bold.

### Chat about a posting

A posting's sheet, and its application's, has a **Chat** tab: questions about the posting (a technology it asks
for, how the profile meets it, how to prepare), answered by the AI engine with the posting, the profile (without
name, contact details or links) and the posting's last fit score in front of it, plus the conversation so far
(its latest messages). There is one conversation per posting, the same from either sheet, before and after the
posting is saved (its key is the posting's, `posting:linkedin:<id>`, never its address); one for an application
without a link is that application's. The AI reads the saved posting when there is one, else the application's
copy. Removing an application removes its conversation, unless its posting is saved: then it stays with the
posting.

The AI runs like a score: without any tool, so it can't look anything up on the web (it says so when asked about
anything recent) and the posting's text can't make it do anything but answer; it never changes the profile, the
CV or the score. One answer at a time per posting, three at once at most; an answer can be stopped and a failed
one asked again. Questions take up to 2,000 characters, answers up to 8,000.

A message starting with `/` opens the commands above the box (arrows to choose, Enter, a click or Tab to
complete, Escape to close); one written out in full runs on Enter, so a command takes two Enters from `/cle`:

| Command | Does |
|---|---|
| `/compact` | The AI summarizes the conversation so far; from there the next questions go with the summary instead of the messages before it (still shown, under a divider that unfolds the summary). Only when something was answered since the last summary |
| `/clear` | Deletes the conversation at once, without asking, like a terminal's; it runs from the send button too |

### AI engines

The import doesn't use an API key. It runs an AI CLI that is installed and signed in on the computer, so the
user's own subscription pays for it:

| Engine | Command | Sign-in check |
|---|---|---|
| Claude Code | `claude -p` | `claude auth status` |
| Codex | `codex exec` | `codex login status` |

**Preferences → AI engine** lists both, with their sign-in state and plan, and sets the default engine and model.
Without a choice, the first connected engine is used. If the chosen engine is signed out, the import says so
instead of switching engine.

Each run is isolated, because a CV is untrusted input:

- **Claude Code**: no tools (`--tools ""`); `--safe-mode`, so no hooks, plugins, MCP servers or CLAUDE.md; no saved
  session.
- **Codex**: every command-running, code, browser and app feature disabled, web search off, read-only sandbox,
  user config and rules ignored, no saved session.

Both run in an empty temporary directory and receive the CV inside `<cv>` tags, with the instruction to treat it as
data. Their output is validated against the schema before it becomes a draft.

## Languages

The UI is in Italian, English, German, Spanish, French, Portuguese, Dutch, Turkish, Russian, Indonesian, Chinese, Japanese and Korean (**Preferences**, ⌘/Ctrl+,). CVs can be written in the same 13 languages. The choice is stored in the browser; the
first visit uses the browser's language when supported, Italian otherwise. The server phrases its errors and
progress messages in the language the UI sends as `Accept-Language`; an import keeps the language it started with.

## Data on disk

Everything lives in `data/` (git-ignored):

| Path | Contents |
|---|---|
| `data/jobs.db` | SQLite database: the postings you opened or hid, saved searches, board budgets and pauses, settings, profile |
| `data/documents/` | Uploaded CVs, named by their SHA-256 |
| `data/profile-files/` | Photos and attachments |
| `data/server.lock` · `data/server.log` | Held by the running server, so there's only one · the log of a server `career-agent api` started |

Profile tables:

| Table | Rows |
|---|---|
| `profile_revisions` | One per save; the latest is the profile |
| `profile_drafts` | Imports: running, waiting for review, failed, confirmed or discarded |
| `documents` | Uploaded CVs and their extracted text |
| `profile_files` | Photos and attachments. Files the profile no longer uses are deleted after the next save |
| `profile_reviews` | AI reviews and their suggestions, with whether each was applied or dismissed |
| `job_scores` | Fit scores, one row per run, with the profile revision scored |
| `job_cvs` | Tailored CVs, one row per run: the CV's content as a profile, keywords, checks, and the AI's raw answer |
| `chat_messages` | Conversations about a posting: questions and answers, with each answer's status and the AI's raw answer |

### Upgrades

The database carries its schema version. A server whose code is newer migrates it at start, after copying the
file next to itself as `data/jobs.before-v<N>-<time>.db` (N the first version the migration writes; the last
three copies are kept). Each step of a migration and its version are written in one transaction, so a step
that fails leaves the database as it was and the server doesn't start. A database newer than the code (written
by a later version, then the code went back) stops the start too, untouched: run the code that wrote it, or put
back the copy. A database older than v17 isn't migrated (the earlier steps were dropped) and stops the start:
move it away to start with a new one.

To put a copy back: stop the server, `cp data/jobs.before-v<N>-<time>.db data/jobs.db`, and run the code from
before version N.

To try a migration on a copy before the real database meets it:

```bash
mkdir -p /tmp/ca-copy && cp data/jobs.db /tmp/ca-copy/
CAREER_AGENT_DATA=/tmp/ca-copy uv run python -m career_agent.migrations --check
```

It prints the rows of each table before and after, the version reached and SQLite's integrity check. It refuses
the default folder and one a running server holds. The copy holds your data: delete it afterwards.

**Start over** on the profile page deletes the profile, drafts, reviews, CVs, attachments and the conversations
about postings. Postings and saved searches
are unaffected.

## Development

```bash
uv run career-agent            # API and built UI on :8000
cd web && npm run dev          # UI with hot reload on :5173, proxies /api to :8000
```

| | Backend | Frontend (`web/`) |
|---|---|---|
| Tests | `uv run pytest` | `npm test` |
| Lint | `uv run ruff check src tests` | `npm run lint` |
| Format | `uv run ruff format src tests` | — |
| Types | — | `npx tsc -b` |
| Dead code | `uv run vulture` | `npm run knip` |

`scripts/check.sh` runs all of them, as CI does on every pull request (`.github/workflows/ci.yml`). The
`.githooks/pre-commit` hook (turned on with `git config core.hooksPath .githooks`) runs the backend lint and
format checks and stops a commit whose added lines hold a term listed in `.git/info/personal-patterns`, a file
git never commits: your name, email, employers, one per line.

Dead code fails the check. A name vulture can't see used (read by a library, or sent as JSON) goes in
`scripts/vulture_whitelist.py` with its reason; a name nothing reads is deleted. knip leaves out the exports of
`web/src/components/ui/` (shadcn/ui's components, kept whole), not their files.

The backend tests never call the boards, the geocoding API, the ECB or the AI CLIs, and each test gets its own
database.

The fact checks of the tailored CV have a regression corpus (`tests/corpus/`, `tests/test_corpus.py`): invented
profiles in eight languages and six professions, and cases with a posting, an answer of the AI written by hand
and a snapshot of what the checks made of it. Besides the snapshots, a profile's own texts must raise nothing,
and a number, a tool or an employer put into each bullet must bring the profile's bullet back; the combinations
that let it through today are `xfail`, each with its cause, and a case's `known` says where its result is wrong.
A change to the heuristics adds its case first; `uv run pytest tests/test_corpus.py --update-corpus` writes the
snapshots again, and each changed line is explained in the commit.

The answers the UI reads most (applications, the selection, the export preview, a conversation, a score, a CV,
the search results) are kept as examples in `tests/contract/*.json`, made by `tests/test_contract.py` from
invented data with the clock fixed. `web/src/lib/contract.test.ts` gives them to the UI's types, so a field the
server renames, removes or sends as another type fails `pytest` and then `tsc -b`. After a change on purpose,
`uv run pytest tests/test_contract.py --update-contract` writes them again, and the UI's types follow. A refused
request reaches the UI as an `ApiError`: the server's message and the HTTP status.

### Invariants

What a change must keep true; a review checks a change against this list.

- **Every fact has one column and one writer.** A fact two pieces of code write, or that one column stands for
  until another one changes it, is a bug waiting for its race.
- **Every rule has one owner.** The browser shows what the server decides; it doesn't work the same rule out
  again in TypeScript.
- **A read, decide, write sequence runs in one `db.write()`** (`BEGIN IMMEDIATE`), never on two connections;
  inside it only SQL.
- **Heuristics refuse when unsure.** A fact check that lets an invented fact through is the defect; one that
  undoes a true rewording is a nuisance.

| Fact or rule | Where it lives | Its only writer or owner |
|---|---|---|
| The schema's version | `PRAGMA user_version` | `migrations.py`: one step per version, never edited once merged, never backwards |
| An application's status | The last row of `application_events` | `applications.py` |
| When a posting was first opened in the app | `jobs.opened_at` (NULL: only saved for an application) | `db.mark_opened`, called when a posting is opened (not for an application) or pasted on the postings' page |
| When a posting was saved | `jobs.first_seen`, never rewritten | `db.save_job` |
| Which conversation a message belongs to | `chat_messages.subject`: `posting:<posting key>`, or `application:<id>` without a link; never changes | `chat.subject_key` |
| A posting's key | `links.posting_key` (`applications.key` and `jobs.key` store it; `jobs.key` isn't unique: a posting saved under two addresses stays two rows, the first saved is the one found) | `links.py`; `web/src/lib/job-link.ts` `postingKey` is the same rule, for addresses only |
| When an application was sent; where it came from; where a posting without one stopped | `sentAt`, `origin` (`GET /api/applications`), `exit` (`GET /api/applications/selection`) | `applications.py`; the chart and the export read them |
| A CV in the profile's own language gets the strict fact check | `facts.Known.translated_to` | The translated check only when the profile holds no trace of the CV's language (`lang.traces`), however its language reads |
| The language a posting or a profile is written in | Read from the text each time, never stored | `lang.detect`: a CV "in the posting's language", the note under a CV in another one, whether a CV is a translation for the fact check |
| Which applications an export holds, how many, and how each cell reads | The request (`ExportRequest`) | `export.py`: the file and the dialog's preview (`POST /api/applications/export/preview`) come from the same selection and cell writer |
| A background run's state (`running` → `ready`, `failed` or `cancelled`) | The run's row (`job_scores`, `job_cvs`, `chat_messages`, `profile_drafts`, `profile_reviews`) | The run's own thread, each write conditional on the state it expects (`db._update_run`); the server's start marks every `running` one `failed` |

### Layout

```
src/career_agent/
  app.py       FastAPI app: mounts the routers, serves the built UI
  cli.py       `career-agent api`: the API from a terminal, starting the server and following jobs
  datalock.py  One server per data directory: the lock the running server holds
  routes/      The JSON API, one router per area: jobs, search, applications, fit, cv, chat, profile, ai
  workers.py   The background workers (search, import, review, scores, CVs), one of each
  schema.py    API model base; the AI answers' JSON schemas generated from their models, and read back with them
  query.py     The query model: search plan and the filters on what the boards return
  scraper.py   Runs a search plan in the background: pacing, budgets, back-off
  feed.py      The boards' list pages, cached in memory, merged into what a search shows
  boards.py    LinkedIn and Indeed through JobSpy: one list page per request; one posting by its id
  job_link.py  Opening a posting (from the list or a link) within the boards' limits: what stores it
  db.py        SQLite schema and queries
  migrations.py  Schema versions: one step per version from v17, copies, checks
  geo.py       City autocomplete and English names for the boards
  fx.py        ECB exchange rates
  profile.py   Profile model, CV reading, import pipeline, CV preferences
  review.py    AI review of the profile: prompt, schema, checks against new facts
  score.py     Fit score of a posting: preferences, prompt, schema, checks, bands
  chat.py      Conversation about a posting: which one, its context, prompt, checks
  tailor.py    CV tailored to a posting: prompt, schema, fact and keyword checks
  facts.py     What the profile says: tells a rephrasing from a new number or name
  pdf.py       HTML to PDF with a local Chromium-family browser
  links.py     What a posting's link says: its board and id, its key (no database, no request)
  applications.py  Applications: history, notes, posting copies, when sent, where each came from
  export.py    The applications as an Excel or CSV file: which ones, the columns asked
  runs.py      Background AI runs (import, review, score, CV, chat): one class, one at a time per key, cancellable
  cv_render.py career-ops CV templates filled with the profile
  cv_templates/ the templates, copied from career-ops
  ai.py        AI CLI detection, settings and isolated runs
  i18n.py      Server messages in it/en/de/ko; i18n_extra.py the other nine languages
web/           React UI, see web/README.md
tests/
```

### API

| Method and path | |
|---|---|
| `POST /api/feed` | What a query shows (`order`): the cached board pages, filtered and merged; never asks a board. With each board's requests left |
| `POST /api/search` | Read the first page of a query's searches not cached (`?order=relevant\|recent`; `more=true`: the next page of each; `force=true`: the first pages again) |
| `GET /api/status` · `POST /api/cancel` | Progress of the running search · stop it |
| `GET/POST /api/saved` · `DELETE /api/saved/{id}` · `POST /api/saved/{id}/run` | Saved searches |
| `GET /api/places?q=` | City suggestions: the city and region in the UI's language, the country by its code (the UI names it) |
| `POST /api/jobs/open` | Open a posting (from the list or a link) and store it: from the database or the cached Indeed list when possible, else read from its board. `for_application`: read for an application (to add it, or on its sheet), so not opened before applying |
| `POST /api/jobs/paste` | A posting the board wouldn't show, saved under its link from the text the user copied |
| `GET/POST/DELETE /api/dismissed` | Postings hidden from the results (`url`; the list holds only links) · hide one · show it again (`?url=`) |
| `GET/PUT /api/ai` | AI engines found, saved choice |
| `GET/PUT /api/cv/preferences` | CV language, format, style, photo, footer, fixed sections, guidance |
| `GET /api/jobs/cv?url=` · `POST /api/jobs/cv` · `DELETE /api/jobs/cv?url=` | A posting's tailored CV (and the last finished one), with `postingLanguage` (`{"language": "de"` or `null`, `"sure": bool}`) · start (`language`: one of the 13 codes, or `job` for the posting's, which the server resolves: English when `null`) · cancel |
| `GET/PUT /api/jobs/cv/settings` | A posting's own CV settings (each one set replaces the default for it only) |
| `POST /api/jobs/cv/pdf` · `GET /api/jobs/cv/count` | The last finished CV as a PDF, in a template and format · postings with a CV |
| `POST /api/jobs/cv/pages` | The same PDF's pages: `count`, and with `images` (default true) the first 12 as PNG data URLs (`pages`, 1600 px wide) and the first one's `width`/`height`. Same body and errors as the PDF |
| `POST /api/cv/preview` | CV templates filled with a profile (or the sample) as HTML, several per request; optional highlighted texts |
| `GET/PUT/DELETE /api/profile` | Profile and open draft · save · delete everything |
| `POST /api/profile/import` | Start an import (multipart: `file` or `text`) |
| `PUT/DELETE /api/profile/draft` · `POST /api/profile/draft/confirm` · `POST /api/profile/draft/retry` | Review an import |
| `POST /api/profile/files` · `GET /api/profile/files/{id}` | Photos and attachments |
| `GET/POST/DELETE /api/profile/review` · `PATCH /api/profile/review/suggestions/{id}` | Latest AI review · start · cancel · mark a suggestion applied or dismissed |
| `GET /api/jobs/score?url=` · `POST /api/jobs/score` · `DELETE /api/jobs/score?url=` | A posting's fit score (and the last finished one) · start · cancel |
| `GET/POST/DELETE /api/chat` · `POST /api/chat/compact` · `DELETE /api/chat/answer` | A posting's conversation, the same for a posting and its application (`subject`: its key) (`?url=` a saved posting or `?application=` an id; `POST` takes them in the body, with `text` to ask) · ask (202: the answer runs; `running` until it's in) · clear · compact (202: a `summary` message runs; 400 with nothing new to summarize) · stop the answer |
| `GET/POST /api/applications` · `PATCH/DELETE /api/applications/{id}` | Applications, each with `sentAt` (when sent, else added) and `origin` (`opened`: its posting opened in the app by then; `scored`: and scored by then; neither: added by hand) · track a posting (`created: false` when already tracked) · status, notes or posting copy · remove |
| `GET /api/applications/selection` | The postings opened in the app and never tracked (`url`, `site`, `title`, `company`, `location`, the latest `score` and `decision`), each with where it stopped (`exit`: `dismissed`, `undecided` or `unscored`), whether it was ever `scored`, and the date that puts it in a period (`at`: hidden, else last scored, else opened) |
| `POST /api/applications/export` | The applications as a file (`{"columns": [...], "format": "xlsx"\|"csv", "from": "YYYY-MM-DD", "to": "YYYY-MM-DD", "tz": "Europe/Rome", "statuses": [...], "q": "", "history": false}`): sent within the days (in `tz`), current status in `statuses` (every one but `saved` if missing), matching `q`; 404 when none does, 422 when `from` is after `to` |
| `POST /api/applications/export/preview` | What the same request's file holds, before it is made: `{"count", "statuses": {status: n}, "header": [...], "rows": [[...]]}`; `statuses` counts the applications within the days and `q` by their current status, whichever `statuses` asks for; `rows` are the first 3, each cell as the file shows it in the request's language. `columns` may be empty here (the counts still come) |
| `PATCH /api/applications/{id}/events/{event_id}` | Date a status of the history again (`{"at": ISO}`): 422 in the future or out of order |
| `DELETE /api/applications/{id}/events/{event_id}` | Take a status out of the history (one set by mistake); the application comes back. 422 for its only status |
| `GET /api/jobs/saved?url=` | A saved posting by its link, without asking the board |
| `GET/PUT /api/score/preferences` | What the fit score reads whatever the search: dealbreakers and a note |
| `POST /api/jobs/match` | How a saved posting meets each condition of a search |

## Known limitations

- Excluding title words (`Query.title_none`) is supported by the API but not exposed in the UI.
- A LinkedIn posting shows no salary, employment type or work mode (unless its title or place says) until it's
  opened: the list card doesn't have them.
- Whether Indeed's app API takes the date sort is undocumented; the app falls back to relevance if it doesn't.
- The search cache lives in memory: a restart empties it, so the next search reads the boards again.
- Importing a CV replaces the profile on confirm; it doesn't merge with what's there.
- Only Claude Code and Codex are supported as AI engines.
- Errors reported by the AI CLIs are shown in the CLI's language, usually English.
- The fact check is stricter than career-ops' `verify-cv-facts.mjs`: any number or name-shaped word missing from
  the profile undoes the change, so a rewording that is true but uses a term the profile lacks is undone too. Add
  the term to the profile when it's true.
- Roles keep their titles in the profile's language when the CV is written in another one.
- PDF export needs a Chromium-family browser on the computer.
