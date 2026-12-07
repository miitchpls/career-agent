import { useEffect, useRef, useState } from "react"
import Markdown from "react-markdown"
import { ArrowUpIcon, ChevronRightIcon, LoaderCircleIcon, MessagesSquareIcon, RotateCcwIcon, SquareIcon } from "lucide-react"
import { toast } from "sonner"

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
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Command, CommandGroup, CommandItem, CommandList } from "@/components/ui/command"
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupTextarea } from "@/components/ui/input-group"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Skeleton } from "@/components/ui/skeleton"
import type { ChatMessage, ChatTarget } from "@/lib/api"
import { COMMANDS, commandsFor, hasNewExchange, type CommandId } from "@/lib/chat"
import { useAsk, useChat, useClearChat, useCompactChat, useStopAnswer } from "@/lib/chat"
import { useT } from "@/lib/i18n"
import { openPreferences } from "@/lib/preferences"
import { activeEngine, useAiEngines } from "@/lib/use-ai"
import { cn } from "@/lib/utils"

/** As long as the server takes (career_agent.chat.MAX_QUESTION). */
const MAX_QUESTION = 2000

/** Links in what the AI writes open apart: the app stays where it is. */
const MARKDOWN = {
  a: ({ node: _node, ...props }: React.ComponentProps<"a"> & { node?: unknown }) => (
    <a {...props} target="_blank" rel="noreferrer noopener" />
  ),
}

/**
 * A sheet's "Chat" tab: questions about the posting, answered by the user's AI with the
 * posting, the profile and the fit score in front of it. One conversation per posting.
 * A draft starting with "/" offers the commands: /compact and /clear.
 */
