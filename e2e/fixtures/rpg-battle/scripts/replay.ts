// Prints the checksums of the recorded battle and of 60 others:
//   node scripts/replay.ts   (V8)       bun scripts/replay.ts   (JavaScriptCore)
import { replayResult } from '../replay';

console.log(JSON.stringify(replayResult()));
