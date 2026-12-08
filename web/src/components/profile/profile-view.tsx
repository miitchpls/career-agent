import { useEffect, useRef, useState } from "react"
import {
  AlertTriangleIcon,
  AlignLeftIcon,
  ArrowUpRightIcon,
  AwardIcon,
  BriefcaseIcon,
  CameraIcon,
  Trash2Icon,
  CheckIcon,
  ChevronDownIcon,
  FolderGitIcon,
  GraduationCapIcon,
  HeartIcon,
  InfoIcon,
  LanguagesIcon,
  LayoutGridIcon,
  LoaderCircleIcon,
  MailIcon,
  MapPinIcon,
  PencilIcon,
  PhoneIcon,
  PlusIcon,
  TrophyIcon,
  WrenchIcon,
  XIcon,
} from "lucide-react"
import { AnimatePresence, motion } from "motion/react"
import { toast } from "sonner"

import { useCvChoices } from "@/components/cv/cv-settings"
import { StyleGallery } from "@/components/cv/style-gallery"
import { CountryPicker } from "@/components/cv/country-picker"
import { LinkButton } from "@/components/link-button"
import { Field, FormDialog, FormGroup, MediaStrip, SkillLine } from "@/components/profile/fields"
import { ScorePrefsCard } from "@/components/profile/score-prefs"
import { ReviewCard } from "@/components/profile/review-panel"
import {
  AwardDialog,
  CategoryDialog,
  CertificationDialog,
  EducationDialog,
  ExperienceDialog,
  IdentityDialog,
  LanguageDialog,
  ProjectDialog,
  RemoveSkillDialog,
  SummaryDialog,
} from "@/components/profile/profile-dialogs"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Progress } from "@/components/ui/progress"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { Textarea } from "@/components/ui/textarea"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { countryName } from "@/lib/countries"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import {
  completeness,
  fmtMonthYear,
  fmtRange,
  groupByCompany,
  groupSpan,
  isCefr,
  levelLabel,
  profileStore,
  removeSkill,
  renameCategory,
  reviewCount,
  saveCategory,
  setSkillCategory,
  skillCategories,
  skillUses,
  upsert,
  useProfile,
  withSkills,
  withoutLegalForm,
  type Award,
  type Certification,
  type Education,
  type Experience,
  type Language,
  type Profile,
  type Project,
  type Skill,
} from "@/lib/profile"
import { LOCKED_SECTIONS, type CvPrefs } from "@/lib/api"
import { useCvCount } from "@/lib/tailored-cv"
import { useCvPrefs, useCvPrefsReady, useSaveCvPrefs } from "@/lib/cv-prefs"
import { intlTag, useT } from "@/lib/i18n"
import { openPreferences } from "@/lib/preferences"
import { activeEngine, useAiEngines } from "@/lib/use-ai"
import { cn } from "@/lib/utils"

const initials = (s: string) =>
  s
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join("") || "?"

type Change = (p: Profile) => void
/** Which entry a section's dialog shows: an existing one, a new one, or none. */
type Editing<T> = T | "new" | null

function useEditing<T>() {
  const [editing, setEditing] = useState<Editing<T>>(null)
  return {
    editing,
    entry: editing === "new" ? null : editing,
    open: editing !== null,
    edit: (e: T) => setEditing(e),
    add: () => setEditing("new"),
    onOpenChange: (o: boolean) => !o && setEditing(null),
  }
}

export function ProfileView() {
  const { profile, stage } = useProfile()
  const update = profileStore.update

  return (
    <div className="space-y-4">
      <AnimatePresence>{stage === "review" && <ReviewBanner />}</AnimatePresence>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_17rem]">
        <div className="space-y-4">
          <Identity profile={profile} onChange={update} />
          <Summary profile={profile} onChange={update} />
          <Experiences profile={profile} onChange={update} />
          <EducationSection profile={profile} onChange={update} />
          <Skills profile={profile} onChange={update} />
          <LanguagesSection profile={profile} onChange={update} />
          <ProjectsSection profile={profile} onChange={update} />
          <Certifications profile={profile} onChange={update} />
          <Awards profile={profile} onChange={update} />
          <Interests profile={profile} onChange={update} />
        </div>
        <Aside profile={profile} />
      </div>
    </div>
  )
}

/** An import's draft: nothing is saved until the user confirms it here. */
function ReviewBanner() {
  const all = useT()
  const t = all.profileView
  const { profile, draft, saved } = useProfile()
  const pending = reviewCount(profile)
  const [busy, setBusy] = useState(false)
  const [discard, setDiscard] = useState(false)
  const source = draft?.filename ?? all.onboarding.pastedText

  return (
    <motion.div
      initial={{ opacity: 0, y: -6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -6, transition: { duration: 0.15 } }}
      className={cn(
        "sticky top-16 z-10 flex flex-wrap items-center gap-3 rounded-xl border px-4 py-3 backdrop-blur transition-colors",
        pending
          ? "border-amber-500/30 bg-amber-50/90 dark:bg-amber-950/60"
          : "border-emerald-500/30 bg-emerald-50/90 dark:bg-emerald-950/50",
      )}
    >
      {pending ? (
        <AlertTriangleIcon className="size-4 shrink-0 text-amber-600 dark:text-amber-400" />
      ) : (
        <CheckIcon className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
      )}
      <div className="min-w-0 flex-1 text-sm">
        <span className="font-medium">{pending ? t.toReview(pending) : t.allChecked}</span>
        <span className="text-muted-foreground">
          {t.draftFrom(source)}
          {saved && t.replaces}
        </span>
      </div>
      <div className="flex items-center gap-1.5">
        <Button variant="ghost" size="sm" disabled={busy} onClick={() => setDiscard(true)}>
          {t.discard}
        </Button>
        <Button
          size="sm"
          disabled={busy}
          onClick={async () => {
            setBusy(true)
            await profileStore.confirmDraft()
            setBusy(false)
          }}
        >
          {busy ? <LoaderCircleIcon className="animate-spin" /> : <CheckIcon />}
          {t.confirmAll}
        </Button>
      </div>
      <AlertDialog open={discard} onOpenChange={setDiscard}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t.discardTitle}</AlertDialogTitle>
            <AlertDialogDescription>{t.discardText(!!saved)}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{all.common.cancel}</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => void profileStore.discardDraft()}>
              {t.discard}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </motion.div>
  )
}

function Section({
  icon: Icon,
  title,
  count,
  action,
  children,
}: {
  icon: typeof BriefcaseIcon
  title: string
  count?: number
  action?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <Card className="gap-0 py-0">
      <div className="flex items-center gap-2 px-5 pt-4 pb-3">
        <Icon className="size-4 text-muted-foreground" />
        <h2 className="text-sm font-medium">{title}</h2>
        {!!count && <span className="text-xs text-muted-foreground tabular-nums">{count}</span>}
        <div className="ml-auto flex items-center gap-1">{action}</div>
      </div>
      <div className="px-5 pb-5">{children}</div>
    </Card>
  )
}

function AddButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={label} onClick={onClick}>
          <PlusIcon />
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

function EditButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label={label}
      className="shrink-0 opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
      onClick={onClick}
    >
      <PencilIcon />
    </Button>
  )
}

function EmptyHint({ children, onClick }: { children: React.ReactNode; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-dashed px-4 py-6 text-sm text-muted-foreground transition-colors hover:bg-muted/40 hover:text-foreground"
    >
      <PlusIcon className="size-3.5" />
      {children}
    </button>
  )
}

/**
 * An entry's row: its mark, then its content. Imported data the user hasn't confirmed yet gets
 * an amber frame around the whole row. The frame grows sideways only (`-mx-3 px-3`), so the
 * mark and text stay in line with the other entries, and inwards vertically, so it never
 * reaches into the list's spacing or the section header.
 */
function EntryRow({
  mark,
  note,
  onConfirm,
  onEdit,
  children,
}: {
  mark: React.ReactNode
  note?: string | null
  onConfirm: () => void
  onEdit: () => void
  children: React.ReactNode
}) {
  const all = useT()
  const t = all.profileView
  return (
    <div className={cn("flex gap-3", note && "-mx-3 rounded-lg bg-amber-500/5 p-3 ring-1 ring-amber-500/25")}>
      {mark}
      <div className="min-w-0 flex-1">
        {children}
        {note && (
          <div className="mt-3 flex items-center gap-2 border-t border-amber-500/20 pt-2.5">
            <span className="size-1.5 shrink-0 rounded-full bg-amber-500" />
            <span className="flex-1 text-xs text-amber-700 dark:text-amber-300">{note}</span>
            <Button variant="ghost" size="xs" onClick={onEdit}>
              {all.common.edit}
            </Button>
            <Button variant="outline" size="xs" onClick={onConfirm}>
              <CheckIcon />
              {t.looksRight}
            </Button>
          </div>
        )}
      </div>
    </div>
  )
}

/** Square mark beside an entry: company initials, or the section's icon. */
function Mark({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid size-10 shrink-0 place-items-center rounded-lg border bg-muted/50 text-xs font-medium text-muted-foreground">
      {children}
    </div>
  )
}

// --- Identity --------------------------------------------------------------------------------

/** The avatar is the photo picker: hover shows a camera, click opens the system file dialog. */
// The photo's shape on the CV, previewed by the avatar itself.
const SHAPE: Record<CvPrefs["photoStyle"], string> = {
  circle: "rounded-full",
  square: "rounded-md",
}

/**
 * The avatar is the photo. With none, a click opens the system file dialog; with one, its
 * pencil opens what can be done with it: replace it, pick its shape on the CV, remove it.
 */
function Photo({ profile: p, onChange }: { profile: Profile; onChange: Change }) {
  const all = useT()
  const t = all.profileView
  const input = useRef<HTMLInputElement>(null)
  const prefs = useCvPrefs()
  const prefsReady = useCvPrefsReady()
  const save = useSaveCvPrefs()
  // The photo and its shape show together: a round skeleton until both the saved shape and the
  // image itself are in, so neither appears in a guess first.
  const [loaded, setLoaded] = useState<string | null>(null)
  const ready = prefsReady && (!p.photo || loaded === p.photo)
  // The shape animates only once shown: the first frame draws it as it is, with no morph.
  const [settled, setSettled] = useState(false)
  useEffect(() => {
    if (!ready || settled) return
    const id = requestAnimationFrame(() => setSettled(true))
    return () => cancelAnimationFrame(id)
  }, [ready, settled])
  // With no photo yet there is no shape to show: the empty avatar is a circle.
  const shape = p.photo ? SHAPE[prefs.photoStyle] : SHAPE.circle
  const pick = () => input.current?.click()
  const avatar = (
    <span className="relative block">
      <Avatar
        className={cn(
          "size-24 shadow-xs",
          !ready && "invisible",
          settled && "transition-[border-radius] duration-300 ease-out",
          shape,
          "*:rounded-[inherit] after:rounded-[inherit]",
        )}
      >
        {p.photo && (
          <AvatarImage
            src={p.photo}
            alt=""
            className="object-cover"
            onLoadingStatusChange={(s) => s !== "loading" && setLoaded(p.photo)}
          />
        )}
        <AvatarFallback className="rounded-[inherit] text-2xl font-medium">{initials(p.name)}</AvatarFallback>
      </Avatar>
      {!ready && <Skeleton className="absolute inset-0 rounded-full" />}
    </span>
  )
  const badge = "absolute -right-1 -bottom-1 grid size-7 place-items-center rounded-full border-2 border-card bg-foreground text-background shadow-xs"
  return (
    <div className="relative shrink-0 self-start">
      {p.photo ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label={t.photoMenu}
              className={cn("group/photo block outline-none focus-visible:ring-3 focus-visible:ring-ring/50", shape)}
            >
              {avatar}
              <span className={cn(badge, "transition-transform group-hover/photo:scale-110")}>
                <PencilIcon className="size-3" />
              </span>
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-52">
            <DropdownMenuItem onSelect={pick}>
              <CameraIcon />
              {t.changePhoto}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="text-xs text-muted-foreground">{t.photoShape}</DropdownMenuLabel>
            <DropdownMenuRadioGroup
              value={prefs.photoStyle}
              onValueChange={(v) => save.mutate({ photoStyle: v as CvPrefs["photoStyle"] })}
            >
              {(["circle", "square"] as const).map((v) => (
                <DropdownMenuRadioItem key={v} value={v} onSelect={(e) => e.preventDefault()}>
                  <span className={cn("size-3.5 border border-current", SHAPE[v])} aria-hidden />
                  {{ circle: t.photoCircle, square: t.photoSquare }[v]}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={() => onChange({ ...p, photo: null })}>
              <Trash2Icon />
              {t.removePhoto}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <button
          type="button"
          onClick={pick}
          aria-label={t.addPhoto}
          className={cn("group/photo block outline-none focus-visible:ring-3 focus-visible:ring-ring/50", shape)}
        >
          {avatar}
          <span className={cn(badge, "transition-transform group-hover/photo:scale-110")}>
            <PlusIcon className="size-3" />
          </span>
        </button>
      )}
      <input
        ref={input}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0]
          e.target.value = ""
          if (!f) return
          profileStore
            .upload(f)
            .then((up) => onChange({ ...p, photo: up.url }))
            .catch((err: Error) => toast.error(all.profile.uploadFailed, { description: err.message }))
        }}
      />
    </div>
  )
}

