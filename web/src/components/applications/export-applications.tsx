import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react"
import { keepPreviousData, useMutation, useQuery } from "@tanstack/react-query"
import { DownloadIcon, GripVerticalIcon, Loader2Icon, PencilIcon } from "lucide-react"
import { toast } from "sonner"

import { DatePicker } from "@/components/applications/date-picker"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { Skeleton } from "@/components/ui/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { api } from "@/lib/api"
import { sentAt, type Period } from "@/lib/application-filters"
import {
  columnsOf,
  countOf,
  DEFAULT_GROUPS,
  EXPORT_GROUPS,
  exportRequest,
  moveColumn,
  RANGE_KEYS,
  rangeKeyOf,
  rangeOf,
  toggleColumn,
  totalOf,
  useExportPrefs,
  type DayRange,
  type ExportColumn,
  type ExportGroup,
  type RangeKey,
} from "@/lib/application-export"
import type { Application } from "@/lib/applications"
import { msgs, useLocale, useT } from "@/lib/i18n"
import { useDebounced } from "@/lib/queries"
import { cn, saveFile } from "@/lib/utils"

/** "Export" in the page header, beside the period it starts from. */
export function ExportApplications({ apps, period, q }: { apps: Application[]; period: Period; q: string }) {
  const t = useT().applications.export
  const [open, setOpen] = useState(false)
  return (
    <>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button variant="outline" size="sm" onClick={() => setOpen(true)} aria-label={t.title}>
            <DownloadIcon />
            <span className="max-sm:sr-only">{t.button}</span>
          </Button>
        </TooltipTrigger>
        <TooltipContent className="sm:hidden">{t.title}</TooltipContent>
      </Tooltip>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="flex max-h-[min(54rem,92svh)] flex-col gap-0 p-0 sm:max-w-3xl">
          {/* Mounted on opening: the period and the statuses start again from the page's. */}
          {open && <ExportForm apps={apps} period={period} q={q} onDone={() => setOpen(false)} />}
        </DialogContent>
      </Dialog>
    </>
  )
}

