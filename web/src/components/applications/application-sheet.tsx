import { useCallback, useEffect, useRef, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import Markdown from "react-markdown"
import {
  ArrowDownToLineIcon,
  ArrowUpRightIcon,
  LoaderCircleIcon,
  ClipboardPasteIcon,
  FileTextIcon,
  GaugeIcon,
  FileUserIcon,
  GlobeIcon,
  MessagesSquareIcon,
  NotebookPenIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react"

import { DatePicker } from "@/components/applications/date-picker"
import { StatusDot, StatusMenu } from "@/components/applications/status"
import { PostingChat } from "@/components/chat/posting-chat"
import { TailoredCv } from "@/components/cv/tailored-cv"
import { ScorePanel } from "@/components/jobs/score-panel"
import { SiteMark } from "@/components/jobs/work-mode-badge"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Skeleton } from "@/components/ui/skeleton"
import { SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { api, type Job } from "@/lib/api"
import { cvName, refreshSavedPostings, useDeleteApplication, useMoveEvent, useRemoveEvent, useUpdateApplication, type Application } from "@/lib/applications"
import { DEFAULT_CURRENCY } from "@/lib/currencies"
import { intlTag, useT } from "@/lib/i18n"
import { DECISION_DOT, formatScore } from "@/lib/job-score"
import { hostOf } from "@/lib/job-link"
import type { AppTab } from "@/lib/routes"
import { shownCv, useTailoredCv } from "@/lib/tailored-cv"
import { onDay } from "@/lib/day"
import { cn } from "@/lib/utils"


const day = (iso: string) =>
  new Date(iso).toLocaleDateString(intlTag(), { day: "numeric", month: "short", year: "numeric" })

/** Where the posting came from: the board's mark, or another site's host name. */
export function Source({ app }: { app: Pick<Application, "site" | "url"> }) {
  const t = useT().applications.add
  if (app.site !== "other") return <SiteMark site={app.site} />
  return (
    <span className="inline-flex max-w-40 items-center gap-1.5 text-xs text-muted-foreground">
      <GlobeIcon className="size-4 shrink-0" />
      <span className="truncate">{hostOf(app.url) || t.otherSite}</span>
    </span>
  )
}

/**
 * One application in a wide side panel: how it's going (the default), the user's notes, the
 * posting as saved when it was added, and the CV generated for it.
 */
export function ApplicationSheet({
  app,
  tab,
  onTab: setTab,
  onOpenProfile,
  onRemoved,
}: {
  app: Application
  /** The tab shown, from the address. */
  tab: AppTab
  onTab: (tab: AppTab) => void
  onOpenProfile: () => void
  onRemoved: () => void
}) {
  const all = useT()
  const remove = useDeleteApplication()
  const [confirm, setConfirm] = useState(false)
  const t = all.applications.sheet
  // A CV is written for the saved posting, like the score: only LinkedIn and Indeed ones.
  const generated = !!shownCv(useTailoredCv(app.url, app.site !== "other" && !!app.url).data)

  return (
    <>
      <SheetHeader className="gap-3 px-6 pt-6 pb-4 pr-14">
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <Source app={app} />
          {app.score && (
            <>
              <span aria-hidden>·</span>
              <span className="inline-flex items-center gap-1.5 tabular-nums">
                <span className={cn("size-1.5 rounded-full", DECISION_DOT[app.score.decision])} />
                {formatScore(app.score.value)}
              </span>
            </>
          )}
        </div>
        <SheetTitle className="text-xl leading-tight font-semibold tracking-tight text-balance">{app.title}</SheetTitle>
        <SheetDescription>{[app.company, app.location].filter(Boolean).join(" · ")}</SheetDescription>
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <StatusMenu app={app} />
          {app.url && (
            <Button asChild size="sm" variant="outline">
              <a href={app.url} target="_blank" rel="noreferrer">
                {all.applications.openPosting}
                <ArrowUpRightIcon />
              </a>
            </Button>
          )}
          <Button size="sm" variant="ghost" className="ml-auto text-muted-foreground" onClick={() => setConfirm(true)}>
            <Trash2Icon />
            {t.remove}
          </Button>
        </div>
      </SheetHeader>
      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t.removeTitle}</AlertDialogTitle>
            <AlertDialogDescription>{t.removeHint}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{all.common.cancel}</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => remove.mutate(app.id, { onSuccess: onRemoved })}>
              {t.remove}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Tabs value={tab} onValueChange={(v) => setTab(v as AppTab)} className="min-h-0 flex-1 gap-0">
        <TabsList variant="line" className="h-10 w-full justify-start gap-5 border-b px-6">
          <TabsTrigger value="progress" className="flex-none px-0">
            {t.progress}
          </TabsTrigger>
          <TabsTrigger value="fit" className="flex-none px-0">
            <GaugeIcon />
            {t.fit}
            {app.score && (
              <span className="rounded-[5px] border px-1.5 text-xs font-medium tabular-nums">
                {formatScore(app.score.value)}
              </span>
            )}
          </TabsTrigger>
          <TabsTrigger value="notes" className="flex-none px-0">
            <NotebookPenIcon />
            {t.notes}
            {app.notes.trim() && <span className="size-1.5 rounded-full bg-foreground/40" aria-hidden />}
          </TabsTrigger>
          <TabsTrigger value="posting" className="flex-none px-0">
            <FileTextIcon />
            {t.posting}
          </TabsTrigger>
          <TabsTrigger value="cv" className="flex-none px-0">
            <FileUserIcon />
            {t.cv}
            {generated && <span className="size-1.5 rounded-full bg-emerald-500" aria-hidden />}
          </TabsTrigger>
          <TabsTrigger value="chat" className="flex-none px-0">
            <MessagesSquareIcon />
            {all.chat.tab}
          </TabsTrigger>
        </TabsList>

        <ScrollArea className={cn("min-h-0 flex-1", tab === "chat" && "hidden")}>
          <TabsContent value="progress">
            <Progress app={app} />
          </TabsContent>
          <TabsContent value="fit">
            <Fit app={app} onOpenProfile={onOpenProfile} />
          </TabsContent>
          <TabsContent value="notes">
            <Notes app={app} />
          </TabsContent>
          <TabsContent value="posting">
            <Posting app={app} />
          </TabsContent>
          <TabsContent value="cv">
            <Cv app={app} onOpenProfile={onOpenProfile} />
          </TabsContent>
        </ScrollArea>
        {/* It scrolls on its own, with the box to write in under it. */}
        <TabsContent value="chat" className="flex min-h-0 flex-1 flex-col">
          <PostingChat to={{ application: app.id }} />
        </TabsContent>
      </Tabs>
    </>
  )
}

