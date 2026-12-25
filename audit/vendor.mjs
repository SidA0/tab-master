import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
const dir=fileURLToPath(new URL('../dist/vendor/',import.meta.url));
export function load(name) {
  const module={exports:{}};
  const file=dir+name+'.js';
  Function('module','exports','require','__dirname','__filename',readFileSync(file,'utf8'))(module,module.exports,createRequire(import.meta.url),dir,file);
  return module.exports;
}
export const clipper=load('clipper');
export const cad=()=>load('occt-import-js')({wasmBinary:readFileSync(dir+'occt-import-js.wasm')});
