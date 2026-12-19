import { useId, useRef, type ChangeEvent } from 'react';
import { Film, ImageIcon, Info, Plus, Trash2 } from 'lucide-react';
import { formatBytes } from '../config/models';
import { useI18n } from '../i18n';
import {
  needsEvenDimensionAdjustment,
  shouldRecommend720pGuardrail,
} from '../lib/capabilities';
import { ACCEPT_IMAGE_STRING, formatDuration } from '../lib/media';
import type {
  BrowserCapabilities,
  LoadedMediaFile,
  MediaKind,
} from '../types/pipeline';

interface MediaSummaryCardProps {
  mediaKind: MediaKind;
  files: LoadedMediaFile[];
  capabilities: BrowserCapabilities | null;
  downscale720p: boolean;
  onToggleDownscale720p: (checked: boolean) => void;
  onAddImages: (files: File[]) => void;
  onRemoveFile: (id: string) => void;
}

export function MediaSummaryCard({
  mediaKind,
  files,
  capabilities,
  downscale720p,
  onToggleDownscale720p,
  onAddImages,
  onRemoveFile,
}: MediaSummaryCardProps) {
  const { t } = useI18n();
  const addInputId = useId();
  const guardrailId = useId();
  const addInputRef = useRef<HTMLInputElement | null>(null);

  const handleAddInput = (e: ChangeEvent<HTMLInputElement>) => {
    const picked = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    if (picked.length > 0) {
      onAddImages(picked);
    }
  };

  if (mediaKind === 'video' && files[0]) {
    const video = files[0];
    const hasOddDims =
      video.width !== null &&
      video.height !== null &&
      needsEvenDimensionAdjustment(video.width, video.height);
    const show720pGuardrail = shouldRecommend720pGuardrail({
      width: video.width,
      height: video.height,
      durationSec: video.durationSec,
      isMobileOrLowRam: capabilities?.isMobileOrLowRam ?? false,
    });

    return (
      <div className="space-y-3 rounded-2xl border border-border-strong bg-surface p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-primary">
            <Film className="size-4 text-accent" aria-hidden="true" />
            <span>{t('config.videoSummary')}</span>
          </div>
          <span className="rounded-md bg-elevated px-2 py-0.5 text-xs font-medium text-secondary">
            {formatBytes(video.sizeBytes)}
          </span>
        </div>

        <div className="overflow-hidden rounded-xl border border-border-subtle bg-canvas">
          <video
            src={video.objectUrl}
            controls
            muted
            playsInline
            width={video.width ?? undefined}
            height={video.height ?? undefined}
            className="max-h-72 w-full object-contain"
          />
        </div>

        <div className="space-y-1">
          <p className="truncate text-sm font-medium text-primary">
            {video.name}
          </p>
          <p className="text-xs text-muted">
            {video.width && video.height
              ? `${video.width} × ${video.height}`
              : t('config.unknownDimensions')}
            {video.durationSec !== null
              ? ` · ${formatDuration(video.durationSec)}`
              : ''}
          </p>
        </div>

        {hasOddDims && video.width && video.height && (
          <div className="flex items-start gap-2 rounded-lg border border-border-subtle bg-elevated px-3 py-2 text-xs text-secondary">
            <Info
              className="mt-0.5 size-4 shrink-0 text-accent"
              aria-hidden="true"
            />
            <span>
              {t('config.evenDimNotice', {
                width: video.width,
                height: video.height,
              })}
            </span>
          </div>
        )}

        {show720pGuardrail && (
          <label
            htmlFor={guardrailId}
            className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-status-warn/40 bg-status-warn-bg px-3 py-2.5 text-xs"
          >
            <input
              id={guardrailId}
              type="checkbox"
              checked={downscale720p}
              onChange={(e) => onToggleDownscale720p(e.target.checked)}
              className="mt-0.5 size-4 shrink-0 rounded"
            />
            <span>
              <span className="block font-semibold text-status-warn">
                {t('config.mobile720pLabel')}
              </span>
              <span className="mt-0.5 block text-secondary">
                {t('config.mobile720pHint')}
              </span>
            </span>
          </label>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-3 rounded-2xl border border-border-strong bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-semibold text-primary">
          <ImageIcon className="size-4 text-accent" aria-hidden="true" />
          <span>{t('config.imageBatchSummary', { count: files.length })}</span>
        </div>

        <div>
          <input
            ref={addInputRef}
            id={addInputId}
            type="file"
            multiple
            accept={ACCEPT_IMAGE_STRING}
            onChange={handleAddInput}
            className="visually-hidden"
          />
          <button
            type="button"
            onClick={() => addInputRef.current?.click()}
            className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-border-strong bg-elevated px-2.5 py-1 text-xs font-medium text-primary transition-colors hover:border-accent"
          >
            <Plus className="size-3.5" aria-hidden="true" />
            <span>{t('config.addMoreImages')}</span>
          </button>
        </div>
      </div>

      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-1">
        {files.map((item) => (
          <li
            key={item.id}
            className="flex items-center gap-3 rounded-xl border border-border-subtle bg-elevated p-2.5"
          >
            <img
              src={item.objectUrl}
              alt={item.name}
              width={item.width ?? 64}
              height={item.height ?? 64}
              className="size-16 shrink-0 rounded-lg border border-border-subtle bg-canvas object-cover"
            />
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-semibold text-primary">
                {item.name}
              </p>
              <p className="mt-0.5 text-[11px] text-muted">
                {item.width && item.height
                  ? `${item.width} × ${item.height}`
                  : t('config.unknownDimensions')}{' '}
                · {formatBytes(item.sizeBytes)}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onRemoveFile(item.id)}
              aria-label={t('config.removeImageAria', { name: item.name })}
              className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-muted transition-colors hover:bg-status-danger-bg hover:text-status-danger"
            >
              <Trash2 className="size-4" aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
