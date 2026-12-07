import { useState } from "react"
import type { Locale as DayLocale } from "react-day-picker"
import { de, enGB, es, fr, id, it, ja, ko, nl, ptBR, ru, tr, zhCN } from "react-day-picker/locale"
import { CalendarIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Calendar } from "@/components/ui/calendar"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { intlTag, useLocale, useT, type Locale } from "@/lib/i18n"
import { cn } from "@/lib/utils"

const DAY_LOCALES: Record<Locale, DayLocale> = { it, en: enGB, de, es, fr, pt: ptBR, nl, tr, ru, id, zh: zhCN, ja, ko }

const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString()

/** A day, picked on a calendar from a button that shows it ("Today", "3 Nov 2026"). */
export function DatePicker({
  value,
  onChange,
  min,
  max,
  disabled,
  label,
  variant = "outline",
  today = true,
  quiet = false,
  side = "bottom",
  className,
}: {
  value: Date
  onChange: (day: Date) => void
  /** The first and the last day that can be picked; the last is today if not given. */
  min?: Date
  max?: Date
  disabled?: boolean
  /** What the button does, for screen readers and its tooltip. */
  label: string
  variant?: "outline" | "ghost"
  /** Whether today shows as "Today" rather than as its date. */
  today?: boolean
  /** The date alone, as text among text; the calendar icon after it shows on hover or focus. */
  quiet?: boolean
  side?: "top" | "bottom"
  className?: string
}) {
  const t = useT().applications
  const locale = useLocale()
  const [open, setOpen] = useState(false)
  // Today as of when the calendar opens: a sheet left open past midnight gets the new day.
  const [now, setNow] = useState(() => new Date())
  const last = max ?? now
  const shown = today && sameDay(value, now)
    ? t.today
    : value.toLocaleDateString(intlTag(), { day: "numeric", month: "short", year: "numeric" })
  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        if (o) setNow(new Date())
        setOpen(o)
      }}
    >
      <PopoverTrigger asChild>
        <Button
          variant={variant}
          size="sm"
          disabled={disabled}
          aria-label={`${label}: ${shown}`}
          title={label}
          className={cn("group/date h-8 gap-1.5 text-xs font-normal tabular-nums", className)}
        >
          {!quiet && <CalendarIcon className="text-muted-foreground" />}
          {shown}
          {quiet && (
            <CalendarIcon className="size-3 opacity-0 transition-opacity group-hover/date:opacity-100 group-focus-visible/date:opacity-100 group-data-[state=open]/date:opacity-100" />
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-auto p-0" align="start" side={side}>
        <Calendar
          mode="single"
          required
          selected={value}
          defaultMonth={value}
          onSelect={(day) => {
            setOpen(false)
            if (day && !sameDay(day, value)) onChange(day)
          }}
          disabled={[...(min ? [{ before: min }] : []), { after: last }]}
          startMonth={min}
          endMonth={last}
          locale={DAY_LOCALES[locale]}
          autoFocus
        />
      </PopoverContent>
    </Popover>
  )
}
