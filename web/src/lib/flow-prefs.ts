/**
 * What the applications' chart shows: the selection phase or not, and the nodes hidden. A
 * view preference, kept in this browser.
 */
import { useEffect, useState } from "react"

import { OPTIONAL, type NodeKind } from "@/lib/sankey"

export interface FlowPrefs {
  selection: boolean
  hidden: NodeKind[]
}

const KEY = "applications-flow"
export const DEFAULT_FLOW: FlowPrefs = { selection: true, hidden: [] }

/** What was saved, keeping only what still makes sense (a node renamed since is dropped). */
export function readFlowPrefs(raw: string | null): FlowPrefs {
  try {
    const v = JSON.parse(raw ?? "null") as Partial<FlowPrefs> | null
    if (!v || typeof v !== "object") return DEFAULT_FLOW
    return {
      selection: typeof v.selection === "boolean" ? v.selection : true,
      hidden: Array.isArray(v.hidden) ? v.hidden.filter((k): k is NodeKind => OPTIONAL.includes(k)) : [],
    }
  } catch {
    return DEFAULT_FLOW
  }
}

export function useFlowPrefs(): [FlowPrefs, (p: FlowPrefs) => void] {
  const [prefs, setPrefs] = useState<FlowPrefs>(() => {
    try {
      return readFlowPrefs(localStorage.getItem(KEY))
    } catch {
      return DEFAULT_FLOW // storage off: the defaults, for this visit
    }
  })
  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(prefs))
    } catch {
      // not kept: it still applies until the page is left
    }
  }, [prefs])
  return [prefs, setPrefs]
}
