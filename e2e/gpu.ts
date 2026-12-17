import { accessSync, constants, readdirSync } from 'node:fs';

/** Whether this Linux machine has a graphics card this user can draw with. */
function hasGpu(): boolean {
  if (process.platform !== 'linux' || process.env.CI || process.env.BLACKLIGHT_NO_GPU) return false;
  try {
    return readdirSync('/dev/dri').some((name) => {
      if (!name.startsWith('renderD')) return false;
      accessSync(`/dev/dri/${name}`, constants.R_OK | constants.W_OK);
      return true;
    });
  } catch {
    return false;
  }
}

/**
 * Chromium's options to draw WebGL with the graphics card in headless mode. Without them it draws
 * in software, about seven times slower and on the CPUs the other tests need.
 * `BLACKLIGHT_NO_GPU=1` turns them off, to see what a runner without a card sees.
 */
export const GPU_ARGS: string[] = hasGpu()
  ? ['--use-angle=gl-egl', '--enable-gpu', '--ignore-gpu-blocklist']
  : [];
