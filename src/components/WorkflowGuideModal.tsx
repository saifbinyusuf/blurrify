import { useEffect, useId, useRef } from 'react';
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  Download,
  ExternalLink,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react';
import type { SeoRoute } from '../seo/routes';
import { LinkedText } from './LinkedText';
import { ResponsiveSpecTable } from './SeoContentSections';

interface WorkflowCapabilityDetail {
  readonly bestFor: string;
  readonly beforeScan: readonly string[];
  readonly liveAdjustments: readonly string[];
  readonly exportOptions: readonly string[];
}

const WORKFLOW_CAPABILITY_DETAILS: Record<string, WorkflowCapabilityDetail> = {
  '/blur-women-in-video': {
    bestFor:
      'Podcasts, street clips, documentaries, family videos, and photo batches where women’s faces and full bodies should be covered automatically.',
    beforeScan: [
      'Strictness: choose Balanced (confirmed matches only) or Strict (also blur unclear or turned-away people).',
      'Accuracy: Standard for fast everyday clips, or High (default on desktop) for crowds, smaller people, and side angles.',
      'Blur Style: pick Soft Blur, Pixelate, or Solid Black before starting.',
      'Video options: keep Original Audio or Mute Audio, toggle Export in 720p for large clips, or enable Auto-download.',
    ],
    liveAdjustments: [
      'Switch any detected person between Auto, Blur, and Unblur without re-scanning.',
      'Change Soft Blur, Pixelate, or Solid Black and adjust Strength and Blur Size instantaneously.',
      'Toggle Balanced vs Strict live to widen or tighten uncertain detections.',
      'Fine-tune Buffer Timing so coverage starts slightly before a person enters and ends slightly after they leave.',
    ],
    exportOptions: [
      'Saves watermark-free MP4 or WebM video with original or muted audio.',
      'Large videos can stream directly to a chosen file on disk to keep memory usage low.',
      'Photos export individually or bundled together in a single .ZIP file.',
    ],
  },
  '/blur-awrah-nsfw-video': {
    bestFor:
      'Modesty-focused edits and sensitive clips where you want targeted coverage over exposed areas plus optional hair, arms, legs, and faces.',
    beforeScan: [
      'Accuracy: Standard for quick scans or High for more thorough detection on complex lighting and movement.',
      'Blur Style: start with Soft Blur, Pixelate, or Solid Black — you can change it later.',
      'Video options: keep or mute audio, enable 720p export for long clips, or turn on Auto-download.',
    ],
    liveAdjustments: [
      'Check or uncheck Hair, Arms, Legs, and Faces directly in Preview to update masks instantly with no re-scan.',
      'Adjust Detection Sensitivity under Fine-tune to catch subtle areas or reduce false positives.',
      'Override any individual detected area directly to Auto, Blur, or Unblur.',
      'Tune Blur Style, Strength, Blur Size, and Buffer Timing while watching the live preview.',
    ],
    exportOptions: [
      'Permanent MP4 or WebM video export with original audio preserved or muted.',
      'Works for both single videos and multi-photo JPG, PNG, or WebP batches (.ZIP).',
      'All frames stay strictly on your device — nothing is uploaded for moderation.',
    ],
  },
  '/blur-faces-in-video': {
    bestFor:
      'Street interviews, dashcam recordings, classroom videos, vlogs, and journalism clips where bystanders’ faces should stay anonymous.',
    beforeScan: [
      'Accuracy: Standard is fast for clear close-ups; High detects smaller, angled, and crowded faces better.',
      'Blur Style: choose Soft Blur, Pixelate, or Solid Black.',
      'Video options: keep Original Audio or Mute Audio, toggle 720p for smaller/faster saves, or enable Auto-download.',
    ],
    liveAdjustments: [
      'Keep main speakers sharp while blurring everyone else by setting individual faces to Unblur.',
      'Switch between Soft Blur, Pixelate, and Solid Black instantaneously without re-scanning.',
      'Adjust Strength, Blur Size, and Buffer Timing for smooth coverage across fast head turns.',
      'Hover over any entry in the list to highlight that face on the preview canvas.',
    ],
    exportOptions: [
      'Saves clean, watermark-free MP4 or WebM files with original or muted audio.',
      'Direct-to-disk saving is available for long or high-resolution videos.',
    ],
  },
  '/blur-men-in-video': {
    bestFor:
      'Sisters-only events, modesty-focused sharing, and family edits where men’s faces and full bodies should be blurred automatically.',
    beforeScan: [
      'Strictness: Balanced blurs confirmed matches only; Strict also blurs uncertain or turned-away figures.',
      'Accuracy: Standard for quick clips or High for crowds and distant movement.',
      'Blur Style, Audio (Keep or Mute), 720p export, and Auto-download controls are available up front.',
    ],
    liveAdjustments: [
      'Set any individual person to Auto, Blur, or Unblur right from the preview list.',
      'Switch Strictness between Balanced and Strict live without waiting for another scan.',
      'Change Soft Blur, Pixelate, or Solid Black, plus Strength, Blur Size, and Buffer Timing.',
    ],
    exportOptions: [
      'Clean MP4 or WebM video export with original or muted audio.',
      'Supports photo batches (JPG, PNG, WebP) saved individually or as one .ZIP archive.',
    ],
  },
  '/blur-faces-in-photos': {
    bestFor:
      'Event albums, group photos, social posts, and sensitive screenshots where you want to blur multiple JPG, PNG, or WebP images at once.',
    beforeScan: [
      'Drag & drop anywhere on the screen or paste screenshots directly with Ctrl/Cmd+V.',
      'Pick any preset — All Faces, Women, Men, or NSFW / Awrah — plus Strictness and Accuracy.',
      'Choose your Blur Style and optionally enable Auto-download to save straight away.',
    ],
    liveAdjustments: [
      'Compare Before & After side by side and hover list items to highlight detected boxes on the photo.',
      'Toggle individual people or regions between Auto, Blur, and Unblur, or click Reset All to restore defaults.',
      'Switch Blur Style, Strength, Blur Size, Strictness, and Hair/Arms/Legs/Face options instantly across the image.',
      'Drag more photos in or paste another screenshot at any time to append to your batch.',
    ],
    exportOptions: [
      'Download the current photo individually or export the entire batch in one .ZIP file.',
      'Works on modern desktop and mobile browsers with zero uploads and zero watermarks.',
    ],
  },
};

