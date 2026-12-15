<script setup lang="ts">
// A command's live output: its state, the command as typed in a terminal, the text (kept scrolled to
// the end while it runs, unless you scrolled up to read), and Stop while it runs.
import { computed, nextTick, ref, watch } from 'vue';
import Icon from '@beedywool/kit/components/Icon.vue';
import ShapeLoader from '@beedywool/kit/components/ShapeLoader.vue';
import { toastError } from '@beedywool/kit/lib/ui';
import { hub, type TaskInfo } from '@/api';

const props = defineProps<{ task: TaskInfo }>();
const pre = ref<HTMLElement | null>(null);
let pinned = true;

const STATE = {
  running: { label: 'Running', tone: 'tone-neutral' },
  done: { label: 'Done', tone: 'tone-ok' },
  failed: { label: 'Failed', tone: 'tone-bad' },
  stopped: { label: 'Stopped', tone: 'tone-warn' },
} as const;
const shown = computed(() => STATE[props.task.state]);

function scrolled() {
  const el = pre.value;
  if (el) pinned = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
}
watch(
  () => props.task.output,
  async () => {
    await nextTick();
    if (pinned && pre.value) pre.value.scrollTop = pre.value.scrollHeight;
  },
  { immediate: true },
);
async function stop() {
  await hub.stopTask(props.task.id).catch(toastError);
}
</script>

<template>
  <div class="task">
    <div class="head">
      <ShapeLoader v-if="task.state === 'running'" small />
      <span class="chip tone" :class="shown.tone">{{ shown.label }}</span>
      <code class="cmd small muted ellipsis">{{ task.command }}</code>
      <button v-if="task.state === 'running'" type="button" class="btn btn-text" @click="stop">
        <Icon name="stop" :size="18" /> Stop
      </button>
    </div>
    <pre ref="pre" class="output" tabindex="0" aria-label="Output" @scroll="scrolled">{{
      task.output || ' '
    }}</pre>
  </div>
</template>

<style scoped>
.task {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
}
.head {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 40px;
}
.cmd {
  flex: 1 1 0;
  min-width: 0;
  font-family: var(--mono);
}
</style>
