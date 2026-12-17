// REP-03: the last seconds of the game as a video, only when asked.
import { describe, expect, it, vi } from 'vitest';
import { Graphics } from '../../src/objects/basic';
import { clipSupported, recordClips, saveFile } from '../../src/replay-clip';
import { Scene } from '../../src/scene';
import { scenes, startGame } from './helpers';

class Moving extends Scene {
  override create(): void {
    const dot = this.spawn(Graphics, { x: 20, y: 90 });
    dot.draw.circle(0, 0, 20).fill(0xff0000);
    this.every(16, () => (dot.x = (dot.x + 3) % 320));
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Plays a video to its end and gives its size, its length and how many different pictures it showed. */
async function watch(blob: Blob) {
  const video = document.createElement('video');
  video.muted = true;
  video.src = URL.createObjectURL(blob);
  const pictures = new Set<string>();
  const canvas = new OffscreenCanvas(64, 36);
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  await video.play();
  while (!video.ended) {
    context.drawImage(video, 0, 0, 64, 36);
    pictures.add(context.getImageData(0, 0, 64, 36).data.join());
    await sleep(30);
  }
  return { width: video.videoWidth, seconds: video.currentTime, pictures: pictures.size };
}

describe('clips', () => {
  it('keeps the last seconds and gives a video that plays', async () => {
    expect(clipSupported()).toBe(true);
    const game = await startGame({ scenes: scenes({ main: Moving }) });
    const clips = recordClips(game, { seconds: 1 });
    await sleep(3300);
    const clip = (await clips.take())!;
    // Filming went on for 3.3 s: only the end is kept.
    expect(clip.duration).toBeGreaterThanOrEqual(1);
    expect(clip.duration).toBeLessThan(2.6);
    expect(clip.blob.type).toBe(`video/${clip.extension}`);
    const seen = await watch(clip.blob);
    expect(seen.width).toBe(game.app.canvas.width);
    expect(seen.seconds).toBeGreaterThan(0.7);
    expect(seen.seconds).toBeLessThan(3);
    expect(seen.pictures).toBeGreaterThan(5);
    // Filming goes on after a clip.
    await sleep(300);
    expect((await clips.take())!.blob.size).toBeGreaterThan(0);
    clips.stop();
    expect(await clips.take()).toBeUndefined();
    clips.stop();
  }, 30_000);

  it('refuses a length that means nothing', async () => {
    const game = await startGame({ scenes: scenes({ main: Moving }) });
    expect(() => recordClips(game, { seconds: 0 })).toThrow(/above 0/);
  });

  it('says so where the platform cannot film', async () => {
    const game = await startGame({ scenes: scenes({ main: Moving }) });
    const real = globalThis.MediaRecorder;
    vi.stubGlobal('MediaRecorder', undefined);
    expect(clipSupported()).toBe(false);
    expect(() => recordClips(game)).toThrow(/clipSupported/);
    vi.stubGlobal('MediaRecorder', real);
  });

  it('downloads a file under the name given', async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    await saveFile(new Blob(['x'], { type: 'text/plain' }), 'run.json');
    expect((click.mock.contexts[0] as HTMLAnchorElement).download).toBe('run.json');
    click.mockRestore();
  });
});
