import { useMemo } from "react"
import { WorkflowIcon } from "lucide-react"

import { ApplicationSheet, Source } from "@/components/applications/application-sheet"
import { Chip, SearchBox, SortMenu } from "@/components/applications/filter-bar"
import { StatusMenu } from "@/components/applications/status"
import { Button } from "@/components/ui/button"
import { Sheet, SheetContent } from "@/components/ui/sheet"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import type { Application } from "@/lib/applications"
import {
  activityOf,
  applyFilters,
  filtersActive,
  groupOf,
  LIST_GROUPS,
  NO_FILTERS,
  rowOf,
  scoreOf,
  viewedOf,
  type ListFilters,
  type ListGroup,
  type Viewed,
} from "@/lib/application-filters"
import { fullDate, relativeDay } from "@/lib/format"
import { useT } from "@/lib/i18n"
import { DECISION_DOT, formatScore } from "@/lib/job-score"
import { postingItem, type AppTab } from "@/lib/routes"
import { itemKey, passes, pickName, type FlowPick, type Item, type NodeKind } from "@/lib/sankey"
import { cn } from "@/lib/utils"

/** A posting without an application: hollow while there's a decision to make, faded once hidden. */
const VIEWED_DOT: Record<Viewed, string> = {
  undecided: "border border-dashed border-muted-foreground",
  unscored: "border border-dashed border-muted-foreground",
  dismissed: "bg-muted-foreground/40",
}

/**
 * Every posting opened or applied to, newest activity first: the applications, whose status
 * changes in place, and the postings opened in the app without one, which open their sheet.
 * `pick`, from the chart above, narrows it to the postings behind a node or a band.
 */
