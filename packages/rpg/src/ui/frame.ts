import { computed, type ComputedRef, type CSSProperties } from 'vue';
import { useUiRuntime } from '@blacklight/ui';

/** Size the screens are drawn for; on a bigger window they grow, on a smaller one they reflow. */
const DESIGN = { width: 1280, height: 720 };
/** CSS pixels per layout pixel never go under this, so 18 px text stays at 16 px on a phone. */
const SMALLEST = 0.9;
/** Except in a window smaller than any phone (a preview): small text beats a cut screen. */
const LEAST = { width: 340, height: 380 };

/**
 * Style of a root element that fills the visible window and keeps its text readable at any size.
 * The UI layer scales screens with the game's design resolution, which on a 360 px wide phone makes
 * a 24 px label 7 px high. Inside this root, lengths are layout pixels: a 1920×1080 window shows
 * 1280×720 of them, a 360×740 phone 400×822. Lay it out with container queries.
 *
 * The safe area (notches, system bars) is in `--rpg-safe-top`, `-right`, `-bottom` and `-left`.
 *
 * @example
 * ```vue
 * <script setup lang="ts">
 * import { useScreenFrame } from '@blacklight/rpg/ui';
 * const frame = useScreenFrame();
 * </script>
 * <template>
 *   <div :style="frame"><main class="shop">…</main></div>
 * </template>
 * <style>
 * @container rpg-frame (width < 640px) { .shop { flex-direction: column; } }
 * </style>
 * ```
 */
export function useScreenFrame(): ComputedRef<CSSProperties> {
  const runtime = useUiRuntime();
  const { frame, safeArea } = runtime;
  return computed(() => {
    const scale = frame.scale || 1;
    const width = frame.width + 2 * frame.bleedX;
    const height = frame.height + 2 * frame.bleedY;
    const fit = Math.min((width * scale) / DESIGN.width, (height * scale) / DESIGN.height);
    const readable = Math.min(
      SMALLEST,
      (width * scale) / LEAST.width,
      (height * scale) / LEAST.height,
    );
    const zoom = (Math.max(readable, fit) / scale) * runtime.scale.value;
    const side = (value: number) => `${Math.max(0, value) / zoom}px`;
    return {
      position: 'absolute',
      left: `${-frame.bleedX}px`,
      top: `${-frame.bleedY}px`,
      width: `${width / zoom}px`,
      height: `${height / zoom}px`,
      transform: `scale(${zoom})`,
      transformOrigin: '0 0',
      containerName: 'rpg-frame',
      containerType: 'size',
      '--rpg-zoom': String(zoom),
      '--rpg-safe-top': side(safeArea.y + frame.bleedY),
      '--rpg-safe-left': side(safeArea.x + frame.bleedX),
      '--rpg-safe-right': side(width - frame.bleedX - (safeArea.x + safeArea.width)),
      '--rpg-safe-bottom': side(height - frame.bleedY - (safeArea.y + safeArea.height)),
    };
  });
}
