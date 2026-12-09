/**
 * The server's answers (tests/contract/*.json, written by tests/test_contract.py from invented
 * data) given to the UI's types: a field the server renames, removes or sends as another type
 * stops `tsc -b` here. A field the UI declares optional and the server never sends isn't caught.
 */
import { describe, expect, it } from "vitest"

import applications from "../../../tests/contract/applications.json"
import chat from "../../../tests/contract/chat.json"
import cv from "../../../tests/contract/cv.json"
import exportPreview from "../../../tests/contract/export_preview.json"
import feed from "../../../tests/contract/feed.json"
import score from "../../../tests/contract/score.json"
import selection from "../../../tests/contract/selection.json"
import type { ChatState, CvState, Feed, ScoreState } from "@/lib/api"
import type { ExportPreview } from "@/lib/application-export"
import type { Application } from "@/lib/applications"
import type { Posting } from "@/lib/sankey"

/** A type as JSON can show it: a JSON file's strings are `string`, never one of a union's words. */
type Loose<T> = T extends string
  ? string
  : T extends number
    ? number
    : T extends boolean
      ? boolean
      : T extends null | undefined
        ? T
        : T extends readonly (infer E)[]
          ? Loose<E>[]
          : T extends object
            ? { [K in keyof T]: Loose<T[K]> }
            : T

const answers = {
  applications: applications satisfies Loose<Application[]>,
  selection: selection satisfies Loose<{ postings: Posting[] }>,
  exportPreview: exportPreview satisfies Loose<ExportPreview>,
  chat: chat satisfies Loose<ChatState>,
  score: score satisfies Loose<ScoreState>,
  cv: cv satisfies Loose<CvState>,
  feed: feed satisfies Loose<Feed>,
}

describe("the server's answers", () => {
  it("are each one the UI reads", () => {
    for (const a of Object.values(answers)) expect(a).toBeTruthy()
  })
})
