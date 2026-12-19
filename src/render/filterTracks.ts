import {
  NUDENET_ALWAYS_BLUR_CLASSES,
  NUDENET_CONFIGURABLE_CLASSES,
} from '../ml/detectors/nudenet';
import { SEGFORMER_AWRAH_CLASSES } from '../ml/detectors/segformerClothes';
import { computePaddedTrackInterval } from '../ml/voting';
import type {
  BlurRenderConfig,
  CompactMask,
  DetectionKeyframe,
  PersonTrack,
  PresetMode,
  ScanResult,
} from '../types/pipeline';
import {
  computeBoxMotionDelta,
  findBracketingKeyframes,
  interpolateBbox,
  interpolateCompactMask,
} from './maskInterpolator';

const CONFIGURABLE_SET: ReadonlySet<string> = new Set(NUDENET_CONFIGURABLE_CLASSES);
const SEGFORMER_SET: ReadonlySet<string> = new Set(SEGFORMER_AWRAH_CLASSES);

export interface GpuMaskBlendInput {
  prevMask: CompactMask;
  nextMask: CompactMask;
  alpha: number;
  motionDelta: number;
}

export interface ActiveBlurRegion {
  trackId: string;
  kind: PersonTrack['kind'];
  bbox: [x: number, y: number, w: number, h: number];
  confidence: number;
  mask?: CompactMask;
  /** Raw bracketing keyframe masks for zero-CPU GPU mask blending in WebGL2. */
  gpuMaskBlend?: GpuMaskBlendInput;
  regionLabel?: string;
  motionBoostPx?: number;
}

/**
 * Returns the maximum detection confidence observed across a track's keyframes.
 */
export function getTrackPeakConfidence(track: PersonTrack): number {
  let maxConf = 0;
  for (let i = 0; i < track.keyframes.length; i += 1) {
    const c = track.keyframes[i].confidence;
    if (c > maxConf) maxConf = c;
  }
  return maxConf;
}

/**
 * Evaluates whether a track should be blurred under the active preset, strictness,
 * confidence threshold, NSFW toggles, and per-track manual override.
 */
export function shouldBlurTrack(
  track: PersonTrack,
  preset: PresetMode,
  renderConfig: BlurRenderConfig,
  keyframeConfidence?: number,
  keyframeLabel?: string,
): boolean {
  if (track.override === 'force_blur') return true;
  if (track.override === 'force_unblur') return false;

  const conf = keyframeConfidence ?? getTrackPeakConfidence(track);
  if (conf < renderConfig.confidenceThreshold) {
    return false;
  }

  switch (preset) {
    case 'all_faces':
      return true;
    case 'women':
      return (
        track.consensusGender === 'female' ||
        (renderConfig.strictness === 'strict' && track.consensusGender === 'unknown')
      );
    case 'men':
      return (
        track.consensusGender === 'male' ||
        (renderConfig.strictness === 'strict' && track.consensusGender === 'unknown')
      );
    case 'nsfw_awrah': {
      const label = keyframeLabel ?? track.keyframes[0]?.regionLabel ?? '';
      if (!label) return false;
      if (NUDENET_ALWAYS_BLUR_CLASSES.has(label)) return true;
      if (label === 'FACE_FEMALE') return renderConfig.blurFemaleFaceInNsfwMode;
      if (renderConfig.nsfwExtraClasses?.includes(label)) return true;
      if (SEGFORMER_SET.has(label)) {
        return renderConfig.strictness === 'strict' && label !== 'AWRAH_FACE';
      }
      if (renderConfig.strictness === 'strict' && CONFIGURABLE_SET.has(label)) {
        return true;
      }
      return false;
    }
  }
}

interface PreparedTrackEntry {
  track: PersonTrack;
  keyframes: readonly DetectionKeyframe[];
  startSec: number;
  endSec: number;
  exclusiveEnd: boolean;
  peakConfidence: number;
  needsPerKeyframeLabelCheck: boolean;
  kfCursor: number;
}

