<script setup lang="ts">
import PluginIcon from '@/components/PluginIcon.vue';
// One project: run it (dev server, doctor), its content (modules, and asset packs and objects copied
// from the market), its builds and its engine version. Every
// action runs the project's own CLI in its folder; the output shows under the action.
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import AppTabs from '@beedywool/kit/components/AppTabs.vue';
import TabPanels from '@beedywool/kit/components/TabPanels.vue';
import Icon from '@beedywool/kit/components/Icon.vue';
import M3Menu, { type MenuItem } from '@beedywool/kit/components/M3Menu.vue';
import M3Select from '@beedywool/kit/components/M3Select.vue';
import StatTiles from '@beedywool/kit/components/StatTiles.vue';
import { confirmAction, confirmDelete } from '@beedywool/kit/lib/confirm';
import { toast, toastError } from '@beedywool/kit/lib/ui';
import { compareVersions } from '@beedywool/kit';
import TaskOutput from '@/components/TaskOutput.vue';
import { hub, TARGETS, type CopiedContent, type Target } from '@/api';
import { KIND_TEXT } from '@/market';
import {
  engineLabel,
  engineVersion,
  isRunning,
  loadRegistry,
  loadReleases,
  projectById,
  refreshProject,
  run as start,
  state,
  taskOf,
} from '@/store';

const route = useRoute();
const router = useRouter();
const id = computed(() => String(route.params.id));
const project = computed(() => projectById(id.value));

const TABS = [
  { id: 'overview', label: 'Overview', icon: 'home' },
  { id: 'content', label: 'Content', icon: 'plugin' },
  { id: 'builds', label: 'Builds', icon: 'build' },
  { id: 'engine', label: 'Engine', icon: 'versions' },
] as const;
const tab = computed({
  // `plugins` was the Content tab's address before the market
  get: () =>
    route.params.tab === 'plugins'
      ? 'content'
      : TABS.some((t) => t.id === route.params.tab)
        ? String(route.params.tab)
        : 'overview',
  set: (t: string) => void router.replace(`/projects/${id.value}/${t === 'overview' ? '' : t}`),
});

onMounted(() => void refreshProject(id.value));
watch(id, (now) => void refreshProject(now));

// Run
const dev = computed(() => taskOf(id.value, 'dev'));
const install = computed(() => taskOf(id.value, 'install'));
const doctor = computed(() => taskOf(id.value, 'doctor'));
const stats = computed(() =>
  project.value
    ? [
        {
          label: 'Scenes',
          value: String(project.value.scenes),
          hint: 'In scenes/',
          icon: 'scene' as const,
          hero: true,
        },
        {
          label: 'Objects',
          value: String(project.value.objects),
          hint: 'Shared and per scene',
          icon: 'object' as const,
        },
        {
          label: 'Plugins',
          value: String(project.value.plugins.length),
          hint: 'In game.config.ts',
          icon: 'plugin' as const,
        },
      ]
    : [],
);
async function editor() {
  await hub.openInEditor(id.value).catch(toastError);
}
async function toggleDev() {
  if (dev.value?.state === 'running') await hub.stopTask(dev.value.id).catch(toastError);
  else await start(id.value, 'dev');
}
async function remove() {
  const p = project.value;
  if (!p) return;
  const ok = await confirmDelete(
    { title: `Remove ${p.name} from the hub?` },
    'Its folder stays as it is.',
    'Remove',
  );
  if (!ok) return;
  try {
    await hub.removeProject(p.id);
    state.projects = (state.projects ?? []).filter((x) => x.id !== p.id);
    toast(`${p.name} removed from the hub.`);
    void router.push('/');
  } catch (e) {
    toastError(e);
  }
}
const menu = computed((): MenuItem[] => [
  {
    label: 'Show folder',
    icon: 'project',
    run: () => void hub.showFolder(id.value).catch(toastError),
  },
  { label: 'Check the project', icon: 'doctor', run: () => void start(id.value, 'doctor') },
  { label: 'Install packages', icon: 'download', run: () => void start(id.value, 'install') },
  { label: 'Remove from the hub', icon: 'remove', danger: true, run: () => void remove() },
]);

