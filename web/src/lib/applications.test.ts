import { QueryClient } from "@tanstack/react-query"
import { describe, expect, it } from "vitest"

import { refreshSavedPostings, SELECTION_KEY } from "@/lib/applications"

describe("refreshSavedPostings", () => {
  it("refreshes every view of the saved postings, in every currency", () => {
    const client = new QueryClient()
    const keys = [["jobs", {}, "relevance"], ["job-match", "u"], ["job-saved", "u", "EUR"], ["job-saved", "u", "CHF"], SELECTION_KEY]
    for (const key of keys) client.setQueryData(key, {})
    client.setQueryData(["applications"], [])
    refreshSavedPostings(client)
    for (const key of keys) expect(client.getQueryState(key)?.isInvalidated).toBe(true)
    expect(client.getQueryState(["applications"])?.isInvalidated).toBe(false)
  })
})
