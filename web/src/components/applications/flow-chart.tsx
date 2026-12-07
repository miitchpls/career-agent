import { useMemo, useRef, useState } from "react"
import { SlidersHorizontalIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Switch } from "@/components/ui/switch"
import { Label } from "@/components/ui/label"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import type { FlowPrefs } from "@/lib/flow-prefs"
import { useT } from "@/lib/i18n"
import {
  drawn,
  fitScale,
  flows,
  isEnd,
  isExit,
  layout,
  NODE_W,
  nodeName,
  passes,
  samePick,
  SELECTION,
  type FlowPick,
  type Item,
  type LaidLink,
  type LaidNode,
  type NodeKind,
} from "@/lib/sankey"
import { cn } from "@/lib/utils"

const W = 1000
/** The tallest the chart gets; hiding nodes makes it shorter, never the bars thicker. */
const H = 320
const LABELS = 170 // room right of the endings for their labels
const PAD_TOP = 26 // a step's label sits above it
const PHASES = 24 // the phases' names above the steps' labels
/** The most a path is thick: a handful of applications don't make bars the chart's height. */
const MAX_SCALE = 8

/**
 * Status colours (the data-viz reference status palette: good / critical, fixed in both
 * themes), on the endings only: the eye follows the flow in the text colour and lands on the
 * outcome. Every node is labelled, so colour never carries meaning alone.
 */
const TONE: Partial<Record<NodeKind, string>> = { offer: "#0ca30c", rejected: "#d03b3b" }
/** Where a flow stops without an outcome: quieter than the steps. */
const FADED: Partial<Record<NodeKind, number>> = {
  ghosted: 0.35,
  withdrawn: 0.35,
  undecided: 0.3,
  dismissed: 0.3,
  unscored: 0.3,
  toSend: 0.6,
  manual: 0.55,
}
/** The nodes the options list, in two groups. */
const SELECTION_OPTIONS: NodeKind[] = ["manual", "toSend", "undecided", "dismissed", "unscored"]
const END_OPTIONS: NodeKind[] = ["rejected", "ghosted", "withdrawn"]

const isSelection = (k: NodeKind) => (SELECTION as readonly string[]).includes(k)
/** Selection nodes the hand-added applications reach as well: no share of those opened. */
const MIXED: NodeKind[] = ["manual", "toSend", "dismissed"]

type Hover = { kind: "link"; link: LaidLink } | { kind: "node"; node: LaidNode }

const pickOf = (h: Hover): FlowPick =>
  h.kind === "node" ? { node: h.node.id } : { source: h.link.source, target: h.link.target }

const touches = (l: LaidLink, pick: FlowPick) =>
  "node" in pick ? l.source === pick.node || l.target === pick.node : l.source === pick.source && l.target === pick.target

/**
 * From the postings opened to where each application ended (or, without the selection
 * phase, from "sent"). A click on a node or a band behind some applications picks it (the
 * list below shows them); again, unpicks it. The button top right chooses what's drawn.
 */
