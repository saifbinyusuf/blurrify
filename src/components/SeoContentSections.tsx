import type { CSSProperties } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  ShieldCheck,
} from 'lucide-react';
import { BRAND } from '../config/brand';
import {
  BROWSER_SUPPORT_TABLE,
  findSeoRoute,
  getToolRoutes,
  type SeoRoute,
  type SpecTable,
} from '../seo/routes';
import { RouteLink } from './RouteLink';

interface SeoContentSectionsProps {
  route: SeoRoute;
  onNavigate: (path: string) => void;
}

function ResponsiveSpecTable({ table }: { table: SpecTable }) {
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
      aria-labelledby={`${table.id}-caption`}
      className="blurrify-table-wrap"
    >
      <table className="blurrify-table" style={colVars as CSSProperties}>
        <caption id={`${table.id}-caption`}>{table.caption}</caption>
        <thead>
          <tr>
            {table.headers.map((header) => (
              <th key={header} scope="col">
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((row) => (
            <tr key={row.label}>
              <th scope="row">{row.label}</th>
              {row.values.map((cell, idx) => (
                <td key={`${row.label}-${idx}`}>{cell}</td>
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
}: SeoContentSectionsProps) {
  const toolRoutes = getToolRoutes();
  const relatedRoutes = route.relatedPaths
    .map((path) => findSeoRoute(path))
    .filter((item, idx, arr) => arr.findIndex((x) => x.path === item.path) === idx);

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
              ? 'How local AI video & photo blurring works in 3 steps'
              : 'Key local capabilities'}
          </h2>
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-status-ok">
            <ShieldCheck className="size-4 shrink-0" aria-hidden="true" />
            <span>0 bytes uploaded · Runs in Web Workers</span>
          </span>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {route.highlights.map((item) => (
            <article
              key={item.title}
              className="rounded-xl border border-border-subtle bg-surface p-5"
            >
              <h3 className="text-sm font-semibold text-primary">
                {item.title}
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-secondary">
                {item.detail}
              </p>
            </article>
          ))}
        </div>
      </section>

      {/* Dedicated preset tool cards on Home to pass internal link equity */}
      {route.kind === 'home' && (
        <section aria-labelledby="dedicated-tools-heading" className="space-y-4">
          <div className="space-y-1">
            <h2
              id="dedicated-tools-heading"
              className="text-xl font-bold tracking-tight text-primary sm:text-2xl"
            >
              Dedicated offline blur workflows
            </h2>
            <p className="text-sm text-secondary">
              Jump directly to a pre-configured studio view for faces, full-body
              modesty masking, pixel-level awrah layers, or batch photo
              anonymization.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {toolRoutes.map((tool) => (
              <RouteLink
                key={tool.path}
                to={tool.path}
                onNavigate={onNavigate}
                className="group flex flex-col justify-between rounded-xl border border-border-strong bg-surface p-4 transition-colors hover:border-accent"
              >
                <div>
                  <h3 className="text-sm font-semibold text-primary group-hover:text-accent">
                    {tool.breadcrumbLabel}
                  </h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-secondary">
                    {tool.description}
                  </p>
                </div>
                <span className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-accent">
                  <span>Open preset</span>
                  <ArrowRight
                    className="size-3.5 transition-transform group-hover:translate-x-0.5"
                    aria-hidden="true"
                  />
                </span>
              </RouteLink>
            ))}
          </div>
        </section>
      )}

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
              Open the studio with zero signup, zero uploads, and instant
              WebGPU/WASM processing right in this browser tab.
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
                {section.heading}
              </h2>
              <p className="text-sm leading-relaxed text-secondary sm:text-[15px]">
                {section.summary}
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
                      <span>{bullet}</span>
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

      {/* Home also exposes the Browser & Format Compatibility Matrix */}
      {route.kind === 'home' && (
        <section
          aria-labelledby="home-browser-matrix-heading"
          className="space-y-3"
        >
          <h2
            id="home-browser-matrix-heading"
            className="text-xl font-bold tracking-tight text-primary sm:text-2xl"
          >
            Supported browsers, formats &amp; local acceleration
          </h2>
          <p className="text-sm leading-relaxed text-secondary">
            blurrify runs locally on modern desktop and mobile browsers using
            WebGPU (FP16/Q4F16 where supported), Multi-Threaded WASM SIMD, and
            native WebCodecs for H.264 MP4 / VP9 WebM video export. Image batch
            blurring (.JPG, .PNG, .WebP to .ZIP) works across all modern
            browsers.
          </p>
          <ResponsiveSpecTable table={BROWSER_SUPPORT_TABLE} />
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
                  <span>{faq.question}</span>
                </summary>
                <div className="border-t border-border-subtle px-4 py-3.5 text-sm leading-relaxed text-secondary">
                  <p>{faq.answer}</p>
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
                <RouteLink
                  to={rel.path}
                  onNavigate={onNavigate}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-border-strong bg-surface px-3 py-1.5 text-xs font-medium text-primary transition-colors hover:border-accent hover:text-accent"
                >
                  <span>{rel.breadcrumbLabel}</span>
                  <ArrowRight className="size-3.5" aria-hidden="true" />
                </RouteLink>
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
    </div>
  );
}
