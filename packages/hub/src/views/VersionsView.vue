<script setup lang="ts">
// Versions: the engine's releases on GitHub, newest first, with the projects on each. Nothing is
// installed globally: a project depends on one release, changed from its Engine tab.
import { computed, onMounted, ref } from 'vue';
import Icon from '@beedywool/kit/components/Icon.vue';
import LoadSwap from '@beedywool/kit/components/LoadSwap.vue';
import M3Expand from '@beedywool/kit/components/M3Expand.vue';
import SkeletonBlock from '@beedywool/kit/components/SkeletonBlock.vue';
import { appVersion } from '@beedywool/kit';
import NewProjectDialog from '@/components/NewProjectDialog.vue';
import { hub } from '@/api';
import { engineVersion, loadReleases, state } from '@/store';

onMounted(() => void loadReleases());
const creatingWith = ref<string | undefined>();
const creating = computed({
  get: () => creatingWith.value !== undefined,
  set: (v) => {
    if (!v) creatingWith.value = undefined;
  },
});
function projectsOn(version: string): string[] {
  return (state.projects ?? []).filter((p) => engineVersion(p) === version).map((p) => p.name);
}
function day(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? ''
    : d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}
</script>

<template>
  <div class="page">
    <div class="page-title">
      <h1>Versions</h1>
      <span class="muted">This hub: {{ appVersion() }}</span>
    </div>
    <LoadSwap :ready="state.releases !== null">
      <template #skeleton>
        <div class="list">
          <div v-for="n in 4" :key="n" class="card"><SkeletonBlock kind="lines" :count="2" /></div>
        </div>
      </template>
      <section v-if="!state.releases?.length" class="card empty">
        <h2>No releases</h2>
        <p class="muted">GitHub could not be reached.</p>
      </section>
      <div v-else class="list">
        <article v-for="(r, i) in state.releases" :key="r.version" class="card release">
          <div class="card-head">
            <Icon name="versions" :filled="i === 0" />
            <h2>{{ r.version }}</h2>
            <span class="muted small">{{ day(r.date) }}</span>
            <span v-if="i === 0" class="chip tone tone-ok">Latest</span>
            <span v-if="r.prerelease" class="chip tone tone-warn">Prerelease</span>
          </div>
          <p v-if="projectsOn(r.version).length" class="small">
            Used by {{ projectsOn(r.version).join(', ') }}
          </p>
          <M3Expand v-if="r.notes.trim()">
            <template #summary>Release notes</template>
            <pre class="notes small">{{ r.notes.trim() }}</pre>
          </M3Expand>
          <div class="btns">
            <button type="button" class="btn btn-tonal" @click="creatingWith = r.version">
              <Icon name="plus" :size="18" /> New project
            </button>
            <button type="button" class="btn btn-text" @click="hub.openExternal(r.url)">
              <Icon name="external" :size="18" /> GitHub
            </button>
          </div>
        </article>
      </div>
    </LoadSwap>
    <NewProjectDialog v-model="creating" :version="creatingWith" />
  </div>
</template>

<style scoped>
.list {
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.release {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.release .card-head {
  margin: 0;
  flex-wrap: wrap;
}
.release p {
  margin: 0;
}
.notes {
  margin: 0;
  white-space: pre-wrap;
  font-family: inherit;
  color: var(--on-sv);
}
.btns {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
</style>