// Content
const pluginToAdd = ref('');
const pluginTask = computed(() => {
  const add = taskOf(id.value, 'add');
  const rm = taskOf(id.value, 'remove');
  if (!add) return rm;
  if (!rm) return add;
  return add.startedAt > rm.startedAt ? add : rm;
});
/** A plugin not installed yet has no package to read its image from: the registry's then. */
const registryIcon = (name: string) => state.registry?.find((m) => m.name === name)?.icon;
const hasItem = (name: string) =>
  !!project.value?.plugins.some((p) => p.name === name) ||
  !!project.value?.content.some((c) => c.name === name);
const pluginOptions = computed(() =>
  (state.registry ?? [])
    .filter((m) => m.kind !== 'template' && !hasItem(m.name))
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((m) => ({
      value: m.name,
      label: m.name,
      hint:
        [KIND_TEXT[m.kind].label, m.tier === 'community' ? 'not reviewed' : '']
          .filter(Boolean)
          .join(', ') + (m.description ? `: ${m.description}` : ''),
    })),
);
const itemToAdd = computed(() => state.registry?.find((m) => m.name === pluginToAdd.value));
/** The last remove of a copied item failed (its files changed): offer to remove it anyway. */
const removeFailed = (name: string) => taskOf(id.value, 'remove', name)?.state === 'failed';
watch(
  tab,
  (t) => {
    if (t === 'content' && !state.registry) void loadRegistry();
    if (t === 'engine' && !state.releases) void loadReleases();
  },
  { immediate: true },
);
async function addPlugin() {
  const item = itemToAdd.value;
  if (!pluginToAdd.value) return;
  await start(id.value, 'add', pluginToAdd.value, item?.tier === 'community');
  pluginToAdd.value = '';
}
async function removeContent(c: CopiedContent, anyway = false) {
  const folders = c.files.join(', ');
  const ok = anyway
    ? await confirmDelete(
        { title: `Remove ${c.name} anyway?` },
        `${folders} go, with the changes you made in them.`,
        'Remove anyway',
      )
    : await confirmDelete({ title: `Remove ${c.name}?` }, `${folders} go too.`, 'Remove');
  if (ok) await start(id.value, 'remove', c.name, anyway);
}
async function removePlugin(name: string) {
  const ok = await confirmDelete(
    { title: `Remove ${name}?` },
    'Its settings in game.config.ts go too.',
    'Remove',
  );
  if (ok) await start(id.value, 'remove', name);
}

// Builds
const TARGET_TEXT: Record<
  Target,
  { label: string; icon: 'web' | 'windows' | 'mac' | 'linux' | 'android' | 'ios' | 'steam' }
> = {
  web: { label: 'Web', icon: 'web' },
  win: { label: 'Windows', icon: 'windows' },
  mac: { label: 'macOS', icon: 'mac' },
  linux: { label: 'Linux', icon: 'linux' },
  android: { label: 'Android', icon: 'android' },
  ios: { label: 'iOS', icon: 'ios' },
  steam: { label: 'Steam', icon: 'steam' },
};
const target = ref<Target>('web');
const buildTask = computed(() => taskOf(id.value, 'build', target.value));
async function build() {
  await start(id.value, 'build', target.value);
}

// Engine
const current = computed(() => (project.value ? engineVersion(project.value) : undefined));
const chosen = ref('');
const releaseOptions = computed(() =>
  (state.releases ?? []).map((r) => ({
    value: r.version,
    label: r.version,
    hint:
      r.version === current.value
        ? 'Current'
        : r.prerelease
          ? 'Prerelease'
          : current.value && compareVersions(r.version, current.value) < 0
            ? 'Older'
            : undefined,
  })),
);
const newest = computed(() => state.releases?.find((r) => !r.prerelease));
watch(
  [newest, current],
  () => {
    if (!chosen.value) chosen.value = newest.value?.version ?? '';
  },
  { immediate: true },
);
const upgradeTask = computed(() => taskOf(id.value, 'upgrade'));
async function upgrade() {
  if (!chosen.value || chosen.value === current.value) return;
  const older = current.value && compareVersions(chosen.value, current.value) < 0;
  const ok = await confirmAction(
    older ? `Go back to ${chosen.value}?` : `Upgrade to ${chosen.value}?`,
    'The engine packages of the project change; commit your work first.',
    older ? 'Change' : 'Upgrade',
  );
  if (ok) await start(id.value, 'upgrade', chosen.value);
}
</script>

