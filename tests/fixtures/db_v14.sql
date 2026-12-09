-- A database at schema v14, as the code at v14 wrote it, with invented rows in every table.
-- Never edited: migrations from v14 are tested from it (tests/test_migrations.py). The next
-- version's fixture is this one migrated, dumped and reviewed (db_v15.sql, ...).
-- Every name, company and text is invented.
CREATE TABLE jobs (
    url         TEXT PRIMARY KEY,
    site        TEXT NOT NULL,
    title       TEXT NOT NULL,
    company     TEXT,
    location    TEXT,
    work_mode   TEXT NOT NULL,      -- onsite | hybrid | remote | unknown (inferred from text)
    job_type    TEXT,               -- ",fulltime,contract," (query.JobType tokens), NULL = not stated
    date_posted TEXT,               -- YYYY-MM-DD
    min_amount  REAL,               -- annualised
    max_amount  REAL,
    currency    TEXT,
    description TEXT,
    first_seen  TEXT NOT NULL,
    last_seen   TEXT NOT NULL,
    places      TEXT,               -- ",geo:1,*,": where the searches that found it looked
    by_hand     INTEGER NOT NULL DEFAULT 0  -- v14: saved by adding its application, never opened before
);
CREATE TABLE board_requests (
    site     TEXT NOT NULL,
    made_at  TEXT NOT NULL,         -- UTC ISO, when the search ended
    requests INTEGER NOT NULL       -- HTTP requests that search made
);
CREATE INDEX board_requests_at ON board_requests(site, made_at);
CREATE TABLE board_pauses (
    site  TEXT PRIMARY KEY,         -- a board that throttled us is left alone until then
    until TEXT NOT NULL,            -- UTC ISO
    strikes INTEGER NOT NULL DEFAULT 1  -- pauses in a row, each one longer
);
CREATE TABLE saved_searches (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    name        TEXT NOT NULL UNIQUE,
    query       TEXT NOT NULL,      -- JSON of career_agent.query.Query
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL,
    last_run_at TEXT
);
CREATE TABLE settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL             -- JSON
);
CREATE TABLE documents (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    sha256      TEXT NOT NULL UNIQUE,
    filename    TEXT,               -- NULL for pasted text
    mime        TEXT NOT NULL,
    path        TEXT NOT NULL,      -- relative to the data directory
    text        TEXT NOT NULL,      -- what the AI read
    uploaded_at TEXT NOT NULL
);
CREATE TABLE profile_revisions (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    data        TEXT NOT NULL,      -- JSON of career_agent.profile.Profile; the latest row is the profile
    source      TEXT NOT NULL,      -- manual | import
    document_id INTEGER REFERENCES documents(id) ON DELETE SET NULL,
    created_at  TEXT NOT NULL
);
CREATE TABLE profile_drafts (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    document_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    status      TEXT NOT NULL,      -- running | ready | failed | confirmed | discarded
    provider    TEXT NOT NULL,
    model       TEXT,               -- NULL: the CLI's default
    data        TEXT,               -- JSON Profile, once ready (edited while reviewing)
    raw         TEXT,               -- the AI's answer as it came, for debugging
    error       TEXT,
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL
);
CREATE TABLE profile_reviews (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    revision_id INTEGER REFERENCES profile_revisions(id) ON DELETE CASCADE,  -- what was reviewed
    status      TEXT NOT NULL,      -- running | ready | failed | cancelled
    provider    TEXT NOT NULL,
    model       TEXT,
    suggestions TEXT,               -- JSON list of review.Suggestion, once ready
    dropped     INTEGER NOT NULL DEFAULT 0,  -- the AI's suggestions that failed the checks
    raw         TEXT,               -- the AI's answer as it came, for debugging
    error       TEXT,
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL
);
CREATE TABLE job_scores (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    url         TEXT NOT NULL REFERENCES jobs(url) ON DELETE CASCADE,
    revision_id INTEGER REFERENCES profile_revisions(id) ON DELETE CASCADE,  -- the profile scored
    inputs      TEXT NOT NULL,      -- score.fingerprint: the posting's text and the score preferences
    status      TEXT NOT NULL,      -- running | ready | failed | cancelled
    provider    TEXT NOT NULL,
    model       TEXT,
    value       REAL,               -- 1.0-5.0, once ready
    decision    TEXT,               -- score.Decision, once ready
    result      TEXT,               -- JSON of score.Result, once ready
    raw         TEXT,               -- the AI's answer as it came, for debugging
    error       TEXT,
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL
);
CREATE INDEX job_scores_url ON job_scores(url, id);
CREATE TABLE job_cvs (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    url         TEXT NOT NULL REFERENCES jobs(url) ON DELETE CASCADE,
    revision_id INTEGER REFERENCES profile_revisions(id) ON DELETE CASCADE,  -- the profile tailored
    inputs      TEXT NOT NULL,      -- tailor.fingerprint: the posting's text and the CV settings
    language    TEXT NOT NULL,      -- the CV's language (cv_render.CvLanguage)
    status      TEXT NOT NULL,      -- running | ready | failed | cancelled
    provider    TEXT NOT NULL,
    model       TEXT,
    result      TEXT,               -- JSON of tailor.Result, once ready
    raw         TEXT,               -- the AI's answer as it came, for debugging
    error       TEXT,
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL
);
CREATE INDEX job_cvs_url ON job_cvs(url, id);
CREATE TABLE chat_messages (   -- v14: conversations about a posting
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    subject     TEXT NOT NULL,      -- a saved posting's url, or "application:<id>" for one without
    role        TEXT NOT NULL,      -- user | assistant | summary (what the AI keeps of the earlier messages)
    text        TEXT NOT NULL,      -- an assistant's: '' until ready
    status      TEXT NOT NULL,      -- user: ready; assistant: running | ready | failed | cancelled
    provider    TEXT,
    model       TEXT,
    raw         TEXT,               -- the AI's answer as it came, for debugging
    error       TEXT,
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL
);
CREATE INDEX chat_messages_subject ON chat_messages(subject, id);
CREATE TABLE applications (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    key              TEXT,              -- applications.posting_key; NULL without a link
    url              TEXT NOT NULL,     -- the board's canonical address, a page, or ""
    site             TEXT NOT NULL,     -- linkedin | indeed | other
    title            TEXT NOT NULL,
    company          TEXT NOT NULL,
    location         TEXT NOT NULL,
    posting          TEXT,              -- the posting's text as it was when added
    posting_saved_at TEXT,
    notes            TEXT NOT NULL,     -- the user's own
    cv               TEXT,              -- the CV template sent, if known
    created_at       TEXT NOT NULL,
    updated_at       TEXT NOT NULL
);
CREATE UNIQUE INDEX applications_key ON applications(key) WHERE key IS NOT NULL;
CREATE TABLE application_events (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    application_id INTEGER NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
    status         TEXT NOT NULL,       -- applications.Status
    at             TEXT NOT NULL
);
CREATE INDEX application_events_app ON application_events(application_id, id);
CREATE TABLE dismissed (   -- v13: postings the user hid from the results
    url           TEXT PRIMARY KEY,
    site          TEXT,
    title         TEXT,
    company       TEXT,
    dismissed_at  TEXT NOT NULL
);
CREATE TABLE profile_files (
    id          TEXT PRIMARY KEY,   -- random, used in the URL
    filename    TEXT,
    mime        TEXT NOT NULL,
    path        TEXT NOT NULL,      -- relative to the data directory
    created_at  TEXT NOT NULL
);

