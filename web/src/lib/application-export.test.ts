import { describe, expect, it } from "vitest"

import {
  columnsOf,
  DEFAULT_EXPORT,
  DEFAULT_GROUPS,
  exportable,
  exportRequest,
  moveColumn,
  presetOf,
  PRESETS,
  rangeOf,
  readExportPrefs,
  statusesOf,
  toggleColumn,
  withPreset,
} from "@/lib/application-export"
import type { Application, AppStatus } from "@/lib/applications"

let next = 1
/** An application whose events happen on the given local days. */
const app = (title: string, events: [AppStatus, string][], o: Partial<Application> = {}): Application => ({
  id: next++,
  title,
  company: "Acme",
  location: "Zürich",
  site: "linkedin",
  url: "",
  score: null,
  cv: null,
  posting: null,
  notes: "",
  ...o,
  events: events.map(([status, d], i) => ({ id: i + 1, status, at: new Date(`${d}T12:00:00`).toISOString() })),
})

const local = (d: string) => new Date(`${d}T12:00:00`)

describe("application export", () => {
  it("picks by the day sent, both ends included, then the groups and the search", () => {
    const a = app("Backend", [["applied", "2026-11-10"], ["interview", "2026-12-02"]])
    const b = app("Data", [["applied", "2026-11-30"], ["rejected", "2026-12-01"]])
    const c = app("Python", [["saved", "2026-11-20"]], { company: "Globex" })
    const range = { from: local("2026-11-10"), to: local("2026-11-30") }
    expect(exportable([b, c, a], range, DEFAULT_GROUPS, "").map((x) => x.title)).toEqual(["Backend", "Data"])
    expect(exportable([a, b, c], range, ["saved"], "").map((x) => x.title)).toEqual(["Python"])
    expect(exportable([a, b, c], { from: local("2026-11-11"), to: local("2026-11-29") }, DEFAULT_GROUPS, "")).toEqual([])
    expect(exportable([a, b, c], { from: null, to: local("2026-12-07") }, ["active", "saved"], "globex")).toEqual([c])
  })

  it("leaves the ones to send out by default", () => {
    expect(statusesOf(DEFAULT_GROUPS)).toEqual(["applied", "screening", "interview", "offer", "rejected", "ghosted", "withdrawn"])
  })

  it("dates the shortcuts", () => {
    const now = local("2026-12-07")
    const day = (d: Date | null) => d?.toDateString()
    expect(day(rangeOf("thisMonth", now).from)).toBe(local("2026-12-01").toDateString())
    const last = rangeOf("lastMonth", now)
    expect([day(last.from), day(last.to)]).toEqual([local("2026-11-01").toDateString(), local("2026-11-30").toDateString()])
    expect(day(rangeOf("30", now).from)).toBe(local("2026-11-07").toDateString())
    expect(rangeOf("all", now).from).toBeNull()
  })

  it("keeps the columns' order and knows the preset they match", () => {
    expect(presetOf(DEFAULT_EXPORT)).toBe("proof")
    const essential = withPreset(DEFAULT_EXPORT, "essential")
    expect(columnsOf(essential)).toEqual(PRESETS.essential)
    expect(essential.order).toHaveLength(PRESETS.full.length)
    const moved = moveColumn(essential, "status", "company")
    expect(columnsOf(moved)).toEqual(["sent", "status", "company", "title"])
    expect(presetOf(moved)).toBeNull()
    expect(columnsOf(toggleColumn(essential, "sent"))).toEqual(["company", "title", "status"])
  })

  it("reads back what was kept, dropping what no longer exists", () => {
    const p = readExportPrefs(JSON.stringify({ order: ["notes", "salary", "company"], on: ["company", "salary"], format: "csv" }))
    expect(p.order.slice(0, 2)).toEqual(["notes", "company"])
    expect(p.order).toHaveLength(PRESETS.full.length)
    expect(p.on).toEqual(["company"])
    expect(p.format).toBe("csv")
    expect(readExportPrefs("{broken")).toEqual(DEFAULT_EXPORT)
  })

  it("asks the server for the same applications, the history only in Excel", () => {
    const r = exportRequest({ ...DEFAULT_EXPORT, format: "csv", history: true }, { from: null, to: local("2026-12-07") }, ["offer"], "acme")
    expect(r).toMatchObject({ format: "csv", from: null, to: "2026-12-07", statuses: ["offer"], q: "acme", history: false })
    expect(r.columns).toEqual(PRESETS.proof)
  })
})
