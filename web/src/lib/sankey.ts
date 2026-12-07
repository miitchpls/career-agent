/**
 * The flow of the job search as a Sankey, read left to right. Before applying, the selection:
 * postings opened, scored, then sent or left (to send, undecided, hidden, never scored); the
 * applications added by hand join where they were sent. Then the applications: sent → first
 * contact → interview, and every ending in one column on the right, each named once.
 *
 * Each posting follows one path, and the chart counts paths: a band is as thick at both ends,
 * and hiding where some paths end removes them all along the way. One still waiting has no
 * band out of the step it's at: that part of the step's bar simply doesn't continue.
 */
import { sentAt } from "@/lib/application-filters"
import { statusOf, visited, wasSent, type Application } from "@/lib/applications"
import { msgs } from "@/lib/i18n"
import { postingKey } from "@/lib/job-link"

/** The steps of an application; one past the last got an offer. */
export const STAGES = ["applied", "screening", "interview"] as const
export type Stage = (typeof STAGES)[number]
/** The endings, in the right-hand column, top to bottom. */
export const ENDS = ["offer", "rejected", "withdrawn", "ghosted"] as const
export type End = (typeof ENDS)[number]
/**
 * The selection: where a posting came from (opened in the app, or an application added by
 * hand), whether it was scored, and where it stopped if it wasn't sent.
 */
export const SELECTION = ["opened", "manual", "scored", "toSend", "undecided", "dismissed", "unscored"] as const
export type Selection = (typeof SELECTION)[number]
export type NodeKind = Selection | Stage | End

/** Where a path stops before being sent. */
const EXITS: NodeKind[] = ["toSend", "undecided", "dismissed", "unscored"]
/** What the options can hide: the hand-added source, the exits, the endings but the offer. */
export const OPTIONAL: NodeKind[] = ["manual", ...EXITS, "rejected", "ghosted", "withdrawn"]
/** Top to bottom in a column, and the order bands leave a node in. */
const ORDER: NodeKind[] = ["opened", "manual", "scored", "applied", ...EXITS, "screening", "interview", ...ENDS]

export const isEnd = (k: NodeKind): k is End => (ENDS as readonly string[]).includes(k)
export const isExit = (k: NodeKind) => EXITS.includes(k)
/** A step of the main row: its label sits above it. */
const isStep = (k: NodeKind) => k === "opened" || k === "scored" || (STAGES as readonly string[]).includes(k)

/** The columns: with the selection, it takes the first two and "sent" shares the third with the exits. */
function colOf(k: NodeKind, selection: boolean): number {
  const shift = selection ? 2 : 0
  if (k === "opened") return 0
  if (k === "manual" || k === "scored") return 1
  if (isExit(k)) return 2
  if (isEnd(k)) return STAGES.length + shift
  return STAGES.indexOf(k as Stage) + shift
}

/** A saved posting, as the server reports it (`/api/applications/selection`). */
export interface Posting {
  url: string
  site: Application["site"]
  title: string
  company: string | null
  location: string | null
  /** When it was opened (saved). */
  opened: string
  /** When it was first scored; null if never. */
  scored: string | null
  /** When it was last scored: a posting without an application falls in its period. */
  lastScored: string | null
  decision: string | null
  /** The latest score's value; null if never scored. */
  score: number | null
}

/** A posting hidden from the results, and when. */
export interface Hidden {
  url: string
  at: string
}

/** One posting's way through the chart, with its application if it has one. */
export interface Item {
  path: NodeKind[]
  app: Application | null
  /** The posting opened in the app it came from, if any: the only thing one without an application has. */
  posting: Posting | null
  /** The date that puts it in a period: when sent (or added) for an application, else the last decision. */
  at: string
}

/**
 * The steps a sent application went through, from "sent": only those it went through (one
 * moved straight from sent to offer draws no interview), then how it ended. [] if never sent.
 */