function isValidCompactMask(mask: CompactMask | undefined): mask is CompactMask {
  return Boolean(
    mask &&
      mask.width > 0 &&
      mask.height > 0 &&
      mask.alphaData.length === mask.width * mask.height,
  );
}

/**
 * Precomputed O(1)-amortized track schedule index for Pass 2 video export and
 * Review Studio playback. Eliminates per-frame O(Tracks × Keyframes) loops and
 * repeated scene-cut array allocations/sorts.
 */
export class PreparedTrackIndex {
  private readonly scanResult: ScanResult;
  private readonly renderConfig: BlurRenderConfig;
  private readonly entries: PreparedTrackEntry[];
  private readonly isVideo: boolean;
  private lastTimestampSec = -Infinity;
  private sweepStartIdx = 0;

  constructor(scanResult: ScanResult, renderConfig: BlurRenderConfig) {
    this.scanResult = scanResult;
    this.renderConfig = renderConfig;
    this.isVideo = scanResult.durationSec > 0;

    const safeDuration = Math.max(
      0,
      Number.isFinite(scanResult.durationSec) ? scanResult.durationSec : 0,
    );
    const sortedCuts = scanResult.sceneCutTimestampsSec
      .filter((ts) => Number.isFinite(ts) && ts > 0 && ts < safeDuration)
      .sort((a, b) => a - b);

    const prepared: PreparedTrackEntry[] = [];

    for (const track of scanResult.tracks) {
      const kfs = track.keyframes;
      if (kfs.length === 0) continue;

      let peakConfidence = 0;
      let rawStartSec = kfs[0].timestampSec;
      let rawEndSec = kfs[0].timestampSec;
      const firstLabel = kfs[0].regionLabel;
      let hasMixedLabels = false;

      for (let i = 0; i < kfs.length; i += 1) {
        const kf = kfs[i];
        if (kf.confidence > peakConfidence) peakConfidence = kf.confidence;
        if (kf.timestampSec < rawStartSec) rawStartSec = kf.timestampSec;
        if (kf.timestampSec > rawEndSec) rawEndSec = kf.timestampSec;
        if (kf.regionLabel !== firstLabel) hasMixedLabels = true;
      }

      // Static track-level filter: skip tracks that can never blur under this config
      const needsPerKeyframeLabelCheck =
        scanResult.preset === 'nsfw_awrah' && hasMixedLabels;
      if (
        !needsPerKeyframeLabelCheck &&
        !shouldBlurTrack(
          track,
          scanResult.preset,
          renderConfig,
          peakConfidence,
          firstLabel,
        )
      ) {
        continue;
      }

      let startSec = 0;
      let endSec = 0;
      let exclusiveEnd = false;
      if (this.isVideo) {
        const interval = computePaddedTrackInterval(
          rawStartSec,
          rawEndSec,
          renderConfig.temporalPaddingSec,
          sortedCuts,
          safeDuration,
        );
        startSec = interval.startSec;
        endSec = interval.endSec;
        exclusiveEnd =
          interval.clippedByEndCut && rawEndSec < interval.shotEndSec - 1e-6;
      }

      prepared.push({
        track,
        keyframes: kfs,
        startSec,
        endSec,
        exclusiveEnd,
        peakConfidence,
        needsPerKeyframeLabelCheck,
        kfCursor: 0,
      });
    }

    if (this.isVideo) {
      prepared.sort((a, b) => a.startSec - b.startSec);
    }

    this.entries = prepared;
  }

  get activeTrackCount(): number {
    return this.entries.length;
  }

