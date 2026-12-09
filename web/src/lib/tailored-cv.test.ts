import { describe, expect, it } from "vitest"

import type { CvPagesRequest } from "@/lib/api"
import { cvPagesQuery } from "@/lib/tailored-cv"

const body: CvPagesRequest = { url: "https://example.com/job/1", template: "standard", format: "a4", photo: false, footer: "" }

describe("cvPagesQuery", () => {
  it("keys the pages by everything the PDF depends on", () => {
    const key = (cvId: number, b: CvPagesRequest, shape: "circle" | "square" = "circle") =>
      JSON.stringify(cvPagesQuery(cvId, b, shape).queryKey)
    const base = key(1, body)
    expect(key(1, { ...body })).toBe(base)
    expect(key(1, { ...body, images: true })).toBe(base) // images by default
    for (const other of [
      key(2, body),
      key(1, { ...body, template: "modern" }),
      key(1, { ...body, format: "letter" }),
      key(1, { ...body, photo: true }),
      key(1, { ...body, footer: "Consent." }),
      key(1, { ...body, images: false }),
      key(1, body, "square"),
    ])
      expect(other).not.toBe(base)
  })
})
