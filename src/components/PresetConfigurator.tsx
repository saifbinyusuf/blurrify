import { useId } from 'react';
import { EyeOff, Shield, UserCheck, Users } from 'lucide-react';
import { estimateDownloadBytes, formatBytes } from '../config/models';
import { useI18n } from '../i18n';
import type {
  BlurStyle,
  MediaKind,
  PresetMode,
  QualityTier,
  SessionConfig,
  StrictnessLevel,
} from '../types/pipeline';

interface PresetConfiguratorProps {
  config: SessionConfig;
  onChange: (next: SessionConfig) => void;
  mode: 'landing' | 'configure';
  mediaKind?: MediaKind;
}

const PRESET_OPTIONS: ReadonlyArray<{
  id: PresetMode;
  icon: typeof Shield;
}> = [
  { id: 'women', icon: Shield },
  { id: 'nsfw_awrah', icon: EyeOff },
  { id: 'men', icon: UserCheck },
  { id: 'all_faces', icon: Users },
];

export function PresetConfigurator({
  config,
  onChange,
  mode,
  mediaKind,
}: PresetConfiguratorProps) {
  const { t } = useI18n();
  const baseId = useId();

  const update = <K extends keyof SessionConfig>(
    key: K,
    value: SessionConfig[K],
  ) => {
    onChange({ ...config, [key]: value });
  };

  const showStrictness =
    config.preset === 'women' || config.preset === 'men';

  const standardBytes = estimateDownloadBytes(config.preset, 'standard');
  const highBytes = estimateDownloadBytes(config.preset, 'high');

  return (
    <div className="space-y-6">
      <fieldset className="space-y-3">
        <legend className="text-sm font-semibold text-primary">
          {t('presets.legend')}
        </legend>

        <div
          className={`grid gap-3 ${
            mode === 'landing'
              ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4'
              : 'grid-cols-1 sm:grid-cols-2'
          }`}
        >
          {PRESET_OPTIONS.map(({ id, icon: Icon }) => {
            const selected = config.preset === id;
            const inputId = `${baseId}-preset-${id}`;
            const estSize = formatBytes(
              estimateDownloadBytes(id, config.tier),
            );

            return (
              <label
                key={id}
                htmlFor={inputId}
                className={`radio-pill relative flex cursor-pointer flex-col justify-between rounded-xl border p-4 text-start transition-colors ${
                  selected
                    ? 'border-accent bg-accent-soft/35 ring-1 ring-accent'
                    : 'border-border-strong bg-surface hover:border-accent/60'
                }`}
              >
                <input
                  id={inputId}
                  type="radio"
                  name={`${baseId}-preset`}
                  value={id}
                  checked={selected}
                  onChange={() => update('preset', id)}
                  className="sr-radio"
                />
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`inline-flex size-8 items-center justify-center rounded-lg ${
                        selected
                          ? 'bg-accent text-accent-contrast'
                          : 'bg-elevated text-accent'
                      }`}
                    >
                      <Icon className="size-4" aria-hidden="true" />
                    </span>
                    <span className="rounded-md bg-elevated px-2 py-0.5 text-[11px] font-medium text-muted">
                      {t('presets.modelEstimate', { size: estSize })}
                    </span>
                  </div>
                  <p className="mt-3 text-sm font-semibold text-primary">
                    {t(`presets.${id}.title`)}
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-secondary">
                    {t(`presets.${id}.description`)}
                  </p>
                </div>
              </label>
            );
          })}
        </div>
      </fieldset>

      {mode === 'configure' && (
        <div className="grid grid-cols-1 gap-4 rounded-xl border border-border-subtle bg-surface p-4 sm:grid-cols-2">
          {showStrictness && (
            <fieldset className="space-y-2">
              <legend className="text-xs font-semibold tracking-wide text-secondary uppercase">
                {t('config.strictnessLabel')}
              </legend>
              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    {
                      value: 'balanced',
                      label: t('config.strictnessBalanced'),
                      hint: t('config.strictnessBalancedHint'),
                    },
                    {
                      value: 'strict',
                      label: t('config.strictnessStrict'),
                      hint: t('config.strictnessStrictHint'),
                    },
                  ] satisfies ReadonlyArray<{
                    value: StrictnessLevel;
                    label: string;
                    hint: string;
                  }>
                ).map((opt) => {
                  const active = config.strictness === opt.value;
                  const optId = `${baseId}-strictness-${opt.value}`;
                  return (
                    <label
                      key={opt.value}
                      htmlFor={optId}
                      className={`radio-pill cursor-pointer rounded-lg border p-2.5 text-start transition-colors ${
                        active
                          ? 'border-accent bg-accent-soft/35'
                          : 'border-border-strong bg-elevated hover:border-accent/60'
                      }`}
                    >
                      <input
                        id={optId}
                        type="radio"
                        name={`${baseId}-strictness`}
                        value={opt.value}
                        checked={active}
                        onChange={() => update('strictness', opt.value)}
                        className="sr-radio"
                      />
                      <span className="block text-xs font-semibold text-primary">
                        {opt.label}
                      </span>
                      <span className="mt-0.5 block text-[11px] leading-snug text-muted">
                        {opt.hint}
                      </span>
                    </label>
                  );
                })}
              </div>
            </fieldset>
          )}

          <fieldset className="space-y-2">
            <legend className="text-xs font-semibold tracking-wide text-secondary uppercase">
              {t('config.tierLabel')}
            </legend>
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  {
                    value: 'standard',
                    label: t('config.tierStandard'),
                    hint: `${t('config.tierStandardHint')} (~${formatBytes(standardBytes)})`,
                  },
                  {
                    value: 'high',
                    label: t('config.tierHigh'),
                    hint: `${t('config.tierHighHint')} (~${formatBytes(highBytes)})`,
                  },
                ] satisfies ReadonlyArray<{
                  value: QualityTier;
                  label: string;
                  hint: string;
                }>
              ).map((opt) => {
                const active = config.tier === opt.value;
                const optId = `${baseId}-tier-${opt.value}`;
                return (
                  <label
                    key={opt.value}
                    htmlFor={optId}
                    className={`radio-pill cursor-pointer rounded-lg border p-2.5 text-start transition-colors ${
                      active
                        ? 'border-accent bg-accent-soft/35'
                        : 'border-border-strong bg-elevated hover:border-accent/60'
                    }`}
                  >
                    <input
                      id={optId}
                      type="radio"
                      name={`${baseId}-tier`}
                      value={opt.value}
                      checked={active}
                      onChange={() => update('tier', opt.value)}
                      className="sr-radio"
                    />
                    <span className="block text-xs font-semibold text-primary">
                      {opt.label}
                    </span>
                    <span className="mt-0.5 block text-[11px] leading-snug text-muted">
                      {opt.hint}
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>

          <fieldset className="space-y-2">
            <legend className="text-xs font-semibold tracking-wide text-secondary uppercase">
              {t('config.styleLabel')}
            </legend>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { value: 'gaussian', label: t('config.styleGaussian') },
                  { value: 'pixelate', label: t('config.stylePixelate') },
                  { value: 'solid_black', label: t('config.styleBlack') },
                ] satisfies ReadonlyArray<{ value: BlurStyle; label: string }>
              ).map((opt) => {
                const active = config.blurStyle === opt.value;
                const optId = `${baseId}-style-${opt.value}`;
                return (
                  <label
                    key={opt.value}
                    htmlFor={optId}
                    className={`radio-pill flex min-h-10 cursor-pointer items-center justify-center rounded-lg border px-2 py-2 text-center text-xs font-medium transition-colors ${
                      active
                        ? 'border-accent bg-accent-soft/35 font-semibold text-primary'
                        : 'border-border-strong bg-elevated text-secondary hover:border-accent/60'
                    }`}
                  >
                    <input
                      id={optId}
                      type="radio"
                      name={`${baseId}-style`}
                      value={opt.value}
                      checked={active}
                      onChange={() => update('blurStyle', opt.value)}
                      className="sr-radio"
                    />
                    <span>{opt.label}</span>
                  </label>
                );
              })}
            </div>
          </fieldset>

          {mediaKind === 'video' && (
            <fieldset className="space-y-2">
              <legend className="text-xs font-semibold tracking-wide text-secondary uppercase">
                {t('config.audioLabel')}
              </legend>
              <div className="grid grid-cols-2 gap-2">
                <label
                  htmlFor={`${baseId}-audio-keep`}
                  className={`radio-pill flex min-h-10 cursor-pointer items-center justify-center rounded-lg border px-2.5 py-2 text-center text-xs font-medium transition-colors ${
                    !config.muteAudio
                      ? 'border-accent bg-accent-soft/35 font-semibold text-primary'
                      : 'border-border-strong bg-elevated text-secondary hover:border-accent/60'
                  }`}
                >
                  <input
                    id={`${baseId}-audio-keep`}
                    type="radio"
                    name={`${baseId}-audio`}
                    checked={!config.muteAudio}
                    onChange={() => update('muteAudio', false)}
                    className="sr-radio"
                  />
                  <span>{t('config.audioPassthrough')}</span>
                </label>

                <label
                  htmlFor={`${baseId}-audio-mute`}
                  className={`radio-pill flex min-h-10 cursor-pointer items-center justify-center rounded-lg border px-2.5 py-2 text-center text-xs font-medium transition-colors ${
                    config.muteAudio
                      ? 'border-accent bg-accent-soft/35 font-semibold text-primary'
                      : 'border-border-strong bg-elevated text-secondary hover:border-accent/60'
                  }`}
                >
                  <input
                    id={`${baseId}-audio-mute`}
                    type="radio"
                    name={`${baseId}-audio`}
                    checked={config.muteAudio}
                    onChange={() => update('muteAudio', true)}
                    className="sr-radio"
                  />
                  <span>{t('config.audioMute')}</span>
                </label>
              </div>
            </fieldset>
          )}

          <div className="sm:col-span-2">
            <label
              htmlFor={`${baseId}-autoconvert`}
              className="flex cursor-pointer items-start gap-3 rounded-lg border border-border-subtle bg-elevated p-3"
            >
              <input
                id={`${baseId}-autoconvert`}
                type="checkbox"
                checked={config.autoConvert}
                onChange={(e) => update('autoConvert', e.target.checked)}
                className="mt-0.5 size-4 shrink-0 rounded"
              />
              <span>
                <span className="block text-xs font-semibold text-primary">
                  {t('config.autoConvertLabel')}
                </span>
                <span className="mt-0.5 block text-xs text-muted">
                  {t('config.autoConvertHint')}
                </span>
              </span>
            </label>
          </div>
        </div>
      )}
    </div>
  );
}