  private findBracketingFast(
    entry: PreparedTrackEntry,
    timestampSec: number,
    monotonic: boolean,
  ): { prev: DetectionKeyframe; next: DetectionKeyframe; alpha: number } {
    const kfs = entry.keyframes;
    const n = kfs.length;
    if (n === 1 || timestampSec <= kfs[0].timestampSec) {
      entry.kfCursor = 0;
      return { prev: kfs[0], next: kfs[0], alpha: 0 };
    }
    const last = kfs[n - 1];
    if (timestampSec >= last.timestampSec) {
      entry.kfCursor = n - 1;
      return { prev: last, next: last, alpha: 0 };
    }

    let idx = entry.kfCursor;
    if (monotonic && idx >= 0 && idx < n - 1 && timestampSec >= kfs[idx].timestampSec) {
      while (idx < n - 2 && timestampSec > kfs[idx + 1].timestampSec) {
        idx += 1;
      }
      entry.kfCursor = idx;
      const prev = kfs[idx];
      const next = kfs[idx + 1];
      const dt = next.timestampSec - prev.timestampSec;
      const alpha =
        dt > 1e-6
          ? Math.max(0, Math.min(1, (timestampSec - prev.timestampSec) / dt))
          : 0;
      return { prev, next, alpha };
    }

    const bracket = findBracketingKeyframes(kfs, timestampSec)!;
    // Update cursor conservatively to prev index via binary search result
    let lo = 0;
    let hi = n - 2;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (timestampSec < kfs[mid].timestampSec) {
        hi = mid - 1;
      } else if (timestampSec > kfs[mid + 1].timestampSec) {
        lo = mid + 1;
      } else {
        lo = mid;
        break;
      }
    }
    entry.kfCursor = Math.max(0, Math.min(n - 2, lo));
    return bracket;
  }

  /**
   * Resolves active blur regions at `timestampSec`.
   * Set `deferMaskBlendToGpu: true` in WebGL2 pipelines to avoid per-frame CPU
   * `Uint8Array` mask interpolation (the compositor blends keyframe textures on GPU).
   */
  resolveForTimestamp(
    timestampSec: number,
    options?: { deferMaskBlendToGpu?: boolean },
  ): ActiveBlurRegion[] {
    const deferGpu = Boolean(options?.deferMaskBlendToGpu);
    const regions: ActiveBlurRegion[] = [];
    const total = this.entries.length;
    if (total === 0) return regions;

    const monotonic = timestampSec >= this.lastTimestampSec - 1e-6;
    if (!monotonic) {
      this.sweepStartIdx = 0;
    }
    this.lastTimestampSec = timestampSec;

    if (!this.isVideo) {
      for (let i = 0; i < total; i += 1) {
        const entry = this.entries[i];
        const kf = entry.keyframes[0];
        if (
          entry.needsPerKeyframeLabelCheck &&
          !shouldBlurTrack(
            entry.track,
            this.scanResult.preset,
            this.renderConfig,
            kf.confidence,
            kf.regionLabel,
          )
        ) {
          continue;
        }
        regions.push({
          trackId: entry.track.trackId,
          kind: entry.track.kind,
          bbox: kf.bbox,
          confidence: kf.confidence,
          mask: kf.mask,
          regionLabel: kf.regionLabel,
        });
      }
      return regions;
    }

    // Advance sweepStartIdx past entries whose endSec is permanently behind timestampSec
    if (monotonic) {
      while (this.sweepStartIdx < total) {
        const e = this.entries[this.sweepStartIdx];
        const expired = e.exclusiveEnd
          ? timestampSec >= e.endSec - 1e-6
          : timestampSec > e.endSec + 1e-6;
        if (!expired) break;
        this.sweepStartIdx += 1;
      }
    }

    for (let i = this.sweepStartIdx; i < total; i += 1) {
      const entry = this.entries[i];
      if (entry.startSec > timestampSec + 1e-6) {
        // Remaining entries are sorted by startSec ascending
        break;
      }
      const active = entry.exclusiveEnd
        ? timestampSec < entry.endSec - 1e-6
        : timestampSec <= entry.endSec + 1e-6;
      if (!active) continue;

      const { prev, next, alpha } = this.findBracketingFast(
        entry,
        timestampSec,
        monotonic,
      );

      let bbox: [number, number, number, number];
      let confidence: number;
      let regionLabel: string | undefined;
      let motionBoostPx: number | undefined;
      let mask: CompactMask | undefined;
      let gpuMaskBlend: GpuMaskBlendInput | undefined;

      if (prev === next || alpha <= 1e-6) {
        bbox = prev.bbox;
        confidence = prev.confidence;
        regionLabel = prev.regionLabel ?? next.regionLabel;
        mask = prev.mask;
      } else if (alpha >= 1 - 1e-6) {
        bbox = next.bbox;
        confidence = next.confidence;
        regionLabel = next.regionLabel ?? prev.regionLabel;
        mask = next.mask;
      } else {
        const inv = 1 - alpha;
        const motionDelta = computeBoxMotionDelta(prev.bbox, next.bbox);
        motionBoostPx =
          motionDelta > 0.012 ? Math.min(16, Math.round(motionDelta * 160)) : 0;
        bbox = interpolateBbox(prev.bbox, next.bbox, alpha);
        confidence = prev.confidence * inv + next.confidence * alpha;
        regionLabel =
          alpha < 0.5
            ? (prev.regionLabel ?? next.regionLabel)
            : (next.regionLabel ?? prev.regionLabel);

        const prevMask = prev.mask;
        const nextMask = next.mask;
        const validA = isValidCompactMask(prevMask);
        const validB = isValidCompactMask(nextMask);
        if (validA && validB) {
          if (deferGpu) {
            gpuMaskBlend = {
              prevMask,
              nextMask,
              alpha,
              motionDelta,
            };
          } else {
            mask = interpolateCompactMask(prevMask, nextMask, alpha, motionDelta);
          }
        } else if (validA) {
          mask = prevMask;
        } else if (validB) {
          mask = nextMask;
        }
      }

      if (entry.needsPerKeyframeLabelCheck) {
        const gateConfidence = Math.max(confidence, entry.peakConfidence);
        if (
          !shouldBlurTrack(
            entry.track,
            this.scanResult.preset,
            this.renderConfig,
            gateConfidence,
            regionLabel,
          )
        ) {
          continue;
        }
      }

      regions.push({
        trackId: entry.track.trackId,
        kind: entry.track.kind,
        bbox,
        confidence,
        mask,
        gpuMaskBlend,
        regionLabel,
        motionBoostPx,
      });
    }

    return regions;
  }
}

