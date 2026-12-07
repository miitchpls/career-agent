import { describe, expect, it } from "vitest"

import type { ChatMessage } from "@/lib/api"
import { commandsFor, hasNewExchange } from "@/lib/chat"

let id = 1
const msg = (role: ChatMessage["role"], status: ChatMessage["status"] = "ready"): ChatMessage => ({
  id: id++,
  role,
  text: "x",
  status,
  error: null,
  created_at: "2026-12-07T10:00:00Z",
})

describe("chat commands", () => {
  it("offers the commands a draft can still become", () => {
    expect(commandsFor("/")).toEqual(["compact", "clear"])
    expect(commandsFor("/c")).toEqual(["compact", "clear"])
    expect(commandsFor("/CL")).toEqual(["clear"])
    expect(commandsFor("/x")).toEqual([])
    // Not a command: text before the slash, or past the name.
    expect(commandsFor("what is /compact")).toBeNull()
    expect(commandsFor("/compact now")).toBeNull()
    expect(commandsFor("")).toBeNull()
  })

  it("compacts only what was answered since the last summary", () => {
    expect(hasNewExchange([])).toBe(false)
    expect(hasNewExchange([msg("user"), msg("assistant", "failed")])).toBe(false)
    expect(hasNewExchange([msg("user"), msg("assistant")])).toBe(true)
    expect(hasNewExchange([msg("user"), msg("assistant"), msg("summary")])).toBe(false)
    expect(hasNewExchange([msg("user"), msg("assistant"), msg("summary", "failed")])).toBe(true)
    expect(hasNewExchange([msg("summary"), msg("user"), msg("assistant")])).toBe(true)
  })
})
