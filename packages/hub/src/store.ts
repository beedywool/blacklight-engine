// What every page shares: the projects (local data, read from their folders: shown at once, never
// behind a skeleton), the tasks with their live output, and the lists read from the internet (kept
// for the visit, so coming back to a page shows them at once and refreshes them quietly).
import { reactive } from 'vue';
import { toastError } from '@beedywool/kit/lib/ui';
import {
  hub,
  type EngineRelease,
  type HubProject,
  type RegistryModule,
  type TaskInfo,
  type TaskKind,
} from './api';

export const state = reactive({
  projects: null as HubProject[] | null,
  tasks: {} as Record<string, TaskInfo>,
  releases: null as EngineRelease[] | null,
  registry: null as RegistryModule[] | null,
});

let started = false;

/** Reads the projects and running tasks, then follows every task change. Once per window. */
export async function startStore(): Promise<void> {
  if (started) return;
  started = true;
  await hub.onTask((task) => {
    const before = state.tasks[task.id];
    state.tasks[task.id] = task;
    // A task that ends may have changed the project (install, add, upgrade): read it again
    if (before?.state === 'running' && task.state !== 'running')
      void refreshProject(task.projectId);
  });
  for (const task of await hub.tasks()) state.tasks[task.id] = task;
  await loadProjects();
}

export async function loadProjects(): Promise<void> {
  try {
    state.projects = await hub.listProjects();
  } catch (e) {
    state.projects ??= [];
    toastError(e);
  }
}

export async function refreshProject(id: string): Promise<void> {
  try {
    const fresh = await hub.getProject(id);
    const list = state.projects ?? [];
    const at = list.findIndex((p) => p.id === id);
    if (at >= 0) list.splice(at, 1, fresh);
    else list.unshift(fresh);
  } catch {
    // Removed meanwhile: the list no longer has it.
  }
}

export function projectById(id: string): HubProject | undefined {
  return state.projects?.find((p) => p.id === id);
}

/** The latest run of a task in a project (the running one first). */
export function taskOf(projectId: string, kind: TaskKind, arg?: string): TaskInfo | undefined {
  let found: TaskInfo | undefined;
  for (const t of Object.values(state.tasks)) {
    if (t.projectId !== projectId || t.kind !== kind || (arg !== undefined && t.arg !== arg))
      continue;
    if (
      !found ||
      t.state === 'running' ||
      (found.state !== 'running' && t.startedAt > found.startedAt)
    )
      found = t;
  }
  return found;
}

export function isRunning(projectId: string, kind: TaskKind, arg?: string): boolean {
  return taskOf(projectId, kind, arg)?.state === 'running';
}

/**
 * Starts a task and keeps it in the state; errors go to the snackbar. `confirmed` answers the CLI's
 * question: add a community item anyway, remove changed copied content anyway.
 */
export async function run(
  projectId: string,
  kind: TaskKind,
  arg?: string,
  confirmed = false,
): Promise<TaskInfo | undefined> {
  try {
    const task = await hub.runTask(projectId, kind, arg, confirmed);
    state.tasks[task.id] = task;
    return task;
  } catch (e) {
    toastError(e);
    return undefined;
  }
}

export async function loadReleases(): Promise<void> {
  try {
    state.releases = await hub.releases();
  } catch (e) {
    state.releases ??= [];
    toastError(e);
  }
}

export async function loadRegistry(): Promise<void> {
  try {
    state.registry = await hub.registry();
  } catch (e) {
    state.registry ??= [];
    toastError(e);
  }
}

/** How a project's engine reads in a chip. */
export function engineLabel(p: HubProject): string {
  switch (p.engine.kind) {
    case 'release':
      return `Engine ${p.engine.version}`;
    case 'vendored':
      return p.engine.version ? `Engine ${p.engine.version} (vendored)` : 'Vendored engine';
    case 'local':
      return 'Local engine';
    default:
      return 'Engine unknown';
  }
}

export function engineVersion(p: HubProject): string | undefined {
  return p.engine.kind === 'release' || p.engine.kind === 'vendored' ? p.engine.version : undefined;
}

/** Market screenshots read so far (a `data:` URL, or `null` for none), kept for the visit. */
const previews = reactive(new Map<string, string | null>());
const asked = new Set<string>();

/** A market item's screenshot: `undefined` while it comes, then the image or `null`. */
export function previewOf(name: string): string | null | undefined {
  if (!asked.has(name)) {
    asked.add(name);
    hub.registryPreview(name).then(
      (url) => previews.set(name, url),
      () => previews.set(name, null),
    );
  }
  return previews.get(name);
}
