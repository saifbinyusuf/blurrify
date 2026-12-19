import {
  NUDENET_ALWAYS_BLUR_CLASSES,
  NUDENET_CONFIGURABLE_CLASSES,
} from '../ml/detectors/nudenet';
import { SEGFORMER_AWRAH_CLASSES } from '../ml/detectors/segformerClothes';
import { isTrackActiveAtTimestamp } from '../ml/voting';
import type {
  BlurRenderConfig,
  CompactMask,
  PersonTrack,
  PresetMode,
  ScanResult,
} from '../types/pipeline';
import { interpolateTrackKeyframe } from './maskInterpolator';

const CONFIGURABLE_SET: ReadonlySet<string> = new Set(NUDENET_CONFIGURABLE_CLASSES);
const SEGFORMER_SET: ReadonlySet<string> = new Set(SEGFORMER_AWRAH_CLASSES);

export interface ActiveBlurRegion {
  trackId: string;
  kind: PersonTrack['kind'];
  bbox: [x: number, y: number, w: number, h: number];
  confidence: number;
  mask?: CompactMask;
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

/**
 * Selects active blur regions from a ScanResult for a given timestamp (images use 0).
 */
export function resolveBlurRegionsForFrame(
  scanResult: ScanResult,
  renderConfig: BlurRenderConfig,
  timestampSec = 0,
): ActiveBlurRegion[] {
  const regions: ActiveBlurRegion[] = [];

  for (const track of scanResult.tracks) {
    if (track.keyframes.length === 0) continue;

    if (
      scanResult.durationSec > 0 &&
      !isTrackActiveAtTimestamp(
        track,
        timestampSec,
        renderConfig.temporalPaddingSec,
        scanResult.sceneCutTimestampsSec,
        scanResult.durationSec,
      )
    ) {
      continue;
    }

    const interpolated = interpolateTrackKeyframe(track, timestampSec);
    if (!interpolated) continue;

    // For video tracks, use peak track confidence so brief stage-2 confidence
    // dips between sampled frames do not flicker blur on and off.
    const gateConfidence =
      scanResult.durationSec > 0
        ? Math.max(interpolated.confidence, getTrackPeakConfidence(track))
        : interpolated.confidence;

    if (
      shouldBlurTrack(
        track,
        scanResult.preset,
        renderConfig,
        gateConfidence,
        interpolated.regionLabel,
      )
    ) {
      regions.push({
        trackId: track.trackId,
        kind: track.kind,
        bbox: interpolated.bbox,
        confidence: interpolated.confidence,
        mask: interpolated.mask,
        regionLabel: interpolated.regionLabel,
        motionBoostPx: interpolated.motionBoostPx,
      });
    }
  }

  return regions;
}