export function FlowChart({
  items,
  prefs,
  onPrefs,
  selectionAvailable,
  pick,
  onPick,
}: {
  /** Every posting's path in the period. */
  items: Item[]
  prefs: FlowPrefs
  onPrefs: (p: FlowPrefs) => void
  /** Whether any posting was opened in the app in the period: else there's no selection to draw. */
  selectionAvailable: boolean
  pick: FlowPick | null
  onPick: (p: FlowPick | null) => void
}) {
  const t = useT().applications
  const [hover, setHover] = useState<{ h: Hover; x: number; y: number } | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const selection = prefs.selection && selectionAvailable
  const hidden = useMemo(() => new Set(prefs.hidden), [prefs.hidden])

  const shown = useMemo(() => drawn(items, { selection, hidden }), [items, selection, hidden])
  // Everything, to size the bars: hiding a node shortens the chart, the scale stays.
  const whole = useMemo(() => flows(drawn(items, { selection, hidden: new Set() }), selection), [items, selection])
  const scale = useMemo(() => Math.min(fitScale(whole, H - (selection ? PHASES : 0)), MAX_SCALE), [whole, selection])
  const data = useMemo(() => flows(shown, selection), [shown, selection])
  const laid = useMemo(() => layout(data, W - LABELS, H, scale), [data, scale])
  // With the selection on, every node's count before anything is hidden (for the options).
  const counts = useMemo(() => {
    const all = flows(drawn(items, { selection: true, hidden: new Set() }), true)
    return new Map(all.nodes.map((n) => [n.id, n.value]))
  }, [items])
  const totalOf = (k: NodeKind) => whole.nodes.find((n) => n.id === k)?.value ?? 0

  const top = PAD_TOP + (selection ? PHASES : 0)
  const opened = totalOf("opened")
  const sent = totalOf("applied")
  // A share of what came before: of those opened in the selection, of those sent after it.
  // None for what the hand-added ones reach too (they were never opened) or start.
  const share = (v: number, k: NodeKind) =>
    MIXED.includes(k)
      ? null
      : isSelection(k)
        ? opened
          ? t.pctOfOpened(Math.round((v / opened) * 100))
          : null
        : sent
          ? t.pctOfSent(Math.round((v / sent) * 100))
          : null

  // Only what some application went through can filter the list.
  const apps = shown.filter((it) => it.app)
  const pickable = (p: FlowPick) => apps.some((it) => passes(it.path, p))

  const track = (h: Hover) => (e: React.PointerEvent) => {
    const r = box.current?.getBoundingClientRect()
    if (r) setHover({ h, x: e.clientX - r.left, y: e.clientY - r.top })
  }
  const toggle = (p: FlowPick) => pickable(p) && onPick(samePick(pick, p) ? null : p)
  // What's lit: the hovered mark, else the picked one, else everything.
  const focus = hover ? pickOf(hover.h) : pick
  const lit = (l: LaidLink) => !focus || touches(l, focus)
  const nodeLit = (n: LaidNode) =>
    !focus || ("node" in focus && focus.node === n.id) || laid.links.some((l) => lit(l) && (l.source === n.id || l.target === n.id))

  const options = (
    <FlowOptions prefs={prefs} onPrefs={onPrefs} selectionAvailable={selectionAvailable} counts={counts} />
  )
  if (!laid.nodes.length)
    return (
      <div className="relative">
        <div className="absolute top-0 right-0">{options}</div>
        <p className="px-4 py-12 text-center text-sm text-muted-foreground">{t.flowEmpty}</p>
      </div>
    )

  const tip = hover?.h
  const tipPick = tip && pickOf(tip)
  const tipValue = tip ? (tip.kind === "link" ? tip.link.value : tip.node.value) : 0
  const tipShare = tip ? share(tipValue, tip.kind === "link" ? tip.link.source : tip.node.id) : null
  const tipAll = tip?.kind === "node" ? totalOf(tip.node.id) : 0
  const sentX = laid.nodes.find((n) => n.id === "applied")?.x

  return (
    <div ref={box} className="relative" onPointerLeave={() => setHover(null)}>
      <div className="absolute top-0 right-0 z-10">{options}</div>
      <svg
        viewBox={`0 0 ${W} ${laid.height + top + 4}`}
        className="h-auto w-full overflow-visible text-foreground"
        role="group"
        aria-label={t.flowTitle}
      >
        {selection && (
          <g className="fill-muted-foreground text-[11px] tracking-wider uppercase">
            <text x={0} y={12}>
              {t.phases.selection}
            </text>
            {/* Nothing sent yet: the selection alone, no second phase to name. */}
            {sentX !== undefined && (
              <>
                <text x={sentX} y={12}>
                  {t.phases.applications}
                </text>
                <line x1={sentX - 16} x2={sentX - 16} y1={0} y2={16} stroke="currentColor" strokeOpacity={0.25} strokeDasharray="3 4" />
              </>
            )}
          </g>
        )}
        <g transform={`translate(0 ${top})`}>
          <defs>
            {laid.links.map((l) => {
              const s = laid.nodes.find((n) => n.id === l.source)!
              const d = laid.nodes.find((n) => n.id === l.target)!
              const tone = TONE[l.target]
              return (
                <linearGradient key={l.source + l.target} id={`g-${l.source}-${l.target}`} gradientUnits="userSpaceOnUse" x1={s.x + NODE_W} x2={d.x} y1={0} y2={0}>
                  <stop offset="0%" stopColor="currentColor" stopOpacity={0.12} />
                  <stop offset="100%" stopColor={tone ?? "currentColor"} stopOpacity={tone ? 0.5 : isExit(l.target) ? 0.06 : 0.12} />
                </linearGradient>
              )
            })}
          </defs>
          {laid.links.map((l) => {
            const strong = !!focus && lit(l)
            const p = { source: l.source, target: l.target }
            return (
              <path
                key={`${l.source}>${l.target}`}
                d={l.path}
                // Grey where the band starts, the colour of its ending where it arrives: the
                // left stays calm and the eye lands on where applications end up.
                fill={`url(#g-${l.source}-${l.target})`}
                className={cn("transition-opacity duration-150", pickable(p) && "cursor-pointer")}
                opacity={!lit(l) ? 0.2 : strong ? 1 : 0.85}
                onPointerMove={track({ kind: "link", link: l })}
                onClick={() => toggle(p)}
              />
            )
          })}
          {laid.nodes.map((n) => {
            const beside = isEnd(n.id) || isExit(n.id)
            const picked = samePick(pick, { node: n.id })
            const canPick = pickable({ node: n.id })
            return (
              <g
                key={n.id}
                role={canPick ? "button" : undefined}
                tabIndex={canPick ? 0 : undefined}
                aria-pressed={canPick ? picked : undefined}
                aria-label={`${nodeName(n.id)} ${n.value}`}
                className={cn("outline-none transition-opacity duration-150", canPick && "cursor-pointer", !nodeLit(n) && "opacity-40")}
                onPointerMove={track({ kind: "node", node: n })}
                onClick={() => toggle({ node: n.id })}
                onKeyDown={(e) => {
                  if (canPick && (e.key === "Enter" || e.key === " ")) {
                    e.preventDefault()
                    toggle({ node: n.id })
                  }
                }}
              >
                {/* A wider invisible target than the 8px bar. */}
                <rect x={n.x - 6} y={n.y} width={NODE_W + 12} height={n.h} fill="transparent" />
                <rect
                  x={n.x}
                  y={n.y}
                  width={NODE_W}
                  height={n.h}
                  rx={2}
                  strokeWidth={3}
                  stroke={picked ? "currentColor" : "transparent"}
                  fill={TONE[n.id] ?? "currentColor"}
                  opacity={FADED[n.id] ?? 1}
                />
                {/* Steps: label above (bands leave to the right). Exits and endings: label beside. */}
                <text
                  x={beside ? n.x + NODE_W + 10 : n.x}
                  y={beside ? n.y + n.h / 2 : n.y - 9}
                  dominantBaseline={beside ? "middle" : "auto"}
                  className="fill-foreground stroke-card text-[13px] [paint-order:stroke] [stroke-linejoin:round] [stroke-width:4px]"
                >
                  <tspan className="font-medium">{nodeName(n.id)}</tspan>
                  <tspan dx={6} className="fill-muted-foreground tabular-nums">
                    {n.value}
                  </tspan>
                </text>
              </g>
            )
          })}
        </g>
      </svg>

      {tip && hover && tipPick && (
        <div
          className="pointer-events-none absolute z-10 space-y-0.5 rounded-md border bg-popover px-2.5 py-1.5 text-xs whitespace-nowrap text-popover-foreground shadow-md"
          style={{ left: hover.x + 12, top: hover.y + 12 }}
        >
          <p>
            <span className="font-medium">
              {tip.kind === "link" ? `${nodeName(tip.link.source)} → ${nodeName(tip.link.target)}` : nodeName(tip.node.id)}
            </span>
            <span className="ml-2 tabular-nums">{tipValue}</span>
            {tipShare && <span className="ml-1.5 text-muted-foreground tabular-nums">· {tipShare}</span>}
          </p>
          {tip.kind === "node" && tipAll > tip.node.value && (
            <p className="text-muted-foreground">{t.hiddenPart(tipAll, tipAll - tip.node.value)}</p>
          )}
          {tip.kind === "node" && tip.node.waiting > 0 && <p className="text-muted-foreground">{t.waiting(tip.node.waiting)}</p>}
          {pickable(tipPick) && <p className="text-muted-foreground">{samePick(pick, tipPick) ? t.unpickHint : t.pickHint}</p>}
        </div>
      )}
    </div>
  )
}

