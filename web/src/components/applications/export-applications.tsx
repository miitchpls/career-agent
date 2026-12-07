import { useId, useMemo, useState, type ReactNode } from "react"
import { useMutation } from "@tanstack/react-query"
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { api } from "@/lib/api"
import { matches, sentAt, type Period } from "@/lib/application-filters"
import {
  columnsOf,
  DEFAULT_GROUPS,
  EXPORT_GROUPS,
  exportable,
  exportRequest,
  inRange,
  moveColumn,
  PRESET_KEYS,
  presetOf,
  RANGE_KEYS,
  rangeKeyOf,
  rangeOf,
  toggleColumn,
  useExportPrefs,
  withPreset,
  type DayRange,
  type ExportColumn,
  type ExportGroup,
  type RangeKey,
} from "@/lib/application-export"
import { GROUP_OF, lastActivity, statusOf, type Application } from "@/lib/applications"
import { intlTag, msgs, useT } from "@/lib/i18n"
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

const PREVIEW_ROWS = 3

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
  // Within the dates and the search, before the statuses: how many each group adds.
  const inDates = useMemo(() => apps.filter((a) => inRange(a, range) && matches(a, query)), [apps, range, query])
  const countOf = (g: ExportGroup) => inDates.filter((a) => GROUP_OF[statusOf(a)] === g).length
  const rows = useMemo(() => exportable(apps, range, groups, query), [apps, range, groups, query])
  const columns = columnsOf(prefs)
  const preset = presetOf(prefs)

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
    mutationFn: () => api.applications.export(exportRequest(prefs, range, groups, query)),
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
                    min={range.from ?? undefined}
                    onChange={(d) => setDay("to", d)}
                    className="w-full justify-start"
                  />
                </DayField>
              </div>
            </section>

            <section className="space-y-2.5">
              <SectionTitle hint={t.ofTotal(rows.length, inDates.length)}>{t.which}</SectionTitle>
              <div className="space-y-2">
                {EXPORT_GROUPS.map((g) => (
                  <CheckRow
                    key={g}
                    id={`${id}-${g}`}
                    checked={groups.includes(g)}
                    onChange={(on) => setGroups(on ? [...groups, g] : groups.filter((x) => x !== g))}
                    label={all.groups[g]}
                    count={countOf(g)}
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
            <div className="flex min-w-0 items-center justify-between gap-3">
              <SectionTitle>{t.columns}</SectionTitle>
              <Select
                value={preset ?? "custom"}
                onValueChange={(v) => v !== "custom" && setPrefs(withPreset(prefs, v as (typeof PRESET_KEYS)[number]))}
              >
                <SelectTrigger size="sm" className="h-7 w-auto min-w-0 gap-1.5 text-xs" aria-label={t.preset}>
                  <span className="shrink-0 text-muted-foreground">{t.preset}:</span>
                  <span className="truncate">
                    <SelectValue />
                  </span>
                </SelectTrigger>
                <SelectContent align="end">
                  {PRESET_KEYS.map((k) => (
                    <SelectItem key={k} value={k}>
                      {t.presets[k]}
                    </SelectItem>
                  ))}
                  {!preset && (
                    <SelectItem value="custom" disabled>
                      {t.presets.custom}
                    </SelectItem>
                  )}
                </SelectContent>
              </Select>
            </div>
            <ColumnList
              order={prefs.order}
              on={prefs.on}
              onToggle={(c) => setPrefs(toggleColumn(prefs, c))}
              onMove={(c, to) => setPrefs(moveColumn(prefs, c, to))}
            />
            <p className="text-xs text-muted-foreground">{t.moveHint}</p>
          </section>
        </div>

        <section className="space-y-2 border-t px-6 py-4">
          <SectionTitle hint={rows.length > PREVIEW_ROWS ? t.previewHint(PREVIEW_ROWS) : undefined}>
            {t.preview}
          </SectionTitle>
          {!columns.length ? (
            <p className="text-xs text-muted-foreground">{t.noColumns}</p>
          ) : !rows.length ? (
            <p className="text-xs text-muted-foreground">{t.none}</p>
          ) : (
            <div className="overflow-x-auto rounded-md border">
              <Table className="text-xs">
                <TableHeader>
                  <TableRow>
                    {columns.map((c) => (
                      <TableHead key={c} className="h-8 text-xs">
                        {t.columnNames[c]}
                      </TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.slice(0, PREVIEW_ROWS).map((a) => (
                    <TableRow key={a.id}>
                      {columns.map((c) => (
                        <TableCell key={c} className="max-w-48 truncate py-1.5 tabular-nums">
                          {cellOf(a, c)}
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
        <p className="text-xs text-muted-foreground tabular-nums">{t.summary(rows.length, columns.length)}</p>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={onDone}>
            {msgs().common.cancel}
          </Button>
          <Button size="sm" disabled={!rows.length || !columns.length || run.isPending} onClick={() => run.mutate()}>
            {run.isPending ? <Loader2Icon className="animate-spin" /> : <DownloadIcon />}
            {t.submit(rows.length)}
          </Button>
        </div>
      </DialogFooter>
    </>
  )
}

/** A cell of the preview, as the file will show it. */
function cellOf(a: Application, c: ExportColumn): string {
  const m = msgs().applications
  const date = (iso: string) => new Date(iso).toLocaleDateString(intlTag(), { day: "2-digit", month: "2-digit", year: "numeric" })
  switch (c) {
    case "sent":
      return date(sentAt(a))
    case "status_at":
      return date(lastActivity(a))
    case "status":
      return m.statuses[statusOf(a)]
    case "site":
      return a.site === "linkedin" ? "LinkedIn" : a.site === "indeed" ? "Indeed" : m.export.otherSite
    case "score":
      return a.score ? String(a.score.value) : ""
    case "posting":
      return a.posting?.description ?? ""
    case "cv":
      return a.cv ?? ""
    default:
      return a[c]
  }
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
