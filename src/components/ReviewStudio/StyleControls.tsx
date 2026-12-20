import { useId } from 'react';
import { ChevronDown, RotateCcw } from 'lucide-react';
import { useI18n } from '../../i18n';
import { NUDENET_CONFIGURABLE_CLASSES } from '../../ml/detectors/nudenet';
import {
  SEGFORMER_AWRAH_CLASSES,
  type SegFormerAwrahLabel,
} from '../../ml/detectors/segformerClothes';
import { formatRegionLabel, sliderStyle } from '../../render/reviewHelpers';
import type {
  BlurRenderConfig,
  BlurStyle,
  PresetMode,
  StrictnessLevel,
} from '../../types/pipeline';

interface StyleControlsProps {
  preset: PresetMode;
  renderConfig: BlurRenderConfig;
  onChange: (next: BlurRenderConfig) => void;
  showTemporalPadding?: boolean;
  onResetDefaults?: () => void;
}

export function StyleControls({
  preset,
  renderConfig,
  onChange,
  showTemporalPadding = true,
  onResetDefaults,
}: StyleControlsProps) {
  const { t } = useI18n();
  const baseId = useId();

  const update = <K extends keyof BlurRenderConfig>(
    key: K,
    value: BlurRenderConfig[K],
  ) => {
    onChange({ ...renderConfig, [key]: value });
  };

  const handleToggleExtraClass = (label: string, checked: boolean) => {
    const current = new Set(renderConfig.nsfwExtraClasses ?? []);
    if (checked) current.add(label);
    else current.delete(label);
    update('nsfwExtraClasses', Array.from(current));
  };

  const temporalHintId = `${baseId}-temporal-hint`;

  return (
    <div className="space-y-4 rounded-2xl border border-border-strong bg-surface p-4 text-start">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-primary">
          {t('imageStudio.styleSectionTitle')}
        </h2>
        {onResetDefaults && (
          <button
            type="button"
            onClick={onResetDefaults}
            className="inline-flex min-h-7 items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-secondary transition-colors hover:bg-elevated hover:text-accent"
          >
            <RotateCcw className="size-3" aria-hidden="true" />
            <span>{t('config.resetDefaults')}</span>
          </button>
        )}
      </div>

      {/* Blur Style */}
      <fieldset className="space-y-1.5">
        <legend className="text-xs font-semibold text-secondary">
          {t('reviewStudio.styleLabel')}
        </legend>
        <div className="grid grid-cols-3 gap-1.5">
          {(
            [
              { value: 'gaussian', label: t('config.styleGaussian') },
              { value: 'pixelate', label: t('config.stylePixelate') },
              { value: 'solid_black', label: t('config.styleBlack') },
            ] satisfies ReadonlyArray<{ value: BlurStyle; label: string }>
          ).map((opt) => {
            const active = renderConfig.style === opt.value;
            const id = `${baseId}-style-${opt.value}`;
            return (
              <label
                key={opt.value}
                htmlFor={id}
                className={`radio-pill flex min-h-9 cursor-pointer items-center justify-center rounded-lg border px-2 text-center text-[11px] transition-colors ${
                  active
                    ? 'border-accent bg-accent-soft/40 font-semibold text-primary'
                    : 'border-border-strong bg-elevated text-secondary hover:border-accent/60'
                }`}
              >
                <input
                  id={id}
                  type="radio"
                  name={`${baseId}-style`}
                  value={opt.value}
                  checked={active}
                  onChange={() => update('style', opt.value)}
                  className="sr-radio"
                />
                <span>{opt.label}</span>
              </label>
            );
          })}
        </div>
      </fieldset>

      {/* Intensity */}
      <div className="space-y-1">
        <div className="flex items-center justify-between text-xs">
          <label
            htmlFor={`${baseId}-intensity`}
            className="font-semibold text-secondary"
          >
            {t('imageStudio.intensityLabel')}
          </label>
          <span className="font-medium text-primary tabular-nums">
            {renderConfig.intensity}%
          </span>
        </div>
        <input
          id={`${baseId}-intensity`}
          type="range"
          min={1}
          max={100}
          value={renderConfig.intensity}
          aria-valuetext={`${renderConfig.intensity}%`}
          style={sliderStyle(renderConfig.intensity, 1, 100)}
          onChange={(e) => update('intensity', Number(e.target.value))}
          className="blurrify-slider"
        />
      </div>

      {/* Mask Padding */}
      <div className="space-y-1">
        <div className="flex items-center justify-between text-xs">
          <label
            htmlFor={`${baseId}-padding`}
            className="font-semibold text-secondary"
          >
            {t('imageStudio.paddingLabel')}
          </label>
          <span className="font-medium text-primary tabular-nums">
            {t('imageStudio.paddingValue', { px: renderConfig.maskPaddingPx })}
          </span>
        </div>
        <input
          id={`${baseId}-padding`}
          type="range"
          min={0}
          max={40}
          value={renderConfig.maskPaddingPx}
          aria-valuetext={`${renderConfig.maskPaddingPx} px`}
          style={sliderStyle(renderConfig.maskPaddingPx, 0, 40)}
          onChange={(e) => update('maskPaddingPx', Number(e.target.value))}
          className="blurrify-slider"
        />
      </div>

      {/* Strictness toggle for Women / Men */}
      {(preset === 'women' || preset === 'men') && (
        <fieldset className="space-y-1.5">
          <legend className="text-xs font-semibold text-secondary">
            {t('imageStudio.strictnessLabel')}
          </legend>
          <div className="grid grid-cols-2 gap-1.5">
            {(
              [
                { value: 'balanced', label: t('config.strictnessBalanced') },
                { value: 'strict', label: t('config.strictnessStrict') },
              ] satisfies ReadonlyArray<{
                value: StrictnessLevel;
                label: string;
              }>
            ).map((opt) => {
              const active = renderConfig.strictness === opt.value;
              const id = `${baseId}-strict-${opt.value}`;
              return (
                <label
                  key={opt.value}
                  htmlFor={id}
                  className={`radio-pill flex min-h-9 cursor-pointer items-center justify-center rounded-lg border px-2 text-center text-[11px] transition-colors ${
                    active
                      ? 'border-accent bg-accent-soft/40 font-semibold text-primary'
                      : 'border-border-strong bg-elevated text-secondary hover:border-accent/60'
                  }`}
                >
                  <input
                    id={id}
                    type="radio"
                    name={`${baseId}-strict`}
                    value={opt.value}
                    checked={active}
                    onChange={() => update('strictness', opt.value)}
                    className="sr-radio"
                  />
                  <span>{opt.label}</span>
                </label>
              );
            })}
          </div>
        </fieldset>
      )}

      {/* Female face & pixel-accurate Modest Awrah masks for NSFW mode */}
      {preset === 'nsfw_awrah' && (
        <div className="space-y-2">
          <label
            htmlFor={`${baseId}-nsfw-face`}
            className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-border-subtle bg-elevated px-3 py-2 text-xs text-primary"
          >
            <input
              id={`${baseId}-nsfw-face`}
              type="checkbox"
              checked={renderConfig.blurFemaleFaceInNsfwMode}
              onChange={(e) =>
                update('blurFemaleFaceInNsfwMode', e.target.checked)
              }
              className="size-4 rounded"
            />
            <span>{t('imageStudio.blurFemaleFaceLabel')}</span>
          </label>

          <fieldset className="space-y-1.5 rounded-lg border border-border-subtle bg-elevated/60 p-2.5">
            <legend className="px-1 text-[11px] font-semibold text-secondary">
              {t('imageStudio.pixelAwrahTitle')}
            </legend>
            <div className="grid grid-cols-2 gap-1.5">
              {SEGFORMER_AWRAH_CLASSES.map((cls: SegFormerAwrahLabel) => {
                const checked = (renderConfig.nsfwExtraClasses ?? []).includes(cls);
                const labelKey =
                  cls === 'AWRAH_HAIR'
                    ? 'imageStudio.pixelAwrahHair'
                    : cls === 'AWRAH_ARMS'
                      ? 'imageStudio.pixelAwrahArms'
                      : cls === 'AWRAH_LEGS'
                        ? 'imageStudio.pixelAwrahLegs'
                        : 'imageStudio.pixelAwrahFace';
                return (
                  <label
                    key={cls}
                    className="flex cursor-pointer items-center gap-2 rounded-md border border-border-subtle bg-surface px-2 py-1.5 text-[11px] font-medium text-primary"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) =>
                        handleToggleExtraClass(cls, e.target.checked)
                      }
                      className="size-3.5 rounded"
                    />
                    <span>{t(labelKey)}</span>
                  </label>
                );
              })}
            </div>
          </fieldset>
        </div>
      )}

      {/* Native Advanced Disclosure */}
      <details className="blurrify-details rounded-xl border border-border-subtle bg-elevated/60 px-3 py-2.5">
        <summary className="text-xs font-semibold text-secondary hover:text-primary">
          <ChevronDown className="details-chevron" aria-hidden="true" />
          <span>{t('imageStudio.advancedTitle')}</span>
        </summary>

        <div className="mt-3 space-y-3 pt-1">
          {showTemporalPadding && (
            <div className="space-y-1">
              <div className="flex items-center justify-between text-xs">
                <label
                  htmlFor={`${baseId}-temporal`}
                  className="font-medium text-secondary"
                >
                  {t('reviewStudio.temporalPaddingLabel')}
                </label>
                <span className="font-medium text-primary tabular-nums">
                  {t('reviewStudio.temporalPaddingValue', {
                    sec: renderConfig.temporalPaddingSec.toFixed(2),
                  })}
                </span>
              </div>
              <p id={temporalHintId} className="text-[11px] text-muted">
                {t('reviewStudio.temporalPaddingHint')}
              </p>
              <input
                id={`${baseId}-temporal`}
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={renderConfig.temporalPaddingSec}
                aria-describedby={temporalHintId}
                aria-valuetext={`plus or minus ${renderConfig.temporalPaddingSec.toFixed(2)} seconds`}
                style={sliderStyle(renderConfig.temporalPaddingSec, 0, 1)}
                onChange={(e) =>
                  update('temporalPaddingSec', Number(e.target.value))
                }
                className="blurrify-slider"
              />
            </div>
          )}

          <div className="space-y-1">
            <div className="flex items-center justify-between text-xs">
              <label
                htmlFor={`${baseId}-conf`}
                className="font-medium text-secondary"
              >
                {t('imageStudio.confidenceLabel')}
              </label>
              <span className="font-medium text-primary tabular-nums">
                {Math.round(renderConfig.confidenceThreshold * 100)}%
              </span>
            </div>
            <input
              id={`${baseId}-conf`}
              type="range"
              min={0.15}
              max={0.9}
              step={0.05}
              value={renderConfig.confidenceThreshold}
              aria-valuetext={`${Math.round(renderConfig.confidenceThreshold * 100)}%`}
              style={sliderStyle(renderConfig.confidenceThreshold, 0.15, 0.9)}
              onChange={(e) =>
                update('confidenceThreshold', Number(e.target.value))
              }
              className="blurrify-slider"
            />
          </div>

          {preset === 'nsfw_awrah' && (
            <div className="space-y-1.5">
              <p className="text-[11px] font-semibold text-secondary">
                {t('imageStudio.extraAwrahLabel')}
              </p>
              <div className="grid grid-cols-1 gap-1">
                {NUDENET_CONFIGURABLE_CLASSES.map((cls) => {
                  const checked = (renderConfig.nsfwExtraClasses ?? []).includes(
                    cls,
                  );
                  return (
                    <label
                      key={cls}
                      className="flex cursor-pointer items-center gap-2 text-[11px] text-secondary"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) =>
                          handleToggleExtraClass(cls, e.target.checked)
                        }
                        className="size-3.5 rounded"
                      />
                      <span>{formatRegionLabel(cls)}</span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </details>
    </div>
  );
}