/** The button top right: the selection phase on or off, and which nodes to draw. */
function FlowOptions({
  prefs,
  onPrefs,
  selectionAvailable,
  counts,
}: {
  prefs: FlowPrefs
  onPrefs: (p: FlowPrefs) => void
  selectionAvailable: boolean
  counts: Map<NodeKind, number>
}) {
  const t = useT().applications
  const o = t.flowOptions
  const selection = prefs.selection && selectionAvailable
  const set = (k: NodeKind, on: boolean) =>
    onPrefs({ ...prefs, hidden: on ? prefs.hidden.filter((x) => x !== k) : [...prefs.hidden, k] })
  const row = (k: NodeKind, disabled = false) => (
    <Label key={k} className={cn("flex h-7 items-center gap-2.5 text-sm font-normal", disabled && "opacity-50")}>
      <Checkbox checked={!prefs.hidden.includes(k)} disabled={disabled} onCheckedChange={(v) => set(k, v === true)} />
      {nodeName(k)}
      <span className="ml-auto text-xs text-muted-foreground tabular-nums">{counts.get(k) ?? 0}</span>
    </Label>
  )
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline" size="icon-sm" aria-label={o.button} title={o.button}>
          <SlidersHorizontalIcon />
        </Button>
      </PopoverTrigger>
      {/* Its own spacing: rows close together, a little air around the groups. */}
      <PopoverContent align="end" collisionPadding={16} className="w-64 gap-0 p-3">
        <p className="text-sm font-medium">{o.button}</p>
        <Label className={cn("mt-3 flex h-7 items-center justify-between gap-3 text-sm font-normal", !selectionAvailable && "opacity-50")}>
          {o.phase}
          <Switch
            checked={selection}
            disabled={!selectionAvailable}
            onCheckedChange={(v) => onPrefs({ ...prefs, selection: v })}
          />
        </Label>
        {!selectionAvailable && <p className="text-xs text-muted-foreground">{o.noSelection}</p>}
        <p className="mt-3 mb-1 text-[11px] font-medium tracking-wider text-muted-foreground uppercase">{o.selection}</p>
        {SELECTION_OPTIONS.map((k) => row(k, !selection))}
        <p className="mt-3 mb-1 text-[11px] font-medium tracking-wider text-muted-foreground uppercase">{o.ends}</p>
        {END_OPTIONS.map((k) => row(k))}
        <p className="mt-3 border-t pt-3 text-xs text-pretty text-muted-foreground">{o.note}</p>
      </PopoverContent>
    </Popover>
  )
}