-- Postings: opened from the list; saved by adding its application (by_hand = 1); added for
-- an application and opened afterwards (by_hand back to 0, first_seen the opening); opened
-- and scored, no application; opened only.
INSERT INTO jobs VALUES ('https://www.linkedin.com/jobs/view/4100000001', 'linkedin', 'Backend Engineer', 'Northwind Labs', 'Zurich, Switzerland', 'hybrid', ',fulltime,', '2026-10-28', 110000.0, 130000.0, 'CHF', 'We build data services in Python and Go.', '2026-11-02T09:00:00+00:00', '2026-11-02T09:00:00+00:00', ',geo:2657896,', 0);
INSERT INTO jobs VALUES ('https://www.linkedin.com/jobs/view/4100000002', 'linkedin', 'Platform Engineer', 'Fabrikam AG', 'Basel, Switzerland', 'onsite', NULL, NULL, NULL, NULL, NULL, 'Kubernetes and Terraform for our platform team.', '2026-11-03T10:00:00+00:00', '2026-11-03T10:00:00+00:00', NULL, 1);
INSERT INTO jobs VALUES ('https://ch.indeed.com/viewjob?jk=0123456789abcdef', 'indeed', 'Site Reliability Engineer', 'Contoso Systems', 'Bern, Switzerland', 'remote', ',fulltime,', '2026-11-01', 100000.0, NULL, 'CHF', 'On-call rotations, Prometheus, Linux.', '2026-11-06T08:00:00+00:00', '2026-11-06T08:00:00+00:00', NULL, 0);
INSERT INTO jobs VALUES ('https://www.linkedin.com/jobs/view/4100000004', 'linkedin', 'Data Engineer', 'Tailspin Analytics', 'Lausanne, Switzerland', 'hybrid', ',contract,', NULL, NULL, NULL, NULL, 'Spark pipelines for retail data.', '2026-11-04T15:30:00+00:00', '2026-11-04T15:30:00+00:00', ',*,', 0);
INSERT INTO jobs VALUES ('https://www.linkedin.com/jobs/view/4100000005', 'linkedin', 'Python Developer', 'Wingtip Software', 'Geneva, Switzerland', 'unknown', NULL, NULL, NULL, NULL, NULL, '', '2026-11-05T11:00:00+00:00', '2026-11-05T11:00:00+00:00', NULL, 0);

