import { useEffect, useRef, useState } from "react"
import Markdown from "react-markdown"
import { ArrowUpIcon, LoaderCircleIcon, MessagesSquareIcon, RotateCcwIcon, SquareIcon, Trash2Icon } from "lucide-react"

import { LinkButton } from "@/components/link-button"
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
import { ScrollArea } from "@/components/ui/scroll-area"
import { Skeleton } from "@/components/ui/skeleton"
import { Textarea } from "@/components/ui/textarea"
import type { ChatMessage, ChatTarget } from "@/lib/api"
import { useAsk, useChat, useClearChat, useStopAnswer } from "@/lib/chat"
import { useT } from "@/lib/i18n"
import { openPreferences } from "@/lib/preferences"
import { activeEngine, useAiEngines } from "@/lib/use-ai"
import { cn } from "@/lib/utils"

/** As long as the server takes (career_agent.chat.MAX_QUESTION). */
const MAX_QUESTION = 2000

/**
 * A sheet's "Chat" tab: questions about the posting, answered by the user's AI with the
 * posting, the profile and the fit score in front of it. One conversation per posting.
 */
export function PostingChat({ to }: { to: ChatTarget }) {
  const t = useT().chat
  const all = useT()
  const chat = useChat(to)
  const ask = useAsk(to)
  const stop = useStopAnswer(to)
  const clear = useClearChat(to)
  const engine = activeEngine(useAiEngines().data)
  const [draft, setDraft] = useState("")
  const [confirm, setConfirm] = useState(false)
  const end = useRef<HTMLDivElement>(null)

  const messages = chat.data?.messages ?? []
  const running = !!chat.data?.running || ask.isPending
  const last = messages[messages.length - 1]

  // The latest message in view: on opening, on a question, when its answer comes.
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" })
  }, [messages.length, last?.status])

  const send = (text: string) => {
    const q = text.trim()
    if (!q || running || !engine) return
    ask.mutate(q, { onSuccess: () => setDraft("") })
  }
  // The question an answer was for, to ask it again.
  const questionOf = (m: ChatMessage) => {
    const i = messages.indexOf(m)
    return i > 0 && messages[i - 1].role === "user" ? messages[i - 1].text : null
  }

  if (chat.isPending)
    return (
      <div className="space-y-3 px-6 py-6" aria-busy>
        <Skeleton className="h-4 w-2/3" />
        <Skeleton className="h-4 w-1/2" />
      </div>
    )
  if (chat.isError) return <p className="px-6 py-6 text-sm text-destructive">{chat.error.message}</p>

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ScrollArea className="min-h-0 flex-1">
        <div className="space-y-5 px-6 py-6">
          {messages.length === 0 ? (
            <div className="space-y-4 py-6 text-center">
              <MessagesSquareIcon className="mx-auto size-6 text-muted-foreground" />
              <div className="space-y-1">
                <p className="text-sm font-medium">{t.emptyTitle}</p>
                <p className="mx-auto max-w-sm text-xs text-pretty text-muted-foreground">{t.emptyHint}</p>
              </div>
              <div className="flex flex-wrap justify-center gap-2">
                {t.suggestions.map((s) => (
                  <Button key={s} variant="outline" size="sm" className="h-auto py-1.5 text-xs font-normal" disabled={!engine || running} onClick={() => send(s)}>
                    {s}
                  </Button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((m) =>
              m.role === "user" ? (
                <div key={m.id} className="flex justify-end">
                  <p className="max-w-[85%] rounded-2xl rounded-br-md bg-muted px-3.5 py-2 text-sm whitespace-pre-wrap">{m.text}</p>
                </div>
              ) : (
                <Answer key={m.id} m={m} onRetry={questionOf(m) && !running && engine ? () => send(questionOf(m)!) : undefined} />
              ),
            )
          )}
          <div ref={end} />
        </div>
      </ScrollArea>

      {/* At the bottom of the sheet; the conversation scrolls above it. */}
      <div className="space-y-2 border-t px-6 py-3">
        {!engine && (
          <p className="text-xs text-muted-foreground">
            {t.noEngine} <LinkButton onClick={openPreferences}>{all.onboarding.openPrefs}</LinkButton>
          </p>
        )}
        <div className="flex items-end gap-2">
          <Textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              // Enter sends; Shift+Enter is a new line.
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                send(draft)
              }
            }}
            placeholder={t.placeholder}
            aria-label={t.placeholder}
            maxLength={MAX_QUESTION}
            disabled={!engine}
            className="max-h-40 min-h-10 resize-none text-sm"
            rows={1}
          />
          {running ? (
            <Button size="icon" variant="outline" aria-label={t.stop} title={t.stop} disabled={stop.isPending} onClick={() => stop.mutate(undefined)}>
              <SquareIcon className="fill-current" />
            </Button>
          ) : (
            <Button size="icon" aria-label={t.send} title={t.send} disabled={!draft.trim() || !engine} onClick={() => send(draft)}>
              <ArrowUpIcon />
            </Button>
          )}
        </div>
        <div className="flex items-center justify-between gap-3">
          <p className="text-[11px] text-muted-foreground">{t.noWeb}</p>
          {messages.length > 0 && (
            <Button variant="ghost" size="xs" className="text-muted-foreground" onClick={() => setConfirm(true)}>
              <Trash2Icon />
              {t.clear}
            </Button>
          )}
        </div>
      </div>

      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t.clearTitle}</AlertDialogTitle>
            <AlertDialogDescription>{t.clearBody}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{all.common.cancel}</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => clear.mutate(undefined)}>
              {t.clear}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

/** An answer: on its way, ready (Markdown, links open apart), failed or stopped. */
function Answer({ m, onRetry }: { m: ChatMessage; onRetry?: () => void }) {
  const t = useT().chat
  if (m.status === "running")
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <LoaderCircleIcon className="size-4 animate-spin" />
        {t.thinking}
      </p>
    )
  if (m.status !== "ready")
    return (
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className={cn(m.status === "failed" ? "text-destructive" : "text-muted-foreground")}>
          {m.status === "failed" ? (m.error ?? t.failed) : t.stopped}
        </span>
        {onRetry && (
          <Button variant="ghost" size="xs" onClick={onRetry}>
            <RotateCcwIcon />
            {t.retry}
          </Button>
        )}
      </div>
    )
  return (
    <div className="prose-job max-w-none text-sm">
      <Markdown
        components={{
          a: ({ node: _node, ...props }) => <a {...props} target="_blank" rel="noreferrer noopener" />,
        }}
      >
        {m.text}
      </Markdown>
    </div>
  )
}
