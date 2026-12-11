// One sample line in each timbre-v3.0 female voice, so the voice can be chosen by ear.
import { readFileSync, writeFileSync } from 'node:fs';
const key = readFileSync(new URL('../../../.env.local', import.meta.url), 'utf8').match(/^GNANI_API_KEY=(.+)$/m)?.[1]?.trim();
const text = 'When a city floods, the water is only half the problem. The other half is the road that goes under.';
for (const voice of ['Shivani', 'Lakshmi', 'Kalpana', 'Chetana', 'Vasudha', 'Riyaa', 'Tarika']) {
  const res = await fetch('https://api.vachana.ai/api/v1/tts/inference', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-API-Key-ID': key },
    body: JSON.stringify({ text, model: 'timbre-v3.0', voice, language: 'en-IN', speed: 1.0, audio_config: { sample_rate: 48000, num_channels: 1, sample_width: 2, encoding: 'linear_pcm', container: 'wav' } }),
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) { console.log(voice, 'HTTP', res.status, (await res.text()).slice(0, 200)); continue; }
  const buf = Buffer.from(await res.arrayBuffer());
  writeFileSync(new URL(`../assets/voice-samples/${voice}.wav`, import.meta.url), buf);
  console.log(voice, (buf.length / 96000).toFixed(2), 's');
}
