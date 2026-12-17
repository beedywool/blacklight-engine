// Edits of a `.sequence.json`, shared by the sequence editor's page and the extension. Pure: each
// takes a file and gives a new one. The shapes and the curves are those of @blacklight/sequencer.
import { easeAt } from '../../../sequencer/src/ease';
import {
  channelsOf,
  keysAt,
  parseSequence,
  sequenceDuration,
  type SequenceEase,
  type SequenceFile,
  type SequenceKey,
  type SequenceTrack,
  type SequenceValue,
} from '../../../sequencer/src/format';
import { formatJson } from './json';

export { curveOf, easeAt } from '../../../sequencer/src/ease';
export { channelsOf, keysAt, sequenceDuration, TRACK_TYPES } from '../../../sequencer/src/format';
export type {
  SequenceEase,
  SequenceFile,
  SequenceKey,
  SequenceTrack,
  SequenceValue,
} from '../../../sequencer/src/format';

/** Anything on a lane: a key, a clip or a marker. */
export type SequenceItem = { at: number; duration?: number } & Record<string, unknown>;

/** A row of keys or clips: the property of a track, or its list. */
export interface Lane {
  /** `key:<property>`, `keys` (a fade), `clips` or `markers`. */
  id: string;
  label: string;
  kind: 'key' | 'clip' | 'marker';
}

/** One item of the file. The index is its place in time, as the file is always sorted. */
export interface ItemRef {
  track: number;
  lane: string;
  index: number;
}

/** A change and the items it leaves selected. */
export interface Edited {
  file: SequenceFile;
  selection: ItemRef[];
}

/** Shortest clip an edge can be dragged to, in seconds. */
export const MIN_CLIP = 0.05;

export const refId = (ref: ItemRef): string => `${ref.track}/${ref.lane}/${ref.index}`;

export const round = (time: number): number => Math.round(time * 1000) / 1000;

/** Empty text is a new sequence. */
export function readSequence(text: string): SequenceFile {
  if (!text.trim()) return { tracks: [] };
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (error) {
    throw new Error(`The file is not valid JSON: ${(error as Error).message}`, { cause: error });
  }
  return parseSequence(json);
}

export const printSequence = (file: SequenceFile): string => formatJson(file);

export function lanesOf(track: SequenceTrack): Lane[] {
  switch (track.type) {
    case 'camera':
      return [
        ...propertyLanes(track),
        ...(track.clips?.length
          ? [{ id: 'clips', label: 'follow and shake', kind: 'clip' as const }]
          : []),
      ];
    case 'object':
    case 'light':
      return propertyLanes(track);
    case 'fade':
      return [{ id: 'keys', label: 'opacity', kind: 'key' }];
    case 'marker':
      return [{ id: 'markers', label: '', kind: 'marker' }];
    default:
      return [{ id: 'clips', label: '', kind: 'clip' }];
  }
}

const propertyLanes = (track: SequenceTrack): Lane[] =>
  channelsOf(track).map(([name]) => ({ id: `key:${name}`, label: name, kind: 'key' }));

export function itemsOf(track: SequenceTrack | undefined, lane: string): SequenceItem[] {
  if (!track) return [];
  if (lane.startsWith('key:'))
    return (('properties' in track && track.properties?.[lane.slice(4)]) ||
      []) as unknown as SequenceItem[];
  return ((track as unknown as Record<string, unknown>)[lane] ?? []) as SequenceItem[];
}

export const itemAt = (file: SequenceFile, ref: ItemRef): SequenceItem | undefined =>
  itemsOf(file.tracks[ref.track], ref.lane)[ref.index];

/** Every item of the file, track after track. */
export function allItems(file: SequenceFile): ItemRef[] {
  return file.tracks.flatMap((track, t) =>
    lanesOf(track).flatMap((lane) =>
      itemsOf(track, lane.id).map((_, index) => ({ track: t, lane: lane.id, index })),
    ),
  );
}

function withItems(track: SequenceTrack, lane: string, items: SequenceItem[]): SequenceTrack {
  if (!lane.startsWith('key:')) return { ...track, [lane]: items } as unknown as SequenceTrack;
  const properties = 'properties' in track ? track.properties : {};
  return {
    ...track,
    properties: { ...properties, [lane.slice(4)]: items },
  } as unknown as SequenceTrack;
}

function withTrack(file: SequenceFile, index: number, track: SequenceTrack): SequenceFile {
  return { ...file, tracks: file.tracks.map((t, i) => (i === index ? track : t)) };
}

