import type {
  PersonTrack,
  TrackGender,
} from '../types/pipeline';
import type { GenderPrediction } from './detectors/fairface';
import type { MobileClip2ScoreResult } from './detectors/mobileclip2';
import type { NudeNetDetection } from './detectors/nudenet';
import type { PersonSegDetection } from './detectors/rfDetrSeg';
import type { SegFormerAwrahDetection } from './detectors/segformerClothes';
import type { FaceDetection } from './detectors/yunet';
import { unionFaceBoxesIntoPersonDetection } from './maskUtils';
import {
  matchFacesToPersons,
  resolveDualStreamGenderConsensus,
  type BodyGenderObservation,
  type GenderVoteObservation,
} from './voting';

export interface FaceWithGender {
  face: FaceDetection;
  prediction: GenderPrediction;
}

/**
 * Associates detected faces (and their gender predictions) with the upper 65%
 * of segmented person bounding boxes (accommodating portraits and headwear),
 * unions matched face boxes into person silhouette masks so heads/hijabs are
 * never clipped, optionally fuses MobileCLIP2 upper-body/headwear votes via
 * modesty-safe dual-stream consensus, and retains unmatched faces as fallbacks.
 */
export function buildPersonAndFaceTracks(params: {
  persons: readonly PersonSegDetection[];
  facesWithGender: readonly FaceWithGender[];
  personBodyResults?: readonly (MobileClip2ScoreResult | undefined)[];
  personThumbnails?: readonly (string | undefined)[];
  faceThumbnails?: readonly (string | undefined)[];
  genderVoteThreshold?: number;
}): PersonTrack[] {
  const {
    persons,
    facesWithGender,
    personBodyResults = [],
    personThumbnails = [],
    faceThumbnails = [],
    genderVoteThreshold,
  } = params;

  const { personFaceIndices, unmatchedFaceIndices } = matchFacesToPersons(
    persons,
    facesWithGender.map((fg) => fg.face),
  );

  const tracks: PersonTrack[] = [];

  for (let pi = 0; pi < persons.length; pi += 1) {
    const person = persons[pi];
    const matchedFaces = personFaceIndices[pi].map((fi) => facesWithGender[fi]);
    const faceObservations: GenderVoteObservation[] = matchedFaces.map(
      ({ face, prediction }) => ({
        timestampSec: 0,
        gender: prediction.gender,
        faceConfidence: face.confidence,
        genderConfidence: prediction.confidence,
        faceAreaRatio: Math.max(0, face.bbox[2]) * Math.max(0, face.bbox[3]),
      }),
    );

    const bodyRes = personBodyResults[pi];
    const bodyObservations: BodyGenderObservation[] = bodyRes
      ? [
          {
            timestampSec: 0,
            gender: bodyRes.gender,
            confidence: bodyRes.confidence,
            femaleProb: bodyRes.femaleProb,
            maleProb: bodyRes.maleProb,
            hijabProb: bodyRes.hijabProb,
            areaRatio: Math.max(0, person.bbox[2]) * Math.max(0, person.bbox[3]),
          },
        ]
      : [];

    const consensus = resolveDualStreamGenderConsensus(
      faceObservations,
      bodyObservations,
      genderVoteThreshold !== undefined ? { threshold: genderVoteThreshold } : undefined,
    );

    const merged = unionFaceBoxesIntoPersonDetection(
      person,
      matchedFaces.map((fg) => fg.face.bbox),
    );

    tracks.push({
      trackId: `person-${pi + 1}`,
      kind: 'person',
      consensusGender: consensus.consensusGender,
      genderConfidence: consensus.genderConfidence,
      startSec: 0,
      endSec: 0,
      thumbnailDataUrl: personThumbnails[pi],
      override: 'auto',
      hijabDetected: consensus.hijabDetected,
      keyframes: [
        {
          timestampSec: 0,
          bbox: merged.bbox,
          confidence: person.confidence,
          mask: merged.mask,
        },
      ],
    });
  }

  // Fallback face boxes for distant/partial people missed by segmentation
  for (const fi of unmatchedFaceIndices) {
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
  segformerDetections: readonly SegFormerAwrahDetection[] = [],
  segformerThumbnails: readonly (string | undefined)[] = [],
): PersonTrack[] {
  const nudenetTracks: PersonTrack[] = detections.map((det, index) => {
    const inferredGender: TrackGender =
      det.regionLabel.startsWith('FEMALE_') || det.regionLabel === 'FACE_FEMALE'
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

  const segTracks: PersonTrack[] = segformerDetections.map((det, index) => ({
    trackId: `awrah-mask-${index + 1}`,
    kind: 'awrah_region',
    consensusGender: 'unknown',
    genderConfidence: det.confidence,
    startSec: 0,
    endSec: 0,
    thumbnailDataUrl: segformerThumbnails[index],
    override: 'auto',
    keyframes: [
      {
        timestampSec: 0,
        bbox: det.bbox,
        confidence: det.confidence,
        mask: det.mask,
        regionLabel: det.regionLabel,
      },
    ],
  }));

  return [...nudenetTracks, ...segTracks];
}