export function sentPath(a: Application): NodeKind[] {
  if (!wasSent(a)) return []
  const steps = visited(a)
  // Every sent application starts at "sent", even if its status jumped past it.
  const path: NodeKind[] = ["applied", ...steps.filter((i) => i > 0 && i < STAGES.length).map((i) => STAGES[i])]
  const s = statusOf(a)
  // An offer turned down later still shows as an offer: it's where the process got to.
  if (steps.includes(3)) path.push("offer")
  else if (isEnd(s as NodeKind)) path.push(s as End)
  return path
}

/**
 * Every posting's path: the applications, joined to the posting they came from by its key
 * (else they were added by hand), and the postings opened without an application.
 */
export function items(apps: Application[], postings: Posting[] = [], hidden: Hidden[] = []): Item[] {
  const byKey = new Map(postings.map((p) => [postingKey(p.url), p]))
  const hiddenKeys = new Map(hidden.map((h) => [postingKey(h.url), h.at]))
  const tracked = new Set<string>()
  const out: Item[] = []
  for (const a of apps) {
    const key = a.url ? postingKey(a.url) : null
    const p = key ? byKey.get(key) : undefined
    if (p && key) tracked.add(key)
    // Opened in the app before it was sent (or added): the selection's, and scored in it if
    // scored before too. Opened only after (its sheet read the board), added by hand.
    const before = (iso: string | null) => !!iso && new Date(iso).getTime() <= new Date(sentAt(a)).getTime()
    const from: NodeKind[] = p && before(p.opened) ? ["opened", ...(before(p.scored) ? (["scored"] as const) : [])] : ["manual"]
    const sent = sentPath(a)
    // Not sent: still to send, or withdrawn before sending (decided against it).
    const rest: NodeKind[] = sent.length ? sent : [statusOf(a) === "saved" ? "toSend" : "dismissed"]
    out.push({ path: [...from, ...rest], app: a, posting: p ?? null, at: sentAt(a) })
  }
  for (const p of postings) {
    const key = postingKey(p.url)
    if (tracked.has(key)) continue
    const hid = hiddenKeys.get(key)
    const exit: NodeKind = hid ? "dismissed" : p.scored ? "undecided" : "unscored"
    out.push({ path: ["opened", ...(p.scored ? (["scored"] as const) : []), exit], app: null, posting: p, at: hid ?? p.lastScored ?? p.opened })
  }
  return out
}

/** An item's identity, the same in every list built from the same data. */
export const itemKey = (it: Pick<Item, "app" | "posting">) => (it.app ? `app:${it.app.id}` : `posting:${it.posting!.url}`)

/** What the chart shows: the selection phase or not, and the nodes hidden. */
export interface FlowOptions {
  selection: boolean
  hidden: ReadonlySet<NodeKind>
}

/**
 * The paths drawn. Without the selection, only the sent ones, from "sent" on. A path ending
 * at a hidden node, or starting at one, leaves the chart all along: every bar stays the sum
 * of what flows through it.
 */
export function drawn(list: Item[], o: FlowOptions): Item[] {
  const out: Item[] = []
  for (const it of list) {
    let path = it.path
    if (!o.selection) {
      const i = path.indexOf("applied")
      if (i < 0) continue
      path = path.slice(i)
    }
    if (o.hidden.has(path[0]) || o.hidden.has(path[path.length - 1])) continue
    out.push({ ...it, path })
  }
  return out
}

export interface FlowNode {
  id: NodeKind
  col: number
  /** Paths through it. */
  value: number
  /** For a step: those still waiting there (no band out). */
  waiting: number
}

export interface FlowLink {
  source: NodeKind
  target: NodeKind
  value: number
}

