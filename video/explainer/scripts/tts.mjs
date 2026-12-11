// Generates the voiceover, one line per file, with Gnani Vachana TTS.
// Reads GNANI_API_KEY from the repo's git-ignored .env.local; never prints it.
// Usage: node scripts/tts.mjs [lineId...]
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

export const LINES = {
  l1: 'When a city floods, the water is only half the problem.',
  l2: 'The other half is the road that goes under. The bridge that closes. The bus that stops.',
  l3: 'One closed bridge can leave a whole neighbourhood with no way to reach a hospital.',
  l4: 'In 2015, the Adyar river rose in Chennai, and the Saidapet bridge flooded, cutting off whole parts of the city.',
  l5: 'We built Cascade to see that coming, and to fix it.',
  l6: 'Pick a real city. Then pick what goes wrong: a river flood, a cloudburst, an earthquake, failed bridges and trains.',
  l7: 'Cascade reads the city from open data. Every road, bridge, bus and metro line. Every hospital, school and market.',
  l8: 'Then it plays out the next seventy-two hours, hour by hour, and shows who gets cut off, and when.',
  l9: 'In this flood, fifteen neighbourhoods lose their last road to a hospital. Three hundred and fifty thousand people.',
  l10: 'Now tell it how many repair crews you have. It tries every fix it knows: clear a road, pump it dry, a temporary bridge, a replacement bus, a medical camp. And it picks what reaches the most people.',
  l11: 'With five crews, three hundred and fifty thousand becomes one hundred and eighty thousand.',
  l12: 'Planners get the full toolkit: safe routes at night, step-free trips, detours for traffic police, crowding, and the links most worth strengthening.',
  l13: 'It runs in the browser, works offline for crews in the field, and we check it against real floods, misses included.',
  l14: 'Cascade. Keep the city moving, even when it breaks.',
};

import { fileURLToPath } from 'node:url';
const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];

const env = isMain ? readFileSync(new URL('../../../.env.local', import.meta.url), 'utf8') : '';
const key = env.match(/^GNANI_API_KEY=(.+)$/m)?.[1]?.trim();
if (isMain && !key) throw new Error('GNANI_API_KEY missing from .env.local');

if (isMain) mkdirSync(new URL('../assets/vo/', import.meta.url), { recursive: true });
const ids = !isMain ? [] : process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(LINES);
for (const id of ids) {
  const res = await fetch('https://api.vachana.ai/api/v1/tts/inference', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-API-Key-ID': key },
    body: JSON.stringify({
      text: LINES[id],
      model: 'timbre-v2.5',
      voice: 'Kaveri',
      language: 'en-IN',
      speed: 1.0,
      audio_config: { sample_rate: 48000, num_channels: 1, sample_width: 2, encoding: 'linear_pcm', container: 'wav' },
    }),
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) {
    console.error(`${id}: HTTP ${res.status} ${(await res.text()).slice(0, 300)}`);
    process.exit(1);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  writeFileSync(new URL(`../assets/vo/${id}.wav`, import.meta.url), buf);
  console.log(`${id}: ${buf.length} bytes`);
}
