// Reads the minified page script on stdin and writes relay/ui-js.js (a module whose default export is the script text).
// Run through `npm --prefix relay run js`; do not edit ui-js.js by hand.
import { readFileSync } from 'node:fs';

const js = readFileSync(0, 'utf8').trim();
if (!js) throw new Error('empty bundle');
process.stdout.write(`// Generated from relay/ui/app.js by \`npm --prefix relay ci && npm --prefix relay run js\`. Do not edit.\nexport default ${JSON.stringify(js)};\n`);
