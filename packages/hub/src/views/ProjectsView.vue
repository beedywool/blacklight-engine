<script setup lang="ts">
// Projects: every game the hub knows, last opened first. New project starts from a template; Add
// takes a game folder that already exists (a repository root finds its game folder by itself).
import { ref } from 'vue';
import { useRouter } from 'vue-router';
import AppMark from '@beedywool/kit/components/AppMark.vue';
import Icon from '@beedywool/kit/components/Icon.vue';
import { toast, toastError } from '@beedywool/kit/lib/ui';
import ProjectCard from '@/components/ProjectCard.vue';
import NewProjectDialog from '@/components/NewProjectDialog.vue';
import { hub } from '@/api';
import { state } from '@/store';

const router = useRouter();
const creating = ref(false);

async function add() {
  try {
    const project = await hub.addProject();
    if (!project) return;
    const list = (state.projects ??= []);
    if (!list.some((p) => p.id === project.id)) list.unshift(project);
    toast(`${project.name} added.`);
    void router.push(`/projects/${project.id}`);
  } catch (e) {
    toastError(e);
  }
}
</script>

<template>
  <div class="page">
    <div class="page-title">
      <h1>Projects</h1>
      <span v-if="state.projects?.length" class="muted">{{ state.projects.length }}</span>
      <div v-if="state.projects?.length" class="acts">
        <button type="button" class="btn btn-tonal" @click="add">
          <Icon name="folderOpen" :size="18" /> Add
        </button>
        <button type="button" class="btn btn-filled" @click="creating = true">
          <Icon name="plus" :size="18" /> New project
        </button>
      </div>
    </div>
    <section v-if="state.projects && !state.projects.length" class="card empty">
      <AppMark :size="72" />
      <h2>No projects yet</h2>
      <p class="muted">Create a game from a template, or add one you already have.</p>
      <div class="row-acts">
        <button type="button" class="btn btn-tonal" @click="add">
          <Icon name="folderOpen" :size="18" /> Add a folder
        </button>
        <button type="button" class="btn btn-filled" @click="creating = true">
          <Icon name="plus" :size="18" /> New project
        </button>
      </div>
    </section>
    <TransitionGroup v-else-if="state.projects" tag="div" name="list" class="card-grid">
      <ProjectCard v-for="p in state.projects" :key="p.id" class="rise-in" :project="p" />
    </TransitionGroup>
    <NewProjectDialog v-model="creating" />
  </div>
</template>

<style scoped>
.row-acts {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
}
</style>
