import { DMath, GameObject, Random } from '@blacklight/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  clearFade,
  easeAt,
  keysAt,
  parseSequence,
  playSequence,
  registerSequences,
  sequenceDuration,
  sequencesOf,
  setupSequencer,
  type SequenceDialogue,
  type SequenceFile,
  type SequenceTrack,
} from '../src/index';
import { outcome, scene, Walker } from './helpers';

afterEach(() => vi.restoreAllMocks());

class Box extends GameObject {
  static override objectName = 'Box';
  speed = 0;
  label2 = 'none';
}
const file = (...tracks: SequenceTrack[]): SequenceFile => ({ tracks });

describe('format', () => {
  it('blends numbers and colors, and changes other values at their key', () => {
    const line = [
      { at: 1, value: 10, ease: 'linear' as const },
      { at: 3, value: 30 },
    ];
    expect(keysAt(line, 0.5)).toBeUndefined();
    expect(keysAt(line, 2)).toBe(20);
    expect(keysAt(line, 9)).toBe(30);
    expect(
      keysAt(
        [
          { at: 0, value: '#000000', ease: 'linear' },
          { at: 1, value: '#ff8000' },
        ],
        0.5,
      ),
    ).toBe('#804000');
    expect(
      keysAt(
        [
          { at: 0, value: true },
          { at: 1, value: false },
        ],
        0.9,
      ),
    ).toBe(true);
    expect(
      keysAt(
        [
          { at: 0, value: 1, ease: 'hold' },
          { at: 1, value: 2 },
        ],
        0.99,
      ),
    ).toBe(1);
    expect(
      keysAt(
        [
          { at: 0, ease: 'linear' },
          { at: 1, value: 8 },
        ],
        0.5,
        4,
      ),
    ).toBe(6);
  });

  it('eases like tween()', async () => {
    const motion = await import('../../core/node_modules/motion');
    for (const name of [
      'easeIn',
      'easeOut',
      'easeInOut',
      'backIn',
      'backOut',
      'backInOut',
      'circIn',
      'circOut',
      'circInOut',
      'anticipate',
    ] as const)
      for (let t = 0; t <= 1; t += 0.05)
        expect(easeAt(name, t), `${name} ${t}`).toBeCloseTo(motion[name](t), 3);
    expect(easeAt('hold', 0.999)).toBe(0);
    expect(easeAt(undefined, 1)).toBe(1);
  });

  it('measures, sorts and explains what is wrong', () => {
    const parsed = parseSequence({
      tracks: [
        {
          type: 'fade',
          keys: [
            { at: 2, value: 1 },
            { at: 0, value: 0 },
          ],
        },
      ],
    });
    expect(parsed.tracks[0]).toMatchObject({ keys: [{ at: 0 }, { at: 2 }] });
    expect(sequenceDuration(parsed)).toBe(2);
    expect(
      sequenceDuration(file({ type: 'sound', clips: [{ at: 1, duration: 4, sound: 'a' }] })),
    ).toBe(5);
    expect(() => parseSequence({})).toThrow(/\.sequence\.json/);
    expect(() => parseSequence({ tracks: [{ type: 'camra' }] })).toThrow(/Track 0 .*camera/);
    expect(() => parseSequence({ tracks: [{ type: 'object', properties: {} }] })).toThrow(/target/);
    expect(() => parseSequence({ tracks: [{ type: 'fade', keys: [{ at: -1 }] }] })).toThrow(/"at"/);
  });
});

