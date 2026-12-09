/**
 * The AI runs on a posting (a fit score, a CV, a chat answer) end while the user may be
 * elsewhere: their queries announce the end here, and keep polling while one runs even with
 * the sheet closed (`RunNotices` mounts them).
 */
import { useEffect, useState } from "react"
import { useQueryClient, type QueryClient } from "@tanstack/react-query"

import type { ChatState, ChatTarget, CvState, ScoreState } from "@/lib/api"

export type RunKind = "score" | "cv" | "chat"

export interface RunEnd {
  kind: RunKind
  /** The posting's link, or "application:<id>": the query's key, as `useRunningRuns` names it. */
  subject: string
  /** The score's, the CV's or the answer's id. */
  run: number
  ok: boolean
}

const listeners = new Set<(e: RunEnd) => void>()
// One conversation is cached under two query keys (its posting's sheet asks by link, its
// application's by id; the server answers both with the same one), both polled while an answer
// runs: it's announced once.
const announced = new Set<string>()

export function runEnded(e: RunEnd) {
  const id = `${e.kind} ${e.run}`
  if (announced.has(id)) return
  announced.add(id)
  listeners.forEach((f) => f(e))
}

export function onRunEnded(f: (e: RunEnd) => void): () => void {
  listeners.add(f)
  return () => void listeners.delete(f)
}

export const chatTarget = (subject: string): ChatTarget =>
  subject.startsWith("application:") ? { application: Number(subject.slice(12)) } : { url: subject }

/** Whether a cached query's data is a run going on, and of which kind and subject. */
function running(key: readonly unknown[], data: unknown): { kind: RunKind; subject: string } | null {
  const [name, subject] = key
  if (typeof subject !== "string" || !data) return null
  if (name === "job-score" && (data as ScoreState).score?.status === "running") return { kind: "score", subject }
  if (name === "job-cv" && (data as CvState).cv?.status === "running") return { kind: "cv", subject }
  if (name === "chat" && (data as ChatState).running) return { kind: "chat", subject }
  return null
}

const runsIn = (client: QueryClient) =>
  client
    .getQueryCache()
    .getAll()
    .map((q) => running(q.queryKey, q.state.data))
    .filter((r) => r !== null)

const idOf = (r: { kind: RunKind; subject: string }) => `${r.kind} ${r.subject}`

/** The runs going on that the cache knows of, kept up to date. */
export function useRunningRuns(): { kind: RunKind; subject: string }[] {
  const client = useQueryClient()
  const [runs, setRuns] = useState(() => runsIn(client))
  useEffect(() => {
    const sync = () =>
      setRuns((was) => {
        const now = runsIn(client)
        return now.map(idOf).join("|") === was.map(idOf).join("|") ? was : now
      })
    sync()
    // The cache also speaks while other components render (an observer added): look after.
    let queued = false
    let live = true
    const later = () => {
      if (queued) return
      queued = true
      queueMicrotask(() => {
        queued = false
        if (live) sync()
      })
    }
    const stop = client.getQueryCache().subscribe(later)
    return () => {
      live = false
      stop()
    }
  }, [client])
  return runs
}
