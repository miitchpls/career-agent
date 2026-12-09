import { afterEach, describe, expect, it, vi } from "vitest"

import { api, ApiError } from "@/lib/api"

const answer = (status: number, body: unknown) =>
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body), { status })))

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("a refused request", () => {
  it("keeps the server's message and its status", async () => {
    answer(409, { detail: "LinkedIn is paused until 14:30." })
    const e = await api.applications.list().catch((e: unknown) => e)
    expect(e).toBeInstanceOf(ApiError)
    expect(e).toMatchObject({ status: 409, message: "LinkedIn is paused until 14:30." })
  })

  it("says the request was invalid when the server lists the fields instead", async () => {
    answer(422, { detail: [{ loc: ["body", "title"], msg: "Field required" }] })
    const e = await api.applications.list().catch((e: unknown) => e)
    expect(e).toMatchObject({ status: 422 })
    expect((e as ApiError).message).not.toContain("title")
  })
})
