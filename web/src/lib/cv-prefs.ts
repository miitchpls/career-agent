/** CV preferences (saved by the server) and what they mean for one posting. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"

import { api, type CvLanguage, type CvPrefs, type Job } from "@/lib/api"
import { countryOf } from "@/lib/countries"
import { msgs } from "@/lib/i18n"

export const DEFAULT_CV_PREFS: CvPrefs = {
  language: "job",
  format: "auto",
  style: "standard",
  photo: "auto",
  photoStyle: "circle",
  length: "focused",
  footer: "",
  footerCountries: [],
  locked: [],
  guidance: "",
}

const prefsQuery = { queryKey: ["cv-prefs"], queryFn: api.cv.prefs, staleTime: Infinity }

export function useCvPrefs(): CvPrefs {
  const { data } = useQuery(prefsQuery)
  return data ?? DEFAULT_CV_PREFS
}

/** Whether the saved preferences have arrived (or failed to): until then the defaults are a guess. */
export function useCvPrefsReady(): boolean {
  return !useQuery(prefsQuery).isPending
}

/**
 * Saves a change to some preferences. It applies at once; a failed save puts the previous value
 * back. The rest is what the server holds (read first if it isn't loaded yet), never the
 * defaults shown while loading, so a change made early can't reset the others.
 */
export function useSaveCvPrefs() {
  const client = useQueryClient()
  const key = ["cv-prefs"]
  return useMutation({
    scope: { id: "cv-prefs" }, // one after the other, so the last change is the one stored
    mutationFn: async (patch: Partial<CvPrefs>) => {
      const base = client.getQueryData<CvPrefs>(key) ?? (await client.fetchQuery({ queryKey: key, queryFn: api.cv.prefs }))
      return api.cv.savePrefs({ ...base, ...patch } as CvPrefs)
    },
    onMutate: (patch) => {
      const before = client.getQueryData<CvPrefs>(key)
      if (before) client.setQueryData(key, { ...before, ...patch } as CvPrefs)
      return { before }
    },
    onSuccess: (saved) => client.setQueryData(key, saved),
    onError: (e, _patch, ctx) => {
      if (ctx?.before) client.setQueryData(key, ctx.before)
      toast.error(msgs().profile.saveFailed, { description: e.message })
    },
  })
}

// --- Resolving "auto" for a posting -------------------------------------------------------------

/** ISO code of the posting's country, from the end of its location ("Zurich, ZH, Switzerland"). */
export const jobCountry = countryOf

// Where the page is Letter, and where a CV without a photo is the norm (anti-discrimination
// practice). Elsewhere in Europe a photo is common.
const LETTER = new Set(["us", "ca"])
const NO_PHOTO = new Set(["us", "ca", "gb", "ie"])

export interface ResolvedCv {
  language: CvLanguage
  format: "a4" | "letter"
  style: CvPrefs["style"]
  photo: boolean
  /** The line the CV ends with; "" for none. */
  footer: string
}

export function footerApplies(prefs: Pick<CvPrefs, "footer" | "footerCountries">, country: string | null): boolean {
  if (!prefs.footer.trim()) return false
  return prefs.footerCountries.length === 0 || (!!country && prefs.footerCountries.includes(country))
}

/** The preferences applied to one posting: no "auto" left. `posting`: the posting's language
 * as the server reads it (`postingLanguage` of /api/jobs/cv), null when it can't be told; a CV
 * "in the posting's language" is then in English, as the server writes it. */
export function resolveCv(
  prefs: CvPrefs,
  job: Pick<Job, "location">,
  hasPhoto: boolean,
  posting: CvLanguage | null,
): ResolvedCv {
  const country = jobCountry(job.location)
  const language = prefs.language === "job" ? (posting ?? "en") : prefs.language
  return {
    language,
    format: prefs.format === "auto" ? (country && LETTER.has(country) ? "letter" : "a4") : prefs.format,
    style: prefs.style,
    photo: hasPhoto && (prefs.photo === "always" || (prefs.photo === "auto" && !(country && NO_PHOTO.has(country)))),
    // Everywhere, or only in the countries chosen (a posting that doesn't say where gets none).
    footer: footerApplies(prefs, country) ? prefs.footer.trim() : "",
  }
}