<template>
  <div class="page">
    <div class="page-title">
      <button
        v-tip="'Projects'"
        type="button"
        class="icon-btn back"
        aria-label="Projects"
        @click="router.push('/')"
      >
        <Icon name="back" />
      </button>
      <div class="titles">
        <h1 class="ellipsis">{{ project?.name ?? 'Project' }}</h1>
        <span v-if="project" class="muted">{{ engineLabel(project) }}</span>
      </div>
      <div v-if="project" class="acts">
        <button
          v-tip="'Open in VS Code'"
          type="button"
          class="btn btn-filled editor"
          aria-label="Open in VS Code"
          :disabled="project.missing"
          @click="editor"
        >
          <Icon name="code" :size="18" /> <span class="wide">Open in VS Code</span>
        </button>
        <M3Menu :items="menu" label="More" />
      </div>
    </div>

    <section v-if="state.projects && !project" class="card empty">
      <h2>Not in the hub</h2>
      <p class="muted">This project was removed from the list.</p>
    </section>
    <section v-else-if="project?.missing" class="card empty">
      <h2>Folder missing</h2>
      <p class="muted small">{{ project.path }}</p>
      <button type="button" class="btn btn-tonal" @click="remove">
        <Icon name="remove" :size="18" /> Remove from the hub
      </button>
    </section>

    <template v-else-if="project">
      <AppTabs v-model="tab" :tabs="[...TABS]" label="Project" />
      <TabPanels :panel="tab">
        <div v-if="tab === 'overview'" class="cols">
          <div class="col">
            <section class="card">
              <div class="card-head">
                <Icon name="play" />
                <h2>Play</h2>
              </div>
              <p v-if="!project.installed" class="muted small">
                Install the packages before the first run.
              </p>
              <div class="btns">
                <button
                  v-if="!project.installed"
                  type="button"
                  class="btn btn-filled"
                  :disabled="isRunning(id, 'install')"
                  @click="start(id, 'install')"
                >
                  <Icon name="download" :size="18" /> Install
                </button>
                <template v-else>
                  <button
                    v-if="dev?.state !== 'running'"
                    type="button"
                    class="btn btn-filled"
                    @click="toggleDev"
                  >
                    <Icon name="play" :size="18" /> Start dev server
                  </button>
                  <button
                    v-else-if="dev.url"
                    type="button"
                    class="btn btn-filled"
                    @click="hub.openExternal(dev.url!)"
                  >
                    <Icon name="external" :size="18" /> Open in browser
                  </button>
                </template>
              </div>
              <TaskOutput v-if="install" :task="install" />
              <TaskOutput v-if="dev" :task="dev" />
            </section>
            <section v-if="doctor" class="card">
              <div class="card-head">
                <Icon name="doctor" />
                <h2>Check</h2>
              </div>
              <TaskOutput :task="doctor" />
            </section>
          </div>
          <div class="col">
            <StatTiles title="Contents" icon="info" :tiles="stats" :cols="3" />
            <section class="card">
              <div class="card-head">
                <Icon name="project" />
                <h2>Details</h2>
              </div>
              <div class="row">
                <div class="grow">
                  <div>Folder</div>
                  <div class="muted small path">{{ project.path }}</div>
                </div>
              </div>
              <div class="row">
                <div class="grow">
                  <div>Package manager</div>
                  <div class="muted small">{{ project.packageManager }}</div>
                </div>
              </div>
            </section>
          </div>
        </div>

        <div v-else-if="tab === 'content'" class="cols">
          <div class="col">
            <section class="card">
              <div class="card-head">
                <Icon name="plugin" />
                <h2>Modules</h2>
              </div>
              <p v-if="!project.plugins.length" class="muted small">No modules yet.</p>
              <div v-for="p in project.plugins" :key="p.name" class="row">
                <PluginIcon :src="p.icon ?? registryIcon(p.name)" :size="32" />
                <div class="grow">
                  <div>{{ p.name }}</div>
                  <div class="muted small">
                    {{ p.package ?? 'Not installed'
                    }}{{ p.installed && !p.enabled ? ' · not in game.config.ts' : '' }}
                  </div>
                </div>
                <button
                  v-tip="`Remove ${p.name}`"
                  type="button"
                  class="icon-btn"
                  :aria-label="`Remove ${p.name}`"
                  :disabled="!project.installed"
                  @click="removePlugin(p.name)"
                >
                  <Icon name="remove" />
                </button>
              </div>
            </section>
            <section class="card">
              <div class="card-head">
                <Icon name="assets" />
                <h2>Assets and objects</h2>
              </div>
              <p v-if="!project.content.length" class="muted small">
                Nothing copied from the market yet.
              </p>
              <div v-for="c in project.content" :key="c.name" class="row copied">
                <PluginIcon :src="registryIcon(c.name)" :size="32" />
                <div class="grow">
                  <div>{{ c.name }}</div>
                  <div class="muted small path">
                    {{ KIND_TEXT[c.kind].label }} · {{ c.files.join(', ')
                    }}{{ c.version ? ` · ${c.version}` : '' }}
                  </div>
                  <button
                    v-if="removeFailed(c.name)"
                    type="button"
                    class="btn btn-tonal anyway"
                    :disabled="!project.installed || isRunning(id, 'remove', c.name)"
                    @click="removeContent(c, true)"
                  >
                    Remove anyway
                  </button>
                </div>
                <button
                  v-if="!removeFailed(c.name)"
                  v-tip="`Remove ${c.name}`"
                  type="button"
                  class="icon-btn"
                  :aria-label="`Remove ${c.name}`"
                  :disabled="!project.installed || isRunning(id, 'remove', c.name)"
                  @click="removeContent(c)"
                >
                  <Icon name="remove" />
                </button>
              </div>
            </section>
          </div>
          <div class="col">
            <section class="card">
              <div class="card-head">
                <Icon name="plus" />
                <h2>Add from the market</h2>
              </div>
              <div class="pick">
                <M3Select
                  v-model="pluginToAdd"
                  class="grow"
                  label="Item"
                  placeholder="Choose an item"
                  :options="pluginOptions"
                  searchable
                />
                <button
                  type="button"
                  class="btn btn-filled"
                  :disabled="!pluginToAdd || !project.installed"
                  @click="addPlugin"
                >
                  {{ itemToAdd?.tier === 'community' ? 'Add anyway' : 'Add' }}
                </button>
              </div>
              <div v-if="itemToAdd?.tier === 'community'" class="warn">
                <Icon name="alert" :size="20" />
                <p class="small">
                  Not reviewed: {{ itemToAdd.name }} is listed automatically. Read its source before
                  you use it.
                </p>
              </div>
              <div class="btns">
                <button type="button" class="btn btn-text" @click="router.push('/market')">
                  <Icon name="store" :size="18" /> Open the market
                </button>
              </div>
              <TaskOutput v-if="pluginTask" :task="pluginTask" />
            </section>
          </div>
        </div>

        <div v-else-if="tab === 'builds'" class="solo">
          <section class="card">
            <div class="card-head">
              <Icon name="build" />
              <h2>Build</h2>
            </div>
            <div class="targets" role="radiogroup" aria-label="Target">
              <button
                v-for="t in TARGETS"
                :key="t"
                type="button"
                role="radio"
                class="target"
                :class="{ on: target === t }"
                :aria-checked="target === t"
                @click="target = t"
              >
                <Icon :name="TARGET_TEXT[t].icon" :filled="target === t" :size="26" />
                <span>{{ TARGET_TEXT[t].label }}</span>
                <span v-if="isRunning(id, 'build', t)" class="dot" aria-label="Building" />
              </button>
            </div>
            <div class="btns">
              <button
                type="button"
                class="btn btn-filled"
                :disabled="!project.installed || isRunning(id, 'build', target)"
                @click="build"
              >
                <Icon name="build" :size="18" /> Build for {{ TARGET_TEXT[target].label }}
              </button>
              <button type="button" class="btn btn-text" @click="hub.showFolder(id)">
                <Icon name="project" :size="18" /> Show folder
              </button>
            </div>
            <TaskOutput v-if="buildTask" :task="buildTask" />
          </section>
        </div>

        <div v-else class="cols">
          <div class="col">
            <section class="card">
              <div class="card-head">
                <Icon name="versions" />
                <h2>Engine version</h2>
              </div>
              <p class="muted small">
                {{
                  project.engine.kind === 'local'
                    ? 'Linked to a local engine checkout.'
                    : engineLabel(project) + '.'
                }}
              </p>
              <div class="pick">
                <M3Select
                  v-model="chosen"
                  class="grow"
                  label="Version"
                  :options="releaseOptions"
                  searchable
                />
                <button
                  type="button"
                  class="btn btn-filled"
                  :disabled="!chosen || chosen === current || isRunning(id, 'upgrade')"
                  @click="upgrade"
                >
                  <Icon name="upgrade" :size="18" /> Change
                </button>
              </div>
              <TaskOutput v-if="upgradeTask" :task="upgradeTask" />
            </section>
          </div>
          <div class="col">
            <section v-if="newest" class="card">
              <div class="card-head">
                <Icon name="info" />
                <h2>Latest: {{ newest.version }}</h2>
              </div>
              <p class="muted small notes">
                {{ newest.notes.split('\n').find((l) => l.trim()) ?? '' }}
              </p>
              <div class="btns">
                <button type="button" class="btn btn-tonal" @click="hub.openExternal(newest.url)">
                  <Icon name="external" :size="18" /> Release notes
                </button>
              </div>
            </section>
          </div>
        </div>
      </TabPanels>
    </template>
  </div>