describe('player', () => {
  it('moves an object from where it is, then lets go of it', async () => {
    const s = scene();
    const box = s.spawn(Box, { x: 100 });
    const player = playSequence(
      s,
      file(
        {
          type: 'object',
          target: 'Box',
          properties: {
            x: [
              { at: 0, ease: 'linear' },
              { at: 1, value: 220 },
            ],
            'scale.x': [{ at: 0.5, value: 2 }],
          },
        },
        { type: 'marker', markers: [{ at: 2, call: 'end' }] },
      ),
      { markers: { end: () => {} } },
    );
    expect(sequencesOf(s)).toEqual([player]);
    s.tick(31);
    expect(box.x).toBeCloseTo(160);
    expect(box.scale.x).toBe(2);
    s.tick(31);
    expect(box.x).toBe(220);
    box.x = 5;
    s.tick(5);
    expect(box.x).toBe(5);
    s.tick(60);
    await expect(player.finished).resolves.toBe('ended');
    expect(sequencesOf(s)).toEqual([]);
  });

  it('lasts its duration in fixed steps', () => {
    const s = scene();
    let end = '';
    playSequence(s, { duration: 1, tracks: [] }, { onEnd: (how) => (end = how) });
    s.tick(60);
    expect(end).toBe('');
    s.tick(1);
    expect(end).toBe('ended');
  });

  it('pauses, resumes, stops', async () => {
    const s = scene();
    const box = s.spawn(Box);
    const player = playSequence(
      s,
      file({
        type: 'object',
        target: 'Box',
        properties: {
          x: [
            { at: 0, value: 0, ease: 'linear' },
            { at: 1, value: 60 },
          ],
        },
      }),
    );
    s.tick(11);
    player.pause();
    s.tick(30);
    expect(box.x).toBeCloseTo(10);
    player.resume();
    s.tick(10);
    expect(box.x).toBeCloseTo(20);
    player.stop();
    s.tick(10);
    expect(box.x).toBeCloseTo(20);
    await expect(player.finished).resolves.toBe('stopped');
  });

  it('calls markers once, in order, and takes a pause from them', () => {
    const s = scene();
    const calls: unknown[] = [];
    const player = playSequence(
      s,
      file({
        type: 'marker',
        markers: [
          { at: 0.5, call: 'b', data: { n: 2 } },
          { at: 0, call: 'a' },
        ],
      }),
      {
        markers: {
          a: ({ name, skipping }) => calls.push([name, skipping]),
          b: ({ data, player }) => (calls.push(data), player.pause()),
        },
      },
    );
    s.tick(100);
    expect(calls).toEqual([['a', false], { n: 2 }]);
    expect(player.done).toBe(false);
    player.resume();
    s.tick(2);
    expect(player.done).toBe(true);
    expect(calls).toHaveLength(2);
  });

  it('warns once about what it does not find, and goes on', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const s = scene();
    s.spawn(Box);
    const player = playSequence(
      s,
      file(
        {
          type: 'object',
          target: 'ghost',
          properties: {
            x: [
              { at: 0, value: 1 },
              { at: 1, value: 2 },
            ],
          },
        },
        {
          type: 'object',
          target: 'Box',
          properties: {
            hat: [
              { at: 0, value: 1 },
              { at: 1, value: 2 },
            ],
          },
        },
        { type: 'marker', markers: [{ at: 0, call: 'opnGate' }] },
        { type: 'dialogue', clips: [{ at: 0, duration: 0.2, text: 'Hi' }] },
      ),
      { markers: { openGate: () => {} } },
    );
    s.tick(70);
    expect(player.done).toBe(true);
    const said = warn.mock.calls.map(([m]) => String(m)).join('\n');
    expect(warn).toHaveBeenCalledTimes(4);
    expect(said).toContain('No object "ghost"');
    expect(said).toContain('no property "hat"');
    expect(said).toContain('Did you mean "openGate"');
    expect(said).toContain('sequenceDialogue');
  });

  it("stops an object's own code while it has control, and plays its animations", () => {
    class Hero extends Walker {
      static override objectName = 'Hero';
      override update() {
        this.x += 7;
        this.play('idle');
      }
    }
    for (const first of [true, false]) {
      const s = scene();
      const early = first ? s.spawn(Hero) : undefined;
      const sequence = file(
        {
          type: 'object',
          target: 'hero',
          takeControl: true,
          properties: {
            x: [
              { at: 0, value: 0 },
              { at: 0.5, value: 50 },
            ],
          },
        },
        { type: 'animation', target: 'hero', clips: [{ at: 0, play: 'walk' }] },
      );
      const steps: string[] = [];
      const holder = { hero: early } as { hero?: Hero };
      const late = first ? undefined : new Hero();
      if (late) s.add(late);
      const hero = (holder.hero ??= late)!;
      hero.onFrame('step', () => steps.push('step'));
      playSequence(s, sequence, { objects: { hero } });
      s.tick(20);
      expect(hero.animation).toBe('walk');
      expect(steps).toEqual(['step']);
      s.tick(10);
      expect(hero.x).toBeLessThan(50);
      s.tick(3);
      expect(hero.x).toBeGreaterThan(50);
      expect(hero.animation).toBe('idle');
    }
  });

  it('moves the camera and follows again what it followed', () => {
    const s = scene();
    const box = s.spawn(Box, { x: 500, y: 300 });
    const other = s.spawn(Walker, { x: 50, y: 60 });
    s.camera.follow(box, { lerp: 0.5 });
    playSequence(
      s,
      file({
        type: 'camera',
        properties: {
          x: [
            { at: 0, value: 10 },
            { at: 0.5, value: 20 },
          ],
          angle: [{ at: 0, value: 90 }],
          zoom: [{ at: 0, value: 2 }],
        },
        clips: [{ at: 1, duration: 1, follow: 'Walker', lerp: 1 }],
      }),
    );
    s.tick(31);
    expect(s.camera.following).toBeUndefined();
    expect(s.camera.x).toBe(20);
    expect(s.camera.rotation).toBeCloseTo(Math.PI / 2);
    s.tick(40);
    expect(s.camera.following).toBe(other);
    expect(s.camera.x).toBe(50);
    s.tick(60);
    expect(s.camera.following).toBe(box);
    expect(s.camera.followSettings).toEqual({ lerp: 0.5 });
  });

  it('plays animations, sounds and music', () => {
    const s = scene();
    const walker = s.spawn(Walker);
    playSequence(
      s,
      file(
        {
          type: 'animation',
          target: 'Walker',
          clips: [{ at: 0, duration: 0.5, play: 'walk', speed: 2, then: 'idle' }],
        },
        {
          type: 'sound',
          clips: [
            { at: 0.1, sound: 'door' },
            { at: 0.2, sound: 'wind', loop: true },
            { at: 0.2, duration: 0.2, sound: 'bell' },
          ],
        },
        {
          type: 'music',
          clips: [
            { at: 0.3, music: 'theme' },
            { at: 0.6, music: null },
          ],
        },
      ),
    );
    s.tick(5);
    expect([walker.animation, walker.animator!.speed]).toEqual(['walk', 2]);
    s.tick(40);
    expect([walker.animation, walker.animator!.speed]).toEqual(['idle', 1]);
    expect(s.log).toEqual([
      'play door',
      'play wind',
      'play bell',
      'music theme',
      'stop bell',
      'music stop',
      'stop wind',
    ]);
  });

  it('keeps the cover when it ends on it', () => {
    const s = scene();
    playSequence(
      s,
      file({
        type: 'fade',
        color: '#102030',
        keys: [
          { at: 0, value: 0 },
          { at: 0.2, value: 1 },
        ],
      }),
    );
    s.tick(30);
    const cover = s.find('SequenceFade')!;
    expect([cover.alpha, cover.parent === s.hud]).toEqual([1, true]);
    clearFade(s);
    expect(s.find('SequenceFade')).toBeUndefined();
  });

  it('starts from a time with the state it has there', () => {
    const s = scene();
    const box = s.spawn(Box);
    const calls: boolean[] = [];
    const player = playSequence(
      s,
      file(
        {
          type: 'object',
          target: 'Box',
          properties: {
            x: [
              { at: 0, value: 0, ease: 'linear' },
              { at: 1, value: 100 },
            ],
          },
        },
        { type: 'sound', clips: [{ at: 0.1, sound: 'door' }] },
        {
          type: 'marker',
          markers: [
            { at: 0.1, call: 'm' },
            { at: 0.9, call: 'm' },
          ],
        },
      ),
      { from: 0.5, markers: { m: ({ skipping }) => calls.push(skipping) } },
    );
    expect(box.x).toBeCloseTo(50);
    expect(player.time).toBeCloseTo(0.5);
    s.tick(40);
    expect(calls).toEqual([true, false]);
    expect(s.log).toEqual([]);
  });
});

