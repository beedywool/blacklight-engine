<script setup lang="ts">
// The playground: a whole game project (config, scenes, objects, screens, animations, images)
// edited in the browser and run by the real engine. The project lives in the URL fragment, so the
// address bar is always a link to what is on screen.
import { computed, onMounted, ref, shallowRef } from 'vue';
import type { ProjectFiles, RenderReport } from '../../../runner/protocol';
import { loadPlaygroundProject } from '../examples';
import { decodeProject, encodeProject } from '../share';
import { vTip } from '../tooltip';
import CodePane from './CodePane.vue';
import RunnerFrame from './RunnerFrame.vue';
import StatusChip from './StatusChip.vue';

const DEBOUNCE_MS = 700;
const starter = shallowRef<ProjectFiles>({});
const files = shallowRef<ProjectFiles>({});
const running = shallowRef<ProjectFiles>();
const active = ref('');
const runs = ref(0);
const status = ref<'loading' | 'running' | 'error'>('loading');
const error = ref('');
const report = ref<RenderReport>();
const started = ref(0);
/** Problem with the link the page was opened with. */
const linkError = ref('');
const newPath = ref('');
const shareUrl = ref('');
const copied = ref(false);
let timer: ReturnType<typeof setTimeout> | undefined;
/** Folding rows in and out of the file list (the kit's foldHooks): nothing pops. */
const FOLD_MS = 240;
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
function foldIn(element: Element, done: () => void) {
  if (reduced()) return done();
  const height = (element as HTMLElement).offsetHeight;
  const easing = 'cubic-bezier(0.05, 0.7, 0.1, 1)';
  element
    .animate(
      [
        { height: '0px', opacity: 0 },
        { height: `${height}px`, opacity: 1 },
      ],
      {
        duration: FOLD_MS,
        easing,
      },
    )
    .finished.then(done, done);
}
function foldOut(element: Element, done: () => void) {
  if (reduced()) return done();
  const height = (element as HTMLElement).offsetHeight;
  element
    .animate(
      [
        { height: `${height}px`, opacity: 1 },
        { height: '0px', opacity: 0 },
      ],
      {
        duration: FOLD_MS,
        easing: 'cubic-bezier(0.2, 0, 0, 1)',
      },
    )
    .finished.then(done, done);
}

const paths = computed(() =>
  Object.keys(files.value).sort((a, b) => {
    const depth = (p: string) => (p.includes('/') ? 1 : 0);
    return depth(a) - depth(b) || a.localeCompare(b);
  }),
);
const isImage = (path: string) => /\.(png|jpe?g|webp|gif)$/.test(path);

async function remember(project: ProjectFiles) {
  const hash = await encodeProject(project);
  history.replaceState(history.state, '', hash);
  shareUrl.value = location.href;
}

function start(project: ProjectFiles) {
  files.value = project;
  running.value = project;
  if (!project[active.value])
    active.value =
      project['scenes/main/main.scene.ts'] !== undefined
        ? 'scenes/main/main.scene.ts'
        : paths.value[0]!;
}

function schedule() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    running.value = files.value;
    void remember(files.value);
  }, DEBOUNCE_MS);
}

function onChange(path: string, text: string) {
  if (files.value[path] === text) return;
  files.value = { ...files.value, [path]: text };
  schedule();
}

function onStatus(next: 'loading' | 'running' | 'error', detail?: RenderReport | string) {
  if (status.value === 'error' && next === 'running') return;
  status.value = next;
  if (next === 'loading') {
    error.value = '';
    started.value++;
  }
  if (next === 'error' && !error.value) error.value = String(detail);
  if (next === 'running') report.value = detail as RenderReport;
}

function addFile() {
  const path = newPath.value.trim().replace(/^\/+/, '');
  if (!path || files.value[path] !== undefined) return;
  files.value = { ...files.value, [path]: path.endsWith('.json') ? '{}\n' : '' };
  active.value = path;
  newPath.value = '';
  schedule();
}

function removeFile(path: string) {
  const next = { ...files.value };
  delete next[path];
  files.value = next;
  if (active.value === path) active.value = paths.value[0] ?? '';
  schedule();
}

function replaceImage(path: string, event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    files.value = { ...files.value, [path]: String(reader.result) };
    schedule();
  };
  reader.readAsDataURL(file);
}

