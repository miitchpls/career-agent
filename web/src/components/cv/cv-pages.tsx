import { DownloadIcon, LoaderCircleIcon, RefreshCwIcon } from "lucide-react"

import { TemplatePicker } from "@/components/cv/template-picker"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { Skeleton } from "@/components/ui/skeleton"
import type { CvPdfRequest, CvPrefs } from "@/lib/api"
import { useT } from "@/lib/i18n"
import { useCvPages, useDownloadCv } from "@/lib/tailored-cv"
import { cn } from "@/lib/utils"

// Page proportions, for the skeletons before the images arrive.
const RATIO = { a4: "210 / 297", letter: "8.5 / 11" }
// The shadow the CV tab's preview has.
const PAGE_SHADOW = "shadow-[0_1px_2px_rgba(0,0,0,.06),0_8px_24px_-8px_rgba(0,0,0,.18)]"

/**
 * Every page of the PDF the download makes, one under the other: the server prints it and
 * returns the pages as images, so the page breaks are the real ones. Asked only while open.
 */
export function CvPagesDialog({
  open,
  onOpenChange,
  trigger,
  cvId,
  body,
  photoStyle,
  count,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The element that opens it: focus goes back to it on close. */
  trigger: React.ReactNode
  cvId: number
  /** What the Download button sends: the same PDF. */
  body: CvPdfRequest
  photoStyle: CvPrefs["photoStyle"]
  /** The page count, when known already: as many skeletons while loading. */
  count: number | undefined
}) {
  const all = useT()
  const t = all.cv
  const pages = useCvPages(cvId, body, photoStyle, open)
  const download = useDownloadCv()
  const data = pages.data
  const n = data?.count ?? count

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent
        className={cn(
          "flex h-dvh max-w-none flex-col gap-0 overflow-hidden rounded-none p-0",
          "sm:h-[92dvh] sm:max-w-5xl sm:rounded-xl",
        )}
      >
        <DialogHeader className="flex-row flex-wrap items-center gap-x-3 gap-y-2 border-b py-3 pr-12 pl-4 sm:pl-5">
          <div className="mr-auto min-w-0 space-y-1">
            <DialogTitle>{t.full.title}</DialogTitle>
            <DialogDescription className="flex items-center gap-1.5 text-xs">
              {n !== undefined && !pages.isPlaceholderData && <span className="tabular-nums">{t.pages(n)} ·</span>}
              <span>{t.full.hint}</span>
            </DialogDescription>
          </div>
          {pages.isFetching && <LoaderCircleIcon className="size-4 animate-spin text-muted-foreground" aria-hidden />}
          <TemplatePicker url={body.url} value={body.template} />
          <Button size="sm" disabled={download.isPending} onClick={() => download.mutate(body)}>
            {download.isPending ? <LoaderCircleIcon className="animate-spin" /> : <DownloadIcon />}
            {t.download}
          </Button>
        </DialogHeader>

        <div className="min-h-0 flex-1 overflow-y-auto bg-muted" data-slot="cv-pages-scroll">
          <div className="mx-auto flex max-w-[820px] flex-col gap-6 px-4 py-5 sm:px-8 sm:py-8">
            {pages.isError ? (
              <div className="mx-auto mt-10 flex max-w-sm flex-col items-center gap-3 text-center">
                <p className="text-sm font-medium">{t.pdfFailed}</p>
                <p className="text-xs text-pretty text-muted-foreground">{pages.error.message}</p>
                <Button size="sm" variant="outline" onClick={() => void pages.refetch()}>
                  <RefreshCwIcon />
                  {all.common.retry}
                </Button>
              </div>
            ) : data ? (
              <>
                {data.pages.map((src, i) => (
                  <figure key={i} className={cn("space-y-2 transition-opacity", pages.isPlaceholderData && "opacity-50")}>
                    <img
                      src={src}
                      width={data.width}
                      height={data.height}
                      alt={t.full.alt(i + 1, data.count)}
                      className={cn("h-auto w-full rounded-sm bg-white", PAGE_SHADOW)}
                    />
                    <figcaption className="text-center text-xs text-muted-foreground tabular-nums">
                      {i + 1} / {data.count}
                    </figcaption>
                  </figure>
                ))}
                {data.count > data.pages.length && (
                  <p className="text-center text-xs text-muted-foreground">{t.full.cut(data.pages.length, data.count)}</p>
                )}
              </>
            ) : (
              Array.from({ length: Math.min(n ?? 1, 4) }, (_, i) => (
                <div key={i} className="space-y-2">
                  <div
                    className={cn("space-y-3 rounded-sm bg-white p-[8%]", PAGE_SHADOW)}
                    style={{ aspectRatio: RATIO[body.format] }}
                  >
                    <Skeleton className="h-5 w-1/2 bg-neutral-200" />
                    <Skeleton className="h-3 w-1/3 bg-neutral-200" />
                    <Skeleton className="mt-8 h-2.5 w-full bg-neutral-100" />
                    <Skeleton className="h-2.5 w-5/6 bg-neutral-100" />
                    <Skeleton className="h-2.5 w-4/6 bg-neutral-100" />
                    <Skeleton className="mt-8 h-2.5 w-full bg-neutral-100" />
                    <Skeleton className="h-2.5 w-3/4 bg-neutral-100" />
                  </div>
                  <div className="h-4" />
                </div>
              ))
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
