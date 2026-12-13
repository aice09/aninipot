// Reads the minified CSS on stdin and writes relay/ui-css.js (a module whose default export is the CSS string).
// Run through `npm --prefix relay run css`; do not edit ui-css.js by hand.
import { readFileSync } from 'node:fs';

const css = readFileSync(0, 'utf8').trim();
if (!css || css.includes('</style')) throw new Error('empty CSS, or CSS that would close the <style> tag');
process.stdout.write(`// Generated from relay/ui/input.css by \`npm --prefix relay ci && npm --prefix relay run css\`. Do not edit.\nexport default ${JSON.stringify(css)};\n`);