describe('names', () => {
  it('finds sequences by name, the scene first, and applies a saved file at once', () => {
    const s = scene();
    const box = s.spawn(Box);
    const make = (to: number) =>
      file({
        type: 'object',
        target: 'Box',
        properties: {
          x: [
            { at: 0, value: 0, ease: 'linear' },
            { at: 1, value: to },
          ],
        },
      });
    registerSequences({
      'scenes/test/intro.sequence.json': make(60),
      'scenes/other/intro.sequence.json': make(1),
    });
    const player = playSequence(s, 'intro');
    expect(player.sequence).toBe('scenes/test/intro');
    s.tick(31);
    expect(box.x).toBeCloseTo(30);
    registerSequences({ 'scenes/test/intro.sequence.json': make(120) });
    s.tick(1);
    expect(box.x).toBeCloseTo(62);
    expect(() => playSequence(s, 'nope')).toThrow(/nope\.sequence\.json/);
  });
});

/** A dialogue window without a screen. */
function dialogue() {
  const open: { text: string; read: boolean }[] = [];
  const log: string[] = [];
  const api: SequenceDialogue = {
    show: ({ text }) => {
      const line = { text, read: false };
      open.push(line);
      log.push(`show ${text}`);
      return {
        get read() {
          return line.read;
        },
        close: () => (open.splice(open.indexOf(line), 1), log.push(`close ${text}`)),
      };
    },
  };
  return { api, open, log };
}