INSERT INTO board_requests VALUES ('linkedin', '2026-11-02T08:55:00+00:00', 4);
INSERT INTO board_requests VALUES ('indeed', '2026-11-06T07:59:00+00:00', 2);
INSERT INTO board_pauses VALUES ('indeed', '2026-11-06T20:00:00+00:00', 2);
INSERT INTO saved_searches VALUES (1, 'zurich python', '{"title_any": ["python"]}', '2026-11-01T18:00:00+00:00', '2026-11-02T08:50:00+00:00', '2026-11-02T08:55:00+00:00');
INSERT INTO settings VALUES ('ai', '{"provider": "claude", "model": null}');
INSERT INTO settings VALUES ('cv_prefs', '{"language": "job", "format": "a4"}');
INSERT INTO settings VALUES ('score_prefs', '{"dealbreakers": ["no relocation"], "note": ""}');
INSERT INTO settings VALUES ('cv_overrides:https://www.linkedin.com/jobs/view/4100000001', '{"length": "compact"}');

INSERT INTO documents VALUES (1, 'aaaa000000000000000000000000000000000000000000000000000000000001', 'cv.pdf', 'application/pdf', 'documents/aaaa000000000000000000000000000000000000000000000000000000000001.pdf', 'Jane Roe. Backend engineer at Lumen Data, 2020-2026. Python, Go, PostgreSQL.', '2026-10-30T12:00:00+00:00');
INSERT INTO profile_revisions VALUES (1, '{"name": "Jane Roe", "headline": "Backend engineer"}', 'import', 1, '2026-10-30T12:05:00+00:00');
INSERT INTO profile_revisions VALUES (2, '{"name": "Jane Roe", "headline": "Backend engineer, Python and Go"}', 'manual', NULL, '2026-10-31T09:00:00+00:00');
INSERT INTO profile_drafts VALUES (1, 1, 'confirmed', 'claude', NULL, '{"name": "Jane Roe"}', '{}', NULL, '2026-10-30T12:00:30+00:00', '2026-10-30T12:05:00+00:00');
INSERT INTO profile_reviews VALUES (1, 2, 'ready', 'claude', NULL, '[{"id": "s1", "text": "Name the databases you ran.", "state": "open"}]', 0, '{}', NULL, '2026-10-31T09:10:00+00:00', '2026-10-31T09:12:00+00:00');
INSERT INTO profile_files VALUES ('f0a1b2c3', 'photo.jpg', 'image/jpeg', 'profile-files/f0a1b2c3.jpg', '2026-10-31T09:01:00+00:00');

