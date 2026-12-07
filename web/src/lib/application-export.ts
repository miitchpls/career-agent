/**
 * Exporting the applications to Excel or CSV: which ones (dates, statuses, the list's search),
 * which columns in which order, and the choices kept for next time. The server makes the file
 * (career_agent.export) from the same rules the dialog counts and previews with here.
 */
import { useEffect, useState } from "react"
import { format, startOfMonth, subDays, subMonths, endOfMonth } from "date-fns"

import { matches, sentAt, type Period } from "@/lib/application-filters"
import { GROUP_OF, STATUSES, statusOf, type AppGroup, type Application, type AppStatus } from "@/lib/applications"

export type ExportColumn =
  | "sent"
  | "company"
  | "title"
  | "location"
  | "site"
  | "url"
  | "status"
  | "status_at"
  | "score"
  | "cv"
  | "notes"
  | "posting"

export const EXPORT_COLUMNS: ExportColumn[] = [
  "sent",
  "company",
  "title",
  "location",
  "site",
  "url",
  "status",
  "status_at",
  "score",
  "cv",
  "notes",
  "posting",
]

export type ExportFormat = "xlsx" | "csv"

/** Ready-made sets of columns, in their order. `proof`: what an employment office asks to see. */
export type ColumnPreset = "essential" | "proof" | "full"
export const PRESETS: Record<ColumnPreset, ExportColumn[]> = {
  essential: ["sent", "company", "title", "status"],
  proof: ["sent", "company", "title", "location", "site", "url", "status", "status_at"],
  full: EXPORT_COLUMNS,
}
export const PRESET_KEYS = Object.keys(PRESETS) as ColumnPreset[]

/** What's kept in this browser: the columns (every one, in order, and those ticked) and the file. */
export interface ExportPrefs {
  order: ExportColumn[]
  on: ExportColumn[]
  format: ExportFormat
  history: boolean
}

export const DEFAULT_EXPORT: ExportPrefs = {
  order: [...PRESETS.proof, ...EXPORT_COLUMNS.filter((c) => !PRESETS.proof.includes(c))],
  on: PRESETS.proof,
  format: "xlsx",
  history: false,
}

const isColumn = (c: unknown): c is ExportColumn => EXPORT_COLUMNS.includes(c as ExportColumn)

/** What was saved, keeping only what still makes sense; a column added since goes last, off. */
export function readExportPrefs(raw: string | null): ExportPrefs {
  try {
    const v = JSON.parse(raw ?? "null") as Partial<ExportPrefs> | null
    if (!v || typeof v !== "object") return DEFAULT_EXPORT
    const order = [...new Set(Array.isArray(v.order) ? v.order.filter(isColumn) : [])]
    const on = Array.isArray(v.on) ? v.on.filter(isColumn) : []
    return {
      order: order.length ? [...order, ...EXPORT_COLUMNS.filter((c) => !order.includes(c))] : DEFAULT_EXPORT.order,
      on: on.length ? on : DEFAULT_EXPORT.on,
      format: v.format === "csv" ? "csv" : "xlsx",
      history: v.history === true,
    }
  } catch {
    return DEFAULT_EXPORT
  }
}

const KEY = "applications-export"

export function useExportPrefs(): [ExportPrefs, (p: ExportPrefs) => void] {
  const [prefs, setPrefs] = useState<ExportPrefs>(() => {
    try {
      return readExportPrefs(localStorage.getItem(KEY))
    } catch {
      return DEFAULT_EXPORT // storage off: the defaults, for this visit
    }
  })
  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(prefs))
    } catch {
      // not kept: it still applies until the page is left
    }
  }, [prefs])
  return [prefs, setPrefs]
}

/** The columns ticked, in their order. */
export const columnsOf = (p: ExportPrefs): ExportColumn[] => p.order.filter((c) => p.on.includes(c))

/** The preset the columns match, if any. */
export function presetOf(p: ExportPrefs): ColumnPreset | null {
  const cols = columnsOf(p).join()
  return PRESET_KEYS.find((k) => PRESETS[k].join() === cols) ?? null
}