describe('dialogue', () => {
  const lines = file(
    {
      type: 'dialogue',
      clips: [
        { at: 0, duration: 0.5, text: 'one' },
        { at: 0.5, duration: 0.5, text: 'two', voice: 'v2', wait: false },
      ],
    },
    { type: 'marker', markers: [{ at: 1.2, call: 'm' }] },
  );

  it('waits for the player at the end of a line', () => {
    const s = scene();
    const d = dialogue();
    const player = playSequence(s, lines, { dialogue: d.api, markers: { m: () => {} } });
    s.tick(200);
    expect(player.time).toBeCloseTo(0.5);
    d.open[0]!.read = true;
    s.tick(5);
    expect(d.open.map((l) => l.text)).toEqual(['two']);
    s.tick(60);
    expect(player.done).toBe(true);
    expect(d.log).toEqual(['show one', 'show two', 'close one', 'close two']);
    expect(s.log).toEqual(['play v2', 'stop v2']);
  });

  it('skips lines, and brings one back after a restore', () => {
    const s = scene();
    const d = dialogue();
    setupSequencer(s, { dialogue: d.api, markers: { m: () => {} } });
    const player = playSequence(s, lines);
    s.tick(10);
    const saved = s.snapshot();
    player.skip();
    s.tick(1);
    expect(player.done).toBe(true);
    expect(d.open).toEqual([]);
    s.restore(saved);
    const again = sequencesOf(s)[0]!;
    expect(again).not.toBe(player);
    s.tick(2);
    expect(d.open.map((l) => l.text)).toEqual(['one']);
    d.open[0]!.read = true;
    s.tick(100);
    expect(again.done).toBe(true);
  });
});

