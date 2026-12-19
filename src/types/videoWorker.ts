import type {
  ExecutionBackend,
  PresetMode,
  QualityTier,
  StrictnessLevel,
} from './pipeline';

export interface VideoScanMetadata {
  durationSec: number;
  width: number;
  height: number;
  fps: number;
  decodedFrames: number;
  sampledFrames: number;
  sampleFps: number;
  sceneCutTimestampsSec: number[];
}

export type VideoToMlMessage =
  | {
      type: 'frame';
      seq: number;
      timestampSec: number;
      isSceneCut: boolean;
      bitmap: ImageBitmap;
    }
  | {
      type: 'staticReuse';
      seq: number;
      timestampSec: number;
    }
  | {
      type: 'finish';
      metadata: VideoScanMetadata;
    }
  | {
      type: 'abort';
      reason: string;
    };

export type MlToVideoMessage =
  | {
      type: 'mlReady';
      backend: ExecutionBackend;
    }
  | {
      type: 'frameDone';
      seq: number;
      timestampSec: number;
      trackCount: number;
    }
  | {
      type: 'mlError';
      message: string;
      aborted?: boolean;
    };

export interface VideoScanPass1Params {
  id: string;
  mediaId: string;
  file: File;
  preset: PresetMode;
  tier: QualityTier;
  temporalPaddingSec: number;
  sampleFpsOverride?: number;
  autoConvert?: boolean;
  strictness?: StrictnessLevel;
}
