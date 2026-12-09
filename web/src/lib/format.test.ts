import { describe, expect, it } from "vitest"

import { relativeDay } from "@/lib/format"
import { setLocale } from "@/lib/i18n"

describe("relativeDay", () => {
  it("counts calendar days, whatever the time", () => {
    setLocale("en")
    const now = new Date(2026, 11, 7, 9, 0)
    expect(relativeDay(new Date(2026, 11, 7, 18, 30).toISOString(), now)).toBe("today")
    expect(relativeDay(new Date(2026, 11, 6, 23, 50).toISOString(), now)).toBe("yesterday")
    expect(relativeDay("2026-12-05", now)).toBe("2 days ago")
  })
})
