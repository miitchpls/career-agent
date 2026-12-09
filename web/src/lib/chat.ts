/**
 * The conversation about a posting (career_agent.chat): ask, follow the answer as it comes
 * (polled while one runs), stop it, compact or clear the conversation.
 */
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query"
import { toast } from "sonner"

import { api, type ChatMessage, type ChatState, type ChatTarget } from "@/lib/api"
import { runEnded } from "@/lib/run-watch"

const key = (to: ChatTarget) => ["chat", "url" in to ? to.url : `application:${to.application}`]

/** A conversation; polled while an answer is being written. */
export const chatQuery = (client: QueryClient, to: ChatTarget) => ({
  queryKey: key(to),
  queryFn: async () => {
    const before = client.getQueryData<ChatState>(key(to))
    const now = await api.chat.get(to)
    if (before?.running && !now.running) {
      const last = now.messages.at(-1)
      // A stopped answer or a compaction isn't news.
      if (last?.role === "assistant" && last.status !== "cancelled")
        runEnded({ kind: "chat", subject: key(to)[1], run: last.id, ok: last.status === "ready" })
    }
    return now
  },
  refetchInterval: (q: { state: { data?: ChatState } }) => (q.state.data?.running ? 1500 : false),
})

export function useChat(to: ChatTarget) {
  return useQuery(chatQuery(useQueryClient(), to))
}

function useChatMutation<V>(to: ChatTarget, fn: (v: V) => Promise<ChatState>) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: fn,
    onSuccess: (state) => client.setQueryData(key(to), state),
    onError: (e) => toast.error(e.message),
  })
}

export const useAsk = (to: ChatTarget) => useChatMutation(to, (text: string) => api.chat.ask(to, text))
export const useStopAnswer = (to: ChatTarget) => useChatMutation(to, () => api.chat.stop(to))
export const useClearChat = (to: ChatTarget) => useChatMutation(to, () => api.chat.clear(to))
export const useCompactChat = (to: ChatTarget) => useChatMutation(to, () => api.chat.compact(to))

// --- Commands ---------------------------------------------------------------------------------

export type CommandId = "compact" | "clear"
export const COMMANDS: CommandId[] = ["compact", "clear"]

/** The commands a draft can mean: one starting with "/" and nothing past the name yet. */
export function commandsFor(draft: string): CommandId[] | null {
  const m = /^\/(\S*)$/.exec(draft)
  return m ? COMMANDS.filter((c) => c.startsWith(m[1].toLowerCase())) : null
}

/** Whether something was answered since the last summary: what /compact would summarize. */
export function hasNewExchange(messages: ChatMessage[]): boolean {
  let since = 0
  messages.forEach((m, i) => {
    if (m.role === "summary" && m.status === "ready") since = i + 1
  })
  return messages.slice(since).some((m) => m.role === "assistant" && m.status === "ready")
}
