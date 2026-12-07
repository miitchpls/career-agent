/**
 * The applications page's filters. The period is the page's: it narrows the numbers, the
 * chart and the list alike ("how did last month's applications go"). The search and the
 * order apply to the list only, like the status groups beside them.
 */
import { GROUP_OF, lastActivity, statusOf, type AppGroup, type Application } from "@/lib/applications"
import type { Item } from "@/lib/sankey"

/** Days back from today; null: since ever. */
export const PERIODS = [7, 30, 90, 365, null] as const
export type Period = (typeof PERIODS)[number]

export type SortKey = "activity" | "sent" | "score"
export const SORTS: SortKey[] = ["activity", "sent", "score"]

export interface ListFilters {
  q: string
  sort: SortKey
}

export const NO_FILTERS: ListFilters = { q: "", sort: "activity" }

export const filtersActive = (f: ListFilters) => !!f.q.trim()

/** When it was sent; for one not sent yet, when it was added. */
export const sentAt = (a: Application): string => (a.events.find((e) => e.status === "applied") ?? a.events[0]).at

/** Whether a date is within the period. */
export const within = (iso: string, period: Period, now = Date.now()) =>
  period === null || now - new Date(iso).getTime() <= period * 86_400_000

export const inPeriod = (a: Application, period: Period, now = Date.now()): boolean => within(sentAt(a), period, now)

const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()

/** Every word of the search in the title, company or place (any order, accents aside). */
export function matches(a: { title: string; company: string | null; location: string | null }, q: string): boolean {
  const words = fold(q).split(/\s+/).filter(Boolean)
  if (!words.length) return true
  const hay = fold(`${a.title} ${a.company ?? ""} ${a.location ?? ""}`)
  return words.every((w) => hay.includes(w))
}

// --- The list: applications, and the postings opened without one -----------------------------

/** Where a posting opened without an application stopped: scored and left, never scored, hidden. */
export type Viewed = "undecided" | "unscored" | "dismissed"

/**
 * The list's groups: the status groups of the applications, and before them the postings opened
 * and still to decide. One hidden without applying is closed, like an application withdrawn.
 */
export type ListGroup = AppGroup | "viewed"
export const LIST_GROUPS: ListGroup[] = ["all", "viewed", "saved", "active", "offer", "closed"]

export const viewedOf = (it: Item): Viewed | null => (it.app ? null : (it.path[it.path.length - 1] as Viewed))

export const groupOf = (it: Item): Exclude<ListGroup, "all"> =>
  it.app ? GROUP_OF[statusOf(it.app)] : viewedOf(it) === "dismissed" ? "closed" : "viewed"

/** What a row shows: the application's, else the posting's. */
export const rowOf = (it: Item) => it.app ?? it.posting!

/** Its last activity: an application's latest status, a posting's last decision (hidden, scored, opened). */
export const activityOf = (it: Item): string => (it.app ? lastActivity(it.app) : it.at)

export const scoreOf = (it: Item): Application["score"] =>
  it.app
    ? it.app.score
    : it.posting?.score != null && it.posting.decision
      ? { value: it.posting.score, decision: it.posting.decision as NonNullable<Application["score"]>["decision"] }
      : null

/** The search, then the order; by date sent, the postings never sent come after the applications. */
export function applyFilters(list: Item[], f: ListFilters): Item[] {
  const out = list.filter((it) => matches(rowOf(it), f.q))
  const newest = (a: Item, b: Item) => activityOf(b).localeCompare(activityOf(a))
  const by: Record<SortKey, (a: Item, b: Item) => number> = {
    activity: newest,
    sent: (a, b) => (a.app && b.app ? sentAt(b.app).localeCompare(sentAt(a.app)) : Number(!!b.app) - Number(!!a.app) || newest(a, b)),
    // Highest first; unscored last, then by activity.
    score: (a, b) => (scoreOf(b)?.value ?? -1) - (scoreOf(a)?.value ?? -1) || newest(a, b),
  }
  return out.sort(by[f.sort])
}
