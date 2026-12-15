<script setup lang="ts">
// Market: what the registry lists, in two tabs. Verified holds the official items and the ones the
// maintainer reviewed; Community holds what npm keywords and GitHub topics list automatically, not
// reviewed. Modules, asset packs and objects go into a project (its `blacklight add`); a template
// starts a new project.
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import AppTabs from '@beedywool/kit/components/AppTabs.vue';
import Icon from '@beedywool/kit/components/Icon.vue';
import LoadSwap from '@beedywool/kit/components/LoadSwap.vue';
import M3Dialog from '@beedywool/kit/components/M3Dialog.vue';
import M3Select from '@beedywool/kit/components/M3Select.vue';
import SkeletonBlock from '@beedywool/kit/components/SkeletonBlock.vue';
import TabPanels from '@beedywool/kit/components/TabPanels.vue';
import MarketPreview from '@/components/MarketPreview.vue';
import NewProjectDialog from '@/components/NewProjectDialog.vue';
import PluginIcon from '@/components/PluginIcon.vue';
import { hub, type ItemKind, type RegistryModule } from '@/api';
import { addsWhat, byDownloads, byName, KIND_TEXT, KINDS, shortCount, sourceUrl } from '@/market';
import { loadRegistry, run, state } from '@/store';

const route = useRoute();
const router = useRouter();

const TABS = [
  { id: 'verified', label: 'Verified', icon: 'verified' },
  { id: 'community', label: 'Community', icon: 'group' },
] as const;
const tab = computed({
  get: () => (route.params.tab === 'community' ? 'community' : 'verified'),
  set: (t: string) => void router.replace(t === 'community' ? '/market/community' : '/market'),
});
const community = computed(() => tab.value === 'community');

const kind = ref<ItemKind | 'all'>('all');
const query = ref('');
const inTab = computed(() =>
  (state.registry ?? []).filter((m) => (m.tier === 'community') === community.value),
);
const shown = computed(() => {
  const q = query.value.trim().toLowerCase();
  return inTab.value
    .filter((m) => kind.value === 'all' || m.kind === kind.value)
    .filter(
      (m) =>
        !q ||
        m.name.includes(q) ||
        m.description.toLowerCase().includes(q) ||
        m.package.includes(q),
    )
    .sort(community.value ? byDownloads : byName);
});
onMounted(() => void loadRegistry());

// Add to a project
const adding = ref<RegistryModule | null>(null);
const dialogOpen = computed({
  get: () => adding.value !== null,
  set: (v) => {
    if (!v) adding.value = null;
  },
});
const projectId = ref('');
const projectOptions = computed(() =>
  (state.projects ?? [])
    .filter((p) => !p.missing)
    .map((p) => {
      const name = adding.value?.name;
      const has = p.plugins.some((x) => x.name === name) || p.content.some((x) => x.name === name);
      return {
        value: p.id,
        label: p.name,
        hint: has ? 'Already has it' : !p.installed ? 'Install it first' : undefined,
        disabled: has || !p.installed,
      };
    }),
);
function startAdd(m: RegistryModule) {
  adding.value = m;
  projectId.value = projectOptions.value.find((o) => !o.disabled)?.value ?? '';
}
async function confirmAdd() {
  const m = adding.value;
  if (!m || !projectId.value) return;
  const task = await run(projectId.value, 'add', m.name, m.tier === 'community');
  adding.value = null;
  if (task) void router.push(`/projects/${projectId.value}/content`);
}

// A template starts a new project
const creating = ref(false);
const template = ref<string>();
function startProject(m: RegistryModule) {
  template.value = m.name;
  creating.value = true;
}
</script>

