// The hub's own updates: a newer engine release is a newer hub (they share their version). The kit's
// updater asks GitHub's "latest release" address; the window cannot reach GitHub, so this answers it
// from the release list the Rust side reads (and keeps for offline use).
import { reactive } from 'vue';
import { appVersion, compareVersions } from '@beedywool/kit';
import { hub, type EngineRelease } from './api';

/** The newest release that is not a prerelease, once read. */
export const latest = reactive<{ release: EngineRelease | null }>({ release: null });

/** Is that release newer than this hub? Drives the badge on Settings. */
export function updateAvailable(): boolean {
  return !!latest.release && compareVersions(latest.release.version, appVersion()) > 0;
}

export async function readLatest(): Promise<EngineRelease | null> {
  const list = await hub.releases();
  latest.release = list.find((r) => !r.prerelease) ?? null;
  return latest.release;
}

/** A `fetch` for githubReleaseUpdater: answers `…/releases/latest` from hub.releases(). */
export const releasesFetch: typeof fetch = async () => {
  try {
    const release = await readLatest();
    if (!release) return new Response('{}', { status: 404 });
    return new Response(
      JSON.stringify({ tag_name: `v${release.version}`, html_url: release.url, assets: [] }),
      {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      },
    );
  } catch {
    return new Response('{}', { status: 503 });
  }
};
