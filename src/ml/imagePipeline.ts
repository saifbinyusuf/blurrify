import type {
  PersonTrack,
  TrackGender,
} from '../types/pipeline';
import type { GenderPrediction } from './detectors/gender';
import type { NudeNetDetection } from './detectors/nudenet';
import type { PersonSegDetection } from './detectors/rfDetrSeg';
import type { FaceDetection } from './detectors/yunet';
import {
  matchFacesToPersons,
  resolveTrackGenderConsensus,
  type GenderVoteObservation,
} from './voting';

export interface FaceWithGender {
  face: FaceDetection;
  prediction: GenderPrediction;
}

/**
 * Associates detected faces (and their gender predictions) with the upper 62%
 * of segmented person bounding boxes (accommodating portraits and headwear),
 * producing PersonTrack records for both segmented people and any unmatched
 * fallback faces.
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

  const { personFaceIndices, unmatchedFaceIndices } = matchFacesToPersons(
    persons,
    facesWithGender.map((fg) => fg.face),
  );

  const tracks: PersonTrack[] = [];

  for (let pi = 0; pi < persons.length; pi += 1) {
    const person = persons[pi];
    const observations: GenderVoteObservation[] = personFaceIndices[pi].map((fi) => {
      const { face, prediction } = facesWithGender[fi];
      return {
        timestampSec: 0,
        gender: prediction.gender,
        faceConfidence: face.confidence,
        genderConfidence: prediction.confidence,
        faceAreaRatio: Math.max(0, face.bbox[2]) * Math.max(0, face.bbox[3]),
      };
    });
    const consensus = resolveTrackGenderConsensus(observations, genderVoteThreshold);

    tracks.push({
      trackId: `person-${pi + 1}`,
      kind: 'person',
      consensusGender: consensus.consensusGender,
      genderConfidence: consensus.genderConfidence,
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