export function History({
  rows,
  group,
  onGroup,
  pick,
  pathOf,
  onClearPick,
  openId,
  onOpenId,
  onOpenPosting,
  tab,
  onTab,
  filters,
  onFilters,
  onOpenProfile,
  everything,
}: {
  onOpenProfile: () => void
  /** Every application, whatever the period. */
  everything: Application[]
  /** The applications and the postings opened without one, in the period. */
  rows: Item[]
  filters: ListFilters
  onFilters: (f: ListFilters) => void
  group: ListGroup
  onGroup: (g: ListGroup) => void
  pick: FlowPick | null
  /** Each row's path in the chart, which the pick is matched against. */
  pathOf: (it: Item) => NodeKind[]
  onClearPick: () => void
  /** The application whose sheet is open. */
  openId: number | null
  onOpenId: (id: number | null) => void
  /** Open the sheet of a posting without an application, by its id in the address. */
  onOpenPosting: (item: string) => void
  /** The open sheet's tab, from the address. */
  tab: AppTab
  onTab: (tab: AppTab) => void
}) {
  const t = useT().applications
  // Chart pick, then the bar's filters and order; the status groups count what's left.
  const picked = useMemo(
    () => applyFilters(pick ? rows.filter((it) => passes(pathOf(it), pick)) : rows, filters),
    [rows, pick, pathOf, filters],
  )
  const counts = useMemo(() => {
    const c: Record<ListGroup, number> = { all: picked.length, viewed: 0, saved: 0, active: 0, offer: 0, closed: 0 }
    for (const it of picked) c[groupOf(it)]++
    return c
  }, [picked])
  const shown = group === "all" ? picked : picked.filter((it) => groupOf(it) === group)
  const narrowed = filtersActive(filters) || group !== "all" || !!pick
  const clearAll = () => {
    onFilters({ ...NO_FILTERS, sort: filters.sort })
    onGroup("all")
    onClearPick()
  }
  // Looked up among all of them: one opened from elsewhere (a duplicate's "Open") may be
  // outside the period.
  const open = everything.find((a) => a.id === openId) ?? null
  const openRow = (it: Item) => {
    if (it.app) return onOpenId(it.app.id)
    const item = postingItem(it.posting!.url)
    if (item) onOpenPosting(item)
  }

  return (
    <div className="space-y-4">
      {/* One row: which applications (status), narrowed by the chart's pick; then search and order. */}
      <div className="flex flex-wrap items-center gap-2">
        <Tabs value={group} onValueChange={(v) => onGroup(v as ListGroup)}>
          <TabsList aria-label={t.columns.status}>
            {LIST_GROUPS.map((g) => (
              <TabsTrigger key={g} value={g} className="gap-1.5 px-3">
                {t.groups[g]}
                <span className="text-xs font-normal text-muted-foreground tabular-nums">{counts[g]}</span>
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        {pick && (
          <Chip label={t.clearPick} onRemove={onClearPick}>
            <WorkflowIcon className="size-3.5 text-muted-foreground" />
            {pickName(pick)}
          </Chip>
        )}
        <div className="flex w-full items-center gap-2 sm:ml-auto sm:w-auto">
          <SearchBox value={filters.q} onChange={(q) => onFilters({ ...filters, q })} />
          <SortMenu value={filters.sort} onChange={(sort) => onFilters({ ...filters, sort })} />
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border bg-card">
        {shown.length === 0 ? (
          <div className="space-y-3 px-4 py-10 text-center">
            <p className="text-sm text-muted-foreground">
              {filtersActive(filters) || pick ? t.filters.noMatch : group === "viewed" ? t.emptyViewed : t.empty}
            </p>
            {narrowed && (
              <Button variant="outline" size="sm" onClick={clearAll}>
                {t.filters.clear}
              </Button>
            )}
          </div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="w-[42%] pl-4">{t.columns.position}</TableHead>
                <TableHead>{t.columns.status}</TableHead>
                <TableHead>{t.columns.score}</TableHead>
                <TableHead>{t.columns.activity}</TableHead>
                <TableHead className="pr-4">{t.columns.site}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((it) => {
                const row = rowOf(it)
                const viewed = viewedOf(it)
                const score = scoreOf(it)
                const at = activityOf(it)
                return (
                  <TableRow key={itemKey(it)} className="cursor-pointer" onClick={() => openRow(it)}>
                    <TableCell className="max-w-0 pl-4">
                      <div className="truncate font-medium">{row.title}</div>
                      <div className="truncate text-xs text-muted-foreground">
                        {[row.company, row.location].filter(Boolean).join(" · ")}
                      </div>
                    </TableCell>
                    <TableCell>
                      {it.app ? (
                        <StatusMenu app={it.app} />
                      ) : (
                        // Not an application yet: no status to change here; its sheet has "I applied".
                        <span className="inline-flex h-6 items-center gap-1.5 px-2 text-xs whitespace-nowrap text-muted-foreground">
                          <span className={cn("size-1.5 shrink-0 rounded-full", VIEWED_DOT[viewed!])} aria-hidden />
                          {t.viewed[viewed!]}
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="text-xs tabular-nums">
                      {score ? (
                        <span className="inline-flex items-center gap-1.5 font-medium">
                          <span className={cn("size-1.5 rounded-full", DECISION_DOT[score.decision])} />
                          {formatScore(score.value)}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground tabular-nums">
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <span>{relativeDay(at)}</span>
                        </TooltipTrigger>
                        <TooltipContent>{fullDate(at)}</TooltipContent>
                      </Tooltip>
                    </TableCell>
                    <TableCell className="pr-4">
                      <Source app={row} />
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        )}
      </div>

      <Sheet open={!!open} onOpenChange={(o) => !o && onOpenId(null)}>
        {/* As wide as a posting's sheet: the posting and the CV are read here too. */}
        <SheetContent className="flex flex-col gap-0 p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-2xl data-[side=right]:lg:max-w-3xl">
          {open && <ApplicationSheet
              key={open.id}
              app={open}
              tab={tab}
              onTab={onTab}
              onOpenProfile={onOpenProfile}
              onRemoved={() => onOpenId(null)}
            />}
        </SheetContent>
      </Sheet>
    </div>
  )
}