-- Scores and CVs, in their states.
INSERT INTO job_scores VALUES (1, 'https://www.linkedin.com/jobs/view/4100000001', 2, 'fp-1', 'failed', 'claude', NULL, NULL, NULL, NULL, NULL, 'the AI CLI stopped', '2026-11-02T09:05:00+00:00', '2026-11-02T09:06:00+00:00');
INSERT INTO job_scores VALUES (2, 'https://www.linkedin.com/jobs/view/4100000001', 2, 'fp-1', 'ready', 'claude', NULL, 4.2, 'apply', '{"score": 4.2, "decision": "apply"}', '{}', NULL, '2026-11-02T09:10:00+00:00', '2026-11-02T09:12:00+00:00');
INSERT INTO job_scores VALUES (3, 'https://www.linkedin.com/jobs/view/4100000004', 2, 'fp-4', 'ready', 'codex', 'gpt-5', 2.1, 'skip', '{"score": 2.1, "decision": "skip"}', '{}', NULL, '2026-11-04T15:40:00+00:00', '2026-11-04T15:42:00+00:00');
INSERT INTO job_scores VALUES (4, 'https://ch.indeed.com/viewjob?jk=0123456789abcdef', 2, 'fp-3', 'cancelled', 'claude', NULL, NULL, NULL, NULL, NULL, NULL, '2026-11-06T08:10:00+00:00', '2026-11-06T08:10:30+00:00');
INSERT INTO job_cvs VALUES (1, 'https://www.linkedin.com/jobs/view/4100000001', 2, 'cv-fp-1', 'en', 'ready', 'claude', NULL, '{"profile": {"name": "Jane Roe"}}', '{}', NULL, '2026-11-02T09:20:00+00:00', '2026-11-02T09:23:00+00:00');
INSERT INTO job_cvs VALUES (2, 'https://ch.indeed.com/viewjob?jk=0123456789abcdef', 2, 'cv-fp-3', 'de', 'failed', 'claude', NULL, NULL, NULL, 'unreadable answer', '2026-11-06T08:20:00+00:00', '2026-11-06T08:21:00+00:00');

-- Applications: opened before applying, with a history; saved by the add; added and opened
-- later; without a link; on a site that isn't a board.
INSERT INTO applications VALUES (1, 'linkedin:4100000001', 'https://www.linkedin.com/jobs/view/4100000001', 'linkedin', 'Backend Engineer', 'Northwind Labs', 'Zurich, Switzerland', 'We build data services in Python and Go.', '2026-11-02T09:30:00+00:00', 'Referred by a former colleague.', 'standard', '2026-11-02T09:30:00+00:00', '2026-11-09T10:00:00+00:00');
INSERT INTO applications VALUES (2, 'linkedin:4100000002', 'https://www.linkedin.com/jobs/view/4100000002', 'linkedin', 'Platform Engineer', 'Fabrikam AG', 'Basel, Switzerland', 'Kubernetes and Terraform for our platform team.', '2026-11-03T10:00:00+00:00', '', NULL, '2026-11-03T10:00:00+00:00', '2026-11-03T10:00:00+00:00');
INSERT INTO applications VALUES (3, 'indeed:0123456789abcdef', 'https://ch.indeed.com/viewjob?jk=0123456789abcdef', 'indeed', 'Site Reliability Engineer', 'Contoso Systems', 'Bern, Switzerland', 'On-call rotations, Prometheus, Linux.', '2026-11-04T07:00:00+00:00', '', NULL, '2026-11-04T07:00:00+00:00', '2026-11-12T16:00:00+00:00');
INSERT INTO applications VALUES (4, NULL, '', 'other', 'Engineering Manager', 'Adventure Works', 'Zug, Switzerland', NULL, NULL, 'Sent by email to the hiring manager.', NULL, '2026-11-07T12:00:00+00:00', '2026-11-07T12:00:00+00:00');
INSERT INTO applications VALUES (5, 'careers.example.org/jobs/77', 'https://careers.example.org/jobs/77', 'other', 'Staff Engineer', 'Example Org', 'Remote', 'Distributed systems, Rust.', '2026-11-08T08:00:00+00:00', '', NULL, '2026-11-08T08:00:00+00:00', '2026-11-08T08:00:00+00:00');
INSERT INTO application_events VALUES (1, 1, 'saved', '2026-11-02T09:30:00+00:00');
INSERT INTO application_events VALUES (2, 1, 'applied', '2026-11-03T08:00:00+00:00');
INSERT INTO application_events VALUES (3, 1, 'interview', '2026-11-09T10:00:00+00:00');
INSERT INTO application_events VALUES (4, 2, 'applied', '2026-11-03T10:00:00+00:00');
INSERT INTO application_events VALUES (5, 3, 'applied', '2026-11-04T07:00:00+00:00');
INSERT INTO application_events VALUES (6, 3, 'rejected', '2026-11-12T16:00:00+00:00');
INSERT INTO application_events VALUES (7, 4, 'applied', '2026-11-07T12:00:00+00:00');
INSERT INTO application_events VALUES (8, 5, 'saved', '2026-11-08T08:00:00+00:00');

