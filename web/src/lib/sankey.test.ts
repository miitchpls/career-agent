import { describe, expect, it } from "vitest"

import { summary, wasSent, type Application, type AppStatus } from "@/lib/applications"
import { readFlowPrefs } from "@/lib/flow-prefs"
import { setLocale } from "@/lib/i18n"
import { drawn, fitScale, flows, items, layout, passes, pickName, type NodeKind, type Posting } from "@/lib/sankey"

let next = 1
const app = (...statuses: AppStatus[]): Application => ({
  id: next++,
  title: "t",
  company: "c",
  location: "l",
  site: "other",
  url: "",
  score: null,
  cv: null,
  posting: null,
  notes: "",
  events: statuses.map((status, i) => ({ id: i + 1, status, at: new Date(2026, 0, i + 1).toISOString() })),
})
const on = (url: string, a: Application): Application => ({ ...a, site: "linkedin", url })
const posting = (id: string, scored = true): Posting => ({
  url: `https://www.linkedin.com/jobs/view/${id}`,
  site: "linkedin",
  title: "Platform Engineer",
  company: "Initech",
  location: null,
  opened: "2025-12-31T10:00:00+00:00",
  scored: scored ? "2025-12-31T12:00:00+00:00" : null,
  lastScored: scored ? "2026-01-02T10:00:00+00:00" : null,
  decision: scored ? "apply" : null,
  score: scored ? 4 : null,
})

/** The applications part only, as the chart draws it without the selection. */
const sentFlows = (apps: Application[]) => flows(drawn(items(apps), { selection: false, hidden: new Set() }), false)
const linksOf = (f: ReturnType<typeof flows>) => Object.fromEntries(f.links.map((x) => [`${x.source}>${x.target}`, x.value]))

describe("applications flow", () => {
  it("climbs the steps and ends each application in one column of endings", () => {
    const f = sentFlows([
      app("saved"), // never sent: not in the flow
      app("saved", "applied"), // waiting: no band out
      app("applied", "rejected"),
      app("applied", "screening", "interview", "offer"),
      app("applied", "screening", "rejected"),
    ])
    expect(linksOf(f)).toEqual({
      "applied>rejected": 1,
      "applied>screening": 2,
      "screening>interview": 1,
      "screening>rejected": 1,
      "interview>offer": 1,
    })
    const node = (id: string) => f.nodes.find((n) => n.id === id)!
    expect(node("applied")).toMatchObject({ value: 4, waiting: 1 })
    // One "rejected", fed from two steps, in the endings' column.
    expect(node("rejected")).toMatchObject({ value: 2, col: 3 })
    expect(node("offer").col).toBe(3)
    expect(f.nodes.find((n) => n.id === "ghosted")).toBeUndefined()
  })

  it("draws only the steps an application went through", () => {
    const jump = app("saved", "applied", "offer") // moved straight to an offer
    expect(Object.keys(linksOf(sentFlows([jump])))).toEqual(["applied>offer"])
    expect(summary([jump])).toMatchObject({ sent: 1, interviews: 0, offers: 1, answered: 1 })
    // A status set past "sent" still counts as sent.
    expect(summary([app("saved", "interview")]).sent).toBe(1)
  })

  it("counts as sent one tracked after the fact with only its ending", () => {
    // Imported with a single status: a rejection or no reply means it was sent.
    expect(wasSent(app("ghosted"))).toBe(true)
    expect(wasSent(app("rejected"))).toBe(true)
    expect(wasSent(app("withdrawn"))).toBe(false) // could be before sending
    expect(summary([app("ghosted"), app("rejected")])).toMatchObject({ sent: 2, answered: 1 })
    expect(linksOf(sentFlows([app("ghosted")]))).toEqual({ "applied>ghosted": 1 })
  })

  it("finds the applications behind a node or a band", () => {
    const [offer, early, waiting, never] = items([
      app("applied", "screening", "interview", "offer"),
      app("applied", "rejected"),
      app("saved", "applied"),
      app("saved"),
    ]).map((it) => it.path)
    expect(passes(offer, { node: "screening" })).toBe(true)
    expect(passes(early, { node: "screening" })).toBe(false)
    expect(passes(early, { source: "applied", target: "rejected" })).toBe(true)
    expect(passes(waiting, { node: "applied" })).toBe(true) // sent, still waiting
    expect(passes(never, { node: "applied" })).toBe(false)
    setLocale("it")
    expect(pickName({ node: "rejected" })).toBe("Rifiutata")
    expect(pickName({ source: "interview", target: "rejected" })).toBe("Colloquio → Rifiutata")
    expect(pickName({ source: "opened", target: "scored" })).toBe("Aperte → Valutate")
  })
})