export function PostingChat({ to }: { to: ChatTarget }) {
  const all = useT()
  const t = all.chat
  const chat = useChat(to)
  const ask = useAsk(to)
  const stop = useStopAnswer(to)
  const clear = useClearChat(to)
  const compact = useCompactChat(to)
  const engine = activeEngine(useAiEngines().data)
  const [draft, setDraft] = useState("")
  // The command picked in the menu; the menu closes with Escape until the draft changes.
  const [picked, setPicked] = useState<string>("compact")
  const [dismissed, setDismissed] = useState(false)
  const [confirmClear, setConfirmClear] = useState(false)
  const field = useRef<HTMLTextAreaElement>(null)
  const end = useRef<HTMLDivElement>(null)

  const messages = chat.data?.messages ?? []
  const busy = ask.isPending || compact.isPending || clear.isPending
  const running = !!chat.data?.running || busy
  const last = messages[messages.length - 1]

  const usable: Record<CommandId, boolean> = {
    compact: !!engine && !running && hasNewExchange(messages),
    clear: messages.length > 0 && !clear.isPending,
  }
  const matching = dismissed ? null : commandsFor(draft)
  const menu = matching && matching.length > 0 ? matching : null

  // The pick follows the filter: if it's no longer listed, the first command one can run.
  const selected =
    menu && !menu.includes(picked as CommandId) ? (menu.find((c) => usable[c]) ?? menu[0]) : picked

  // Escape closes the menu, not the sheet: the sheet listens on the document before the field
  // gets the key, so the menu takes it first, on the window.
  useEffect(() => {
    if (!menu || confirmClear) return // the confirmation has Escape for itself
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return
      e.stopPropagation()
      e.preventDefault()
      setDismissed(true)
    }
    window.addEventListener("keydown", onKey, { capture: true })
    return () => window.removeEventListener("keydown", onKey, { capture: true })
  }, [menu, confirmClear])

  // The latest message in view: on opening, on a question, when its answer comes.
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" })
  }, [messages.length, last?.status])

  const done = () => {
    setDraft("")
    field.current?.focus()
  }
  const send = (text: string) => {
    const q = text.trim()
    if (!q || running || !engine) return
    ask.mutate(q, { onSuccess: done })
  }
  const run = (c: CommandId) => {
    if (!usable[c]) return
    if (c === "compact") compact.mutate(undefined, { onSuccess: done })
    else setConfirmClear(true) // it can't be undone: asked first
  }
  const clearNow = () =>
    clear.mutate(undefined, {
      onSuccess: () => {
        done()
        toast(t.cleared)
      },
    })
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
      {messages.length === 0 ? (
        // Nothing asked yet: the invitation in the middle of the room the conversation will take.
        <div className="flex flex-1 items-center justify-center px-6 py-6">
          <div className="space-y-4 text-center">
            <MessagesSquareIcon className="mx-auto size-6 text-muted-foreground" />
            <div className="space-y-1">
              <p className="text-sm font-medium">{t.emptyTitle}</p>
              <p className="mx-auto max-w-sm text-xs text-pretty text-muted-foreground">{t.emptyHint}</p>
            </div>
            <div className="flex flex-wrap justify-center gap-2">
              {t.suggestions.map((s) => (
                <Button key={s} variant="outline" size="sm" className="font-normal" disabled={!engine || running} onClick={() => send(s)}>
                  {s}
                </Button>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <ScrollArea className="min-h-0 flex-1">
          <div className="space-y-5 px-6 py-6">
            {messages.map((m) =>
              m.role === "user" ? (
                <div key={m.id} className="flex justify-end">
                  <p className="max-w-[85%] rounded-2xl rounded-br-md bg-muted px-3.5 py-2 text-sm whitespace-pre-wrap">{m.text}</p>
                </div>
              ) : m.role === "summary" ? (
                <Summary key={m.id} m={m} onRetry={usable.compact ? () => run("compact") : undefined} />
              ) : (
                <Answer
                  key={m.id}
                  m={m}
                  onRetry={questionOf(m) && !running && engine ? () => send(questionOf(m)!) : undefined}
                />
              ),
            )}
            <div ref={end} />
          </div>
        </ScrollArea>
      )}

      {/* At the bottom of the sheet; the conversation scrolls above it. */}
      <div className="space-y-2 px-6 pt-2 pb-4">
        {!engine && (
          <p className="text-xs text-muted-foreground">
            {t.noEngine} <LinkButton onClick={openPreferences}>{all.onboarding.openPrefs}</LinkButton>
          </p>
        )}
        {/* cmdk drives the menu from the keyboard; with the menu closed, keys stay the field's. */}
        <Command
          shouldFilter={false}
          loop
          value={selected}
          onValueChange={setPicked}
          label={t.commands.heading}
          className="relative overflow-visible rounded-none bg-transparent p-0"
        >
          {menu && (
            <div className="absolute inset-x-0 bottom-full z-10 mb-2 overflow-hidden rounded-xl border bg-popover p-1 text-popover-foreground shadow-md">
              <CommandList>
                <CommandGroup heading={t.commands.heading}>
                  {menu.map((c) => (
                    <CommandItem key={c} value={c} disabled={!usable[c]} onSelect={() => run(c)} className="gap-3 py-2">
                      <span className="w-20 shrink-0 font-mono text-[13px]">/{c}</span>
                      <span className="truncate text-xs text-muted-foreground">{t.commands[c]}</span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              </CommandList>
            </div>
          )}
          <InputGroup className="rounded-xl bg-card shadow-xs dark:bg-card has-[[data-slot=input-group-control]:focus-visible]:border-foreground/20 has-[[data-slot=input-group-control]:focus-visible]:ring-4 has-[[data-slot=input-group-control]:focus-visible]:ring-foreground/[0.04]">
            <InputGroupTextarea
              ref={field}
              value={draft}
              onChange={(e) => {
                setDraft(e.target.value)
                setDismissed(false)
              }}
              onKeyDown={(e) => {
                if (menu) {
                  if (e.key === "Tab") {
                    e.preventDefault()
                    setDraft(`/${selected}`)
                  }
                  return // arrows and Enter go to the menu
                }
                e.stopPropagation() // the field's own keys: new lines, the caret
                // Enter sends; Shift+Enter is a new line. A command typed out in full runs.
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  const exact = /^\/(\w+)\s*$/.exec(draft)?.[1] as CommandId | undefined
                  if (exact && COMMANDS.includes(exact)) run(exact)
                  else send(draft)
                }
              }}
              placeholder={t.placeholder}
              aria-label={t.placeholder}
              aria-expanded={!!menu}
              maxLength={MAX_QUESTION}
              disabled={!engine}
              rows={1}
              className="max-h-40 min-h-0 px-3.5 pt-3 pb-1 text-sm"
            />
            <InputGroupAddon align="block-end" className="cursor-default pb-2.5 pl-3.5">
              {!draft && <span className="text-xs font-normal text-muted-foreground">{t.commandsHint}</span>}
              {running ? (
                <InputGroupButton
                  size="icon-sm"
                  variant="secondary"
                  className="ml-auto rounded-full"
                  aria-label={t.stop}
                  title={t.stop}
                  disabled={stop.isPending || busy}
                  onClick={() => stop.mutate(undefined)}
                >
                  <SquareIcon className="size-3 fill-current" />
                </InputGroupButton>
              ) : (
                <InputGroupButton
                  size="icon-sm"
                  variant="default"
                  className="ml-auto rounded-full"
                  aria-label={t.send}
                  title={t.send}
                  disabled={!draft.trim() || !engine}
                  onClick={() => send(draft)}
                >
                  <ArrowUpIcon />
                </InputGroupButton>
              )}
            </InputGroupAddon>
          </InputGroup>
        </Command>
      </div>

      <AlertDialog open={confirmClear} onOpenChange={setConfirmClear}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t.clearTitle}</AlertDialogTitle>
            <AlertDialogDescription>{t.clearBody}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{all.common.cancel}</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={clearNow}>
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
  if (m.status === "running") return <Pending text={t.thinking} />
  if (m.status !== "ready") return <Stopped m={m} onRetry={onRetry} />
  return (
    <div className="prose-job max-w-none text-sm">
      <Markdown components={MARKDOWN}>{m.text}</Markdown>
    </div>
  )
}

/** Where the conversation was compacted: a divider, and the summary the AI keeps, to unfold. */
function Summary({ m, onRetry }: { m: ChatMessage; onRetry?: () => void }) {
  const t = useT().chat
  if (m.status === "running") return <Pending text={t.compacting} />
  if (m.status !== "ready") return <Stopped m={m} onRetry={onRetry} />
  return (
    <Collapsible className="group/summary">
      <div className="flex items-center gap-3 text-xs text-muted-foreground">
        <span className="h-px flex-1 bg-border" />
        <CollapsibleTrigger className="inline-flex items-center gap-1 rounded-sm outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50">
          <ChevronRightIcon className="size-3.5 transition-transform group-data-[state=open]/summary:rotate-90" />
          {t.compacted}
        </CollapsibleTrigger>
        <span className="h-px flex-1 bg-border" />
      </div>
      <CollapsibleContent>
        <div className="mt-3 space-y-2 rounded-lg border bg-muted/40 px-4 py-3">
          <p className="text-xs text-muted-foreground">{t.compactedHint}</p>
          <div className="prose-job max-w-none text-sm">
            <Markdown components={MARKDOWN}>{m.text}</Markdown>
          </div>
        </div>
      </CollapsibleContent>
    </Collapsible>
  )
}

function Pending({ text }: { text: string }) {
  return (
    <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
      <LoaderCircleIcon className="size-4 animate-spin" />
      {text}
    </p>
  )
}

function Stopped({ m, onRetry }: { m: ChatMessage; onRetry?: () => void }) {
  const t = useT().chat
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
}