-- Conversations: under a saved posting's url; under an application with a link and no saved
-- posting; under one without a link; the same posting under both keys (asked on the
-- application's sheet, then on the posting's once it was saved); an application since
-- removed.
INSERT INTO chat_messages VALUES (1, 'https://www.linkedin.com/jobs/view/4100000001', 'user', 'Which of my projects fits best?', 'ready', NULL, NULL, NULL, NULL, '2026-11-02T09:40:00+00:00', '2026-11-02T09:40:00+00:00');
INSERT INTO chat_messages VALUES (2, 'https://www.linkedin.com/jobs/view/4100000001', 'assistant', 'The ingestion service at Lumen Data.', 'ready', 'claude', NULL, '{}', NULL, '2026-11-02T09:40:01+00:00', '2026-11-02T09:41:00+00:00');
INSERT INTO chat_messages VALUES (3, 'application:5', 'user', 'Is Rust a must?', 'ready', NULL, NULL, NULL, NULL, '2026-11-08T08:10:00+00:00', '2026-11-08T08:10:00+00:00');
INSERT INTO chat_messages VALUES (4, 'application:5', 'assistant', '', 'failed', 'claude', NULL, NULL, 'the AI CLI stopped', '2026-11-08T08:10:01+00:00', '2026-11-08T08:11:00+00:00');
INSERT INTO chat_messages VALUES (5, 'application:4', 'user', 'What should I ask the manager?', 'ready', NULL, NULL, NULL, NULL, '2026-11-07T12:30:00+00:00', '2026-11-07T12:30:00+00:00');
INSERT INTO chat_messages VALUES (6, 'application:4', 'assistant', 'Ask how the team plans its quarters.', 'ready', 'claude', NULL, '{}', NULL, '2026-11-07T12:30:01+00:00', '2026-11-07T12:31:00+00:00');
INSERT INTO chat_messages VALUES (7, 'application:3', 'user', 'How long is the on-call?', 'ready', NULL, NULL, NULL, NULL, '2026-11-05T09:00:00+00:00', '2026-11-05T09:00:00+00:00');
INSERT INTO chat_messages VALUES (8, 'application:3', 'assistant', '', 'cancelled', 'claude', NULL, NULL, NULL, '2026-11-05T09:00:01+00:00', '2026-11-05T09:00:20+00:00');
INSERT INTO chat_messages VALUES (9, 'https://ch.indeed.com/viewjob?jk=0123456789abcdef', 'user', 'And the salary range?', 'ready', NULL, NULL, NULL, NULL, '2026-11-06T08:30:00+00:00', '2026-11-06T08:30:00+00:00');
INSERT INTO chat_messages VALUES (10, 'https://ch.indeed.com/viewjob?jk=0123456789abcdef', 'assistant', 'From 100,000 CHF.', 'ready', 'claude', NULL, '{}', NULL, '2026-11-06T08:30:01+00:00', '2026-11-06T08:31:00+00:00');
INSERT INTO chat_messages VALUES (11, 'application:9', 'user', 'Should I follow up?', 'ready', NULL, NULL, NULL, NULL, '2026-11-01T10:00:00+00:00', '2026-11-01T10:00:00+00:00');

INSERT INTO dismissed VALUES ('https://www.linkedin.com/jobs/view/4100000099', 'linkedin', 'Junior Tester', 'Litware', '2026-11-02T08:58:00+00:00');

PRAGMA user_version = 14;
