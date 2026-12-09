import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { CV_TEMPLATES, type CvTemplate } from "@/lib/api"
import { useCvPrefs } from "@/lib/cv-prefs"
import { useT } from "@/lib/i18n"
import { useCvSettings, useSaveCvSettings } from "@/lib/tailored-cv"

/** The template the CV is shown and downloaded in, for this posting only. */
export function TemplatePicker({ url, value }: { url: string; value: CvTemplate }) {
  const all = useT()
  const defaults = useCvPrefs()
  const overrides = useCvSettings(url)
  const save = useSaveCvSettings(url)
  return (
    <Select
      value={value}
      onValueChange={(style) => save.mutate({ ...overrides, style: style === defaults.style ? null : (style as CvTemplate) })}
    >
      <SelectTrigger size="sm" className="h-7 w-32 text-xs" aria-label={all.profileView.style}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent align="end">
        {CV_TEMPLATES.map((id) => (
          <SelectItem key={id} value={id} className="text-xs">
            {all.cv.templates[id].name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
