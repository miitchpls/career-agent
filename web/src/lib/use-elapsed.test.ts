import { describe, expect, it } from "vitest"

import { elapsed } from "@/lib/use-elapsed"

describe("elapsed", () => {
  const start = Date.parse("2026-12-17T10:00:00Z")
  it("counts minutes and seconds, rounding down", () => {
    expect(elapsed("2026-12-17T10:00:00+00:00", start + 65_900)).toBe("1:05")
  })
  it("reads a timestamp without an offset as UTC", () => {
    expect(elapsed("2026-12-17T10:00:00", start + 3_000)).toBe("0:03")
  })
  it("never goes below zero", () => {
    expect(elapsed("2026-12-17T10:00:00Z", start - 5_000)).toBe("0:00")
  })
})