/** Changes items one by one (`null` removes), sorts each lane again and finds them where they went. */
function change(
  file: SequenceFile,
  refs: readonly ItemRef[],
  edit: (item: SequenceItem, ref: ItemRef) => SequenceItem | null,
): Edited {
  const lanes = new Map<string, ItemRef[]>();
  for (const ref of refs) {
    const key = `${ref.track}/${ref.lane}`;
    lanes.set(key, [...(lanes.get(key) ?? []), ref]);
  }
  const selection: ItemRef[] = [];
  for (const group of lanes.values()) {
    const { track, lane } = group[0]!;
    const touched = new Set<SequenceItem>();
    const items: SequenceItem[] = [];
    itemsOf(file.tracks[track], lane).forEach((item, index) => {
      const ref = group.find((r) => r.index === index);
      const next = ref ? edit(item, ref) : item;
      if (!next) return;
      if (ref) touched.add(next);
      items.push(next);
    });
    // Two keys of one property cannot share a time: the one that was moved stays.
    const single = lane.startsWith('key:') || lane === 'keys';
    const kept = items
      .filter(
        (item) =>
          !single ||
          touched.has(item) ||
          !items.some((o) => touched.has(o) && Math.abs(o.at - item.at) < 0.0005),
      )
      .sort((a, b) => a.at - b.at);
    file = withTrack(file, track, withItems(file.tracks[track]!, lane, kept));
    kept.forEach((item, index) => touched.has(item) && selection.push({ track, lane, index }));
  }
  return { file, selection };
}

/** Moves items together in time; none goes before 0. */
export function moveItems(file: SequenceFile, refs: readonly ItemRef[], by: number): Edited {
  const first = Math.min(...refs.map((r) => itemAt(file, r)?.at ?? Infinity));
  const delta = Math.max(-first, by);
  return change(file, refs, (item) => ({ ...item, at: round(item.at + delta) }));
}

/** Drags an edge of clips; their other edge stays. Items without a length stay as they are. */
export function trimItems(
  file: SequenceFile,
  refs: readonly ItemRef[],
  edge: 'start' | 'end',
  by: number,
): Edited {
  return change(file, refs, (item, ref) => {
    if (!hasLength(file.tracks[ref.track]!, ref.lane)) return item;
    const duration = item.duration ?? defaultLength(file.tracks[ref.track]!);
    if (edge === 'end') return { ...item, duration: round(Math.max(MIN_CLIP, duration + by)) };
    const end = item.at + duration;
    const at = round(Math.min(end - MIN_CLIP, Math.max(0, item.at + by)));
    return { ...item, at, duration: round(end - at) };
  });
}

export const removeItems = (file: SequenceFile, refs: readonly ItemRef[]): Edited => ({
  ...change(file, refs, () => null),
  selection: [],
});

/** Gives fields to items; `undefined` takes a field away. */
export function updateItems(
  file: SequenceFile,
  refs: readonly ItemRef[],
  fields: Record<string, unknown>,
): Edited {
  return change(file, refs, (item) => {
    const next = { ...item, ...fields };
    for (const key of Object.keys(next)) if (next[key] === undefined) delete next[key];
    if (typeof next.at === 'number') next.at = round(Math.max(0, next.at));
    return next;
  });
}

export function addItem(
  file: SequenceFile,
  track: number,
  lane: string,
  item: SequenceItem,
): Edited {
  const fresh = { ...item, at: round(Math.max(0, item.at)) };
  const items = [...itemsOf(file.tracks[track], lane), fresh];
  const added = withTrack(file, track, withItems(file.tracks[track]!, lane, items));
  return change(added, [{ track, lane, index: items.length - 1 }], (i) => i);
}

/** `true` when items of the lane have two edges to drag. */
export function hasLength(track: SequenceTrack, lane: string): boolean {
  return lane === 'clips' && track.type !== 'music';
}

/** Length drawn for a clip that has none in the file (a sound plays to its end). */
export const defaultLength = (track: SequenceTrack): number =>
  track.type === 'animation' ? 1 : 0.5;

/** Value of a key lane at a time, or what the property is now when no key was reached. */
export function valueAt(
  file: SequenceFile,
  track: number,
  lane: string,
  time: number,
  now?: SequenceValue,
): SequenceValue | undefined {
  const keys = itemsOf(file.tracks[track], lane) as unknown as SequenceKey[];
  return keysAt(keys, time, now) ?? keys[0]?.value ?? now;
}

/** A key at a time: changes the one that is there, else adds one. */
export function setKey(
  file: SequenceFile,
  track: number,
  property: string,
  time: number,
  value: SequenceValue,
): Edited {
  const lane = file.tracks[track]?.type === 'fade' ? 'keys' : `key:${property}`;
  const index = itemsOf(file.tracks[track], lane).findIndex((k) => Math.abs(k.at - time) < 0.0005);
  return index >= 0
    ? updateItems(file, [{ track, lane, index }], { value })
    : addItem(file, track, lane, { at: time, value });
}

