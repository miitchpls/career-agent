import { describe, expect, it } from "vitest"

import { applyFilters, groupOf, inPeriod, matches, NO_FILTERS, scoreOf, sentAt, viewedOf } from "@/lib/application-filters"
import type { Application, AppStatus } from "@/lib/applications"
import { items, type Item, type Posting } from "@/lib/sankey"

const DAY = 86_400_000
const NOW = Date.UTC(2026, 10, 24)
let next = 1
/** An application named `name` (kept in `notes`, which the filters don't read). */
const app = (name: string, o: Partial<Omit<Application, "events">> & { events?: [AppStatus, number][] } = {}): Application => {
  const events = (o.events ?? [["applied", 1]]).map(([status, d], i) => ({ id: i + 1, status, at: new Date(NOW - d * DAY).toISOString() }))
  return {
    id: next++,
    title: "Backend Engineer",
    company: "Acme",
    location: "Zürich",
    site: "linkedin",
    url: "",
    score: null,
    cv: null,
    posting: null,
    notes: name,
    // As the server sends them: when sent (else added), and added by hand.
    sentAt: (events.find((e) => e.status === "applied") ?? events[0]).at,
    origin: { opened: false, scored: false },
    ...o,
    events,
  }
}

describe("application filters", () => {
  it("dates a period from when the application was sent", () => {
    const a = app("a", { events: [["saved", 40], ["applied", 20], ["interview", 2]] })
    expect(sentAt(a)).toBe(new Date(NOW - 20 * DAY).toISOString())
    expect(inPeriod(a, 30, NOW)).toBe(true)
    expect(inPeriod(a, 7, NOW)).toBe(false) // recent activity, but sent three weeks ago
    expect(inPeriod(app("b", { events: [["saved", 3]] }), 7, NOW)).toBe(true) // not sent: when added
    expect(inPeriod(a, null, NOW)).toBe(true)
  })

  it("searches title, company and place, any order, accents aside", () => {
    const a = app("a")
    expect(matches(a, "acme backend")).toBe(true)
    expect(matches(a, "zurich")).toBe(true)
    expect(matches(a, "globex")).toBe(false)
    expect(matches(a, "  ")).toBe(true)
  })

  it("sorts by activity, date sent or score", () => {
    const list = [
      app("hi", { score: { value: 4.4, decision: "apply" }, events: [["applied", 9]] }),
      app("mid", { score: { value: 3.2, decision: "consider" }, site: "indeed", events: [["applied", 2]] }),
      app("none", { site: "other", events: [["applied", 5]] }),
    ]
    const names = (f: typeof NO_FILTERS) => applyFilters(items(list), f).map((it) => it.app!.notes)
    expect(names({ ...NO_FILTERS, sort: "sent" })).toEqual(["mid", "none", "hi"])
    expect(names({ ...NO_FILTERS, sort: "score" })).toEqual(["hi", "mid", "none"])
    expect(names(NO_FILTERS)).toEqual(["mid", "none", "hi"])
  })
})

describe("the list's postings opened without an application", () => {
  const ago = (d: number) => new Date(NOW - d * DAY).toISOString()
  const posting = (id: string, o: Partial<Posting> = {}): Posting => ({
    url: `https://www.linkedin.com/jobs/view/${id}`,
    site: "linkedin",
    title: "Data Engineer",
    company: "Globex",
    location: null,
    score: null,
    decision: null,
    exit: "unscored",
    scored: false,
    at: ago(6),
    ...o,
  })
  const scored = posting("4400000001", { title: "Platform Engineer", exit: "undecided", scored: true, at: ago(1), decision: "apply", score: 4.1 })
  const unscored = posting("4400000002", { at: ago(3) })
  const hidden = posting("4400000003", { exit: "dismissed", scored: true, at: ago(4), decision: "skip", score: 2.1 })
  const sent = app("sent", { url: "https://www.linkedin.com/jobs/view/4400000004", events: [["applied", 2]], origin: { opened: true, scored: false } })
  const list = items([sent], [scored, unscored, hidden])
  const byUrl = (url: string) => list.find((it) => it.posting?.url === url && !it.app) as Item

  it("lists each posting once: one with an application is its application's row", () => {
    expect(list).toHaveLength(4)
    expect(list.filter((it) => it.app)).toHaveLength(1)
  })

  it("puts the ones left to decide in their own group, the hidden ones with the closed", () => {
    expect([byUrl(scored.url), byUrl(unscored.url), byUrl(hidden.url)].map((it) => [viewedOf(it), groupOf(it)])).toEqual([
      ["undecided", "viewed"],
      ["unscored", "viewed"],
      ["dismissed", "closed"],
    ])
    expect(groupOf(list.find((it) => it.app)!)).toBe("active")
  })

  it("shows a posting's latest score, searches its title and orders it by its last decision", () => {
    expect(scoreOf(byUrl(scored.url))).toEqual({ value: 4.1, decision: "apply" })
    expect(scoreOf(byUrl(unscored.url))).toBeNull()
    expect(applyFilters(list, { ...NO_FILTERS, q: "platform globex" })).toEqual([byUrl(scored.url)])
    const order = (sort: "activity" | "sent" | "score") =>
      applyFilters(list, { ...NO_FILTERS, sort }).map((it) => (it.app ? "sent" : it.posting!.url.slice(-1)))
    // Scored a day ago, sent two days ago, opened three days ago, hidden four days ago.
    expect(order("activity")).toEqual(["1", "sent", "2", "3"])
    // Never sent: after the applications.
    expect(order("sent")).toEqual(["sent", "1", "2", "3"])
    expect(order("score")).toEqual(["1", "3", "sent", "2"])
  })
})