</template>

<style scoped>
.cols {
  display: flex;
  gap: 16px;
  align-items: flex-start;
}
.col,
.solo {
  flex: 1 1 0;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 16px;
}
@media (max-width: 900px) {
  .cols {
    flex-direction: column;
    align-items: stretch;
  }
}
.card {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.card .card-head {
  margin: 0;
}
.card > p {
  margin: 0;
}
.btns {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.pick {
  display: flex;
  align-items: center;
  gap: 8px;
}
.path {
  overflow-wrap: anywhere;
}
.copied {
  flex-wrap: nowrap;
}
.copied .grow {
  flex: 1;
  min-width: 0;
}
.anyway {
  margin-top: 10px;
}
.warn {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 12px 14px;
  border-radius: 12px;
  background: var(--tc);
  color: var(--on-tc);
}
.warn p {
  margin: 0;
}
.notes {
  white-space: pre-line;
}
/* Targets: tiles like the hub menu's (56 px rounded squares, the chosen one filled) */
.targets {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(88px, 1fr));
  gap: 10px;
}
.target {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 14px 6px 10px;
  border: 0;
  border-radius: 18px;
  background: var(--sch);
  color: var(--on-surface);
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  transition:
    background 200ms var(--ease),
    border-radius 200ms var(--ease);
}
.target.on {
  background: var(--secc);
  color: var(--on-secc);
  border-radius: 28px;
}
.target .dot {
  position: absolute;
  top: 10px;
  right: 12px;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--ok);
}
/* On a narrow window the title row keeps its actions beside the title */
@media (max-width: 600px) {
  .wide {
    display: none;
  }
  /* The label gone, the filled button is a 40 px circle like an icon button */
  .editor {
    width: 40px;
    padding: 0;
    justify-content: center;
  }
}
</style>