// ——— Tracks ———

/** A new track with something on it already, so that there is something to drag. */
export function newTrack(
  type: SequenceTrack['type'],
  options: {
    at: number;
    target?: string;
    /** Values the target has now. */
    values?: Record<string, SequenceValue>;
    animation?: string;
    audio?: string;
    marker?: string;
  },
): SequenceTrack {
  const { target = 'Hero', values = {} } = options;
  const at = round(options.at);
  switch (type) {
    case 'camera':
      return {
        type,
        properties: {
          x: [{ at, value: round(Number(values.x ?? 0)) }],
          y: [{ at, value: round(Number(values.y ?? 0)) }],
          zoom: [{ at, value: round(Number(values.zoom ?? 1)) }],
        },
      };
    case 'object':
      return {
        type,
        target,
        properties: {
          x: [{ at, value: round(Number(values.x ?? 0)) }],
          y: [{ at, value: round(Number(values.y ?? 0)) }],
        },
      };
    case 'light':
      return {
        type,
        target,
        properties: { intensity: [{ at, value: round(Number(values.intensity ?? 1)) }] },
      };
    case 'animation':
      return { type, target, clips: [{ at, duration: 1, play: options.animation ?? 'idle' }] };
    case 'sound':
      return { type, clips: [{ at, sound: options.audio ?? 'sound' }] };
    case 'music':
      return { type, clips: [{ at, music: options.audio ?? 'music', fade: 1 }] };
    case 'dialogue':
      return { type, clips: [{ at, duration: 2, text: 'A line of dialogue.' }] };
    case 'fade':
      return {
        type,
        keys: [
          { at, value: 1 },
          { at: round(at + 1), value: 0 },
        ],
      };
    case 'marker':
      return { type, markers: [{ at, call: options.marker ?? 'doSomething' }] };
  }
}

/** A new item for a lane at a time, with the values of its neighbours. */
export function newItem(
  file: SequenceFile,
  track: number,
  lane: string,
  at: number,
  now?: SequenceValue,
): SequenceItem {
  const before = itemsOf(file.tracks[track], lane).findLast((i) => i.at <= at);
  if (lane.startsWith('key:') || lane === 'keys') {
    const value = valueAt(file, track, lane, at, now) ?? 0;
    return { at, value: typeof value === 'number' ? round(value) : value };
  }
  if (before) {
    const { duration, ...rest } = before;
    return { ...rest, at, ...(duration !== undefined && { duration }) };
  }
  const fresh = newTrack(file.tracks[track]!.type, { at });
  if (fresh.type === 'camera') return { at, duration: 0.5, shake: 6 };
  return itemsOf(fresh, lane)[0] ?? { at };
}

export function addTrack(file: SequenceFile, track: SequenceTrack): Edited {
  const index = file.tracks.length;
  const next = { ...file, tracks: [...file.tracks, track] };
  const lane = lanesOf(track)[0];
  return { file: next, selection: lane ? [{ track: index, lane: lane.id, index: 0 }] : [] };
}

export const removeTrack = (file: SequenceFile, index: number): SequenceFile => ({
  ...file,
  tracks: file.tracks.filter((_, i) => i !== index),
});

export function moveTrack(file: SequenceFile, index: number, to: number): SequenceFile {
  const tracks = [...file.tracks];
  const [track] = tracks.splice(index, 1);
  tracks.splice(Math.max(0, Math.min(tracks.length, to)), 0, track!);
  return { ...file, tracks };
}

/** Gives fields to a track; `undefined` takes a field away. */
export function updateTrack(
  file: SequenceFile,
  index: number,
  fields: Record<string, unknown>,
): SequenceFile {
  const next = { ...file.tracks[index], ...fields } as Record<string, unknown>;
  for (const key of Object.keys(next)) if (next[key] === undefined) delete next[key];
  return withTrack(file, index, next as unknown as SequenceTrack);
}

export function removeProperty(file: SequenceFile, track: number, property: string): SequenceFile {
  const old = file.tracks[track]!;
  const properties = { ...('properties' in old && old.properties) };
  delete properties[property];
  return updateTrack(file, track, { properties });
}

/** What a track shows in its header. */
export function trackTitle(track: SequenceTrack): string {
  if (track.name) return track.name;
  if ('target' in track)
    return track.type === 'animation' ? `${track.target} animation` : track.target;
  return {
    camera: 'Camera',
    sound: 'Sound',
    music: 'Music',
    dialogue: 'Dialogue',
    fade: 'Fade',
    marker: 'Markers',
  }[track.type];
}

