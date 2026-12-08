/**
 * A toast when a fit score, a CV or a chat answer ends while the user isn't looking at it, with
 * a button back to the sheet and tab it was started from. Mounted once, by the app.
 */
import { useEffect, useRef } from "react"
import { useQueries, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"

import { useApplications, useSelection, type Application } from "@/lib/applications"
import { chatQuery } from "@/lib/chat"
import { useT } from "@/lib/i18n"
import { scoreQuery } from "@/lib/job-score"
import { applicationItem, findApplication, postingItem, postingUrl, type Route } from "@/lib/routes"
import { chatTarget, onRunEnded, useRunningRuns, type RunEnd, type RunKind } from "@/lib/run-watch"
import { cvQuery } from "@/lib/tailored-cv"

const TAB: Record<RunKind, "fit" | "cv" | "chat"> = { score: "fit", cv: "cv", chat: "chat" }

/** The posting or application a sheet's address shows, as a run's subject would name it. */
function subjectsOf(route: Route, apps: Application[]): string[] {
  if (route.page === "profile" || !route.item) return []
  const app = route.page === "applications" ? findApplication(apps, route.item) : undefined
  const url = app?.url ?? postingUrl(route.item)?.url
  // A posting's conversation may still be under its application's key (an answer on its way).
  const tracked = url ? apps.filter((a) => a.url && sameSubject(a.url, url)) : []
  return [...(url ? [url] : []), ...new Set([app, ...tracked].filter((a) => !!a).map((a) => `application:${a.id}`))]
}

const sameSubject = (a: string, b: string) => a === b || (!!postingItem(a) && postingItem(a) === postingItem(b))

export function RunNotices({ route, onOpen }: { route: Route; onOpen: (to: Route) => void }) {
  const t = useT().runs
  const client = useQueryClient()
  const apps = useApplications().data
  const selection = useSelection().data
  const runs = useRunningRuns()

  // Keep polling the runs going on, whether or not a sheet shows them.
  useQueries({
    queries: runs.map((r) =>
      r.kind === "score" ? scoreQuery(client, r.subject) : r.kind === "cv" ? cvQuery(client, r.subject) : chatQuery(client, chatTarget(r.subject)),
    ),
  })

  // Where each run was started: the sheet open when it was first seen going on.
  const origins = useRef(new Map<string, Route>())
  const latest = useRef({ route, apps: apps ?? [], selection, t, onOpen })
  useEffect(() => {
    latest.current = { route, apps: apps ?? [], selection, t, onOpen }
  })

  useEffect(() => {
    for (const r of runs) {
      const id = `${r.kind} ${r.subject}`
      if (origins.current.has(id)) continue
      const here = subjectsOf(route, apps ?? []).some((s) => sameSubject(s, r.subject))
      if (here && route.page !== "profile") origins.current.set(id, { ...route, tab: TAB[r.kind] } as Route)
    }
  }, [runs, route, apps])

  useEffect(
    () =>
      onRunEnded((e: RunEnd) => {
        const { route, apps, selection, t, onOpen } = latest.current
        const id = `${e.kind} ${e.subject}`
        const target = origins.current.get(id) ?? fallback(e, apps)
        origins.current.delete(id)
        // Already on it: the tab shows the result.
        const onIt =
          route.page !== "profile" &&
          route.tab === TAB[e.kind] &&
          subjectsOf(route, apps).some((s) => sameSubject(s, e.subject))
        if (onIt || !target) return

        const app = e.subject.startsWith("application:")
          ? apps.find((a) => `application:${a.id}` === e.subject)
          : apps.find((a) => a.url && sameSubject(a.url, e.subject))
        const posting = selection?.postings.find((p) => sameSubject(p.url, e.subject))
        const title = app?.title ?? posting?.title
        const company = app?.company ?? posting?.company
        const description = title ? (company ? `${title} · ${company}` : title) : undefined
        const message = t[e.kind][e.ok ? "ready" : "failed"]
        const action = { label: t.open, onClick: () => onOpen(target) }
        if (e.ok) toast.success(message, { description, action, duration: 10_000 })
        else toast.error(message, { description, action, duration: 10_000 })
      }),
    [],
  )

  return null
}

/** A run first seen with no sheet on it (after a reload): its application's sheet, else the posting's. */
function fallback(e: RunEnd, apps: Application[]): Route | null {
  const tab = TAB[e.kind]
  const app = e.subject.startsWith("application:")
    ? apps.find((a) => `application:${a.id}` === e.subject)
    : apps.find((a) => a.url && sameSubject(a.url, e.subject))
  if (app) return { page: "applications", item: applicationItem(app), tab }
  const item = postingItem(e.subject)
  return item ? { page: "jobs", item, tab } : null
}