/** Nodes and bands from the paths drawn. */
export function flows(list: Item[], selection: boolean): { nodes: FlowNode[]; links: FlowLink[] } {
  const value = new Map<NodeKind, number>()
  const outflow = new Map<NodeKind, number>()
  const links = new Map<string, FlowLink>()
  for (const { path } of list)
    path.forEach((k, i) => {
      value.set(k, (value.get(k) ?? 0) + 1)
      if (!i) return
      const source = path[i - 1]
      const key = `${source}>${k}`
      const l = links.get(key) ?? { source, target: k, value: 0 }
      l.value++
      links.set(key, l)
      outflow.set(source, (outflow.get(source) ?? 0) + 1)
    })
  const nodes: FlowNode[] = []
  for (const k of ORDER) {
    const v = value.get(k) ?? 0
    if (!v) continue
    const ends = isEnd(k) || isExit(k)
    nodes.push({ id: k, col: colOf(k, selection), value: v, waiting: ends ? 0 : v - (outflow.get(k) ?? 0) })
  }
  return { nodes, links: [...links.values()] }
}

// --- Picks ------------------------------------------------------------------------------------

/** A node or a band of the chart, picked to filter the list. */
export type FlowPick = { node: NodeKind } | { source: NodeKind; target: NodeKind }

export const samePick = (a: FlowPick | null, b: FlowPick) => !!a && JSON.stringify(a) === JSON.stringify(b)

/** Whether a path goes through what was picked. */
export function passes(path: readonly NodeKind[], pick: FlowPick): boolean {
  if ("node" in pick) return path.includes(pick.node)
  return path.some((k, i) => i > 0 && path[i - 1] === pick.source && k === pick.target)
}

export function nodeName(k: NodeKind): string {
  const t = msgs().applications
  if (isEnd(k)) return t.ends[k]
  if ((STAGES as readonly string[]).includes(k)) return t.steps[k as Stage]
  return t.nodes[k as Selection]
}

/** "Interview", or for a band "Interview → Rejected". */
export const pickName = (pick: FlowPick) =>
  "node" in pick ? nodeName(pick.node) : `${nodeName(pick.source)} → ${nodeName(pick.target)}`

// --- Layout -----------------------------------------------------------------------------------

export interface LaidNode extends FlowNode {
  x: number
  y: number
  h: number
}

export interface LaidLink extends FlowLink {
  sy0: number
  sy1: number
  ty0: number
  ty1: number
  path: string
}

export const NODE_W = 8
/** Room above a step for its label. */
const LABEL = 26
/** Between two exits or endings, labelled beside. */
const GAP = 12
/** Each step a little lower than the one before: the main flow reads left to right and curves. */
const DROP = 10

const columns = (nodes: FlowNode[]) => {
  const cols = new Map<number, FlowNode[]>()
  for (const n of [...nodes].sort((a, b) => ORDER.indexOf(a.id) - ORDER.indexOf(b.id)))
    cols.set(n.col, [...(cols.get(n.col) ?? []), n])
  return cols
}

/**
 * Every node's place at `scale` per path (x in columns of `step`), and the height it takes.
 * Each column stacks its nodes top down in a fixed order: the steps along the top, each a
 * little lower, the exits under "sent"; the endings, in the last column, start under the
 * steps after "sent", so the early exits pass under the later steps.
 */
function place(
  nodes: FlowNode[],
  step: number,
  scale: number,
  min = 2,
): { laid: Map<NodeKind, LaidNode>; bottom: number } {
  const cols = columns(nodes)
  const laid = new Map<NodeKind, LaidNode>()
  // A bar is never thinner than `min`, so that one posting stays visible.
  const size = (n: FlowNode) => Math.max(n.value * scale, min)
  for (const [c, col] of cols) {
    if (isEnd(col[0].id)) continue
    let y = c * DROP
    col.forEach((n, i) => {
      if (i) y += isStep(n.id) ? LABEL : isStep(col[i - 1].id) ? 2 * LABEL : GAP
      laid.set(n.id, { ...n, x: c * step, y, h: size(n) })
      y += size(n)
    })
  }
  const sentCol = laid.get("applied")?.col ?? 0
  const above = [...laid.values()].filter((n) => isStep(n.id) && n.col > sentCol)
  let y = above.length ? Math.max(...above.map((n) => n.y + n.h)) + LABEL : (laid.get("applied")?.y ?? 0)
  for (const n of nodes.filter((n) => isEnd(n.id)).sort((a, b) => ORDER.indexOf(a.id) - ORDER.indexOf(b.id))) {
    laid.set(n.id, { ...n, x: n.col * step, y, h: size(n) })
    y += size(n) + GAP
  }
  let bottom = 0
  for (const n of laid.values()) bottom = Math.max(bottom, n.y + n.h)
  return { laid, bottom }
}