/** Text drawn on a clip or beside a marker. */
export function itemTitle(track: SequenceTrack, item: SequenceItem): string {
  const { play, sound, music, text, call, follow, shake, value } = item;
  if (track.type === 'camera' && (follow || shake !== undefined))
    return follow ? `follow ${String(follow)}` : `shake ${String(shake)}`;
  if (music === null) return 'stop the music';
  const said = play ?? sound ?? music ?? text ?? call ?? value;
  return said === undefined ? 'from where it is' : String(said as string);
}

// ——— Copy and paste ———

export interface Copied {
  kind: 'blacklight-sequence';
  items: { type: SequenceTrack['type']; track: number; lane: string; item: SequenceItem }[];
}

export function copyItems(file: SequenceFile, refs: readonly ItemRef[]): Copied {
  const items = refs.flatMap((ref) => {
    const item = itemAt(file, ref);
    return item
      ? [{ type: file.tracks[ref.track]!.type, track: ref.track, lane: ref.lane, item }]
      : [];
  });
  return { kind: 'blacklight-sequence', items };
}

/**
 * Puts copied items back with the first one at `at`: on `onto` when it takes them (a track selected
 * by hand), else on the track they came from, else on the first track of their type. Items no track
 * takes are left out.
 */
export function pasteItems(file: SequenceFile, copied: Copied, at: number, onto?: number): Edited {
  const first = Math.min(...copied.items.map((i) => i.item.at));
  const added: { track: number; lane: string; item: SequenceItem }[] = [];
  for (const { type, track, lane, item } of copied.items) {
    const takes = (i: number | undefined) => i !== undefined && file.tracks[i]?.type === type;
    const single = new Set(copied.items.map((i) => i.track)).size === 1;
    const to =
      single && takes(onto)
        ? onto!
        : takes(track)
          ? track
          : file.tracks.findIndex((t) => t.type === type);
    if (to < 0) continue;
    const pasted = { ...item, at: round(at + item.at - first) };
    file = withTrack(
      file,
      to,
      withItems(file.tracks[to]!, lane, [...itemsOf(file.tracks[to], lane), pasted]),
    );
    added.push({ track: to, lane, item: pasted });
  }
  const refs = added.map(({ track, lane, item }) => ({
    track,
    lane,
    index: itemsOf(file.tracks[track], lane).indexOf(item),
  }));
  return change(file, refs, (item) => ({ ...item }));
}

// ——— Time ———

/** Steps of the ruler in seconds: the smallest one whose marks are `min` pixels apart. */
export function rulerStep(pixelsPerSecond: number, min = 64): number {
  const steps = [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];
  return steps.find((s) => s * pixelsPerSecond >= min) ?? 600;
}

/**
 * Snaps times that move together: the closest edge of another item, the playhead or a line of the
 * ruler within `reach` seconds. Gives the correction and the time of the line to show.
 */
export function snapTimes(
  moving: readonly number[],
  fixed: readonly number[],
  grid: number,
  reach: number,
): { by: number; line?: number } {
  let best: { by: number; line?: number } = { by: 0 };
  let distance = reach;
  for (const time of moving) {
    for (const line of [...fixed, Math.round(time / grid) * grid]) {
      // Things people placed win over the ruler when both are as close.
      if (line < 0 || Math.abs(line - time) >= distance) continue;
      distance = Math.abs(line - time);
      best = { by: line - time, line: round(line) };
    }
  }
  return best;
}

/** Edges of every item that is not moving, for {@link snapTimes}. */
export function edges(file: SequenceFile, except: readonly ItemRef[] = []): number[] {
  const skipped = new Set(except.map(refId));
  const out = new Set<number>([0]);
  for (const ref of allItems(file)) {
    if (skipped.has(refId(ref))) continue;
    const item = itemAt(file, ref)!;
    out.add(item.at);
    if (item.duration) out.add(round(item.at + item.duration));
  }
  return [...out];
}

/** `1:02.50`, for the playhead and the ruler. */
export function clock(time: number, digits = 2): string {
  const total = Math.max(0, Number(time.toFixed(digits)));
  const minutes = Math.floor(total / 60);
  const seconds = (total - minutes * 60).toFixed(digits).padStart(digits ? digits + 3 : 2, '0');
  return `${minutes}:${seconds}`;
}

/** Points of an easing curve in a unit box (y up), for an SVG path. */
export function easePath(ease: SequenceEase | undefined, steps = 48): [number, number][] {
  return Array.from({ length: steps + 1 }, (_, i) => [i / steps, easeAt(ease, i / steps)]);
}

/** Length of the timeline to draw: the sequence and some room to go on. */
export const shownLength = (file: SequenceFile): number =>
  Math.max(5, Math.ceil((sequenceDuration(file) + 1) * 1.15));
