// `@blacklight/sequencer`: cutscenes written as data (`.sequence.json`) and played in a scene.
export { easeAt } from './ease';
export { clearFade } from './fade';
export type { SequenceAnimated } from './drive';
export {
  keysAt,
  parseSequence,
  sequenceDuration,
  type SequenceAnimationClip,
  type SequenceAnimationTrack,
  type SequenceCameraClip,
  type SequenceCameraTrack,
  type SequenceDialogueClip,
  type SequenceDialogueTrack,
  type SequenceEase,
  type SequenceFadeTrack,
  type SequenceFile,
  type SequenceInput,
  type SequenceKey,
  type SequenceMarkerKey,
  type SequenceMarkerTrack,
  type SequenceMusicClip,
  type SequenceMusicTrack,
  type SequenceObjectTrack,
  type SequenceProperties,
  type SequenceSoundClip,
  type SequenceSoundTrack,
  type SequenceSpan,
  type SequenceTrack,
  type SequenceTrackBase,
  type SequenceValue,
} from './format';
export {
  playSequence,
  SequencePlayer,
  sequencesOf,
  setupSequencer,
  type SequenceDialogue,
  type SequenceEnd,
  type SequenceLine,
  type SequenceLineHandle,
  type SequenceMarker,
  type SequenceMarkerEvent,
  type SequenceOptions,
  type SequenceSetup,
} from './player';
export {
  registerSequences,
  type SequenceMarkers,
  type SequenceName,
  type SequenceObjects,
  type SequenceRegister,
} from './registry';