/**
 * The scale (height per path) that fits the chart in `height`. Without the bars' minimum the
 * height grows linearly with the scale (the gaps are fixed), so two tries give it exactly;
 * the room the minimum takes is then left out, and the fit solved again.
 */
export function fitScale(data: { nodes: FlowNode[] }, height: number): number {
  if (!data.nodes.length) return 1
  const a = place(data.nodes, 0, 1, 0).bottom
  const slope = place(data.nodes, 0, 2, 0).bottom - a
  if (slope <= 0) return 1
  let room = height
  let scale = 1
  for (let i = 0; i < 4; i++) {
    scale = Math.max((room - (a - slope)) / slope, 0.01)
    const over = place(data.nodes, 0, scale).bottom - height
    if (over <= 0.01) break
    room -= over
  }
  return scale
}

/**
 * Positions in a `width`-wide box, at `scale` per path (by default, the one that fits
 * `height`), and the height it takes. Bands leave a node in the order of their targets and
 * enter in the order they left, so no two cross at a node.
 */
export function layout(
  data: { nodes: FlowNode[]; links: FlowLink[] },
  width: number,
  height: number,
  scale = fitScale(data, height),
): { nodes: LaidNode[]; links: LaidLink[]; height: number } {
  if (!data.nodes.length) return { nodes: [], links: [], height: 0 }
  const last = Math.max(...data.nodes.map((n) => n.col))
  const { laid, bottom } = place(data.nodes, last ? (width - NODE_W) / last : 0, scale)

  // Leaving: top to bottom by target. Entering: in the order the bands left.
  const rank = (k: NodeKind) => laid.get(k)!.y
  const sy = new Map<FlowLink, number>()
  const outUsed = new Map<NodeKind, number>()
  for (const l of [...data.links].sort((a, b) => rank(a.target) - rank(b.target))) {
    const s = laid.get(l.source)!
    const off = outUsed.get(s.id) ?? 0
    sy.set(l, s.y + off)
    outUsed.set(s.id, off + l.value * scale)
  }
  const inUsed = new Map<NodeKind, number>()
  const out: LaidLink[] = []
  for (const l of [...data.links].sort((a, b) => sy.get(a)! - sy.get(b)!)) {
    const s = laid.get(l.source)!
    const t = laid.get(l.target)!
    const h = l.value * scale
    const sy0 = sy.get(l)!
    const ty0 = t.y + (inUsed.get(t.id) ?? 0)
    inUsed.set(t.id, (inUsed.get(t.id) ?? 0) + h)
    const sx = s.x + NODE_W
    const tx = t.x
    const mx = (sx + tx) / 2
    const path = [
      `M${sx},${sy0}`,
      `C${mx},${sy0} ${mx},${ty0} ${tx},${ty0}`,
      `L${tx},${ty0 + h}`,
      `C${mx},${ty0 + h} ${mx},${sy0 + h} ${sx},${sy0 + h}`,
      "Z",
    ].join(" ")
    out.push({ ...l, sy0, sy1: sy0 + h, ty0, ty1: ty0 + h, path })
  }
  return { nodes: [...laid.values()], links: out, height: bottom }
}