// The promise of SEQ-03, on random sequences.
describe('skipping is watching', () => {
  const EASES = [
    'linear',
    'easeInOut',
    'backOut',
    'circIn',
    'anticipate',
    'hold',
    [0.2, 0, 0, 1],
  ] as const;

  function randomSequence(r: Random): SequenceFile {
    const at = () => Math.round(r.float(0, 2.5) * 100) / 100;
    const keys = (low: number, high: number) =>
      Array.from({ length: r.int(1, 4) }, () => ({
        at: at(),
        ...(r.next() > 0.25 && { value: Math.round(r.float(low, high)) }),
        ease: r.pick(EASES) as 'linear',
      }));
    const tracks: SequenceTrack[] = [];
    for (let i = r.int(2, 7); i > 0; i--)
      tracks.push(
        r.pick<() => SequenceTrack>([
          () => ({
            type: 'object',
            target: 'Box',
            takeControl: r.next() > 0.5,
            properties: {
              x: keys(0, 600),
              y: keys(0, 300),
              speed: keys(0, 9),
              label2: [{ at: at(), value: 'a' }],
            },
          }),
          () => ({
            type: 'object',
            target: 'Walker',
            properties: {
              x: keys(0, 600),
              alpha: keys(0, 1),
              visible: [{ at: at(), value: false }],
            },
          }),
          () => ({
            type: 'camera',
            after: r.pick(['return', 'stay'] as const),
            properties: { x: keys(0, 900), zoom: keys(1, 3), angle: keys(-90, 90) },
          }),
          () => ({
            type: 'camera',
            clips: [{ at: at(), duration: at(), follow: 'Walker', lerp: 0.2 }],
          }),
          () => ({
            type: 'animation',
            target: 'Walker',
            clips: [
              { at: at(), play: 'walk', duration: 0.4, then: 'idle' },
              { at: at(), play: 'wave', speed: 1.5 },
            ],
          }),
          () => ({
            type: 'music',
            clips: [
              { at: at(), music: 'a' },
              { at: at(), music: r.pick(['b', null]) },
            ],
          }),
          () => ({ type: 'fade', color: '#223344', keys: keys(0, 1) }),
          () => ({ type: 'dialogue', clips: [{ at: at(), duration: 0.3, text: 'hm' }] }),
          () => ({
            type: 'marker',
            markers: [
              { at: at(), call: 'bump' },
              { at: at(), call: 'bump' },
            ],
          }),
        ])(),
      );
    return { tracks };
  }

  function play(sequence: SequenceFile, skipAfter: number | undefined, restoreAt?: number) {
    const s = scene();
    const before = s.spawn(Box, { x: 11, y: 22 });
    s.spawn(Walker, { x: 33, y: 44 });
    s.camera.follow(before, { lerp: 0.1 });
    const bumps: string[] = [];
    const player = playSequence(s, sequence, {
      dialogue: { show: () => ({ read: true, close: () => {} }) },
      markers: {
        bump: ({ scene }) => (((scene.find('Box') as Box).speed += 1), bumps.push('bump')),
      },
    });
    for (let i = 0; sequencesOf(s).length > 0 && i < 1000; i++) {
      if (i === skipAfter) player.skip();
      if (i === restoreAt) {
        const saved = s.snapshot();
        s.tick(25);
        // Through text: what a save on disk keeps.
        s.restore({
          ...(JSON.parse(JSON.stringify({ ...saved, memory: undefined })) as typeof saved),
          memory: saved.memory,
        });
      }
      s.tick();
    }
    const state = outcome(s);
    // An animation no track plays goes on by itself: it is not the sequence's.
    if (!sequence.tracks.some((t) => t.type === 'animation'))
      for (const object of state.objects) delete object.animation;
    return { ...state, bumps: restoreAt === undefined ? bumps.length : undefined };
  }

  it('leaves the same final state, whenever the player skips', () => {
    for (let seed = 0; seed < 150; seed++) {
      const r = new Random(`skip-${seed}`);
      const sequence = randomSequence(r);
      const watched = play(sequence, undefined);
      expect(play(sequence, 0), `seed ${seed}, at once`).toEqual(watched);
      const when = r.int(1, 120);
      expect(play(sequence, when), `seed ${seed}, after ${when} steps`).toEqual(watched);
    }
  });

  it('goes on the same way after a snapshot', () => {
    for (let seed = 0; seed < 60; seed++) {
      const r = new Random(`restore-${seed}`);
      const sequence = randomSequence(r);
      const plain = play(sequence, undefined);
      const back = play(sequence, undefined, r.int(1, 100));
      expect(back.camera, `seed ${seed}`).toEqual(plain.camera);
      expect(back.objects, `seed ${seed}`).toEqual(plain.objects);
    }
  });

  it('uses no function that differs between engines', () => {
    const sin = vi.spyOn(Math, 'sin');
    const pow = vi.spyOn(Math, 'pow');
    for (const ease of EASES) easeAt(ease as 'linear', 0.3);
    expect(sin.mock.calls.length + pow.mock.calls.length).toBe(0);
    expect(easeAt('anticipate', 0.75)).toBeCloseTo((2 - DMath.pow(2, -5)) / 2, 12);
  });
});
