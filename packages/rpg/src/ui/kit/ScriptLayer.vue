<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, shallowRef, useTemplateRef, watch } from 'vue';
import {
  DialogueBox,
  onUiStep,
  t,
  useGame,
  useScreen,
  useUiRuntime,
  type Dialogue,
} from '@blacklight/ui';
import type { Rpg } from '../../rpg';
import { useScreenFrame } from '../frame';
import { spoken } from './messages';
import type { ScriptDialogue } from './script-dialogue';

/** The message window of scripts, over the map. */
const props = defineProps<{
  rpg: Rpg;
  script: ScriptDialogue;
  /** The Ink story being played, instead of the script's lines. */
  state: { story: Dialogue | undefined };
}>();
const frame = useScreenFrame();
const runtime = useUiRuntime();
const game = useGame();
const box = useTemplateRef<InstanceType<typeof DialogueBox>>('box');
const root = useTemplateRef<HTMLElement>('root');

const dialogue = computed(() => props.state.story ?? props.script);
const speakers = computed(() =>
  Object.fromEntries(
    Object.entries(props.rpg.config.speakers ?? {}).map(([id, { name, color }]) => [
      id,
      { name: name ? spoken(name) : t(`speakers.${id}`, {}, id), ...(color && { color }) },
    ]),
  ),
);

// The portrait and the answers stand on the box, whose height follows its text.
const boxHeight = shallowRef(0);
const sized = new ResizeObserver(([entry]) => {
  boxHeight.value = (entry?.target as HTMLElement).offsetHeight;
});
watch(
  () => [root.value, dialogue.value, !!dialogue.value.view.line],
  async () => {
    await nextTick();
    sized.disconnect();
    const element = root.value?.querySelector('.bl-dialogue__box');
    if (element) sized.observe(element);
  },
  { flush: 'post', immediate: true },
);
onBeforeUnmount(() => sized.disconnect());

// The line keeps the focus under the choices; the player must be able to press confirm at once.
watch(
  () => dialogue.value.view.choices,
  async (choices) => {
    if (choices.length === 0) return;
    await nextTick();
    const first = root.value?.querySelector<HTMLElement>('.bl-dialogue__choice');
    if (first) runtime.focus.focus(first, { sound: false });
  },
  { flush: 'post', immediate: true },
);

useScreen({
  onBack: () => {
    const { script } = props;
    if (!props.state.story && script.view.choices.length > 0 && script.cancelIndex !== undefined)
      script.choose(script.cancelIndex);
    return true;
  },
});

// Also while a shop covers the window: the line must not be there again when it closes. A slow frame
// runs several steps at once, before the script can go on: it counts for one.
let counted = false;
onUiStep(() => {
  if (counted) return;
  counted = true;
  queueMicrotask(() => (counted = false));
  const { script } = props;
  if (!script.waiting && !props.state.story && script.view.line && ++script.idle > 4)
    script.clear();
});

// The press that started the script is still down when the window opens.
let fresh = true;
const interact = game.input.hasAction('interact') ? 'interact' : 'action';
onUiStep(
  () => {
    const pressed = game.input.uiPlayer(1).pressed(interact as never);
    // Keys often give `confirm` and `interact` together: `confirm` already did it.
    if (pressed && !fresh && !game.input.uiPlayer(1).pressed('confirm')) {
      if (dialogue.value.view.choices.length > 0) runtime.focus.confirm();
      else if (dialogue.value.view.line) box.value?.advance();
    }
    fresh = false;
  },
  { onlyOnTop: true },
);
</script>

<template>
  <div
    ref="root"
    class="rpgk rpgk-talk"
    :style="[frame, { '--rpgk-box': `${boxHeight || 148}px` }]"
  >
    <DialogueBox
      :key="state.story ? 'story' : 'script'"
      ref="box"
      :dialogue="dialogue"
      :speakers="speakers"
      :quick-menu="false"
    />
  </div>
</template>
