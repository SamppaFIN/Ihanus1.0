// Paketoi selaimelle tarvittava moottori: src/web/slip-entry.ts → web/engine.js (IIFE, ei riippuvuuksia).
// Käyttö: npm run build:web   (testi src/__tests__/web-engine.test.ts varmistaa että tiedosto on ajan tasalla)

import { writeFileSync } from 'node:fs';
import { build } from 'esbuild';

const root = new URL('../../', import.meta.url).pathname;

export async function bundleEngine(): Promise<string> {
  const r = await build({
    entryPoints: [`${root}src/web/slip-entry.ts`],
    bundle: true,
    write: false,
    format: 'iife',
    target: 'es2019',
    platform: 'browser',
    legalComments: 'none',
    banner: { js: '/* Generoitu: npm run build:web (src/web/slip-entry.ts + src/engine). Älä muokkaa käsin. */' },
  });
  return r.outputFiles[0]!.text;
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const js = await bundleEngine();
  writeFileSync(`${root}web/engine.js`, js);
  console.log(`web/engine.js (${js.length} B)`);
}