async function share() {
  await remember(files.value);
  try {
    await navigator.clipboard.writeText(shareUrl.value);
    copied.value = true;
    setTimeout(() => (copied.value = false), 2000);
  } catch {
    // No clipboard access (permissions, insecure origin): the link stays selectable below.
  }
}

async function reset() {
  start(starter.value);
  await remember(starter.value);
}

onMounted(async () => {
  starter.value = await loadPlaygroundProject();
  let project = starter.value;
  try {
    project = (await decodeProject(location.hash)) ?? starter.value;
  } catch (failure) {
    linkError.value = (failure as Error).message;
  }
  start(project);
  shareUrl.value = location.href;
});
</script>

<template>
  <div
    class="bl-play"
    :data-status="status"
    :data-error="error || undefined"
    :data-run="started"
    :data-link-error="linkError || undefined"
  >
    <aside class="bl-play__files" aria-label="Project files">
      <h2 class="bl-play__head">
        <span class="ms" aria-hidden="true">list</span>
        Files
      </h2>
      <TransitionGroup tag="ul" :css="false" @enter="foldIn" @leave="foldOut">
        <li v-for="path in paths" :key="path" :class="{ 'is-active': path === active }">
          <button
            v-tip="path"
            type="button"
            class="bl-play__file st"
            data-tip-cut
            :aria-current="path === active ? 'true' : undefined"
            @click="active = path"
          >
            {{ path }}
          </button>
          <button
            v-if="path !== 'game.config.ts'"
            v-tip="'Delete file'"
            type="button"
            class="bl-play__remove icon-btn st"
            :aria-label="`Delete ${path}`"
            @click="removeFile(path)"
          >
            <span class="ms" aria-hidden="true">delete</span>
          </button>
        </li>
      </TransitionGroup>
      <form class="bl-play__add" @submit.prevent="addFile">
        <label class="tf bl-play__new">
          <span class="lbl">New file</span>
          <input v-model="newPath" placeholder="objects/coin/coin.object.ts" />
        </label>
        <button
          v-tip="'Add file'"
          type="submit"
          class="icon-btn btn-tonal st"
          aria-label="Add"
          :disabled="!newPath.trim()"
        >
          <span class="ms" aria-hidden="true">add</span>
        </button>
      </form>
    </aside>
    <section class="bl-play__editor">
      <div class="bl-play__bar">
        <span class="bl-play__path">{{ active }}</span>
        <StatusChip :status="status" />
        <div class="bl-play__actions">
          <button
            v-tip="'Run again'"
            type="button"
            class="icon-btn btn-tonal st"
            aria-label="Run again"
            @click="runs++"
          >
            <span class="ms" aria-hidden="true">replay</span>
          </button>
          <button
            v-tip="'Reset project'"
            type="button"
            class="icon-btn btn-tonal st"
            aria-label="Reset project"
            @click="reset"
          >
            <span class="ms" aria-hidden="true">refresh</span>
          </button>
          <button type="button" class="btn btn-filled st" @click="share">
            <span class="ms" aria-hidden="true">{{ copied ? 'check' : 'share' }}</span>
            {{ copied ? 'Link copied' : 'Share' }}
          </button>
        </div>
      </div>
      <div v-if="active && isImage(active)" class="bl-play__image">
        <img :src="files[active]" :alt="active" />
        <label class="btn btn-tonal st bl-play__upload">
          <span class="ms" aria-hidden="true">upload</span>Replace image
          <input
            class="sr-only"
            type="file"
            accept="image/*"
            @change="replaceImage(active, $event)"
          />
        </label>
      </div>
      <CodePane
        v-else-if="active"
        class="bl-play__code"
        :path="active"
        :text="files[active] ?? ''"
        @change="onChange"
      />
    </section>
    <section class="bl-play__preview">
      <div class="bl-play__frame">
        <RunnerFrame
          v-if="running"
          :files="running"
          mode="project"
          :run="runs"
          label="Playground preview"
          @status="onStatus"
        />
      </div>
      <p v-if="linkError" class="bl-play__error">{{ linkError }}</p>
      <pre v-if="error" class="bl-play__error">{{ error }}</pre>
      <p v-else class="bl-play__hint">Click the preview to give it the keyboard.</p>
      <label class="tf">
        <span class="lbl">Link to this project</span>
        <input
          class="bl-play__link"
          :value="shareUrl"
          readonly
          aria-label="Link to this project"
          @focus="($event.target as HTMLInputElement).select()"
        />
      </label>
    </section>
  </div>