interface WorkflowGuideModalProps {
  route: SeoRoute | null;
  onClose: () => void;
  onUseWorkflow: (route: SeoRoute) => void;
  onOpenFullPage: (path: string) => void;
}

export function WorkflowGuideModal({
  route,
  onClose,
  onUseWorkflow,
  onOpenFullPage,
}: WorkflowGuideModalProps) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const pointerDownOutsideRef = useRef(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (route && !dialog.open) {
      dialog.showModal();
    } else if (!route && dialog.open) {
      dialog.close();
    }
  }, [route]);

  // Safari fallback for closedby="any" light-dismiss using pointer coordinates
  useEffect(() => {
    if (!route) return;
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (
      typeof HTMLDialogElement !== 'undefined' &&
      'closedBy' in HTMLDialogElement.prototype
    ) {
      return;
    }

    const isOutside = (e: PointerEvent) => {
      const rect = dialog.getBoundingClientRect();
      return (
        e.clientX < rect.left ||
        e.clientX > rect.right ||
        e.clientY < rect.top ||
        e.clientY > rect.bottom
      );
    };

    const handlePointerDown = (e: PointerEvent) => {
      pointerDownOutsideRef.current = e.target === dialog && isOutside(e);
    };

    const handlePointerUp = (e: PointerEvent) => {
      if (pointerDownOutsideRef.current && e.target === dialog && isOutside(e)) {
        dialog.close();
      }
      pointerDownOutsideRef.current = false;
    };

    dialog.addEventListener('pointerdown', handlePointerDown);
    dialog.addEventListener('pointerup', handlePointerUp);
    return () => {
      dialog.removeEventListener('pointerdown', handlePointerDown);
      dialog.removeEventListener('pointerup', handlePointerUp);
      pointerDownOutsideRef.current = false;
    };
  }, [route]);

  if (!route) {
    return null;
  }

  const isTool = route.kind === 'tool';
  const workflowDetails = isTool
    ? WORKFLOW_CAPABILITY_DETAILS[route.path]
    : undefined;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onClose={onClose}
      {...({ closedby: 'any' } as Record<string, string>)}
      className="w-[min(50rem,calc(100vw-2rem))] rounded-2xl p-0 shadow-2xl"
    >
      <div className="flex max-h-[86vh] flex-col">
        {/* Sticky modal header */}
        <div className="flex items-start justify-between gap-4 border-b border-border-subtle px-5 py-4 sm:px-6">
          <div className="min-w-0 space-y-1.5 text-start">
            <p className="inline-flex items-center gap-1.5 rounded-full border border-border-strong bg-elevated px-2.5 py-0.5 text-[11px] font-medium text-accent">
              {isTool ? (
                <SlidersHorizontal className="size-3 shrink-0" aria-hidden="true" />
              ) : (
                <BookOpen className="size-3 shrink-0" aria-hidden="true" />
              )}
              <span>{isTool ? 'Workflow' : 'Technical Guide'}</span>
            </p>
            <h1
              id={titleId}
              className="text-lg font-bold tracking-tight text-primary sm:text-xl"
            >
              {route.breadcrumbLabel}
            </h1>
            <p className="text-xs leading-relaxed text-secondary sm:text-sm">
              {route.subheading}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg border border-border-strong bg-elevated text-secondary transition-colors hover:border-accent hover:text-primary"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>

        {/* Scrollable content body */}
        <div className="flex-1 space-y-6 overflow-y-auto px-5 py-5 text-start sm:px-6">
          {workflowDetails && (
            <section
              aria-labelledby={`${titleId}-adjust`}
              className="space-y-4 rounded-2xl border border-accent/35 bg-accent-soft/20 p-4 sm:p-5"
            >
              <div className="space-y-1">
                <h2
                  id={`${titleId}-adjust`}
                  className="inline-flex items-center gap-2 text-sm font-bold text-primary sm:text-base"
                >
                  <Sparkles className="size-4 shrink-0 text-accent" aria-hidden="true" />
                  <span>What you can do &amp; adjust</span>
                </h2>
                <p className="text-xs leading-relaxed text-secondary sm:text-sm">
                  {workflowDetails.bestFor}
                </p>
              </div>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div className="space-y-2 rounded-xl border border-border-subtle bg-surface p-3.5">
                  <h3 className="text-xs font-semibold tracking-wide text-primary uppercase">
                    Before scanning
                  </h3>
                  <ul className="space-y-1.5">
                    {workflowDetails.beforeScan.map((item) => (
                      <li
                        key={item}
                        className="flex items-start gap-2 text-xs leading-relaxed text-secondary"
                      >
                        <CheckCircle2
                          className="mt-0.5 size-3.5 shrink-0 text-accent"
                          aria-hidden="true"
                        />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="space-y-2 rounded-xl border border-border-subtle bg-surface p-3.5">
                  <h3 className="text-xs font-semibold tracking-wide text-primary uppercase">
                    Live preview adjustments (no re-scan)
                  </h3>
                  <ul className="space-y-1.5">
                    {workflowDetails.liveAdjustments.map((item) => (
                      <li
                        key={item}
                        className="flex items-start gap-2 text-xs leading-relaxed text-secondary"
                      >
                        <CheckCircle2
                          className="mt-0.5 size-3.5 shrink-0 text-accent"
                          aria-hidden="true"
                        />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>

              <div className="rounded-xl border border-border-subtle bg-surface p-3.5">
                <h3 className="inline-flex items-center gap-1.5 text-xs font-semibold tracking-wide text-primary uppercase">
                  <Download className="size-3.5 shrink-0 text-accent" aria-hidden="true" />
                  <span>Export &amp; formats</span>
                </h3>
                <ul className="mt-2 space-y-1.5">
                  {workflowDetails.exportOptions.map((item) => (
                    <li
                      key={item}
                      className="flex items-start gap-2 text-xs leading-relaxed text-secondary"
                    >
                      <CheckCircle2
                        className="mt-0.5 size-3.5 shrink-0 text-status-ok"
                        aria-hidden="true"
                      />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </section>
          )}

          {route.sections.length > 0 && (
            <div className="space-y-4">
              {route.sections.map((section) => (
                <section
                  key={section.id}
                  className="space-y-2.5 rounded-xl border border-border-subtle bg-surface p-4"
                >
                  <h2 className="text-sm font-bold text-primary sm:text-base">
                    <LinkedText text={section.heading} />
                  </h2>
                  <p className="text-xs leading-relaxed text-secondary sm:text-sm">
                    <LinkedText text={section.summary} />
                  </p>
                  {section.bullets && section.bullets.length > 0 && (
                    <ul className="space-y-1.5 pt-1">
                      {section.bullets.map((bullet) => (
                        <li
                          key={bullet}
                          className="flex items-start gap-2 text-xs leading-relaxed text-secondary sm:text-sm"
                        >
                          <CheckCircle2
                            className="mt-0.5 size-3.5 shrink-0 text-accent"
                            aria-hidden="true"
                          />
                          <span>
                            <LinkedText text={bullet} />
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              ))}
            </div>
          )}

          {route.highlights.length > 0 && (
            <section className="space-y-3">
              <h2 className="text-sm font-bold text-primary sm:text-base">
                Key highlights
              </h2>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                {route.highlights.map((item) => (
                  <div
                    key={item.title}
                    className="rounded-xl border border-border-subtle bg-elevated/60 p-3.5"
                  >
                    <h3 className="text-xs font-semibold text-primary">
                      <LinkedText text={item.title} />
                    </h3>
                    <p className="mt-1.5 text-xs leading-relaxed text-secondary">
                      <LinkedText text={item.detail} />
                    </p>
                  </div>
                ))}
              </div>
            </section>
          )}

          {route.table && (
            <section className="space-y-2.5">
              <h2 className="text-sm font-bold text-primary sm:text-base">
                {route.table.caption}
              </h2>
              <ResponsiveSpecTable table={route.table} idPrefix="modal" />
            </section>
          )}

          {route.faqs.length > 0 && (
            <section className="space-y-2.5">
              <h2 className="text-sm font-bold text-primary sm:text-base">
                Frequently Asked Questions
              </h2>
              <div className="space-y-2">
                {route.faqs.map((faq) => (
                  <details
                    key={faq.question}
                    className="blurrify-details rounded-xl border border-border-subtle bg-surface"
                  >
                    <summary className="px-4 py-3 text-xs font-semibold text-primary hover:text-accent sm:text-sm">
                      <ChevronDown
                        className="details-chevron text-accent"
                        aria-hidden="true"
                      />
                      <span>
                        <LinkedText text={faq.question} />
                      </span>
                    </summary>
                    <div className="border-t border-border-subtle px-4 py-3 text-xs leading-relaxed text-secondary sm:text-sm">
                      <p>
                        <LinkedText text={faq.answer} />
                      </p>
                    </div>
                  </details>
                ))}
              </div>
            </section>
          )}
        </div>

        {/* Sticky modal footer */}
        <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-border-subtle bg-surface px-5 py-3.5 sm:px-6">
          {isTool ? (
            <>
              <button
                type="button"
                onClick={onClose}
                className="inline-flex min-h-10 items-center justify-center rounded-xl border border-border-strong bg-elevated px-4 py-2 text-xs font-semibold text-primary transition-colors hover:border-accent"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => onUseWorkflow(route)}
                className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl bg-accent px-4 py-2 text-xs font-semibold text-accent-contrast transition-colors hover:bg-accent-hover"
              >
                <span>Use this workflow</span>
                <ArrowRight className="size-3.5" aria-hidden="true" />
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => onOpenFullPage(route.path)}
                className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl border border-border-strong bg-elevated px-4 py-2 text-xs font-semibold text-primary transition-colors hover:border-accent"
              >
                <span>Open full page</span>
                <ExternalLink className="size-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={onClose}
                className="inline-flex min-h-10 items-center justify-center rounded-xl bg-accent px-4 py-2 text-xs font-semibold text-accent-contrast transition-colors hover:bg-accent-hover"
              >
                Close
              </button>
            </>
          )}
        </div>
      </div>
    </dialog>
  );
}