function Identity({ profile: p, onChange }: { profile: Profile; onChange: Change }) {
  const all = useT()
  const t = all.profileView
  const [edit, setEdit] = useState(false)
  const blank = !p.name
  return (
    <Card className="relative flex-row items-center gap-5 px-5 py-5">
      <Photo profile={p} onChange={onChange} />
      <div className="min-w-0 flex-1 space-y-2 pr-24">
        {blank ? (
          <div className="space-y-1">
            <p className="text-lg font-semibold tracking-tight text-muted-foreground">{t.yourName}</p>
            <p className="text-sm text-muted-foreground">{t.yourNameHint}</p>
          </div>
        ) : (
          <>
            <div>
              <h2 className="text-xl font-semibold tracking-tight">{p.name}</h2>
              <p className="text-sm">{p.headline}</p>
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
              {p.location && (
                <span className="inline-flex items-center gap-1.5">
                  <MapPinIcon className="size-3.5" />
                  {p.location}
                </span>
              )}
              {p.email && (
                <span className="inline-flex items-center gap-1.5">
                  <MailIcon className="size-3.5" />
                  {p.email}
                </span>
              )}
              {p.phone && (
                <span className="inline-flex items-center gap-1.5 tabular-nums">
                  <PhoneIcon className="size-3.5" />
                  {p.phone}
                </span>
              )}
            </div>
            {p.links.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-0.5">
                {p.links.map((l) => (
                  <a
                    key={l.id}
                    href={l.url}
                    target="_blank"
                    rel="noreferrer"
                    title={l.url}
                    className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs transition-colors hover:bg-muted"
                  >
                    {l.label || l.url.replace(/^https?:\/\//, "")}
                    <ArrowUpRightIcon className="size-3 text-muted-foreground" />
                  </a>
                ))}
              </div>
            )}
          </>
        )}
      </div>
      <Button variant="outline" size="sm" className="absolute top-5 right-5" onClick={() => setEdit(true)}>
        <PencilIcon />
        {all.common.edit}
      </Button>
      <IdentityDialog open={edit} onOpenChange={setEdit} profile={p} onSave={onChange} />
    </Card>
  )
}

function Summary({ profile: p, onChange }: { profile: Profile; onChange: Change }) {
  const all = useT()
  const t = all.profileView
  const [edit, setEdit] = useState(false)
  return (
    <Section
      icon={AlignLeftIcon}
      title={t.summary}
      action={
        p.summary && (
          <Button variant="ghost" size="icon-sm" aria-label={t.editSummary} onClick={() => setEdit(true)}>
            <PencilIcon />
          </Button>
        )
      }
    >
      {p.summary ? (
        <p className="text-sm leading-relaxed text-pretty">{p.summary}</p>
      ) : (
        <EmptyHint onClick={() => setEdit(true)}>{t.writeSummary}</EmptyHint>
      )}
      <SummaryDialog open={edit} onOpenChange={setEdit} profile={p} onSave={onChange} />
    </Section>
  )
}

// --- Entries ---------------------------------------------------------------------------------

// The experience timeline: a rail from each entry's mark (or, inside a company, each role's
// dot) to the next one. Offsets in px; a review frame's padding moves its mark or dot 12px down.
interface RailNode {
  top: number
  height: number
  /** Space left between the rail and the node, below and above it. */
  below: number
  above: number
}
const FRAME_PAD = 12
const markNode = (flagged: boolean): RailNode => ({ top: flagged ? FRAME_PAD : 0, height: 40, below: 4, above: 0 })
const dotNode = (flagged: boolean): RailNode => ({ top: (flagged ? FRAME_PAD : 0) + 6, height: 8, below: 4, above: 4 })
/** Gaps between the elements the rail crosses: entries, a company's header and its roles, roles. */
const GAP = { entry: 20, header: 12, role: 16 }

/** Rail from `from`, in the element that holds it, to `to`, at the top of the element `gap` below. */
function Rail({ from, to, gap }: { from: RailNode; to: RailNode; gap: number }) {
  return (
    <span
      aria-hidden
      className="absolute left-[1.1875rem] w-px bg-border"
      style={{ top: from.top + from.height + from.below, bottom: -(gap + to.top - to.above) }}
    />
  )
}

function Experiences({ profile: p, onChange }: { profile: Profile; onChange: Change }) {
  const all = useT()
  const t = all.profileView
  const ed = useEditing<Experience>()
  const save = (e: Experience) => onChange(withSkills({ ...p, experiences: upsert(p.experiences, e) }, e.skills))
  const groups = groupByCompany(p.experiences)
  // The first node of a group: a lone entry's mark, or a company header's (never framed).
  const head = (g: Experience[]) => markNode(g.length === 1 && !!g[0].review)

  const role = (e: Experience, inCompany: { employment: boolean; location: boolean } | null) => (
    <EntryRow
      mark={
        inCompany ? (
          <div className="flex w-10 shrink-0 justify-center">
            <span className="mt-1.5 size-2 rounded-full bg-muted-foreground/40" />
          </div>
        ) : (
          <Mark>{initials(withoutLegalForm(e.company))}</Mark>
        )
      }
      note={e.review}
      onConfirm={() => save({ ...e, review: null })}
      onEdit={() => ed.edit(e)}
    >
      <ExperienceBody
        e={e}
        company={!inCompany}
        employment={!inCompany?.employment}
        location={!inCompany?.location}
        onEdit={() => ed.edit(e)}
      />
    </EntryRow>
  )

  return (
    <Section icon={BriefcaseIcon} title={t.experiences} count={p.experiences.length} action={<AddButton label={t.addExperience} onClick={ed.add} />}>
      {p.experiences.length === 0 ? (
        <EmptyHint onClick={ed.add}>{t.firstExperience}</EmptyHint>
      ) : (
        <ol className="space-y-5">
          {groups.map((g, gi) => {
            const next = groups[gi + 1]
            if (g.length === 1) {
              const e = g[0]
              return (
                <li key={e.id} className="group relative">
                  {next && <Rail from={markNode(!!e.review)} to={head(next)} gap={GAP.entry} />}
                  {role(e, null)}
                </li>
              )
            }
            const span = groupSpan(g)
            // What every role shares goes in the header, once.
            const same = (k: "employment" | "location" | "locationType") => g.every((r) => r[k] === g[0][k])
            const employment = same("employment") ? g[0].employment : null
            const where =
              same("location") && same("locationType")
                ? [g[0].location, g[0].locationType && all.profile.locationType[g[0].locationType]].filter(Boolean)
                : []
            return (
              <li key={g[0].id}>
                <div className="relative flex gap-3">
                  <Rail from={markNode(false)} to={dotNode(!!g[0].review)} gap={GAP.header} />
                  <Mark>{initials(withoutLegalForm(g[0].company))}</Mark>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">{g[0].company}</p>
                    <p className="text-xs text-muted-foreground tabular-nums">
                      {[employment && all.profile.employment[employment], fmtRange(span.start, span.end, span.current)]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                    {where.length > 0 && <p className="text-xs text-muted-foreground">{where.join(" · ")}</p>}
                    {g.find((r) => r.context)?.context && (
                      <p className="mt-0.5 text-xs text-pretty text-muted-foreground italic">{g.find((r) => r.context)?.context}</p>
                    )}
                  </div>
                </div>
                <ol className="mt-3 space-y-4">
                  {g.map((e, ri) => (
                    <li key={e.id} className="group relative">
                      {ri < g.length - 1 ? (
                        <Rail from={dotNode(!!e.review)} to={dotNode(!!g[ri + 1].review)} gap={GAP.role} />
                      ) : (
                        next && <Rail from={dotNode(!!e.review)} to={head(next)} gap={GAP.entry} />
                      )}
                      {role(e, { employment: !!employment, location: where.length > 0 })}
                    </li>
                  ))}
                </ol>
              </li>
            )
          })}
        </ol>
      )}
      <ExperienceDialog
        open={ed.open}
        onOpenChange={ed.onOpenChange}
        entry={ed.entry}
        profile={p}
        onSave={save}
        onDelete={(e) => onChange({ ...p, experiences: p.experiences.filter((x) => x.id !== e.id) })}
      />
    </Section>
  )
}

/** A role's text. Inside a company group the company, and what all its roles share, is shown once above. */
function ExperienceBody({
  e,
  company,
  employment,
  location,
  onEdit,
}: {
  e: Experience
  company: boolean
  employment: boolean
  location: boolean
  onEdit: () => void
}) {
  const all = useT()
  const t = all.profileView
  const sub = [company && e.company, employment && e.employment && all.profile.employment[e.employment]].filter(Boolean)
  const where = location ? [e.location, e.locationType && all.profile.locationType[e.locationType]].filter(Boolean) : []
  return (
    <>
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">{e.role}</p>
          {sub.length > 0 && <p className="text-sm text-muted-foreground">{sub.join(" · ")}</p>}
          <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">{fmtRange(e.start, e.end, e.current)}</p>
          {where.length > 0 && <p className="text-xs text-muted-foreground">{where.join(" · ")}</p>}
          {company && e.context && <p className="mt-0.5 text-xs text-pretty text-muted-foreground italic">{e.context}</p>}
        </div>
        <EditButton label={t.editExperience} onClick={onEdit} />
      </div>
      {e.bullets.length > 0 && (
        <ul className="mt-2 space-y-1">
          {e.bullets.map((b) => (
            <li key={b} className="flex gap-2 text-sm text-pretty">
              <span className="mt-2 size-1 shrink-0 rounded-full bg-muted-foreground/60" />
              {b}
            </li>
          ))}
        </ul>
      )}
      <SkillLine skills={e.skills} />
      <MediaStrip media={e.media} />
    </>
  )
}

function EducationSection({ profile: p, onChange }: { profile: Profile; onChange: Change }) {
  const all = useT()
  const t = all.profileView
  const ed = useEditing<Education>()
  const save = (e: Education) => onChange(withSkills({ ...p, education: upsert(p.education, e) }, e.skills))

  return (
    <Section icon={GraduationCapIcon} title={t.education} count={p.education.length} action={<AddButton label={t.addEducation} onClick={ed.add} />}>
      {p.education.length === 0 ? (
        <EmptyHint onClick={ed.add}>{t.firstEducation}</EmptyHint>
      ) : (
        <ul className="space-y-5">
          {p.education.map((d) => (
            <li key={d.id} className="group">
              <EntryRow
                mark={
                  <Mark>
                    <GraduationCapIcon className="size-4" />
                  </Mark>
                }
                note={d.review}
                onEdit={() => ed.edit(d)}
                onConfirm={() => save({ ...d, review: null })}
              >
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">{d.school}</p>
                    <p className="text-sm text-muted-foreground">{[d.degree, d.field].filter(Boolean).join(", ")}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">
                      {[fmtMonthYear(d.start), fmtMonthYear(d.end)].filter(Boolean).join(" – ")}
                    </p>
                    {d.grade && <p className="text-xs text-muted-foreground">{t.grade(d.grade)}</p>}
                  </div>
                  <EditButton label={t.editEducation} onClick={() => ed.edit(d)} />
                </div>
                {d.activities && (
                  <p className="mt-2 text-sm text-pretty">
                    <span className="text-muted-foreground">{t.activities}</span>
                    {d.activities}
                  </p>
                )}
                {d.description && <p className="mt-1.5 text-sm text-pretty">{d.description}</p>}
                <SkillLine skills={d.skills} />
                <MediaStrip media={d.media} />
              </EntryRow>
            </li>
          ))}
        </ul>
      )}
      <EducationDialog
        open={ed.open}
        onOpenChange={ed.onOpenChange}
        entry={ed.entry}
        profile={p}
        onSave={save}
        onDelete={(e) => onChange({ ...p, education: p.education.filter((x) => x.id !== e.id) })}
      />
    </Section>
  )
}

/** The skill line the category dialog edits: a new one (maybe with a skill already on it),
 * or an existing one. */
const NO_SKILLS: string[] = []
// The line's skills are taken when the dialog opens, so a re-render can't reset what's picked.
type CategoryEdit = { from: string | null; skills: string[] } | null

function Skills({ profile: p, onChange }: { profile: Profile; onChange: Change }) {
  const all = useT()
  const t = all.profileView
  const [removing, setRemoving] = useState<string | null>(null)
  const [naming, setNaming] = useState<CategoryEdit>(null)
  const inferred = p.skills.filter((s) => s.inferred).length
  const categories = skillCategories(p)
  const lineOf = (s: Skill) => s.category?.trim() ?? ""
  // One line per category, in the order they first appear; the uncategorised last.
  const rows: [string, Skill[]][] = categories.length
    ? [...categories.map((c): [string, Skill[]] => [c, p.skills.filter((s) => lineOf(s) === c)]), ["", p.skills.filter((s) => !lineOf(s))]]
    : [["", p.skills]]
  const remove = (name: string) => (skillUses(p, name).length ? setRemoving(name) : onChange(removeSkill(p, name)))
  const add = (name: string, category: string) => {
    const known = p.skills.find((s) => s.name.toLowerCase() === name.toLowerCase())
    if (known) onChange(setSkillCategory(p, known.name, category))
    else onChange({ ...p, skills: [...p.skills, { name, category }] })
  }

  return (
    <Section
      icon={WrenchIcon}
      title={t.skills}
      count={p.skills.length}
      action={<AddButton label={t.addSkills} onClick={() => setNaming({ from: null, skills: [] })} />}
    >
      <div className="space-y-3">
        {rows.map(([category, skills]) =>
          categories.length && !category && !skills.length ? null : (
            <div key={category || "-"} className="space-y-1.5">
              {categories.length > 0 && (
                <div className="flex h-5 items-center">
                  {category ? (
                    // The line's name opens it: rename, change what's on it, delete it.
                    <button
                      type="button"
                      aria-label={t.renameCategory(category)}
                      onClick={() => setNaming({ from: category, skills: p.skills.filter((x) => lineOf(x) === category).map((x) => x.name) })}
                      className="group/line -mx-1.5 inline-flex h-6 items-center gap-1.5 rounded-md px-1.5 text-xs font-medium outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50"
                    >
                      {category}
                      <PencilIcon className="size-3 text-muted-foreground opacity-0 transition-opacity group-hover/line:opacity-100 group-focus-visible/line:opacity-100" />
                    </button>
                  ) : (
                    <span className="text-xs font-medium text-muted-foreground">{t.noCategory}</span>
                  )}
                </div>
              )}
              <div className="flex flex-wrap gap-1.5">
                <AnimatePresence initial={false}>
                  {skills.map((s) => (
                    <SkillChip
                      key={s.name}
                      skill={s}
                      profile={p}
                      categories={categories}
                      onMove={(c) => onChange(setSkillCategory(p, s.name, c))}
                      onNewCategory={() => setNaming({ from: null, skills: [s.name] })}
                      onConfirm={() => onChange({ ...p, skills: p.skills.map((x) => (x.name === s.name ? { ...x, inferred: false } : x)) })}
                      onRemove={() => remove(s.name)}
                    />
                  ))}
                </AnimatePresence>
                <AddSkill onAdd={(name) => add(name, category)} />
              </div>
            </div>
          ),
        )}
      </div>
      <p className="mt-3 text-xs text-pretty text-muted-foreground">
        {t.skillsHint}
        {inferred > 0 && t.skillsInferredHint}
        {t.skillsCategoryHint}
      </p>
      <RemoveSkillDialog
        skill={removing}
        uses={removing ? skillUses(p, removing) : []}
        onOpenChange={(o) => !o && setRemoving(null)}
        onConfirm={() => removing && onChange(removeSkill(p, removing))}
      />
      <CategoryDialog
        open={naming !== null}
        onOpenChange={(o) => !o && setNaming(null)}
        initial={naming?.from ?? ""}
        skills={naming?.skills ?? NO_SKILLS}
        known={p.skills.map((s) => s.name)}
        taken={categories}
        onSave={(name, skills) => {
          onChange(saveCategory(p, naming?.from ?? null, name, skills))
          setNaming(null)
        }}
        onDelete={naming?.from ? () => onChange(renameCategory(p, naming.from as string, "")) : undefined}
      />
    </Section>
  )
}

/** A skill: its name opens the menu that moves it to another line. */
function SkillChip({
  skill: s,
  profile: p,
  categories,
  onMove,
  onNewCategory,
  onConfirm,
  onRemove,
}: {
  skill: Skill
  profile: Profile
  categories: string[]
  onMove: (category: string) => void
  onNewCategory: () => void
  onConfirm: () => void
  onRemove: () => void
}) {
  const t = useT().profileView
  const uses = skillUses(p, s.name)
  const NONE = "\u0000"
  return (
    <motion.span
      layout
      initial={{ opacity: 0, scale: 0.9 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.9, transition: { duration: 0.12 } }}
      className={cn(
        "group inline-flex h-7 items-center gap-1 rounded-full border pr-1 pl-1 text-xs",
        s.inferred && "border-dashed border-amber-500/50 bg-amber-500/5",
      )}
    >
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={t.skillMenu(s.name)}
            className="h-5 rounded-full px-1.5 outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50 data-[state=open]:bg-muted"
          >
            {s.name}
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-52">
          <DropdownMenuLabel className="text-xs text-muted-foreground">{t.moveTo}</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={s.category?.trim() || NONE} onValueChange={(v) => onMove(v === NONE ? "" : v)}>
            {categories.map((c) => (
              <DropdownMenuRadioItem key={c} value={c} className="text-xs">
                {c}
              </DropdownMenuRadioItem>
            ))}
            <DropdownMenuRadioItem value={NONE} className="text-xs text-muted-foreground">
              {t.noCategory}
            </DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem className="text-xs" onSelect={onNewCategory}>
            <PlusIcon />
            {t.newCategory}
          </DropdownMenuItem>
          <DropdownMenuItem variant="destructive" className="text-xs" onSelect={onRemove}>
            <XIcon />
            {t.removeSkill(s.name)}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {uses.length > 0 && (
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="grid h-4 min-w-4 cursor-default place-items-center rounded-full bg-secondary px-1 text-[10px] text-muted-foreground tabular-nums">
              {uses.length}
            </span>
          </TooltipTrigger>
          <TooltipContent>
            <p className="mb-1 font-medium">{t.usedIn}</p>
            {uses.map((u) => (
              <p key={u.id}>{u.label}</p>
            ))}
          </TooltipContent>
        </Tooltip>
      )}
      {s.inferred && (
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label={t.confirmSkill(s.name)}
              className="grid size-5 place-items-center rounded-full text-amber-600 hover:bg-amber-500/15 dark:text-amber-400"
              onClick={onConfirm}
            >
              <CheckIcon className="size-3" />
            </button>
          </TooltipTrigger>
          <TooltipContent>{t.inferred}</TooltipContent>
        </Tooltip>
      )}
      <button
        type="button"
        aria-label={t.removeSkill(s.name)}
        className="grid size-5 place-items-center rounded-full text-muted-foreground opacity-50 transition-opacity group-hover:opacity-100 hover:bg-muted"
        onClick={onRemove}
      >
        <XIcon className="size-3" />
      </button>
    </motion.span>
  )
}

/** "+ Add" at the end of a line: Enter or leaving the field adds what's typed. */
function AddSkill({ onAdd, placeholder }: { onAdd: (name: string) => void; placeholder?: string }) {
  const t = useT().profileView
  const [draft, setDraft] = useState("")
  const add = () => {
    const name = draft.trim()
    if (name) onAdd(name)
    setDraft("")
  }
  return (
    <Input
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onKeyDown={(e) => e.key === "Enter" && add()}
      onBlur={add}
      placeholder={placeholder ?? t.addSkill}
      className="h-7 w-28 rounded-full border-dashed px-2.5 text-xs shadow-none"
    />
  )
}

function LanguagesSection({ profile: p, onChange }: { profile: Profile; onChange: Change }) {
  const all = useT()
  const t = all.profileView
  const ed = useEditing<Language>()
  return (
    <Section icon={LanguagesIcon} title={t.languages} count={p.languages.length} action={<AddButton label={t.addLanguage} onClick={ed.add} />}>
      {p.languages.length === 0 ? (
        <EmptyHint onClick={ed.add}>{t.firstLanguage}</EmptyHint>
      ) : (
        <ul className="divide-y">
          {p.languages.map((l) => (
            <li key={l.id} className="group flex items-center gap-3 py-2.5 first:pt-0 last:pb-0">
              <div className="min-w-0 flex-1">
                <p className="text-sm">{l.name}</p>
                {l.certificate && <p className="text-xs text-muted-foreground">{l.certificate}</p>}
              </div>
              <Badge variant="secondary" className={cn(isCefr(l.level) && "font-mono")}>
                {levelLabel(l.level)}
              </Badge>
              <EditButton label={t.editNamed(l.name)} onClick={() => ed.edit(l)} />
            </li>
          ))}
        </ul>
      )}
      <LanguageDialog
        open={ed.open}
        onOpenChange={ed.onOpenChange}
        entry={ed.entry}
        profile={p}
        onSave={(l) => onChange({ ...p, languages: upsert(p.languages, l) })}
        onDelete={(l) => onChange({ ...p, languages: p.languages.filter((x) => x.id !== l.id) })}
      />
    </Section>
  )
}

function ProjectsSection({ profile: p, onChange }: { profile: Profile; onChange: Change }) {
  const all = useT()
  const t = all.profileView
  const ed = useEditing<Project>()
  const save = (x: Project) => onChange(withSkills({ ...p, projects: upsert(p.projects, x) }, x.skills))
  const owner = (id: string | null) =>
    id && (p.experiences.find((e) => e.id === id)?.company ?? p.education.find((e) => e.id === id)?.school)

  return (
    <Section icon={FolderGitIcon} title={t.projects} count={p.projects.length} action={<AddButton label={t.addProject} onClick={ed.add} />}>
      {p.projects.length === 0 ? (
        <EmptyHint onClick={ed.add}>{t.firstProject}</EmptyHint>
      ) : (
        <ul className="space-y-5">
          {p.projects.map((x) => (
            <li key={x.id} className="group">
              <EntryRow
                mark={
                  <Mark>
                    <FolderGitIcon className="size-4" />
                  </Mark>
                }
                note={x.review}
                onConfirm={() => save({ ...x, review: null })}
                onEdit={() => ed.edit(x)}
              >
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">{x.name}</p>
                    <p className="text-xs text-muted-foreground tabular-nums">
                      {[fmtRange(x.start, x.end, x.current), owner(x.associatedWith) && t.with(owner(x.associatedWith) as string)]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  </div>
                  <EditButton label={t.editProject} onClick={() => ed.edit(x)} />
                </div>
                {x.description && <p className="mt-1.5 text-sm text-pretty">{x.description}</p>}
                {x.url && (
                  <a
                    href={x.url}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-2 inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs transition-colors hover:bg-muted"
                  >
                    {t.showProject}
                    <ArrowUpRightIcon className="size-3 text-muted-foreground" />
                  </a>
                )}
                <SkillLine skills={x.skills} />
                <MediaStrip media={x.media} />
              </EntryRow>
            </li>
          ))}
        </ul>
      )}
      <ProjectDialog
        open={ed.open}
        onOpenChange={ed.onOpenChange}
        entry={ed.entry}
        profile={p}
        onSave={save}
        onDelete={(x) => onChange({ ...p, projects: p.projects.filter((y) => y.id !== x.id) })}
      />
    </Section>
  )
}

function Certifications({ profile: p, onChange }: { profile: Profile; onChange: Change }) {
  const all = useT()
  const t = all.profileView
  const ed = useEditing<Certification>()
  const save = (c: Certification) => onChange(withSkills({ ...p, certifications: upsert(p.certifications, c) }, c.skills))

  return (
    <Section
      icon={AwardIcon}
      title={t.certifications}
      count={p.certifications.length}
      action={<AddButton label={t.addCertification} onClick={ed.add} />}
    >
      {p.certifications.length === 0 ? (
        <EmptyHint onClick={ed.add}>{t.firstCertification}</EmptyHint>
      ) : (
        <ul className="space-y-5">
          {p.certifications.map((c) => (
            <li key={c.id} className="group">
              <EntryRow
                mark={<Mark>{initials(withoutLegalForm(c.issuer))}</Mark>}
                note={c.review}
                onConfirm={() => save({ ...c, review: null })}
                onEdit={() => ed.edit(c)}
              >
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">{c.name}</p>
                    <p className="text-sm text-muted-foreground">{c.issuer}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">
                      {[c.issued && t.issued(fmtMonthYear(c.issued)), c.expires && t.expires(fmtMonthYear(c.expires))]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                    {c.credentialId && <p className="font-mono text-[11px] text-muted-foreground">{t.credentialId(c.credentialId)}</p>}
                  </div>
                  <EditButton label={t.editCertification} onClick={() => ed.edit(c)} />
                </div>
                {c.url && (
                  <a
                    href={c.url}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-2 inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs transition-colors hover:bg-muted"
                  >
                    {t.showCredential}
                    <ArrowUpRightIcon className="size-3 text-muted-foreground" />
                  </a>
                )}
                <SkillLine skills={c.skills} />
                <MediaStrip media={c.media} />
              </EntryRow>
            </li>
          ))}
        </ul>
      )}
      <CertificationDialog
        open={ed.open}
        onOpenChange={ed.onOpenChange}
        entry={ed.entry}
        profile={p}
        onSave={save}
        onDelete={(c) => onChange({ ...p, certifications: p.certifications.filter((x) => x.id !== c.id) })}
      />
    </Section>
  )
}

function Awards({ profile: p, onChange }: { profile: Profile; onChange: Change }) {
  const all = useT()
  const t = all.profileView
  const ed = useEditing<Award>()
  return (
    <Section icon={TrophyIcon} title={t.awards} count={p.awards.length} action={<AddButton label={t.addAward} onClick={ed.add} />}>
      {p.awards.length === 0 ? (
        <EmptyHint onClick={ed.add}>{t.firstAward}</EmptyHint>
      ) : (
        <ul className="space-y-5">
          {p.awards.map((a) => (
            <li key={a.id} className="group">
              <EntryRow
                mark={
                  <Mark>
                    <TrophyIcon className="size-4" />
                  </Mark>
                }
                note={a.review}
                onConfirm={() => onChange({ ...p, awards: upsert(p.awards, { ...a, review: null }) })}
                onEdit={() => ed.edit(a)}
              >
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">{a.title}</p>
                    <p className="text-sm text-muted-foreground">
                      {[a.issuer, a.date && fmtMonthYear(a.date)].filter(Boolean).join(" · ")}
                    </p>
                  </div>
                  <EditButton label={t.editAward} onClick={() => ed.edit(a)} />
                </div>
                {a.description && <p className="mt-1.5 text-sm text-pretty">{a.description}</p>}
              </EntryRow>
            </li>
          ))}
        </ul>
      )}
      <AwardDialog
        open={ed.open}
        onOpenChange={ed.onOpenChange}
        entry={ed.entry}
        profile={p}
        onSave={(a) => onChange({ ...p, awards: upsert(p.awards, a) })}
        onDelete={(a) => onChange({ ...p, awards: p.awards.filter((x) => x.id !== a.id) })}
      />
    </Section>
  )
}

/** Short phrases, printed on one line by the templates that have the section. */
function Interests({ profile: p, onChange }: { profile: Profile; onChange: Change }) {
  const t = useT().profileView
  const add = (name: string) => {
    if (!p.interests.some((x) => x.toLowerCase() === name.toLowerCase())) onChange({ ...p, interests: [...p.interests, name] })
  }
  return (
    <Section icon={HeartIcon} title={t.interests} count={p.interests.length}>
      <div className="flex flex-wrap gap-1.5">
        <AnimatePresence initial={false}>
          {p.interests.map((x) => (
            <motion.span
              key={x}
              layout
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.9, transition: { duration: 0.12 } }}
              className="group inline-flex h-7 items-center gap-1 rounded-full border pr-1 pl-2.5 text-xs"
            >
              {x}
              <button
                type="button"
                aria-label={t.removeInterest(x)}
                className="grid size-5 place-items-center rounded-full text-muted-foreground opacity-50 transition-opacity group-hover:opacity-100 hover:bg-muted"
                onClick={() => onChange({ ...p, interests: p.interests.filter((y) => y !== x) })}
              >
                <XIcon className="size-3" />
              </button>
            </motion.span>
          ))}
        </AnimatePresence>
        <AddSkill onAdd={add} placeholder={t.addInterest} />
      </div>
      <p className="mt-3 text-xs text-muted-foreground">{t.interestsHint}</p>
    </Section>
  )
}

// --- Sidebar ---------------------------------------------------------------------------------

function Aside({ profile }: { profile: Profile }) {
  const all = useT()
  const t = all.profileView
  const { score, missing } = completeness(profile)
  const generated = useCvCount()
  return (
    <aside className="space-y-4 lg:sticky lg:top-20 lg:self-start">
      <Card className="gap-3 px-5 py-4">
        <div className="flex items-baseline justify-between">
          <h2 className="text-sm font-medium">{t.completeness}</h2>
          <span className="font-mono text-sm tabular-nums">{score}%</span>
        </div>
        <Progress value={score} className="h-1.5" />
        {missing.length > 0 ? (
          <div className="space-y-1.5">
            <p className="text-xs text-muted-foreground">{t.toImprove}</p>
            <ul className="space-y-1">
              {missing.slice(0, 4).map((m) => (
                <li key={m} className="flex items-center gap-2 text-xs">
                  <span className="size-1 rounded-full bg-muted-foreground" />
                  {m}
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">{t.complete}</p>
        )}
      </Card>

      <ScorePrefsCard />

      <ReviewCard />

      <CvPrefsCard />

      <EngineCard generated={generated} />
    </aside>
  )
}

/** Which AI the import uses; the CV generation will use the same one. */
function EngineCard({ generated }: { generated: number }) {
  const t = useT().profileView
  const engines = useAiEngines()
  const engine = activeEngine(engines.data)
  return (
    <Card className="gap-2 px-5 py-4">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-medium">{t.generation}</h2>
        <Button variant="link" size="xs" className="h-auto px-0 text-xs" onClick={openPreferences}>
          {t.change}
        </Button>
      </div>
      <div className="flex items-center justify-between gap-3 text-xs">
        <span className="text-muted-foreground">{t.engine}</span>
        {engines.isPending ? (
          <Skeleton className="h-3 w-20" />
        ) : (
          <span className="inline-flex min-w-0 items-center gap-1.5">
            <span className={cn("size-1.5 shrink-0 rounded-full", engine ? "bg-emerald-500" : "bg-muted-foreground/40")} />
            <span className="truncate">{engine ? engine.provider.name : t.engineNone}</span>
          </span>
        )}
      </div>
      {engine && (
        <div className="flex items-center justify-between gap-3 text-xs">
          <span className="text-muted-foreground">{t.model}</span>
          <span className="truncate font-mono">{engine.model ?? t.modelDefault}</span>
        </div>
      )}
      <div className="flex items-center justify-between text-xs">
        <span className="text-muted-foreground">{t.generated}</span>
        <span className="tabular-nums">{generated}</span>
      </div>
    </Card>
  )
}

/** How tailored CVs are written; saved as soon as a value changes. */
function CvPrefsCard() {
  const all = useT()
  const t = all.profileView
  const [gallery, setGallery] = useState(false)
  const choices = useCvChoices()
  const prefs = useCvPrefs()
  const save = useSaveCvPrefs()
  const set = <K extends keyof CvPrefs>(key: K) => (value: string) => save.mutate({ [key]: value as CvPrefs[K] })
  return (
    <Card className="gap-3 px-5 py-4">
      <h2 className="text-sm font-medium">{t.cvPrefs}</h2>
      {/* One grid: every label in one column, every control the same width in the other. */}
      <div className="grid grid-cols-[minmax(0,1fr)_8.75rem] items-center gap-x-3 gap-y-2">
        <Pref label={t.language} value={prefs.language} onChange={set("language")} options={choices.language} />
        <Pref label={t.format} value={prefs.format} onChange={set("format")} options={choices.format} />
        <Pref label={t.style} value={prefs.style} onChange={set("style")} options={choices.style} />
        <LinkButton
          onClick={() => setGallery(true)}
          className="col-start-2 -mt-1 inline-flex items-center gap-1 justify-self-start text-xs text-muted-foreground hover:text-foreground"
        >
          <LayoutGridIcon className="size-3" />
          {t.compareStyles}
        </LinkButton>
        <Pref label={t.photo} value={prefs.photo} onChange={set("photo")} options={choices.photo} />
        <Pref label={t.length} value={prefs.length} onChange={set("length")} options={choices.length} />
        <FooterPref prefs={prefs} onSave={(footer, footerCountries) => save.mutate({ footer, footerCountries })} />
        <LockedPref prefs={prefs} onChange={(locked) => save.mutate({ locked })} />
        <GuidancePref prefs={prefs} onSave={(guidance) => save.mutate({ guidance })} />
      </div>
      <StyleGallery open={gallery} onOpenChange={setGallery} />
    </Card>
  )
}

/** A control of the preferences grid that opens something: same size as the selects. */
function PrefButton({ empty, children, ...props }: { empty?: boolean } & React.ComponentProps<typeof Button>) {
  return (
    <Button variant="outline" size="sm" className="h-7 w-full justify-between gap-1 px-2.5 text-xs font-normal" {...props}>
      <span className={cn("truncate", empty && "text-muted-foreground")}>{children}</span>
      <ChevronDownIcon className="text-muted-foreground" />
    </Button>
  )
}

/**
 * The line the CV ends with, in the user's words: a data-processing consent (Italy), a work
 * permit, whatever their markets expect. On every CV, or only for postings in the countries
 * picked: no country's rules are built in.
 */
function FooterPref({
  prefs,
  onSave,
}: {
  prefs: CvPrefs
  onSave: (footer: string, countries: string[]) => void
}) {
  const all = useT()
  const t = all.profileView
  const [open, setOpen] = useState(false)
  const [text, setText] = useState(prefs.footer)
  const [scope, setScope] = useState<"all" | "some">("all")
  const [countries, setCountries] = useState(prefs.footerCountries)
  const summary = !prefs.footer
    ? t.footerNone
    : prefs.footerCountries.length
      ? prefs.footerCountries.map((c) => countryName(c, intlTag())).join(", ")
      : t.footerEverywhere
  return (
    <>
      <PrefLabel label={t.footer} hint={t.footerHint} />
      <PrefButton
        empty={!prefs.footer}
        onClick={() => {
          setText(prefs.footer)
          setCountries(prefs.footerCountries)
          setScope(prefs.footerCountries.length ? "some" : "all")
          setOpen(true)
        }}
      >
        {summary}
      </PrefButton>
      <FormDialog
        open={open}
        onOpenChange={setOpen}
        title={t.footer}
        description={t.footerDialogHint}
        footnote={<span />}
        canSave={scope === "all" || countries.length > 0 || !text.trim()}
        onSave={() => onSave(text.trim(), text.trim() && scope === "some" ? countries : [])}
      >
        <Field label={t.footerText}>
          <Textarea
            autoFocus
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={600}
            placeholder={t.footerPlaceholder}
            className="min-h-24"
          />
        </Field>
        <FormGroup title={t.footerWhere}>
          <ToggleGroup
            type="single"
            variant="outline"
            size="sm"
            value={scope}
            onValueChange={(v) => v && setScope(v as "all" | "some")}
            disabled={!text.trim()}
            className="w-fit"
          >
            <ToggleGroupItem value="all" className="px-3 text-xs">
              {t.footerEverywhere}
            </ToggleGroupItem>
            <ToggleGroupItem value="some" className="px-3 text-xs">
              {t.footerSome}
            </ToggleGroupItem>
          </ToggleGroup>
          {scope === "some" && text.trim() && (
            <div className="space-y-2">
              <CountryPicker value={countries} onChange={setCountries} />
              <p className="text-xs text-pretty text-muted-foreground">{t.footerSomeHint}</p>
            </div>
          )}
        </FormGroup>
      </FormDialog>
    </>
  )
}

/** Sections a tailored CV copies from the profile as they are. */
function LockedPref({ prefs, onChange }: { prefs: CvPrefs; onChange: (locked: CvPrefs["locked"]) => void }) {
  const t = useT().profileView
  const n = prefs.locked.length
  return (
    <>
      <PrefLabel label={t.locked} hint={t.lockedHint} />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <PrefButton empty={!n}>{n ? t.lockedSome(n) : t.lockedNone}</PrefButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-48">
          {LOCKED_SECTIONS.map((section) => (
            <DropdownMenuCheckboxItem
              key={section}
              className="text-xs"
              checked={prefs.locked.includes(section)}
              onSelect={(e) => e.preventDefault()}
              onCheckedChange={(on) =>
                onChange(on ? [...prefs.locked, section] : prefs.locked.filter((x) => x !== section))
              }
            >
              {t.sections[section]}
            </DropdownMenuCheckboxItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  )
}

/** The story and house rules every tailored CV follows (career-ops' _profile.md and _custom.md). */
function GuidancePref({ prefs, onSave }: { prefs: CvPrefs; onSave: (guidance: string) => void }) {
  const all = useT()
  const t = all.profileView
  const [open, setOpen] = useState(false)
  const [text, setText] = useState(prefs.guidance)
  return (
    <>
      <PrefLabel label={t.guidance} hint={t.guidanceHint} />
      <PrefButton
        empty={!prefs.guidance}
        onClick={() => {
          setText(prefs.guidance)
          setOpen(true)
        }}
      >
        {prefs.guidance || t.guidanceNone}
      </PrefButton>
      <FormDialog
        open={open}
        onOpenChange={setOpen}
        title={t.guidance}
        description={t.guidanceDialogHint}
        footnote={<span />}
        onSave={() => onSave(text.trim())}
      >
        <Field label={t.guidance}>
          <Textarea
            autoFocus
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={3000}
            placeholder={t.guidancePlaceholder}
            className="min-h-48"
          />
        </Field>
        <p className="-mt-3 text-right text-xs text-muted-foreground tabular-nums">{text.length} / 3000</p>
      </FormDialog>
    </>
  )
}

/** A row's label; a hint, when there is one, behind a small (i), the same on every row: at the
 * column's edge, so the (i)s line up however the labels wrap. */
function PrefLabel({ label, hint }: { label: string; hint?: string }) {
  return (
    <span className="flex min-w-0 items-center gap-1 text-xs leading-tight text-pretty text-muted-foreground">
      <span className="min-w-0 flex-1">{label}</span>
      {hint && (
        <Tooltip>
          <TooltipTrigger asChild>
            <button type="button" aria-label={hint} className="shrink-0 rounded-full text-muted-foreground/60 hover:text-foreground">
              <InfoIcon className="size-3" />
            </button>
          </TooltipTrigger>
          <TooltipContent className="max-w-60">{hint}</TooltipContent>
        </Tooltip>
      )}
    </span>
  )
}

function Pref({
  label,
  hint,
  value,
  onChange,
  options,
}: {
  label: string
  hint?: string
  value: string
  onChange: (v: string) => void
  options: [string, string][]
}) {
  return (
    <>
      <PrefLabel label={label} hint={hint} />
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger size="sm" className="h-7 w-full text-xs" aria-label={label}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent align="end">
          {options.map(([v, l]) => (
            <SelectItem key={v} value={v} className="text-xs">
              {l}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </>
  )
}
