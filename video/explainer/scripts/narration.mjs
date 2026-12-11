// Places each voiceover line at its start time and mixes one narration track.
// The starts are the film's clock: every scene is timed to them (see SCRIPT.md).
import { execFileSync } from 'node:child_process';
export const STARTS = { l1: 2.0, l2: 5.6, l3: 11.0, l4: 16.8, l5: 26.4, l6: 31.8, l7: 40.8, l8: 50.0, l9: 58.0, l10: 66.2, l11: 79.2, l12: 86.6, l13: 97.2, l14: 106.6 };
export const LENGTH = 116;
import { fileURLToPath } from 'node:url';
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const ids = Object.keys(STARTS);
  const args = ['-y', ...ids.flatMap((id) => ['-i', `assets/vo/${id}.wav`])];
  const chains = ids.map((id, i) => `[${i}:a]adelay=${Math.round(STARTS[id] * 1000)}:all=1[a${i}]`).join(';');
  const mix = `${chains};${ids.map((_, i) => `[a${i}]`).join('')}amix=inputs=${ids.length}:normalize=0,apad,atrim=0:${LENGTH}[out]`;
  execFileSync('ffmpeg', [...args, '-filter_complex', mix, '-map', '[out]', '-ar', '48000', '-ac', '1', 'assets/vo/narration.wav'], { stdio: 'inherit' });
}