/** A preset's columns, in its order, first; the others after them, off. */
export const withPreset = (p: ExportPrefs, preset: ColumnPreset): ExportPrefs => ({
  ...p,
  order: [...PRESETS[preset], ...p.order.filter((c) => !PRESETS[preset].includes(c))],
  on: PRESETS[preset],
})

export const toggleColumn = (p: ExportPrefs, c: ExportColumn): ExportPrefs => ({
  ...p,
  on: p.on.includes(c) ? p.on.filter((x) => x !== c) : [...p.on, c],
})

/** `c` moved to where `to` is (before it going up, after it going down). */
export function moveColumn(p: ExportPrefs, c: ExportColumn, to: ExportColumn): ExportPrefs {
  const from = p.order.indexOf(c)
  const at = p.order.indexOf(to)
  if (from < 0 || at < 0 || from === at) return p
  const order = p.order.filter((x) => x !== c)
  order.splice(at, 0, c)
  return { ...p, order }
}

// --- Which applications ----------------------------------------------------------------------

/** The dates' shortcuts; `custom` once a date is picked by hand. */
export type RangeKey = "thisMonth" | "lastMonth" | "7" | "30" | "90" | "365" | "all" | "custom"
export const RANGE_KEYS: RangeKey[] = ["thisMonth", "lastMonth", "7", "30", "90", "365", "all", "custom"]

/** First and last day, included; `from` null: since ever. */
export interface DayRange {
  from: Date | null
  to: Date
}

/** A shortcut's days, as of `now`. "Last 30 days" matches the page's period of the same name. */
export function rangeOf(key: Exclude<RangeKey, "custom">, now = new Date()): DayRange {
  switch (key) {
    case "thisMonth":
      return { from: startOfMonth(now), to: now }
    case "lastMonth": {
      const last = subMonths(now, 1)
      return { from: startOfMonth(last), to: endOfMonth(last) }
    }
    case "all":
      return { from: null, to: now }
    default:
      return { from: subDays(now, Number(key)), to: now }
  }
}

/** The shortcut for the page's period. */
export const rangeKeyOf = (period: Period): RangeKey => (period === null ? "all" : (String(period) as RangeKey))

/** The groups that can be exported, as on the list; the ones to send are left out at first. */
export type ExportGroup = Exclude<AppGroup, "all">
export const EXPORT_GROUPS: ExportGroup[] = ["active", "offer", "closed", "saved"]
export const DEFAULT_GROUPS: ExportGroup[] = ["active", "offer", "closed"]

export const statusesOf = (groups: ExportGroup[]): AppStatus[] => STATUSES.filter((s) => groups.includes(GROUP_OF[s]))

export const day = (d: Date) => format(d, "yyyy-MM-dd")

/** Sent within the days (the user's), whatever the status. */
export function inRange(a: Application, r: DayRange): boolean {
  const d = day(new Date(sentAt(a)))
  return (!r.from || d >= day(r.from)) && d <= day(r.to)
}

/** The applications the file will hold, oldest sent first, as the server picks them. */
export function exportable(apps: Application[], r: DayRange, groups: ExportGroup[], q: string): Application[] {
  return apps
    .filter((a) => inRange(a, r) && groups.includes(GROUP_OF[statusOf(a)]) && matches(a, q))
    .sort((a, b) => sentAt(a).localeCompare(sentAt(b)) || a.id - b.id)
}

export interface ExportRequest {
  columns: ExportColumn[]
  format: ExportFormat
  from: string | null
  to: string
  tz: string
  statuses: AppStatus[]
  q: string
  history: boolean
}

export function exportRequest(p: ExportPrefs, r: DayRange, groups: ExportGroup[], q: string): ExportRequest {
  return {
    columns: columnsOf(p),
    format: p.format,
    from: r.from ? day(r.from) : null,
    to: day(r.to),
    tz: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
    statuses: statusesOf(groups),
    q,
    history: p.format === "xlsx" && p.history,
  }
}
