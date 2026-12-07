import { useEffect, useMemo, useState } from "react"

import { AddApplication } from "@/components/applications/add-application"
import { ExportApplications } from "@/components/applications/export-applications"
import { PeriodSelect } from "@/components/applications/filter-bar"
import { FlowChart } from "@/components/applications/flow-chart"
import { History } from "@/components/applications/history"
import { inPeriod, NO_FILTERS, within, type ListFilters, type ListGroup, type Period } from "@/lib/application-filters"
import { summary, useApplications, useSelection, type Application } from "@/lib/applications"
import { useFlowPrefs } from "@/lib/flow-prefs"
import { applicationItem, findApplication, type AppTab } from "@/lib/routes"
import { Skeleton } from "@/components/ui/skeleton"
import { useT } from "@/lib/i18n"
import { cn } from "@/lib/utils"
import { drawn, itemKey, items as pathsOf, type FlowPick, type Item, type NodeKind } from "@/lib/sankey"

/**
 * Applications, general to particular: the key numbers, how the lot flows (a click on the chart
 * filters the list), and the list, where each status changes. The list holds the postings
 * opened in the app without an application too: everything looked at is found here.
 */
export function ApplicationsPage({
  item,
  tab,
  onOpen,
  onOpenPosting,
  onTab,
  onOpenProfile,
}: {
  /** The application open in the sheet, from the address (a posting without one has its own sheet). */
  item: string | null
  tab: AppTab
  /** Open one (by itself, or by number when just added), or close it with null. `replace`:
   * only rewrite the address of the one open. */
  onOpen: (app: Application | number | null, replace?: boolean) => void
  /** Open a posting without an application, by its id in the address. */
  onOpenPosting: (item: string) => void
  onTab: (tab: AppTab) => void
  onOpenProfile: () => void
}) {
  const t = useT().applications
  const list = useApplications()
  const all = useMemo(() => list.data ?? [], [list.data])
  const [period, setPeriod] = useState<Period>(null)
  const [filters, setFilters] = useState<ListFilters>(NO_FILTERS)
  // The period is the page's: numbers, chart and list all speak of the same applications.
  const apps = useMemo(() => all.filter((a) => inPeriod(a, period)), [all, period])
  const s = summary(apps)
  // Every posting's path, from the selection before applying: the chart and the numbers above.
  const selection = useSelection()
  const items = useMemo(
    () => pathsOf(all, selection.data?.postings, selection.data?.dismissed).filter((it) => within(it.at, period)),
    [all, selection.data, period],
  )
  const opened = items.filter((it) => it.path[0] === "opened").length
  const scored = items.filter((it) => it.path.includes("scored")).length
  const byHand = items.filter((it) => it.path[0] === "manual" && it.path.includes("applied")).length
  const [flowPrefs, setFlowPrefs] = useFlowPrefs()
  // A pick matches the paths as the chart draws them: one hidden there isn't listed either.
  const pathOf = useMemo(() => {
    const shown = drawn(items, { selection: flowPrefs.selection && opened > 0, hidden: new Set(flowPrefs.hidden) })
    const by = new Map(shown.map((it) => [itemKey(it), it.path] as const))
    return (it: Item): NodeKind[] => by.get(itemKey(it)) ?? []
  }, [items, flowPrefs, opened])
  const [group, setGroup] = useState<ListGroup>("all")
  const [pick, setPick] = useState<FlowPick | null>(null)
  // In the address: a posting's sheet can open its application here, and back works.
  const open = findApplication(all, item)
  const openId = open?.id ?? null
  const setOpenId = (id: number | null) => onOpen(id === null ? null : (all.find((a) => a.id === id) ?? id))
  // Opened by its number (just added, or an old link): the address takes its posting's id.
  useEffect(() => {
    if (open && item !== applicationItem(open)) onOpen(open, true)
  }, [open, item, onOpen])
  // With postings opened in the app, the selection leads: how many were scored, and how many
  // of those sent were added by hand instead.
  const stats = [
    ...(opened ? [{ label: t.stats.scored, value: scored, sub: t.ofOpened(opened) }] : []),
    { label: t.stats.sent, value: s.sent, sub: opened && byHand ? t.byHand(byHand) : null },
    { label: t.stats.answered, value: s.answered, sub: s.sent ? t.ofSent(s.sent) : null },
    { label: t.stats.interviews, value: s.interviews, sub: s.sent ? t.ofSent(s.sent) : null },
    { label: t.stats.offers, value: s.offers, sub: s.sent ? t.ofSent(s.sent) : null },
  ]

  return (
    <div className="mx-auto w-full max-w-6xl px-6 pb-16">
      <div className="flex flex-wrap items-center justify-between gap-3 pt-10 pb-6">
        <h1 className="text-2xl font-semibold tracking-tight">{t.title}</h1>
        <div className="flex items-center gap-2">
          <PeriodSelect
            value={period}
            onChange={(p) => {
              setPeriod(p)
              setPick(null) // a node or band of the old period may not exist in the new one
            }}
          />
          {all.length > 0 && <ExportApplications apps={all} period={period} q={filters.q} />}
          <AddApplication
            onAdded={(id) => {
              // Show it: no filter hiding it (a duplicate may be older than the period), its
              // sheet open to set the rest.
              setPeriod(null)
              setGroup("all")
              setPick(null)
              setFilters({ ...NO_FILTERS, sort: filters.sort })
              setOpenId(id)
            }}
          />
        </div>
      </div>

      {list.isPending || selection.isPending ? (
        <div className="space-y-4">
          <Skeleton className="h-28 w-full rounded-xl" />
          <Skeleton className="h-64 w-full rounded-xl" />
        </div>
      ) : list.isError ? (
        <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">
          {list.error.message}
        </p>
      ) : all.length === 0 && !selection.data?.postings.length ? (
        <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed px-6 py-20 text-center">
          <p className="text-sm font-medium">{t.emptyTitle}</p>
          <p className="max-w-md text-sm text-pretty text-muted-foreground">{t.emptyHint}</p>
          <div className="pt-1">
            <AddApplication onAdded={setOpenId} />
          </div>
        </div>
      ) : (
        <>
          {/* One card: the key numbers sum up the flow drawn under them. */}
          <section className="overflow-hidden rounded-xl border bg-card">
            <dl className={cn("grid grid-cols-2", stats.length > 4 ? "sm:grid-cols-5" : "sm:grid-cols-4")}>
              {stats.map((x, i) => (
                <div
                  key={x.label}
                  className={cn(
                    "px-6 py-4",
                    i > 0 && "sm:border-l",
                    i % 2 === 1 && "max-sm:border-l",
                    i > 1 && "max-sm:border-t",
                  )}
                >
                  <dt className="text-xs text-muted-foreground">{x.label}</dt>
                  <dd className="mt-1 flex items-baseline gap-2">
                    <span className="text-3xl font-semibold tracking-tight tabular-nums">{x.value}</span>
                    {x.sub && <span className="text-xs text-muted-foreground tabular-nums">{x.sub}</span>}
                  </dd>
                </div>
              ))}
            </dl>
            {(s.sent > 0 || opened > 0) && (
              <div className="border-t px-6 pt-4 pb-5">
                <h2 className="sr-only">{t.flowTitle}</h2>
                <FlowChart
                  items={items}
                  prefs={flowPrefs}
                  onPrefs={(p) => {
                    setFlowPrefs(p)
                    setPick(null) // what was picked may not be drawn any more
                  }}
                  selectionAvailable={opened > 0}
                  pick={pick}
                  onPick={(p) => {
                    setPick(p)
                    setGroup("all") // the pick is the filter now; a group could empty it
                  }}
                />
              </div>
            )}
          </section>

          <div className="mt-8">
            <History
              rows={items}
              everything={all}
              group={group}
              onGroup={setGroup}
              pick={pick}
              pathOf={pathOf}
              onClearPick={() => setPick(null)}
              openId={openId}
              onOpenId={setOpenId}
              onOpenPosting={onOpenPosting}
              tab={tab}
              onTab={onTab}
              filters={filters}
              onFilters={setFilters}
              onOpenProfile={onOpenProfile}
            />
          </div>
        </>
      )}
    </div>
  )
}
