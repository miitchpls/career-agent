import { describe, expect, it } from "vitest"

import {
  columnsOf,
  countOf,
  DEFAULT_EXPORT,
  DEFAULT_GROUPS,
  EXPORT_COLUMNS,
  exportRequest,
  moveColumn,
  rangeOf,
  readExportPrefs,
  statusesOf,
  toggleColumn,
  totalOf,
  type ExportPreview,
} from "@/lib/application-export"

const local = (d: string) => new Date(`${d}T12:00:00`)

describe("application export", () => {
  it("counts each group from the server's count of each status", () => {
    const p: ExportPreview = { count: 2, statuses: { applied: 2, interview: 1, rejected: 1, saved: 3 }, header: [], rows: [] }
    expect(countOf(p, "active")).toBe(3)
    expect(countOf(p, "closed")).toBe(1)
    expect(countOf(p, "offer")).toBe(0)
    expect(countOf(p, "saved")).toBe(3)
    expect(totalOf(p)).toBe(7)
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
    expect(day(rangeOf("30", now).from)).toBe(local("2026-11-08").toDateString()) // 30 days with today
    expect(rangeOf("all", now).from).toBeNull()
  })

  it("starts with every column, and keeps the order and the ones ticked", () => {
    expect(columnsOf(DEFAULT_EXPORT)).toEqual(EXPORT_COLUMNS)
    const few = { ...DEFAULT_EXPORT, on: EXPORT_COLUMNS.filter((c) => ["sent", "company", "title", "status"].includes(c)) }
    expect(columnsOf(few)).toEqual(["sent", "company", "title", "status"])
    const moved = moveColumn(few, "status", "company")
    expect(columnsOf(moved)).toEqual(["sent", "status", "company", "title"])
    expect(moved.order).toHaveLength(EXPORT_COLUMNS.length)
    expect(columnsOf(toggleColumn(few, "sent"))).toEqual(["company", "title", "status"])
  })

  it("reads back what was kept, dropping what no longer exists", () => {
    const p = readExportPrefs(JSON.stringify({ order: ["notes", "salary", "company"], on: ["company", "salary"], format: "csv" }))
    expect(p.order.slice(0, 2)).toEqual(["notes", "company"])
    expect(p.order).toHaveLength(EXPORT_COLUMNS.length)
    expect(p.on).toEqual(["company"])
    expect(p.format).toBe("csv")
    expect(readExportPrefs("{broken")).toEqual(DEFAULT_EXPORT)
  })

  it("asks the server for the same applications, the history only in Excel", () => {
    const r = exportRequest({ ...DEFAULT_EXPORT, format: "csv", history: true }, { from: null, to: local("2026-12-07") }, ["offer"], "acme")
    expect(r).toMatchObject({ format: "csv", from: null, to: "2026-12-07", statuses: ["offer"], q: "acme", history: false })
    expect(r.columns).toEqual(EXPORT_COLUMNS)
  })
})
