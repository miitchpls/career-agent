/**
 * The conversation about a posting (career_agent.chat): ask, follow the answer as it comes
 * (polled while one runs), stop it, compact or clear the conversation.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"

import { api, type ChatMessage, type ChatState, type ChatTarget } from "@/lib/api"

const key = (to: ChatTarget) => ["chat", "url" in to ? to.url : `application:${to.application}`]

export function useChat(to: ChatTarget) {
  return useQuery({
    queryKey: key(to),
    queryFn: () => api.chat.get(to),
    refetchInterval: (q) => (q.state.data?.running ? 1500 : false),
  })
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
