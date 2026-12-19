import type {
  PersonTrack,
  TrackGender,
} from '../types/pipeline';
import type { GenderPrediction } from './detectors/gender';
import type { NudeNetDetection } from './detectors/nudenet';
import type { PersonSegDetection } from './detectors/rfDetrSeg';
import type { FaceDetection } from './detectors/yunet';

export interface FaceWithGender {
  face: FaceDetection;
  prediction: GenderPrediction;
}

/**
 * Associates detected faces (and their gender predictions) with the upper 50%
 * of segmented person bounding boxes, producing PersonTrack records for both
 * segmented people and any unmatched fallback faces.
 */
export function buildPersonAndFaceTracks(params: {
  persons: readonly PersonSegDetection[];
  facesWithGender: readonly FaceWithGender[];
  personThumbnails?: readonly (string | undefined)[];
  faceThumbnails?: readonly (string | undefined)[];
  genderVoteThreshold?: number;
}): PersonTrack[] {
  const {
    persons,
    facesWithGender,
    personThumbnails = [],
    faceThumbnails = [],
    genderVoteThreshold = 0.015,
  } = params;

  const personVotes = persons.map(() => ({
    weightedScore: 0,
    maxConfidence: 0,
    voteCount: 0,
  }));
  const matchedFaceIndices = new Set<number>();

  for (let fi = 0; fi < facesWithGender.length; fi += 1) {
    const { face, prediction } = facesWithGender[fi];
    const fcx = face.bbox[0] + face.bbox[2] / 2;
    const fcy = face.bbox[1] + face.bbox[3] / 2;
    const faceArea = face.bbox[2] * face.bbox[3];

    let bestPersonIdx = -1;
    let bestScore = -1;

    for (let pi = 0; pi < persons.length; pi += 1) {
      const pb = persons[pi].bbox;
      const inX = fcx >= pb[0] - pb[2] * 0.05 && fcx <= pb[0] + pb[2] * 1.05;
      // Match faces inside the upper 50% of the person bounding box
      const inUpperY = fcy >= pb[1] - pb[3] * 0.08 && fcy <= pb[1] + pb[3] * 0.5;
      if (!inX || !inUpperY) continue;

      const personArea = Math.max(1e-5, pb[2] * pb[3]);
      // Prefer tighter person box around this face
      const containmentScore = faceArea / personArea;
      if (containmentScore > bestScore) {
        bestScore = containmentScore;
        bestPersonIdx = pi;
      }
    }

    if (bestPersonIdx >= 0) {
      matchedFaceIndices.add(fi);
      const pv = personVotes[bestPersonIdx];
      const sign =
        prediction.gender === 'female' ? 1 : prediction.gender === 'male' ? -1 : 0;
      const weight =
        face.confidence *
        prediction.confidence *
        Math.sqrt(Math.max(1e-4, faceArea));
      pv.weightedScore += sign * weight;
      pv.maxConfidence = Math.max(pv.maxConfidence, prediction.confidence);
      pv.voteCount += 1;
    }
  }

  const tracks: PersonTrack[] = [];

  for (let pi = 0; pi < persons.length; pi += 1) {
    const person = persons[pi];
    const pv = personVotes[pi];
    let consensusGender: TrackGender = 'unknown';
    let genderConfidence = 0;

    if (pv.voteCount > 0) {
      if (pv.weightedScore >= genderVoteThreshold) {
        consensusGender = 'female';
        genderConfidence = pv.maxConfidence;
      } else if (pv.weightedScore <= -genderVoteThreshold) {
        consensusGender = 'male';
        genderConfidence = pv.maxConfidence;
      } else {
        consensusGender = 'unknown';
        genderConfidence = pv.maxConfidence;
      }
    }

    tracks.push({
      trackId: `person-${pi + 1}`,
      kind: 'person',
      consensusGender,
      genderConfidence,
      startSec: 0,
      endSec: 0,
      thumbnailDataUrl: personThumbnails[pi],
      override: 'auto',
      keyframes: [
        {
          timestampSec: 0,
          bbox: person.bbox,
          confidence: person.confidence,
          mask: person.mask,
        },
      ],
    });
  }

  // Fallback face boxes for distant/partial people missed by segmentation
  for (let fi = 0; fi < facesWithGender.length; fi += 1) {
    if (matchedFaceIndices.has(fi)) continue;
    const { face, prediction } = facesWithGender[fi];
    tracks.push({
      trackId: `face-fallback-${fi + 1}`,
      kind: 'face',
      consensusGender: prediction.gender,
      genderConfidence: prediction.confidence,
      startSec: 0,
      endSec: 0,
      thumbnailDataUrl: faceThumbnails[fi],
      override: 'auto',
      keyframes: [
        {
          timestampSec: 0,
          bbox: face.bbox,
          confidence: face.confidence,
        },
      ],
    });
  }

  return tracks;
}

export function buildAllFaceTracks(
  faces: readonly FaceDetection[],
  thumbnails: readonly (string | undefined)[] = [],
): PersonTrack[] {
  return faces.map((face, index) => ({
    trackId: `face-${index + 1}`,
    kind: 'face',
    consensusGender: 'unknown',
    genderConfidence: 0,
    startSec: 0,
    endSec: 0,
    thumbnailDataUrl: thumbnails[index],
    override: 'auto',
    keyframes: [
      {
        timestampSec: 0,
        bbox: face.bbox,
        confidence: face.confidence,
      },
    ],
  }));
}

export function buildAwrahTracks(
  detections: readonly NudeNetDetection[],
  thumbnails: readonly (string | undefined)[] = [],
): PersonTrack[] {
  return detections.map((det, index) => {
    const inferredGender: TrackGender = det.regionLabel.startsWith('FEMALE_') ||
      det.regionLabel === 'FACE_FEMALE'
      ? 'female'
      : det.regionLabel.startsWith('MALE_') || det.regionLabel === 'FACE_MALE'
        ? 'male'
        : 'unknown';

    return {
      trackId: `awrah-${index + 1}`,
      kind: 'awrah_region',
      consensusGender: inferredGender,
      genderConfidence: det.confidence,
      startSec: 0,
      endSec: 0,
      thumbnailDataUrl: thumbnails[index],
      override: 'auto',
      keyframes: [
        {
          timestampSec: 0,
          bbox: det.bbox,
          confidence: det.confidence,
          regionLabel: det.regionLabel,
        },
      ],
    };
  });
}
