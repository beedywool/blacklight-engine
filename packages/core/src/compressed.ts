// Its own chunk: only games built with `compressImages` download it.
import {
  Assets,
  extensions,
  getSupportedTextureFormats,
  loadKTX2,
  setKTXTranscoderPath,
  type Texture,
} from 'pixi.js';

const COMPRESSED = ['bc7-rgba-unorm', 'bc3-rgba-unorm', 'etc2-rgba8unorm', 'astc-4x4-unorm'];

/**
 * A loader of compressed images, or `undefined` when this device reads none of their formats: the
 * normal images are then better.
 */
export async function compressedImages(transcoder: {
  js: string;
  wasm: string;
}): Promise<((url: string) => Promise<Texture>) | undefined> {
  const supported = await getSupportedTextureFormats();
  if (!COMPRESSED.some((format) => (supported as string[]).includes(format))) return undefined;
  // Absolute: the worker that reads them has no page address of its own.
  const absolute = (url: string) => new URL(url, document.baseURI).href;
  setKTXTranscoderPath({ jsUrl: absolute(transcoder.js), wasmUrl: absolute(transcoder.wasm) });
  extensions.add(loadKTX2);
  return async (url) => {
    const texture = await Assets.load<Texture>({
      src: absolute(url),
      parser: 'ktx2',
      data: { resolution: 1 },
    });
    // The build multiplied the colors by their alpha already.
    texture.source.alphaMode = 'premultiplied-alpha';
    return texture;
  };
}
