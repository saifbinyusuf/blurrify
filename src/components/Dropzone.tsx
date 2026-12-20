import {
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from 'react';
import { FileVideo, ImagePlus, Sparkles, UploadCloud } from 'lucide-react';
import { useI18n } from '../i18n';
import { ACCEPT_MEDIA_STRING, loadSampleMediaFile } from '../lib/media';

interface DropzoneProps {
  errorMessage: string | null;
  videoSupported?: boolean;
  isGlobalDragActive?: boolean;
  onFilesSelected: (files: File[]) => void;
}

const SUPPORTED_BADGES = ['MP4', 'WebM', 'MOV', 'JPG', 'PNG', 'WebP'] as const;

export function Dropzone({
  errorMessage,
  videoSupported = true,
  isGlobalDragActive = false,
  onFilesSelected,
}: DropzoneProps) {
  const { t } = useI18n();
  const inputId = useId();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [loadingSample, setLoadingSample] = useState(false);

  const highlightDrop = isDragging || isGlobalDragActive;

  const handleDragEnter = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (!isDragging) setIsDragging(true);
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    setIsDragging(false);
  };

  const handleDrop = () => {
    setIsDragging(false);
  };

  const handleInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    const picked = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    if (picked.length > 0) {
      onFilesSelected(picked);
    }
  };

  const handleTrySample = async () => {
    setLoadingSample(true);
    try {
      const sampleFile = await loadSampleMediaFile(videoSupported);
      onFilesSelected([sampleFile]);
    } finally {
      setLoadingSample(false);
    }
  };

  return (
    <section aria-labelledby="dropzone-heading">
      <div
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={`relative rounded-2xl border-2 border-dashed p-8 text-center transition-colors sm:p-10 ${
          highlightDrop
            ? 'border-accent bg-accent-soft/30'
            : 'border-border-strong bg-surface hover:border-accent/70'
        }`}
      >
        <input
          ref={fileInputRef}
          id={inputId}
          type="file"
          multiple
          accept={ACCEPT_MEDIA_STRING}
          onChange={handleInputChange}
          className="visually-hidden"
        />

        <div className="mx-auto flex max-w-xl flex-col items-center">
          <div className="mb-4 flex size-14 items-center justify-center rounded-2xl border border-border-strong bg-elevated text-accent shadow-sm">
            <UploadCloud className="size-7" aria-hidden="true" />
          </div>

          <h2
            id="dropzone-heading"
            className="text-xl font-semibold text-primary sm:text-2xl"
          >
            {highlightDrop ? t('dropzone.dropActive') : t('dropzone.heading')}
          </h2>

          <p className="mt-2 text-sm text-secondary sm:text-base">
            {t('dropzone.subheading')}
          </p>

          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-accent px-5 py-2.5 text-sm font-semibold text-accent-contrast shadow-sm transition-colors hover:bg-accent-hover"
            >
              <FileVideo className="size-4 shrink-0" aria-hidden="true" />
              <span>{t('dropzone.browseButton')}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                void handleTrySample();
              }}
              disabled={loadingSample}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-border-strong bg-elevated px-4 py-2.5 text-sm font-medium text-primary transition-colors hover:border-accent disabled:opacity-60"
            >
              <Sparkles
                className="size-4 shrink-0 text-accent"
                aria-hidden="true"
              />
              <span>
                {loadingSample
                  ? t('dropzone.sampleLoading')
                  : videoSupported
                    ? t('dropzone.sampleVideoButton')
                    : t('dropzone.sampleButton')}
              </span>
            </button>
          </div>

          <p className="mt-3 text-xs text-muted">{t('dropzone.pasteHint')}</p>

          <div
            className="mt-5 flex flex-wrap items-center justify-center gap-2"
            aria-label={t('dropzone.formatsLabel')}
          >
            <ImagePlus
              className="size-4 text-muted"
              aria-hidden="true"
            />
            {SUPPORTED_BADGES.map((ext) => (
              <span
                key={ext}
                className="rounded-md border border-border-subtle bg-elevated px-2 py-0.5 text-xs font-medium text-secondary"
              >
                {ext}
              </span>
            ))}
          </div>
        </div>
      </div>

      {errorMessage && (
        <div
          role="alert"
          className="mt-3 rounded-xl border border-status-danger/40 bg-status-danger-bg px-4 py-3 text-sm font-medium text-status-danger"
        >
          {errorMessage}
        </div>
      )}
    </section>
  );
}
