<script setup lang="ts">
// Placeholder art, drawn here so a game runs before its sprites exist. Shape and color come from the
// definition's name: the same enemy always looks the same.
import { computed } from 'vue';

const props = defineProps<{
  /** Definition name (or any text): picks shape and color. */
  seed: string;
  side: 'party' | 'enemies';
}>();

const hash = computed(() => {
  let h = 2166136261;
  for (const char of props.seed) h = Math.imul(h ^ char.codePointAt(0)!, 16777619);
  return h >>> 0;
});
const hue = computed(() => hash.value % 360);
const shape = computed(() => (hash.value >>> 9) % 4);
const colors = computed(() => ({
  '--a': `oklch(0.72 0.13 ${hue.value})`,
  '--b': `oklch(0.45 0.1 ${(hue.value + 24) % 360})`,
  '--c': `oklch(0.9 0.08 ${(hue.value + 180) % 360})`,
}));
</script>

<template>
  <svg class="rpg-figure" viewBox="0 0 120 140" :style="colors" aria-hidden="true">
    <g v-if="side === 'party'" transform="matrix(-1 0 0 1 120 0)">
      <!-- A traveller in a coat, lamp in hand. -->
      <path d="M38 132 L46 70 Q60 56 74 70 L84 132 Q61 140 38 132Z" fill="var(--b)" />
      <path d="M50 74 L60 128 L72 74 Q60 64 50 74Z" fill="var(--a)" />
      <circle cx="60" cy="44" r="19" fill="#f2d7bd" />
      <path
        v-if="shape < 2"
        d="M39 46 Q38 20 61 21 Q84 22 81 48 Q74 34 60 35 Q46 35 39 46Z"
        fill="var(--b)"
      />
      <path v-else d="M36 42 L60 14 L86 42 Q60 33 36 42Z" fill="var(--a)" />
      <path d="M46 78 L24 96" stroke="var(--b)" stroke-width="9" stroke-linecap="round" />
      <circle cx="21" cy="104" r="8" fill="var(--c)" />
      <path d="M21 90 V97" stroke="#222" stroke-width="3" />
    </g>
    <template v-else-if="shape === 0">
      <!-- Winged eye. -->
      <path
        d="M54 66 Q16 18 6 62 Q14 96 54 78Z M66 66 Q104 18 114 62 Q106 96 66 78Z"
        fill="var(--b)"
      />
      <ellipse cx="60" cy="74" rx="24" ry="30" fill="var(--a)" />
      <circle cx="60" cy="68" r="12" fill="#fff" />
      <circle cx="60" cy="70" r="5.5" fill="#111" />
      <path d="M52 100 L48 122 M60 104 V128 M68 100 L72 122" stroke="var(--b)" stroke-width="5" />
    </template>
    <template v-else-if="shape === 1">
      <!-- Stacked stones. -->
      <path d="M22 132 L32 96 H88 L100 132Z" fill="var(--b)" />
      <path d="M30 96 L38 58 H84 L92 96Z" fill="var(--a)" />
      <path d="M42 58 L48 28 H76 L80 58Z" fill="var(--b)" />
      <path d="M50 44 H58 M66 44 H74" stroke="var(--c)" stroke-width="6" />
      <path
        d="M30 66 L12 92 L20 108 M92 66 L108 92 L102 108"
        stroke="var(--a)"
        stroke-width="12"
        fill="none"
      />
    </template>
    <template v-else-if="shape === 2">
      <!-- Lantern with teeth. -->
      <path d="M60 18 V34 M42 34 H78" stroke="#333" stroke-width="6" />
      <path d="M40 36 H80 L94 104 Q60 128 26 104Z" fill="var(--b)" />
      <path d="M46 46 H74 L82 96 Q60 108 38 96Z" fill="var(--c)" />
      <path d="M38 78 L46 90 L53 80 L60 92 L67 80 L74 90 L82 78 V70 H38Z" fill="#222" />
      <circle cx="50" cy="60" r="5" fill="#222" />
      <circle cx="70" cy="60" r="5" fill="#222" />
      <path d="M40 112 L34 132 M80 112 L86 132" stroke="#333" stroke-width="6" />
    </template>
    <template v-else>
      <!-- Spiked drop. -->
      <path
        d="M60 22 L72 46 L98 42 L92 70 L112 92 L92 106 Q88 134 60 134 Q32 134 28 106 L8 92 L28 70 L22 42 L48 46Z"
        fill="var(--b)"
      />
      <circle cx="60" cy="88" r="32" fill="var(--a)" />
      <path d="M42 78 L54 84 M78 78 L66 84" stroke="#111" stroke-width="5" stroke-linecap="round" />
      <path
        d="M46 104 Q60 94 74 104"
        stroke="#111"
        stroke-width="5"
        fill="none"
        stroke-linecap="round"
      />
    </template>
  </svg>
</template>
