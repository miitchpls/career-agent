import { describe, expect, it } from "vitest"

import { DEFAULT_CV_PREFS, jobCountry, resolveCv } from "@/lib/cv-prefs"

describe("cv preferences", () => {
  it("reads the country at the end of a board location", () => {
    expect(jobCountry("Zurich, Zurich, Switzerland")).toBe("ch")
    expect(jobCountry("Zürich, ZH, CH")).toBe("ch")
    expect(jobCountry("New York, NY, United States")).toBe("us")
    expect(jobCountry("Toronto, ON, Canada")).toBe("ca")
    expect(jobCountry("Seoul, South Korea")).toBe("kr")
    expect(jobCountry("서울특별시, 대한민국")).toBe("kr")
    expect(jobCountry("Remote")).toBeNull()
    expect(jobCountry(null)).toBeNull()
  })

  it("resolves auto: Letter and no photo in the US, A4 and photo in Switzerland", () => {
    // The posting's language comes from the server (career_agent.lang).
    const us = { location: "Austin, TX, United States" }
    const ch = { location: "Zurich, Switzerland" }
    expect(resolveCv(DEFAULT_CV_PREFS, us, true, "en")).toEqual({
      language: "en",
      format: "letter",
      style: "standard",
      photo: false,
      footer: "",
    })
    expect(resolveCv(DEFAULT_CV_PREFS, ch, true, "de")).toEqual({
      language: "de",
      format: "a4",
      style: "standard",
      photo: true,
      footer: "",
    })
    expect(resolveCv(DEFAULT_CV_PREFS, ch, false, "de").photo).toBe(false) // nothing to show
  })

  it("explicit choices win over the posting", () => {
    const us = { location: "Austin, TX, United States" }
    const prefs = { ...DEFAULT_CV_PREFS, language: "it", format: "a4", style: "executive", photo: "always" } as const
    expect(resolveCv(prefs, us, true, "en")).toEqual({
      language: "it",
      format: "a4",
      style: "executive",
      photo: true,
      footer: "",
    })
    expect(resolveCv({ ...prefs, photo: "never" }, us, true, "en").photo).toBe(false)
  })

  it("ends with the footer everywhere, or only in the countries picked", () => {
    const milan = { location: "Milano, Lombardia, Italia" }
    const zurich = { location: "Zurich, Switzerland" }
    const remote = { location: "Remote" }
    const consent = { ...DEFAULT_CV_PREFS, footer: " Autorizzo il trattamento dei dati. ", footerCountries: ["it"] }
    expect(resolveCv(consent, milan, false, null).footer).toBe("Autorizzo il trattamento dei dati.")
    expect(resolveCv(consent, zurich, false, null).footer).toBe("")
    expect(resolveCv(consent, remote, false, null).footer).toBe("") // no country: not one of them
    expect(resolveCv({ ...consent, footerCountries: [] }, zurich, false, null).footer).toBe("Autorizzo il trattamento dei dati.")
    expect(resolveCv(DEFAULT_CV_PREFS, milan, false, null).footer).toBe("") // none written
  })
})

describe("a CV in the posting's language", () => {
  it("is in English when the server can't tell the posting's", () => {
    const at = { location: "Remote" }
    expect(resolveCv(DEFAULT_CV_PREFS, at, false, null).language).toBe("en")
    expect(resolveCv(DEFAULT_CV_PREFS, at, false, "nl").language).toBe("nl")
    expect(resolveCv({ ...DEFAULT_CV_PREFS, language: "it" }, at, false, "nl").language).toBe("it")
  })
})
