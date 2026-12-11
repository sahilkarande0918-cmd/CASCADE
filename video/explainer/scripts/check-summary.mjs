// Prints the errors and the warnings worth reading from the latest `hyperframes check` report.
import { readdirSync, readFileSync, statSync } from 'node:fs';
const dir = '.hyperframes/artifacts/checks/';
const f = readdirSync(dir).map((n) => dir + n).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
const j = JSON.parse(readFileSync(f, 'utf8'));
const all = ['lint', 'runtime', 'layout', 'motion', 'contrast', 'craft', 'audio'].flatMap((k) => j[k]?.findings ?? []);
console.log('ok', j.ok, all.filter((x) => x.severity === 'error').length, 'errors');
for (const x of all) if (x.severity === 'error' || (x.severity === 'warning' && !/nested_media_start|track_too_dense/.test(x.code)))
  console.log(x.severity, x.code, '|', (x.sourceFile ?? '').split(/[\\/]/).pop(), '|', x.selector, '|', x.time, '|', (x.message ?? '').slice(0, 130));
