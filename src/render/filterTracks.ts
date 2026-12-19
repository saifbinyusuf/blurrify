import {
  NUDENET_ALWAYS_BLUR_CLASSES,
  NUDENET_CONFIGURABLE_CLASSES,
} from '../ml/detectors/nudenet';
import { isTrackActiveAtTimestamp } from '../ml/voting';
import type {
  BlurRenderConfig,
  CompactMask,
  PersonTrack,
  PresetMode,
  ScanResult,
} from '../types/pipeline';

const CONFIGURABLE_SET: ReadonlySet<string> = new Set(NUDENET_CONFIGURABLE_CLASSES);

export interface ActiveBlurRegion {
  trackId: string;
  kind: PersonTrack['kind'];
  bbox: [x: number, y: number, w: number, h: number];
  confidence: number;
  mask?: CompactMask;
  regionLabel?: string;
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

  const conf =
    keyframeConfidence ?? track.keyframes[0]?.confidence ?? 0;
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

    // Nearest keyframe lookup (Phase 4 adds linear interpolation across video keyframes)
    let kf = track.keyframes[0];
    if (track.keyframes.length > 1) {
      let bestDist = Math.abs(kf.timestampSec - timestampSec);
      for (let i = 1; i < track.keyframes.length; i += 1) {
        const dist = Math.abs(track.keyframes[i].timestampSec - timestampSec);
        if (dist < bestDist) {
          bestDist = dist;
          kf = track.keyframes[i];
        }
      }
    }

    if (
      shouldBlurTrack(
        track,
        scanResult.preset,
        renderConfig,
        kf.confidence,
        kf.regionLabel,
      )
    ) {
      regions.push({
        trackId: track.trackId,
        kind: track.kind,
        bbox: kf.bbox,
        confidence: kf.confidence,
        mask: kf.mask,
        regionLabel: kf.regionLabel,
      });
    }
  }

  return regions;
}
