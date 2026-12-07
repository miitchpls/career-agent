/**
 * The conversation about a posting (career_agent.chat): ask, follow the answer as it comes
 * (polled while one runs), stop it, clear the conversation.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"

import { api, type ChatState, type ChatTarget } from "@/lib/api"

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