interface CachedIndexSlot {
  configKey: string;
  index: PreparedTrackIndex;
}

const preparedIndexCache = new WeakMap<ScanResult, CachedIndexSlot>();

function serializeRenderConfigKey(cfg: BlurRenderConfig): string {
  const extras = cfg.nsfwExtraClasses?.length
    ? cfg.nsfwExtraClasses.join(',')
    : '';
  return `${cfg.temporalPaddingSec}|${cfg.strictness}|${cfg.confidenceThreshold}|${cfg.blurFemaleFaceInNsfwMode ? 1 : 0}|${extras}`;
}

/**
 * Returns a cached PreparedTrackIndex for `(scanResult, renderConfig)` so
 * repeated frame queries in Review Studio or Pass 2 run in O(1) amortized time.
 */
export function getPreparedTrackIndex(
  scanResult: ScanResult,
  renderConfig: BlurRenderConfig,
): PreparedTrackIndex {
  const configKey = serializeRenderConfigKey(renderConfig);
  const existing = preparedIndexCache.get(scanResult);
  if (existing && existing.configKey === configKey) {
    return existing.index;
  }
  const index = new PreparedTrackIndex(scanResult, renderConfig);
  preparedIndexCache.set(scanResult, { configKey, index });
  return index;
}

/**
 * Selects active blur regions from a ScanResult for a given timestamp (images use 0).
 */
export function resolveBlurRegionsForFrame(
  scanResult: ScanResult,
  renderConfig: BlurRenderConfig,
  timestampSec = 0,
  options?: { deferMaskBlendToGpu?: boolean },
): ActiveBlurRegion[] {
  return getPreparedTrackIndex(scanResult, renderConfig).resolveForTimestamp(
    timestampSec,
    options,
  );
}