function ExportForm({
  apps,
  period,
  q,
  onDone,
}: {
  apps: Application[]
  period: Period
  q: string
  onDone: () => void
}) {
  const all = useT().applications
  const t = all.export
  const id = useId()
  const [prefs, setPrefs] = useExportPrefs()
  const [rangeKey, setRangeKey] = useState<RangeKey>(() => rangeKeyOf(period))
  const [range, setRange] = useState<DayRange>(() => rangeOf(rangeKeyOf(period) as Exclude<RangeKey, "custom">))
  const [groups, setGroups] = useState<ExportGroup[]>(DEFAULT_GROUPS)
  const search = q.trim()
  const [onlySearch, setOnlySearch] = useState(false)
  const query = onlySearch ? search : ""

  // The first day an application was sent: where "since ever" starts on the calendar.
  const first = useMemo(
    () => new Date(apps.reduce((min, a) => (sentAt(a) < min ? sentAt(a) : min), sentAt(apps[0]))),
    [apps],
  )
  const columns = columnsOf(prefs)
  const request = useMemo(() => exportRequest(prefs, range, groups, query), [prefs, range, groups, query])
  // The server counts the applications and writes the first rows, as the file will hold them;
  // the last answer stays while the next choice is asked for.
  const asked = useDebounced(request, 150)
  const locale = useLocale() // the header, statuses, dates and decimals are the language's
  const preview = useQuery({
    queryKey: ["applications", "export-preview", locale, asked],
    queryFn: () => api.applications.exportPreview(asked),
    placeholderData: keepPreviousData,
  })
  const shown = preview.data
  const count = shown?.count ?? 0
  // The count on the button is the current choices' only once their answer is in.
  const settled = asked === request && !preview.isPlaceholderData && !preview.isFetching

  const pickRange = (k: RangeKey) => {
    setRangeKey(k)
    if (k !== "custom") setRange(rangeOf(k))
  }
  // A date changed by hand is a range of its own, whatever shortcut it started from.
  const setDay = (side: "from" | "to", d: Date) => {
    setRangeKey("custom")
    setRange((r) => ({ ...r, [side]: d }))
  }

  const run = useMutation({
    mutationFn: () => api.applications.export(request),
  })
  // Handlers given to mutate() don't run once the dialog is gone: a file asked for and then
  // cancelled is never saved.
  const start = () =>
    run.mutate(undefined, {
      onSuccess: ({ blob, filename }) => {
        saveFile(blob, filename)
        onDone()
      },
      onError: (e) => toast.error(msgs().applications.export.failed, { description: e.message }),
    })

  return (
    <>
      <DialogHeader className="border-b px-6 pt-5 pb-4">
        <DialogTitle>{t.title}</DialogTitle>
        <DialogDescription>{t.description}</DialogDescription>
      </DialogHeader>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="grid grid-cols-[minmax(0,1fr)] sm:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
          <div className="space-y-6 px-6 py-5">
            <section className="space-y-2.5">
              <SectionTitle hint={t.periodHint}>{t.period}</SectionTitle>
              <ToggleGroup
                type="single"
                variant="outline"
                size="sm"
                value={rangeKey}
                onValueChange={(v) => v && pickRange(v as RangeKey)}
                className="flex flex-wrap justify-start"
                aria-label={t.period}
              >
                {RANGE_KEYS.map((k) => (
                  <ToggleGroupItem key={k} value={k} className="h-7 rounded-full px-3 text-xs">
                    {k === "custom" && <PencilIcon className="size-3" />}
                    {k === "thisMonth" || k === "lastMonth" || k === "custom" ? t.ranges[k] : all.filters.periods[k]}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
              <div className="grid grid-cols-2 gap-2">
                <DayField label={t.from}>
                  <DatePicker
                    label={t.from}
                    value={range.from ?? first}
                    max={range.to}
                    today={false}
                    onChange={(d) => setDay("from", d)}
                    className="w-full justify-start"
                  />
                </DayField>
                <DayField label={t.to}>
                  <DatePicker
                    label={t.to}
                    value={range.to}
                    min={range.from ?? first}
                    onChange={(d) => setDay("to", d)}
                    className="w-full justify-start"
                  />
                </DayField>
              </div>
            </section>

            <section className="space-y-2.5">
              <SectionTitle hint={shown && t.ofTotal(count, totalOf(shown))}>{t.which}</SectionTitle>
              <div className="space-y-2">
                {EXPORT_GROUPS.map((g) => (
                  <CheckRow
                    key={g}
                    id={`${id}-${g}`}
                    checked={groups.includes(g)}
                    onChange={(on) => setGroups(on ? [...groups, g] : groups.filter((x) => x !== g))}
                    label={all.groups[g]}
                    count={shown && countOf(shown, g)}
                  />
                ))}
                {search && (
                  <CheckRow
                    id={`${id}-search`}
                    checked={onlySearch}
                    onChange={setOnlySearch}
                    label={t.onlySearch(search)}
                  />
                )}
              </div>
            </section>

            <section className="space-y-2.5">
              <SectionTitle>{t.format}</SectionTitle>
              <ToggleGroup
                type="single"
                variant="outline"
                size="sm"
                spacing={0}
                value={prefs.format}
                onValueChange={(v) => v && setPrefs({ ...prefs, format: v as "xlsx" | "csv" })}
                aria-label={t.format}
              >
                <ToggleGroupItem value="xlsx" className="px-3 text-xs">
                  {t.formats.xlsx}
                </ToggleGroupItem>
                <ToggleGroupItem value="csv" className="px-3 text-xs">
                  {t.formats.csv}
                </ToggleGroupItem>
              </ToggleGroup>
              <CheckRow
                id={`${id}-history`}
                checked={prefs.format === "xlsx" && prefs.history}
                disabled={prefs.format === "csv"}
                onChange={(on) => setPrefs({ ...prefs, history: on })}
                label={t.history}
                note={prefs.format === "csv" ? t.historyExcelOnly : undefined}
              />
            </section>
          </div>

          <section className="space-y-2.5 border-t px-6 py-5 sm:border-t-0 sm:border-l">
            <div className="space-y-1">
              <SectionTitle hint={t.ofTotal(columns.length, prefs.order.length)}>{t.columns}</SectionTitle>
              <p className="text-xs text-muted-foreground">{t.moveHint}</p>
            </div>
            <ColumnList
              order={prefs.order}
              on={prefs.on}
              onToggle={(c) => setPrefs(toggleColumn(prefs, c))}
              onMove={(c, to) => setPrefs(moveColumn(prefs, c, to))}
            />
          </section>
        </div>

        <section className="space-y-2 border-t px-6 py-4">
          <SectionTitle hint={shown && count > shown.rows.length ? t.previewHint(shown.rows.length) : undefined}>
            {t.preview}
          </SectionTitle>
          {!columns.length ? (
            <p className="text-xs text-muted-foreground">{t.noColumns}</p>
          ) : preview.isError ? (
            <p className="text-xs text-destructive">{preview.error.message}</p>
          ) : !shown ? (
            <Skeleton className="h-24 w-full" />
          ) : !shown.rows.length ? (
            <p className="text-xs text-muted-foreground">{t.none}</p>
          ) : (
            <div className="overflow-x-auto rounded-md border">
              <Table className="text-xs">
                <TableHeader>
                  <TableRow>
                    {shown.header.map((h, i) => (
                      <TableHead key={i} className="h-8 text-xs">
                        {h}
                      </TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {shown.rows.map((row, r) => (
                    <TableRow key={r}>
                      {row.map((cell, i) => (
                        <TableCell key={i} className="max-w-48 truncate py-1.5 tabular-nums">
                          {cell}
                        </TableCell>
                      ))}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </section>
      </div>

      <DialogFooter className="m-0 items-center gap-3 rounded-b-xl border-t bg-muted/50 px-6 py-3 sm:justify-between">
        <p className="text-xs text-muted-foreground tabular-nums">{t.summary(count, columns.length)}</p>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={onDone}>
            {msgs().common.cancel}
          </Button>
          <Button size="sm" disabled={!settled || !count || !columns.length || run.isPending} onClick={start}>
            {run.isPending ? <Loader2Icon className="animate-spin" /> : <DownloadIcon />}
            {t.submit(count)}
          </Button>
        </div>
      </DialogFooter>
    </>
  )
}

function SectionTitle({ children, hint }: { children: ReactNode; hint?: string }) {
  return (
    <h3 className="flex min-w-0 shrink-0 items-baseline justify-between gap-3 text-sm font-medium">
      {children}
      {hint && <span className="truncate text-xs font-normal text-muted-foreground tabular-nums">{hint}</span>}
    </h3>
  )
}

function DayField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="space-y-1">
      <span className="text-xs text-muted-foreground">{label}</span>
      {children}
    </div>
  )
}

function CheckRow({
  id,
  checked,
  onChange,
  label,
  count,
  note,
  disabled,
}: {
  id: string
  checked: boolean
  onChange: (on: boolean) => void
  label: string
  count?: number
  note?: string
  disabled?: boolean
}) {
  return (
    <div className="flex items-center gap-2.5">
      <Checkbox id={id} checked={checked} disabled={disabled} onCheckedChange={(v) => onChange(v === true)} />
      <Label htmlFor={id} className={cn("text-sm font-normal", disabled && "text-muted-foreground")}>
        {label}
        {count !== undefined && <span className="text-muted-foreground tabular-nums">· {count}</span>}
      </Label>
      {note && <span className="ml-auto text-xs text-muted-foreground">{note}</span>}
    </div>
  )
}

/** Every column, ticked or not, in the file's order: dragged by its handle, or moved with the arrows. */
function ColumnList({
  order,
  on,
  onToggle,
  onMove,
}: {
  order: ExportColumn[]
  on: ExportColumn[]
  onToggle: (c: ExportColumn) => void
  onMove: (c: ExportColumn, to: ExportColumn) => void
}) {
  const t = useT().applications.export
  const id = useId()
  const [dragging, setDragging] = useState<ExportColumn | null>(null)
  // Moved with the keys: its handle keeps the focus, though moving down re-inserts its row.
  const handles = useRef(new Map<ExportColumn, HTMLButtonElement>())
  const [moved, setMoved] = useState<ExportColumn | null>(null)
  useEffect(() => {
    if (moved) handles.current.get(moved)?.focus()
  }, [order, moved])
  return (
    <ul className="divide-y rounded-md border">
      {order.map((c, i) => (
        <li
          key={c}
          onDragOver={(e) => {
            if (!dragging) return
            e.preventDefault()
            if (dragging !== c) onMove(dragging, c)
          }}
          onDrop={(e) => e.preventDefault()}
          className={cn("flex items-center gap-2 px-2 py-1.5", dragging === c && "bg-muted")}
        >
          <button
            type="button"
            ref={(el) => {
              if (el) handles.current.set(c, el)
              else handles.current.delete(c)
            }}
            onBlur={() => setMoved(null)}
            draggable
            onDragStart={(e) => {
              e.dataTransfer.effectAllowed = "move"
              e.dataTransfer.setData("text/plain", c)
              setDragging(c)
            }}
            onDragEnd={() => setDragging(null)}
            onKeyDown={(e) => {
              const to = e.key === "ArrowUp" ? order[i - 1] : e.key === "ArrowDown" ? order[i + 1] : undefined
              if (!to) return
              e.preventDefault()
              setMoved(c)
              onMove(c, to)
            }}
            aria-label={t.move(t.columnNames[c])}
            className="flex size-6 cursor-grab items-center justify-center rounded text-muted-foreground outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 active:cursor-grabbing"
          >
            <GripVerticalIcon className="size-3.5" />
          </button>
          <Checkbox id={`${id}-${c}`} checked={on.includes(c)} onCheckedChange={() => onToggle(c)} />
          <Label
            htmlFor={`${id}-${c}`}
            className={cn("flex-1 text-sm font-normal", !on.includes(c) && "text-muted-foreground")}
          >
            {t.columnNames[c]}
          </Label>
          {c === "posting" && <span className="text-xs text-muted-foreground">{t.long}</span>}
        </li>
      ))}
    </ul>
  )
}