<template>
  <div class="page">
    <div class="page-title">
      <h1>Market</h1>
      <span v-if="state.registry" class="muted">{{ state.registry.length }} items</span>
    </div>
    <AppTabs v-model="tab" :tabs="[...TABS]" label="Market" />
    <label class="field">
      <Icon name="search" />
      <input v-model="query" type="search" placeholder="Search the market" aria-label="Search" />
    </label>
    <div class="segmented kinds" role="radiogroup" aria-label="Kind">
      <button
        type="button"
        role="radio"
        :class="{ on: kind === 'all' }"
        :aria-checked="kind === 'all'"
        @click="kind = 'all'"
      >
        All
      </button>
      <button
        v-for="k in KINDS"
        :key="k"
        type="button"
        role="radio"
        :class="{ on: kind === k }"
        :aria-checked="kind === k"
        @click="kind = k"
      >
        <Icon :name="KIND_TEXT[k].icon" :size="18" :filled="kind === k" />
        {{ KIND_TEXT[k].plural }}
      </button>
    </div>
    <TabPanels :panel="tab">
      <div :key="tab" class="panel">
        <p v-if="community" class="note small">
          <Icon name="alert" :size="18" />
          <span
            >Listed automatically from npm and GitHub, not reviewed: read an item's source before
            you add it.</span
          >
        </p>
        <LoadSwap :ready="state.registry !== null">
          <template #skeleton>
            <div class="card-grid">
              <div v-for="n in 6" :key="n" class="card">
                <SkeletonBlock kind="lines" :count="3" />
              </div>
            </div>
          </template>
          <section v-if="!shown.length" class="card empty">
            <h2>{{ query || kind !== 'all' ? 'No match' : 'Nothing here yet' }}</h2>
            <p class="muted">
              {{
                query || kind !== 'all'
                  ? 'Try another word or kind.'
                  : community
                    ? 'No community item is listed yet.'
                    : 'The registry could not be read.'
              }}
            </p>
          </section>
          <TransitionGroup v-else tag="div" name="list" class="card-grid">
            <article v-for="m in shown" :key="m.name" class="card item">
              <MarketPreview v-if="m.hasPreview" :name="m.name" />
              <div class="card-head">
                <PluginIcon :src="m.icon" />
                <h2 class="ellipsis">{{ m.name }}</h2>
                <Icon
                  v-if="m.official"
                  v-tip="'Maintained with the engine'"
                  name="verified"
                  :size="20"
                  filled
                  aria-label="Official"
                />
              </div>
              <p class="muted small desc">{{ m.description || m.package }}</p>
              <div class="chips">
                <span class="chip"
                  ><Icon :name="KIND_TEXT[m.kind].icon" :size="16" />{{
                    KIND_TEXT[m.kind].label
                  }}</span
                >
                <span v-if="m.tier === 'community'" class="chip tone tone-warn">Not reviewed</span>
                <span class="chip chip-outline">{{ m.version }}</span>
                <template v-if="m.kind === 'module'">
                  <span v-for="p in m.platforms" :key="p" class="chip chip-outline">{{ p }}</span>
                </template>
                <span v-if="m.downloads" class="chip chip-outline"
                  ><Icon name="download" :size="16" />{{ shortCount(m.downloads) }}</span
                >
              </div>
              <div class="btns">
                <button
                  v-if="m.kind === 'template'"
                  type="button"
                  class="btn btn-tonal"
                  @click="startProject(m)"
                >
                  <Icon name="plus" :size="18" /> New project
                </button>
                <button
                  v-else
                  type="button"
                  class="btn btn-tonal"
                  :disabled="!state.projects?.length"
                  @click="startAdd(m)"
                >
                  <Icon name="plus" :size="18" /> Add to a project
                </button>
                <button
                  v-if="sourceUrl(m)"
                  type="button"
                  class="btn btn-text"
                  @click="hub.openExternal(sourceUrl(m)!)"
                >
                  <Icon name="external" :size="18" /> Source
                </button>
              </div>
            </article>
          </TransitionGroup>
        </LoadSwap>
      </div>
    </TabPanels>
    <M3Dialog v-model="dialogOpen" :title="`Add ${adding?.name ?? ''}`">
      <div v-if="adding" class="form">
        <div v-if="adding.tier === 'community'" class="warn">
          <Icon name="alert" :size="20" />
          <p class="small">
            Not reviewed: {{ adding.name }} is listed automatically. Read its source before you use
            it.
          </p>
        </div>
        <p class="muted small">{{ addsWhat(adding) }}</p>
        <p v-if="adding.permissions.length" class="muted small">
          May use: {{ adding.permissions.join(', ') }}.
        </p>
        <M3Select
          v-model="projectId"
          label="Project"
          placeholder="Choose a project"
          :options="projectOptions"
        />
      </div>
      <template #actions>
        <button
          v-if="adding && adding.tier === 'community' && sourceUrl(adding)"
          type="button"
          class="btn btn-text st"
          @click="hub.openExternal(sourceUrl(adding)!)"
        >
          Source
        </button>
        <button type="button" class="btn btn-text st" @click="adding = null">Cancel</button>
        <button type="button" class="btn btn-filled st" :disabled="!projectId" @click="confirmAdd">
          {{ adding?.tier === 'community' ? 'Add anyway' : 'Add' }}
        </button>
      </template>
    </M3Dialog>
    <NewProjectDialog v-model="creating" :template="template" />
  </div>
</template>

<style scoped>
/* On a phone the five kinds drop their icons and tighten, so most of the row fits; the rest scrolls */
@media (max-width: 600px) {
  .kinds > button {
    height: 34px;
    padding: 0 12px;
    font-size: 13px;
  }
  .kinds > button .ms {
    display: none;
  }
}
.panel {
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.note {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  color: var(--on-sv);
}
.note .ms,
.warn .ms {
  flex: none;
  color: var(--tertiary);
}
.item {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
}
.item .card-head {
  margin: 0;
  gap: 14px;
  flex-wrap: nowrap;
}
.desc {
  margin: 0;
}
.chips,
.btns {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.btns {
  margin-top: auto;
}
.form {
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.form p {
  margin: 0;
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
.warn .ms {
  color: var(--on-tc);
}
</style>
