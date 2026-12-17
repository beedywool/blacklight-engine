// Release builds with `compressImages`: images in a form the graphics card reads as it is (KTX2,
// Basis Universal), which takes a quarter of its memory.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { PNG } from 'pngjs';

/** Smaller loose images gain nothing: the card rounds them up anyway. */
const MIN_PIXELS = 128 * 128;
// In the cache key: another setting below makes other files.
const RECIPE = 'uastc-zstd-premultiplied-1';

/** The picture as the card needs it: sides in blocks of 4 px, colors multiplied by their alpha. */
export function prepareImage(png: PNG): PNG {
  const width = Math.ceil(png.width / 4) * 4;
  const height = Math.ceil(png.height / 4) * 4;
  const out = new PNG({ width, height });
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      // The added pixels repeat the edge, so filtering sees no border.
      const from = (Math.min(y, png.height - 1) * png.width + Math.min(x, png.width - 1)) * 4;
      const to = (y * width + x) * 4;
      const alpha = png.data[from + 3]!;
      for (let c = 0; c < 3; c++)
        out.data[to + c] = Math.round((png.data[from + c]! * alpha) / 255);
      out.data[to + 3] = alpha;
    }
  return out;
}

/** `true` when compressing a loose image of this size is worth a second file. */
export function worthCompressing(size: { width: number; height: number }): boolean {
  return size.width * size.height >= MIN_PIXELS;
}

/** A PNG as KTX2, from the cache of the project when the same image was built before. */
export async function compressImage(root: string, data: Buffer): Promise<Buffer> {
  const hash = createHash('sha256').update(RECIPE).update(data).digest('hex').slice(0, 24);
  const dir = join(root, 'node_modules', '.cache', 'blacklight-ktx2');
  const cached = join(dir, `${hash}.ktx2`);
  if (existsSync(cached)) return readFileSync(cached);
  const image = prepareImage(PNG.sync.read(data));
  // Loaded on demand: 2 MB that most builds do not need.
  const { encodeToKTX2 } = await import('ktx2-encoder');
  const log = console.log;
  // The encoder prints its own progress for every image.
  console.log = () => {};
  let encoded: Uint8Array;
  try {
    encoded = await encodeToKTX2(new Uint8Array(data), {
      isUASTC: true,
      needSupercompression: true,
      generateMipmap: false,
      isPerceptual: true,
      isSetKTX2SRGBTransferFunc: false,
      imageDecoder: () =>
        Promise.resolve({
          data: new Uint8Array(image.data),
          width: image.width,
          height: image.height,
        }),
    });
  } finally {
    console.log = log;
  }
  mkdirSync(dir, { recursive: true });
  writeFileSync(cached, encoded);
  return Buffer.from(encoded);
}

/**
 * Functions libktx makes from text with `new Function`, which the content security policy of a
 * release build refuses, written out as plain functions: `[start, what follows it, replacement]`.
 */
const WITHOUT_EVAL: [string, string, string][] = [
  [
    'function createNamedFunction(name,body){',
    'function extendError(',
    'function createNamedFunction(name,body){return {[makeLegalFunctionName(name)]:function(){return body.apply(this,arguments)}}[makeLegalFunctionName(name)]}',
  ],
  [
    'function makeDynCaller(dynCall){',
    'var dc=Module["dynCall_"+signature]',
    'function makeDynCaller(dynCall){return function(...args){return dynCall(rawFunction,...args)}}',
  ],
  [
    'function craftInvokerFunction(',
    'function __embind_register_class_function(',
    `function craftInvokerFunction(humanName,argTypes,classType,cppInvokerFunc,cppTargetFunc){
var count=argTypes.length-2;
if(count<0)throwBindingError("argTypes array size mismatch! Must at least get return value and 'this' types!");
var isMethod=argTypes[1]!==null&&classType!==null;
var stack=argTypes.slice(1).some(function(t){return t!==null&&t.destructorFunction===undefined});
var returns=argTypes[0].name!=="void";
return function(...given){
if(given.length!==count)throwBindingError("function "+humanName+" called with "+given.length+" arguments, expected "+count+" args!");
var destructors=stack?[]:null;
var wired=given.map(function(value,i){return [argTypes[i+2],value]});
if(isMethod)wired.unshift([argTypes[1],this]);
wired=wired.map(function(pair){return [pair[0],pair[0].toWireType(destructors,pair[1])]});
var rv=cppInvokerFunc(cppTargetFunc,...wired.map(function(pair){return pair[1]}));
if(stack)runDestructors(destructors);
else wired.forEach(function(pair){if(pair[0].destructorFunction!==null)pair[0].destructorFunction(pair[1])});
if(returns)return argTypes[0].fromWireType(rv)}}`,
  ],
  [
    'function __emval_get_method_caller(',
    'function __emval_get_module_property(',
    `function __emval_get_method_caller(argCount,argTypes){
var types=__emval_lookupTypes(argCount,argTypes);var retType=types[0];var argTs=types.slice(1);
return __emval_addMethodCaller(function(handle,name,destructors,args){
var values=argTs.map(function(t){var value=t.readValueFromPointer(args);args+=t["argPackAdvance"];return value});
var rv=handle[name](...values);
argTs.forEach(function(t,i){if(t["deleteObject"])t.deleteObject(values[i])});
if(!retType.isVoid)return retType.toWireType(destructors,rv)})}`,
  ],
  [
    'function craftEmvalAllocator(argCount){',
    'var emval_newers={}',
    `function craftEmvalAllocator(argCount){return function(constructor,argTypes,args){
var values=[];
for(var i=0;i<argCount;++i){var t=requireRegisteredType(Module["HEAP32"][(argTypes>>>2)+i],"parameter "+i);values.push(t.readValueFromPointer(args));args+=t["argPackAdvance"]}
return __emval_register(new constructor(...values))}}`,
  ],
];

/** libktx's loader without `new Function`. Throws when the file is not the one known here. */
export function withoutEval(source: string): string {
  let out = source;
  for (const [start, next, replacement] of WITHOUT_EVAL) {
    const from = out.indexOf(start);
    const to = out.indexOf(next, from);
    if (from < 0 || to < 0)
      throw new Error(
        `The KTX decoder of this Pixi version is not the one \`compressImages\` knows ("${start}" not found). Remove \`compressImages\` from game.config.ts, or use the Pixi version of the engine.`,
      );
    out = out.slice(0, from) + replacement + out.slice(to);
  }
  // Apache-2.0, section 4(b): a changed file says so.
  return `/* libktx, The Khronos Group, Apache-2.0. Changed by Blacklight Engine: no new Function(). */\n${out}`;
}

/** The decoder a game needs to read KTX2 files: Khronos' libktx, shipped with Pixi. */
export function transcoderFiles(): { name: string; data: Buffer }[] {
  const core = createRequire(createRequire(import.meta.url).resolve('@blacklight/core/config'));
  const dir = join(core.resolve('pixi.js'), '..', '..', 'transcoders', 'ktx');
  return [
    {
      name: 'libktx.js',
      data: Buffer.from(withoutEval(readFileSync(join(dir, 'libktx.js'), 'utf8'))),
    },
    { name: 'libktx.wasm', data: readFileSync(join(dir, 'libktx.wasm')) },
  ];
}
