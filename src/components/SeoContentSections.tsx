import { useState, type CSSProperties } from 'react';
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  SlidersHorizontal,
} from 'lucide-react';
import { BRAND } from '../config/brand';
import {
  findSeoRoute,
  type SeoRoute,
  type SpecTable,
} from '../seo/routes';
import { LinkedText } from './LinkedText';
import { RouteLink } from './RouteLink';
import { WorkflowGuideModal } from './WorkflowGuideModal';

interface SeoContentSectionsProps {
  route: SeoRoute;
  onNavigate: (path: string) => void;
  onSelectWorkflow?: (targetRoute: SeoRoute) => void;
}

export function ResponsiveSpecTable({
  table,
  idPrefix,
}: {
  table: SpecTable;
  idPrefix?: string;
}) {
  const captionId = `${idPrefix ? `${idPrefix}-` : ''}${table.id}-caption`;
  const colVars: Record<string, string> = {};
  table.headers.forEach((header, index) => {
    if (index > 0) {
      colVars[`--col-${index + 1}`] = `"${header.replace(/"/g, '\\"')}"`;
    }
  });

  return (
    <div
      tabIndex={0}
      role="region"
      aria-labelledby={captionId}
      className="blurrify-table-wrap"
    >
      <table className="blurrify-table" style={colVars as CSSProperties}>
        <caption id={captionId}>{table.caption}</caption>
        <thead>
          <tr>
            {table.headers.map((header) => (
              <th key={header} scope="col">
                <LinkedText text={header} />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((row) => (
            <tr key={row.label}>
              <th scope="row">{row.label}</th>
              {row.values.map((cell, idx) => (
                <td key={`${row.label}-${idx}`}>
                  <LinkedText text={cell} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function BreadcrumbNav({
  route,
  onNavigate,
}: {
  route: SeoRoute;
  onNavigate: (path: string) => void;
}) {
  if (route.path === '/') return null;

  return (
    <nav
      aria-label="Breadcrumb"
      className="mx-auto flex max-w-3xl items-center justify-center text-xs text-muted"
    >
      <ol className="flex flex-wrap items-center gap-1.5">
        <li>
          <RouteLink
            to="/"
            onNavigate={onNavigate}
            className="font-medium text-secondary hover:text-accent"
          >
            blurrify
          </RouteLink>
        </li>
        <li aria-hidden="true">
          <ChevronRight className="size-3.5 text-muted" />
        </li>
        <li aria-current="page" className="font-medium text-primary">
          {route.breadcrumbLabel}
        </li>
      </ol>
    </nav>
  );
}

export function SeoContentSections({
  route,
  onNavigate,
  onSelectWorkflow,
}: SeoContentSectionsProps) {
  const [activeModalRoute, setActiveModalRoute] = useState<SeoRoute | null>(
    null,
  );

  const relatedRoutes = route.relatedPaths
    .map((path) => findSeoRoute(path))
    .filter(
      (item, idx, arr) =>
        arr.findIndex((x) => x.path === item.path) === idx,
    );

  return (
    <div className="blurrify-below-fold space-y-12 border-t border-border-subtle pt-10">
      {/* 3-card Highlights / How It Works */}
      <section aria-labelledby="highlights-heading" className="space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2
            id="highlights-heading"
            className="text-xl font-bold tracking-tight text-primary sm:text-2xl"
          >
            {route.kind === 'home'
              ? 'How it works'
              : 'Key features'}
          </h2>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {route.highlights.map((item) => (
            <article
              key={item.title}
              className="rounded-xl border border-border-subtle bg-surface p-5"
            >
              <h3 className="text-sm font-semibold text-primary">
                <LinkedText text={item.title} />
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-secondary">
                <LinkedText text={item.detail} />
              </p>
            </article>
          ))}
        </div>
      </section>

      {/* Quick launch CTA on Guide routes */}
      {route.kind === 'guide' && (
        <section
          aria-labelledby="launch-studio-heading"
          className="flex flex-col items-start justify-between gap-4 rounded-2xl border border-accent/40 bg-accent-soft/25 p-6 sm:flex-row sm:items-center"
        >
          <div className="space-y-1">
            <h2
              id="launch-studio-heading"
              className="text-lg font-bold tracking-tight text-primary"
            >
              Ready to blur a video or photo batch locally?
            </h2>
            <p className="text-sm text-secondary">
              Private, on-device processing right in your browser — no signup, no
              uploads.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <RouteLink
              to="/"
              onNavigate={onNavigate}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-accent px-4 py-2 text-sm font-semibold text-accent-contrast transition-colors hover:bg-accent-hover"
            >
              <span>Open Blur Studio</span>
              <ArrowRight className="size-4" aria-hidden="true" />
            </RouteLink>
            <RouteLink
              to="/blur-faces-in-video"
              onNavigate={onNavigate}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-border-strong bg-surface px-4 py-2 text-sm font-medium text-primary transition-colors hover:border-accent"
            >
              <span>Blur Faces</span>
            </RouteLink>
          </div>
        </section>
      )}

      {/* RAG-chunkable Answer-First Sections */}
      {route.sections.length > 0 && (
        <div className="space-y-8">
          {route.sections.map((section) => (
            <section
              key={section.id}
              aria-labelledby={section.id}
              className="space-y-3 rounded-2xl border border-border-subtle bg-surface p-6"
            >
              <h2
                id={section.id}
                className="text-lg font-bold tracking-tight text-primary sm:text-xl"
              >
                <LinkedText text={section.heading} />
              </h2>
              <p className="text-sm leading-relaxed text-secondary sm:text-[15px]">
                <LinkedText text={section.summary} />
              </p>
              {section.bullets && section.bullets.length > 0 && (
                <ul className="mt-3 space-y-2 pt-1">
                  {section.bullets.map((bullet) => (
                    <li
                      key={bullet}
                      className="flex items-start gap-2.5 text-sm leading-relaxed text-secondary"
                    >
                      <CheckCircle2
                        className="mt-0.5 size-4 shrink-0 text-accent"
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

      {/* Primary structured spec / comparison table */}
      {route.table && (
        <section
          aria-labelledby={`${route.table.id}-heading`}
          className="space-y-3"
        >
          <h2
            id={`${route.table.id}-heading`}
            className="text-xl font-bold tracking-tight text-primary sm:text-2xl"
          >
            {route.table.caption}
          </h2>
          <ResponsiveSpecTable table={route.table} />
        </section>
      )}

      {/* Accessible native <details> FAQ Accordion (no headings inside <summary>) */}
      {route.faqs.length > 0 && (
        <section aria-labelledby="faq-heading" className="space-y-4">
          <h2
            id="faq-heading"
            className="text-xl font-bold tracking-tight text-primary sm:text-2xl"
          >
            Frequently Asked Questions
          </h2>
          <div className="space-y-2.5">
            {route.faqs.map((faq) => (
              <details
                key={faq.question}
                className="blurrify-details rounded-xl border border-border-subtle bg-surface"
              >
                <summary className="px-4 py-3.5 text-sm font-semibold text-primary hover:text-accent">
                  <ChevronDown
                    className="details-chevron text-accent"
                    aria-hidden="true"
                  />
                  <span>
                    <LinkedText text={faq.question} />
                  </span>
                </summary>
                <div className="border-t border-border-subtle px-4 py-3.5 text-sm leading-relaxed text-secondary">
                  <p>
                    <LinkedText text={faq.answer} />
                  </p>
                </div>
              </details>
            ))}
          </div>
        </section>
      )}

      {/* Related pages & machine-readable AI resources */}
      {relatedRoutes.length > 0 && (
        <nav
          aria-label="Related workflows and guides"
          className="space-y-3 rounded-2xl border border-border-subtle bg-elevated/60 p-5"
        >
          <h2 className="text-sm font-semibold tracking-wide text-secondary uppercase">
            Explore more workflows &amp; technical guides
          </h2>
          <ul className="flex flex-wrap gap-2">
            {relatedRoutes.map((rel) => (
              <li key={rel.path}>
                {rel.path === '/' ? (
                  <RouteLink
                    to="/"
                    onNavigate={onNavigate}
                    className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-border-strong bg-surface px-3 py-1.5 text-xs font-medium text-primary transition-colors hover:border-accent hover:text-accent"
                  >
                    <span>Open Blur Studio</span>
                    <ArrowRight className="size-3.5" aria-hidden="true" />
                  </RouteLink>
                ) : (
                  <button
                    type="button"
                    onClick={() => setActiveModalRoute(rel)}
                    className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-border-strong bg-surface px-3 py-1.5 text-xs font-medium text-primary transition-colors hover:border-accent hover:text-accent"
                  >
                    {rel.kind === 'tool' ? (
                      <SlidersHorizontal
                        className="size-3.5 shrink-0 text-accent"
                        aria-hidden="true"
                      />
                    ) : (
                      <BookOpen
                        className="size-3.5 shrink-0 text-accent"
                        aria-hidden="true"
                      />
                    )}
                    <span>{rel.breadcrumbLabel}</span>
                  </button>
                )}
              </li>
            ))}
            <li>
              <a
                href={BRAND.repoUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-border-strong bg-surface px-3 py-1.5 text-xs font-medium text-secondary transition-colors hover:border-accent hover:text-accent"
              >
                <span>GitHub Source (MIT)</span>
                <ExternalLink className="size-3" aria-hidden="true" />
              </a>
            </li>
          </ul>
        </nav>
      )}

      <WorkflowGuideModal
        route={activeModalRoute}
        onClose={() => setActiveModalRoute(null)}
        onUseWorkflow={(target) => {
          setActiveModalRoute(null);
          if (onSelectWorkflow) {
            onSelectWorkflow(target);
          } else {
            onNavigate(target.path);
          }
        }}
        onOpenFullPage={(path) => {
          setActiveModalRoute(null);
          onNavigate(path);
        }}
      />
    </div>
  );
}