function Progress({ app }: { app: Application }) {
  const all = useT()
  const t = all.applications
  const move = useMoveEvent()
  const remove = useRemoveEvent()
  // The status asked to be removed, until confirmed or cancelled.
  const [removing, setRemoving] = useState<Application["events"][number] | null>(null)
  return (
    <div className="space-y-6 px-6 py-6">
      {app.cv && (
        <p className="flex items-center gap-2 text-sm">
          <FileUserIcon className="size-4 text-muted-foreground" />
          <span className="text-muted-foreground">{t.cv}</span>
          <span className="ml-auto">{cvName(app.cv)}</span>
        </p>
      )}
      <ol className="relative space-y-5 border-l pl-5">
        {app.events
          .map((e, j) => {
            // A status can move only between the ones around it, and never past today.
            const min = j > 0 ? new Date(app.events[j - 1].at) : undefined
            const next = app.events[j + 1]
            return { e, min, max: next ? new Date(next.at) : undefined }
          })
          .reverse()
          .map(({ e, min, max }, i) => (
            <li key={e.id || `new-${e.at}`} className="group/status relative">
              <span className="absolute top-1.5 -left-[23.5px] grid size-2 place-items-center rounded-full bg-background ring-4 ring-background">
                <StatusDot status={e.status} className={cn("size-2", i > 0 && "opacity-60")} />
              </span>
              <p className={cn("text-sm", i === 0 ? "font-medium" : "text-muted-foreground")}>{t.statuses[e.status]}</p>
              <DatePicker
                value={new Date(e.at)}
                min={min}
                max={max}
                disabled={!e.id}
                variant="ghost"
                today={false}
                quiet
                label={t.changeDate}
                className="-ml-1.5 h-6 px-1.5 text-muted-foreground hover:text-foreground"
                onChange={(d) =>
                  move.mutate({ id: app.id, event: e.id, at: onDay(d, new Date(e.at), min, max ?? new Date()).toISOString() })
                }
              />
              {/* One set by mistake; an application always keeps a status. */}
              {app.events.length > 1 && !!e.id && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label={`${t.removeStatus}: ${t.statuses[e.status]}`}
                      disabled={remove.isPending}
                      onClick={() => setRemoving(e)}
                      className="absolute top-0 right-0 text-muted-foreground/50 hover:text-foreground focus-visible:text-foreground group-hover/status:text-muted-foreground"
                    >
                      <XIcon />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>{t.removeStatus}</TooltipContent>
                </Tooltip>
              )}
            </li>
          ))}
      </ol>
      <AlertDialog open={!!removing} onOpenChange={(open) => !open && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{removing && t.removeStatusTitle(t.statuses[removing.status])}</AlertDialogTitle>
            <AlertDialogDescription>{t.removeStatusHint}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{all.common.cancel}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => removing && remove.mutate({ id: app.id, event: removing.id })}
            >
              {all.common.remove}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

/**
 * The saved posting behind an application's LinkedIn or Indeed link (from the database only),
 * and a way to read it from the board when it isn't saved, as opening its link does. Shared by
 * the Fit and Posting tabs, so a read in one shows in the other.
 */
function useSavedJob(app: Application) {
  const client = useQueryClient()
  const board = app.site !== "other" && !!app.url
  const saved = useQuery({
    queryKey: ["job-saved", app.url, DEFAULT_CURRENCY],
    queryFn: () => api.savedJob(app.url, DEFAULT_CURRENCY),
    enabled: board,
    staleTime: Infinity,
  })
  const [reading, setReading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const read = async (): Promise<Job | null> => {
    setReading(true)
    setError(null)
    try {
      const r = await api.openLink(app.url, DEFAULT_CURRENCY, true)
      client.setQueryData(["job-saved", app.url, DEFAULT_CURRENCY], { job: r.job })
      // Now saved: every view of it refreshes, the posting's sheet in another currency too.
      if (r.known) void client.invalidateQueries({ queryKey: ["job-saved", app.url] })
      else refreshSavedPostings(client)
      return r.job
    } catch (e) {
      setError((e as Error).message)
      return null
    } finally {
      setReading(false)
    }
  }
  return { board, saved, read, reading, error, setError }
}

/**
 * The fit score, as on a posting's sheet. It's computed on the saved posting, so it needs a
 * LinkedIn or Indeed one; reading it here saves it, like opening it from a link.
 */
function Fit({ app, onOpenProfile }: { app: Application; onOpenProfile: () => void }) {
  const all = useT()
  const t = all.applications.sheet
  const { board, saved, read, reading, error } = useSavedJob(app)

  if (board && saved.isPending)
    return (
      <div className="space-y-3 px-6 py-8">
        <Skeleton className="h-10 w-28" />
        <Skeleton className="h-3 w-2/3" />
      </div>
    )
  if (board && saved.data?.job) return <ScorePanel job={saved.data.job} onOpenProfile={onOpenProfile} />
  return (
    <div className="flex flex-col items-center gap-3 px-6 py-14 text-center">
      <p className="max-w-sm text-sm text-pretty text-muted-foreground">{board ? t.fitNotSaved : t.fitOther}</p>
      {board && (
        <Button size="sm" disabled={reading} onClick={() => void read()}>
          {reading ? <LoaderCircleIcon className="animate-spin" /> : <ArrowDownToLineIcon />}
          {t.read}
        </Button>
      )}
      {error && <p className="max-w-sm text-xs text-pretty text-destructive">{error}</p>}
    </div>
  )
}

/** The CV for the saved posting, as on a posting's sheet; like the score, it needs one. */
function Cv({ app, onOpenProfile }: { app: Application; onOpenProfile: () => void }) {
  const t = useT().applications.sheet
  const { board, saved, read, reading, error } = useSavedJob(app)

  if (board && saved.isPending)
    return (
      <div className="space-y-3 px-6 py-8">
        <Skeleton className="h-4 w-48" />
        <Skeleton className="h-3 w-2/3" />
      </div>
    )
  if (board && saved.data?.job) return <TailoredCv job={saved.data.job} onOpenProfile={onOpenProfile} />
  return (
    <div className="flex flex-col items-center gap-3 px-6 py-14 text-center">
      <p className="max-w-sm text-sm text-pretty text-muted-foreground">{board ? t.cvNotSaved : t.cvOther}</p>
      {board && (
        <Button size="sm" disabled={reading} onClick={() => void read()}>
          {reading ? <LoaderCircleIcon className="animate-spin" /> : <ArrowDownToLineIcon />}
          {t.read}
        </Button>
      )}
      {error && <p className="max-w-sm text-xs text-pretty text-destructive">{error}</p>}
    </div>
  )
}

/** Saved as typed: there's nothing to confirm. */
function Notes({ app }: { app: Application }) {
  const t = useT().applications.sheet
  const update = useUpdateApplication()
  const mutate = useRef(update.mutate)
  useEffect(() => {
    mutate.current = update.mutate
  })
  const [text, setText] = useState(app.notes)
  // Saved a moment after typing stops, and when leaving the tab with changes pending.
  const pending = useRef<{ id: number; notes: string } | null>(null)
  const flush = useCallback(() => {
    if (pending.current) mutate.current(pending.current)
    pending.current = null
  }, [])
  useEffect(() => {
    if (text === app.notes) return
    pending.current = { id: app.id, notes: text }
    const timer = window.setTimeout(flush, 600)
    return () => window.clearTimeout(timer)
  }, [text, app.id, app.notes, flush])
  useEffect(() => () => flush(), [flush])
  return (
    <div className="space-y-2 px-6 py-6">
      <Textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={flush}
        placeholder={t.notesPlaceholder}
        aria-label={t.notes}
        className="min-h-64 resize-y"
      />
      <p className="text-xs text-muted-foreground">{t.notesHint}</p>
    </div>
  )
}

/** The copy kept with the application; one added without it can take its text now. */
function Posting({ app }: { app: Application }) {
  const all = useT()
  const update = useUpdateApplication()
  const setPosting = useCallback((posting: string) => update.mutate({ id: app.id, posting }), [update, app.id])
  const copied = useRef(false)
  const t = all.applications.sheet
  const [pasting, setPasting] = useState(false)
  const [text, setText] = useState("")
  const { board: fromBoard, saved, read: readJob, reading, error, setError } = useSavedJob(app)
  const board = !app.posting && fromBoard
  const found = saved.data?.job?.description?.trim()
  useEffect(() => {
    // Once: a failed save says so, and the buttons below stay.
    if (!app.posting && found && !copied.current) {
      copied.current = true
      setPosting(found)
    }
  }, [app.posting, found, setPosting])

  /** Not among the saved postings: read it from the board, as "Add" does. */
  const read = async () => {
    const job = await readJob()
    if (!job) return
    if (job.description?.trim()) setPosting(job.description)
    else setError(t.readEmpty)
  }

  if (app.posting)
    return (
      <div>
        <p className="border-b bg-muted/40 px-6 py-2.5 text-xs text-muted-foreground">
          {t.postingSaved(day(app.posting.savedAt))}
        </p>
        <article className="prose-job max-w-prose px-6 py-6">
          <Markdown>{app.posting.description}</Markdown>
        </article>
      </div>
    )
  if (board && (saved.isPending || (found && !update.isError)))
    return (
      <div className="space-y-3 px-6 py-6" aria-busy>
        <Skeleton className="h-4 w-2/3" />
        <Skeleton className="h-3 w-full" />
        <Skeleton className="h-3 w-5/6" />
      </div>
    )
  if (pasting)
    return (
      <div className="space-y-3 px-6 py-6">
        <Textarea
          autoFocus
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={t.pastePlaceholder}
          aria-label={t.posting}
          className="max-h-96 min-h-48"
        />
        <div className="flex gap-2">
          <Button size="sm" disabled={!text.trim()} onClick={() => setPosting(text)}>
            {all.common.save}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setPasting(false)}>
            {all.common.cancel}
          </Button>
        </div>
      </div>
    )
  return (
    <div className="flex flex-col items-center gap-3 px-6 py-14 text-center">
      <p className="text-sm font-medium">{t.noPosting}</p>
      <p className="max-w-sm text-sm text-pretty text-muted-foreground">{board ? t.notSavedHint : t.noPostingHint}</p>
      <div className="flex gap-2">
        {board && (
          <Button size="sm" disabled={reading} onClick={() => void read()}>
            {reading ? <LoaderCircleIcon className="animate-spin" /> : <ArrowDownToLineIcon />}
            {t.read}
          </Button>
        )}
        <Button size="sm" variant="outline" onClick={() => setPasting(true)}>
          <ClipboardPasteIcon />
          {t.paste}
        </Button>
      </div>
      {error && <p className="max-w-sm text-xs text-pretty text-destructive">{error}</p>}
    </div>
  )
}