describe("selection flow", () => {
  it("joins each application to the posting it came from, whatever form its link takes", () => {
    const list = items(
      [
        on("https://it.linkedin.com/jobs/view/platform-engineer-4400000111", app("applied", "rejected")),
        on("https://www.linkedin.com/jobs/view/4400000222", app("saved")),
        app("ghosted"), // added by hand: no posting opened in the app
      ],
      [posting("4400000111"), posting("4400000222", false), posting("4400000333"), posting("4400000444", false), posting("4400000555")],
      [{ url: "https://www.linkedin.com/jobs/view/4400000555/", at: "2026-01-05T10:00:00+00:00" }],
    )
    expect(list.map((it) => it.path.join(">"))).toEqual([
      "opened>scored>applied>rejected",
      "opened>toSend",
      "manual>applied>ghosted",
      "opened>scored>undecided",
      "opened>unscored",
      "opened>scored>dismissed",
    ])
    // A posting without an application is in the period of its last decision.
    expect(list[5].at).toBe("2026-01-05T10:00:00+00:00")
    expect(list[3].at).toBe("2026-01-02T10:00:00+00:00")
    expect(list[4].at).toBe("2025-12-31T10:00:00+00:00")
  })

  it("counts as added by hand one whose posting was opened only after it was sent", () => {
    const late = { ...posting("4400000999"), opened: "2026-02-01T10:00:00+00:00" }
    const [it] = items([on("https://www.linkedin.com/jobs/view/4400000999", app("applied", "rejected"))], [late])
    expect(it.path).toEqual(["manual", "applied", "rejected"])
  })

  it("counts as scored in the selection only a score from before it was sent", () => {
    const after = { ...posting("4400000998"), scored: "2026-03-01T10:00:00+00:00" }
    const [it] = items([on("https://www.linkedin.com/jobs/view/4400000998", app("applied"))], [after])
    expect(it.path).toEqual(["opened", "applied"])
  })

  it("puts a withdrawn one never sent with the dismissed", () => {
    expect(items([app("saved", "withdrawn")])[0].path).toEqual(["manual", "dismissed"])
  })

  const sample = () =>
    items(
      [
        on("https://www.linkedin.com/jobs/view/4400000001", app("applied", "screening", "interview", "offer")),
        on("https://www.linkedin.com/jobs/view/4400000002", app("applied", "rejected")),
        on("https://www.linkedin.com/jobs/view/4400000003", app("applied", "ghosted")),
        app("applied", "rejected"),
        app("ghosted"),
      ],
      [posting("4400000001"), posting("4400000002"), posting("4400000003", false), posting("4400000004"), posting("4400000005"), posting("4400000006", false)],
      [{ url: "https://www.linkedin.com/jobs/view/4400000005", at: "2026-01-03T00:00:00Z" }],
    )
  const value = (f: ReturnType<typeof flows>, k: NodeKind) => f.nodes.find((n) => n.id === k)?.value

  it("hides where some paths end by removing them all along", () => {
    const all = flows(drawn(sample(), { selection: true, hidden: new Set() }), true)
    expect(value(all, "opened")).toBe(6)
    expect(value(all, "applied")).toBe(5)
    const hidden = flows(drawn(sample(), { selection: true, hidden: new Set<NodeKind>(["rejected", "manual"]) }), true)
    // The rejected ones leave "sent" and the steps before it; the hand-added ones leave too.
    expect(value(hidden, "applied")).toBe(2)
    expect(value(hidden, "opened")).toBe(5)
    expect(value(hidden, "manual")).toBeUndefined()
    // Every node is the sum of the bands into it (or out of it, for where paths start).
    for (const n of hidden.nodes) {
      const into = hidden.links.filter((l) => l.target === n.id).reduce((s, l) => s + l.value, 0)
      const out = hidden.links.filter((l) => l.source === n.id).reduce((s, l) => s + l.value, 0)
      expect(n.value).toBe(into || out + n.waiting)
    }
  })

  it("draws from 'sent' on without the selection", () => {
    const f = flows(drawn(sample(), { selection: false, hidden: new Set() }), false)
    expect(f.nodes.map((n) => n.id)).not.toContain("opened")
    expect(f.nodes.find((n) => n.id === "applied")).toMatchObject({ value: 5, col: 0 })
  })

  it("keeps bands as thick at both ends, never overlaps a column, fits the height", () => {
    const data = flows(drawn(sample(), { selection: true, hidden: new Set() }), true)
    const laid = layout(data, 800, 300)
    expect(laid.height).toBeLessThanOrEqual(300.5)
    for (const l of laid.links) expect(l.sy1 - l.sy0).toBeCloseTo(l.ty1 - l.ty0)
    const cols = new Map<number, typeof laid.nodes>()
    for (const n of laid.nodes) cols.set(n.col, [...(cols.get(n.col) ?? []), n])
    for (const col of cols.values()) {
      const sorted = [...col].sort((a, b) => a.y - b.y)
      sorted.slice(1).forEach((n, i) => expect(n.y).toBeGreaterThanOrEqual(sorted[i].y + sorted[i].h))
    }
  })

  it("gets shorter, not thicker, when nodes are hidden at the same scale", () => {
    const whole = flows(drawn(sample(), { selection: true, hidden: new Set() }), true)
    const scale = fitScale(whole, 300)
    const fewer = flows(
      drawn(sample(), { selection: true, hidden: new Set<NodeKind>(["dismissed", "unscored", "undecided"]) }),
      true,
    )
    const a = layout(whole, 800, 300, scale)
    const b = layout(fewer, 800, 300, scale)
    expect(b.height).toBeLessThan(a.height)
    const h = (l: typeof a, k: NodeKind) => l.nodes.find((n) => n.id === k)!.h
    expect(h(b, "applied")).toBeCloseTo(h(a, "applied"))
  })
})

describe("flow preferences", () => {
  it("keeps only what still makes sense", () => {
    expect(readFlowPrefs(null)).toEqual({ selection: true, hidden: [] })
    expect(readFlowPrefs("not json")).toEqual({ selection: true, hidden: [] })
    expect(readFlowPrefs(JSON.stringify({ selection: false, hidden: ["rejected", "applied", "gone"] }))).toEqual({
      selection: false,
      hidden: ["rejected"], // "sent" can't be hidden; an unknown node is dropped
    })
  })
})
