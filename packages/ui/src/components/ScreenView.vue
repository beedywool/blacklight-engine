<script setup lang="ts">
import { computed, getCurrentInstance, provide, ref, watch } from 'vue';
import type { ScreenEntry, UiRuntime } from '../runtime';
import { screenRoots, whenScreenReady } from '../screen-ready';
import { getTransition } from '../transitions';

const props = defineProps<{ entry: ScreenEntry; runtime: UiRuntime }>();
provide('blacklight:screen', props.entry);
const element = ref<HTMLElement | null>(null);
const shown = computed(() => !props.entry.closing);
const state = computed(() => props.runtime.covered(props.entry));
const instance = getCurrentInstance();

watch(element, (el) => {
  // The entry is the runtime's reactive record of this screen, shared on purpose.
  // eslint-disable-next-line vue/no-mutating-props
  props.entry.element = el;
  props.runtime.update();
});

/**
 * Keeps the screen, and what it teleports, invisible until its pictures and fonts can paint, so
 * it appears whole instead of image by image. Laid out meanwhile (`visibility`), so lazy images
 * and fonts start loading.
 */
async function ready(el: HTMLElement): Promise<void> {
  const wait = props.entry.waitForAssets;
  if (wait === false) return;
  const roots = screenRoots(el, instance);
  const previous = roots.map((root) => root.style.visibility);
  for (const root of roots) root.style.visibility = 'hidden';
  try {
    await whenScreenReady(roots, wait);
  } finally {
    roots.forEach((root, i) => (root.style.visibility = previous[i]!));
    // Browsers refuse focus to hidden elements: give it now to what the focus manager chose.
    const current = props.runtime.focus.current.value;
    if (
      current &&
      roots.some((root) => root.contains(current)) &&
      document.activeElement !== current
    )
      current.focus({ preventScroll: true });
  }
}

// A transition that fails must not leave the screen stuck half in or out.
async function enter(el: Element, done: () => void) {
  try {
    await ready(el as HTMLElement);
    props.entry.markReady();
    if (props.entry.closing) return;
    await getTransition(props.entry.enter)?.enter(el as HTMLElement);
  } catch (error) {
    console.error(`[blacklight] Screen transition "${props.entry.enter}" failed:`, error);
  } finally {
    done();
    props.runtime.update();
  }
}

async function leave(el: Element, done: () => void) {
  try {
    await getTransition(props.entry.leave)?.leave(el as HTMLElement);
  } catch (error) {
    console.error(`[blacklight] Screen transition "${props.entry.leave}" failed:`, error);
  } finally {
    done();
  }
}
</script>

<template>
  <Transition
    :css="false"
    appear
    @enter="enter"
    @leave="leave"
    @after-leave="runtime.remove(entry)"
  >
    <div
      v-if="shown"
      ref="element"
      class="bl-screen"
      :class="[`bl-screen--${entry.mode}`, { 'bl-screen--hidden': state === 'hidden' }]"
      data-bl-screen
      :inert="state !== 'visible' || undefined"
    >
      <div v-if="entry.mode === 'modal'" class="bl-scrim" />
      <component :is="entry.component" v-bind="entry.props" />
    </div>
  </Transition>
</template>
