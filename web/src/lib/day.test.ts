import { describe, expect, it } from "vitest"

import { onDay } from "@/lib/day"

describe("onDay", () => {
  const time = new Date(2026, 10, 20, 14, 30, 5)
  it("keeps the time of day on the new day", () => {
    expect(onDay(new Date(2026, 10, 3), time, undefined, new Date(2026, 11, 1))).toEqual(new Date(2026, 10, 3, 14, 30, 5))
  })
  it("stays within the statuses around it", () => {
    const min = new Date(2026, 10, 3, 16, 0)
    const max = new Date(2026, 10, 25, 9, 0)
    expect(onDay(new Date(2026, 10, 3), time, min, max)).toEqual(min)
    expect(onDay(new Date(2026, 10, 25), time, min, max)).toEqual(max)
  })
})
