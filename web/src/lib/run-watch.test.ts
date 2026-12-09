import { describe, expect, it } from "vitest"

import { chatTarget, onRunEnded, runEnded, type RunEnd } from "@/lib/run-watch"

describe("runEnded", () => {
  it("announces a run once, though two cached queries see it end", () => {
    const heard: RunEnd[] = []
    const stop = onRunEnded((e) => heard.push(e))
    runEnded({ kind: "chat", subject: "application:4", run: 71, ok: true })
    runEnded({ kind: "chat", subject: "https://www.linkedin.com/jobs/view/4400000001", run: 71, ok: true })
    // Another kind's run with the same id is another run.
    runEnded({ kind: "cv", subject: "https://www.linkedin.com/jobs/view/4400000001", run: 71, ok: true })
    stop()
    expect(heard.map((e) => [e.kind, e.subject])).toEqual([
      ["chat", "application:4"],
      ["cv", "https://www.linkedin.com/jobs/view/4400000001"],
    ])
  })

  it("reads a chat's target back from its subject", () => {
    expect(chatTarget("application:12")).toEqual({ application: 12 })
    expect(chatTarget("https://www.linkedin.com/jobs/view/1")).toEqual({ url: "https://www.linkedin.com/jobs/view/1" })
  })
})
