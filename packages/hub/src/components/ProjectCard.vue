<script setup lang="ts">
// One project in the list: its name and folder, what it runs on, and the two things done most often
// (open in VS Code, start the game). The card opens the project's page.
import { computed } from 'vue';
import { useRouter } from 'vue-router';
import Icon from '@beedywool/kit/components/Icon.vue';
import { toastError } from '@beedywool/kit/lib/ui';
import { hub, type HubProject } from '@/api';
import { engineLabel, isRunning, run, taskOf } from '@/store';

const props = defineProps<{ project: HubProject }>();
const router = useRouter();
const running = computed(() => isRunning(props.project.id, 'dev'));
const busy = computed(() =>
  ['install', 'upgrade', 'build'].some((k) => isRunning(props.project.id, k as never)),
);

function open() {
  void router.push(`/projects/${props.project.id}`);
}
async function editor() {
  try {
    await hub.openInEditor(props.project.id);
  } catch (e) {
    toastError(e);
  }
}
async function play() {
  const dev = taskOf(props.project.id, 'dev');
  if (dev?.state === 'running') {
    if (dev.url) await hub.openExternal(dev.url).catch(toastError);
    return;
  }
  await run(props.project.id, 'dev');
}
</script>

<template>
  <article class="card project" :class="{ missing: project.missing }">
    <button type="button" class="hit" :aria-label="`Open ${project.name}`" @click="open" />
    <div class="card-head">
      <Icon name="project" :filled="running" />
      <h2 class="ellipsis">{{ project.name }}</h2>
    </div>
    <p class="muted small path ellipsis">{{ project.path }}</p>
    <div class="chips">
      <span v-if="project.missing" class="chip tone tone-bad">Folder missing</span>
      <template v-else>
        <span class="chip">{{ engineLabel(project) }}</span>
        <span class="chip chip-outline"
          >{{ project.scenes }} {{ project.scenes === 1 ? 'scene' : 'scenes' }}</span
        >
        <span v-if="!project.installed" class="chip tone tone-warn">Not installed</span>
        <span v-if="running" class="chip tone tone-ok">Running</span>
        <span v-else-if="busy" class="chip tone tone-neutral">Working</span>
      </template>
    </div>
    <div v-if="!project.missing" class="acts">
      <button type="button" class="btn btn-tonal" @click="editor">
        <Icon name="code" :size="18" /> VS Code
      </button>
      <button
        v-tip="running ? 'Open the running game' : 'Start the dev server'"
        type="button"
        class="btn btn-text"
        :disabled="!project.installed"
        @click="play"
      >
        <Icon :name="running ? 'external' : 'play'" :size="18" /> {{ running ? 'Open' : 'Play' }}
      </button>
    </div>
  </article>
</template>

<style scoped>
.project {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
}
.project .card-head {
  margin: 0;
}
/* The whole card opens the project; its buttons stay above that layer */
.hit {
  position: absolute;
  inset: 0;
  border: 0;
  border-radius: inherit;
  background: transparent;
  cursor: pointer;
}
.hit::after {
  content: '';
  position: absolute;
  inset: 0;
  border-radius: inherit;
  background: var(--on-surface);
  opacity: 0;
  transition: opacity 200ms var(--ease);
}
@media (hover: hover) {
  .hit:hover::after {
    opacity: 0.08;
  }
}
.hit:active::after {
  opacity: 0.12;
}
.chips,
.acts {
  position: relative;
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  pointer-events: none;
}
.acts > *,
.chips > * {
  pointer-events: auto;
}
.path {
  margin: 0;
}
.missing .card-head {
  opacity: 0.6;
}
</style>