</template>

<style scoped>
.bl-play {
  display: grid;
  grid-template-columns: 260px minmax(0, 1.25fr) minmax(0, 1fr);
  align-items: start;
  gap: 16px;
  height: calc(100vh - var(--vp-nav-height) - 40px);
  min-height: 560px;
  padding: 16px 24px 24px;
}
@media (max-width: 1100px) {
  .bl-play {
    grid-template-columns: minmax(0, 1fr);
    height: auto;
  }
  .bl-play__editor {
    height: 480px;
  }
  .bl-play__files ul {
    max-height: 280px;
  }
}
@media (max-width: 760px) {
  .bl-play {
    padding: 16px 16px 96px;
  }
}
.bl-play__files,
.bl-play__editor {
  align-self: stretch;
}
.bl-play__files,
.bl-play__editor,
.bl-play__preview {
  min-height: 0;
  border-radius: 28px;
  background: var(--sc);
  overflow: hidden;
}
.bl-play__files {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 20px 12px 12px;
}
.bl-play__head {
  display: flex;
  align-items: center;
  gap: 12px;
  margin: 0;
  padding: 0 10px;
  border: none;
  font-size: 20px;
  font-weight: 500;
  line-height: 1.3;
}
.bl-play__files ul {
  display: flex;
  flex-direction: column;
  gap: 2px;
  flex: 1;
  min-height: 0;
  margin: 0;
  padding: 0;
  list-style: none;
  overflow-y: auto;
}
.bl-play__files li {
  display: flex;
  align-items: center;
  flex: none;
  overflow: hidden;
  border-radius: 20px;
  transition: background-color 0.2s var(--ease);
}
.bl-play__files li.is-active {
  background: var(--secc);
}
.bl-play__file {
  flex: 1;
  min-width: 0;
  height: 40px;
  padding: 0 12px;
  border-radius: 20px;
  text-align: left;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font: 13px var(--vp-font-family-mono);
  color: var(--on-sv);
}
li.is-active .bl-play__file {
  color: var(--on-secc);
  font-weight: 600;
}
li.is-active .bl-play__remove {
  color: var(--on-secc);
}
.bl-play__add {
  display: flex;
  align-items: center;
  gap: 8px;
}
.bl-play__new {
  flex: 1;
}
.bl-play__new input {
  font: 13px var(--vp-font-family-mono);
}
.bl-play__editor {
  display: flex;
  flex-direction: column;
}
.bl-play__bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 12px;
  padding: 12px 12px 12px 22px;
  border-bottom: 1px solid var(--sch);
}
.bl-play__path {
  flex: 1 1 120px;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font: 500 13px var(--vp-font-family-mono);
}
.bl-play__actions {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-left: auto;
}
.bl-play__code {
  flex: 1;
}
.bl-play__image {
  display: grid;
  gap: 16px;
  place-items: center;
  align-content: center;
  flex: 1;
  padding: 24px;
}
.bl-play__image img {
  min-width: 128px;
  border-radius: 12px;
  image-rendering: pixelated;
  background: repeating-conic-gradient(var(--sch) 0 25%, var(--sc) 0 50%) 0 0 / 16px 16px;
}
.bl-play__upload {
  cursor: pointer;
}
.bl-play__upload:focus-within {
  outline: 3px solid var(--primary);
  outline-offset: 2px;
}
.bl-play__preview {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 12px;
}
.bl-play__frame {
  aspect-ratio: 16 / 9;
  border-radius: 16px;
  overflow: hidden;
  background: var(--scc);
}
.bl-play__hint {
  margin: 0;
  padding: 0 10px;
  font-size: 13px;
  color: var(--on-sv);
}
.bl-play__link {
  font: 13px var(--vp-font-family-mono);
  text-overflow: ellipsis;
}
.bl-play__error {
  margin: 0;
  padding: 10px 14px;
  max-height: 40%;
  overflow: auto;
  border-radius: 12px;
  background: var(--ec);
  color: var(--on-ec);
  font: 13px/1.5 var(--vp-font-family-mono);
  white-space: pre-wrap;
}
</style>
