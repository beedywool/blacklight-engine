import type { Renderer } from 'pixi.js';

/** The parts of Pixi's renderer that hold its pipes (Pixi keeps them out of its public types). */
interface PipeHost {
  config: {
    renderPipes: { name: string; value: new (renderer: unknown, adaptor: unknown) => object }[];
    renderPipeAdaptors: { name: string; value: new () => object }[];
  };
  renderPipes: Record<string, object>;
  runners: { destroy: { add(item: object): void } };
}

/**
 * Gives a running renderer the pipes Pixi registered after it started. Pixi adds the code that
 * draws meshes and particles when the module holding it loads, and a renderer only reads the list
 * when it starts. A release build puts each scene in a chunk of its own: when only that scene uses
 * water, the mesh code arrives with it, after the renderer, and the first frame would fail.
 */
export function addLatePipes(renderer: Renderer | undefined): void {
  // No renderer in unit tests and on a server.
  if (!renderer) return;
  const host = renderer as unknown as PipeHost;
  for (const { name, value: Pipe } of host.config.renderPipes) {
    if (host.renderPipes[name]) continue;
    const Adaptor = host.config.renderPipeAdaptors.findLast((a) => a.name === name)?.value;
    const pipe = new Pipe(renderer, Adaptor ? new Adaptor() : null);
    host.renderPipes[name] = pipe;
    host.runners.destroy.add(pipe);
  }
}
