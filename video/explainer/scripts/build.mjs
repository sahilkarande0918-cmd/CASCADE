// Builds the film's clock from the voice: trims each line's silences, places the
// lines back to back, mixes the narration, transcribes it for word times, and
// writes the timing data every scene reads, the root composition and the captions.
// Usage: node scripts/build.mjs   (after node scripts/tts.mjs)
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { LINES } from './tts.mjs';

const ids = Object.keys(LINES);
const LEAD = 0.9, GAP = 0.3, TAIL = 3.4;
const sh = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
mkdirSync('assets/vo/trim', { recursive: true });
const dur = {};
for (const id of ids) {
  const out = `assets/vo/trim/${id}.wav`;
  // Cut leading and trailing silence below -45 dB, keep 60 ms of air at each end.
  sh('ffmpeg', ['-v', 'error', '-y', '-i', `assets/vo/${id}.wav`, '-af',
    'silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.06,areverse,silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.06,areverse', out]);
  dur[id] = Number(sh('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', out]).trim());
}
const starts = {};
let t = LEAD;
for (const id of ids) { starts[id] = Math.round(t * 100) / 100; t += dur[id] + GAP; }
const LENGTH = Math.round((t - GAP + TAIL) * 10) / 10;

const chains = ids.map((id, i) => `[${i}:a]adelay=${Math.round(starts[id] * 1000)}:all=1[a${i}]`).join(';');
sh('ffmpeg', ['-v', 'error', '-y', ...ids.flatMap((id) => ['-i', `assets/vo/trim/${id}.wav`]), '-filter_complex',
  `${chains};${ids.map((_, i) => `[a${i}]`).join('')}amix=inputs=${ids.length}:normalize=0,apad,atrim=0:${LENGTH}[out]`,
  '-map', '[out]', '-ar', '48000', '-ac', '1', 'assets/vo/narration.wav']);
execFileSync('npx hyperframes transcribe assets/vo/narration.wav --json', { shell: true, stdio: 'ignore' });
const asr = JSON.parse(readFileSync('assets/vo/transcript.json', 'utf8'));

// Script words get the time of the recognised word at the same relative place in their line.
const words = {};
ids.forEach((id, n) => {
  const from = starts[id] - 0.2, to = n + 1 < ids.length ? starts[ids[n + 1]] - 0.2 : 1e9;
  const heard = asr.filter((w) => w.start >= from && w.start < to);
  const ws = LINES[id].split(/\s+/);
  words[id] = ws.map((w, i) => {
    const j = Math.min(heard.length - 1, Math.round((i / Math.max(1, ws.length - 1)) * (heard.length - 1)));
    return { w, t: heard.length ? heard[j].start : starts[id] + i * 0.3 };
  });
  words[id].end = heard.length ? heard[heard.length - 1].end : starts[id] + dur[id];
});

// One scene per line (the first takes two), each starting just before its line.
const SCENES = [['hook', 'l1'], ['cut', 'l3'], ['model', 'l4'], ['title', 'l5'], ['pick', 'l6'], ['network', 'l7'], ['play', 'l8'], ['numbers', 'l9'], ['fix', 'l10'], ['payoff', 'l11'], ['toolkit', 'l12'], ['trust', 'l13'], ['close', 'l14']];
const scenes = {};
SCENES.forEach(([s, line], i) => {
  const start = i === 0 ? 0 : Math.round((starts[line] - 0.15) * 100) / 100;
  const next = i + 1 < SCENES.length ? Math.round((starts[SCENES[i + 1][1]] - 0.15) * 100) / 100 : LENGTH;
  scenes[s] = { start, duration: Math.round((next - start) * 100) / 100 };
});
const timing = { length: LENGTH, starts, scenes, words: Object.fromEntries(ids.map((id) => [id, { list: words[id].map((x) => [x.w, Math.round(x.t * 100) / 100]), end: Math.round(words[id].end * 100) / 100 }])) };
writeFileSync('assets/data/timing.js', `window.__timing = ${JSON.stringify(timing)};
// at('l2', 'bridge') is the time of the first word of line l2 that starts with "bridge", in the scene's own seconds.
window.__at = (scene) => (line, word, k = 0) => {
  const T = window.__timing, L = T.words[line].list;
  const hits = L.filter(([w]) => w.toLowerCase().replace(/[^a-z0-9-]/g, '').startsWith(word.toLowerCase()));
  const hit = hits[k] ?? hits[0] ?? L[0];
  return Math.round((hit[1] - T.scenes[scene].start) * 1000) / 1000;
};
window.__end = (scene) => (line) => window.__timing.words[line].end - window.__timing.scenes[scene].start;
`);

// Root composition.
const host = (id) => `      <div id="s-${id}" class="scene clip" data-composition-id="${id}" data-composition-src="compositions/${id}.html" data-start="${scenes[id].start}" data-duration="${scenes[id].duration}" data-track-index="0" data-track-kind="graphics"></div>`;
writeFileSync('index.html', `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=1920, height=1080" />
    <script src="https://cdn.jsdelivr.net/npm/gsap@3.15.0/dist/gsap.min.js"></script>
    <script src="assets/data/timing.js"></script>
    <style>
      @font-face { font-family: 'Stack Sans Headline'; src: url('assets/fonts/stack-sans-headline-300.woff2') format('woff2'); font-weight: 300; }
      @font-face { font-family: 'Stack Sans Text'; src: url('assets/fonts/stack-sans-text.woff2') format('woff2'); font-weight: 400 500; }
      * { margin: 0; padding: 0; box-sizing: border-box; }
      html, body { width: 1920px; height: 1080px; overflow: hidden; background: #F4EFE6; }
      #root { position: relative; width: 1920px; height: 1080px; overflow: hidden; background: #F4EFE6; }
      .scene { position: absolute; inset: 0; }
    </style>
  </head>
  <body>
    <div id="root" data-composition-id="main" data-start="0" data-duration="${LENGTH}" data-width="1920" data-height="1080">
${SCENES.map(([s]) => host(s)).join('\n')}
      <div id="s-captions" class="scene clip" data-composition-id="captions" data-composition-src="compositions/captions.html" data-start="0" data-duration="${LENGTH}" data-track-index="1" data-track-kind="captions"></div>
      <audio id="vo" class="clip" src="assets/vo/narration.wav" data-start="0" data-duration="${LENGTH}" data-track-index="2" data-volume="1"></audio>
      <audio id="music" class="clip" src="assets/music/matio888-cinematic-ambient.mp3" data-start="0" data-duration="${LENGTH}" data-media-start="20" data-track-index="3" data-volume="0.16"></audio>
    </div>
    <script>
      const tl = gsap.timeline({ paused: true });
      window.__timelines['main'] = tl;
    </script>
  </body>
</html>
`);

// Captions: the script's words, phrases of up to six, on the word times.
const cues = [];
ids.forEach((id) => {
  const L = words[id];
  let cur = [];
  const flush = (k) => {
    if (!cur.length) return;
    const s = L[k - cur.length].t, e = k < L.length ? L[k].t : L.end + 0.2;
    cues.push({ s: Math.round(s * 100) / 100, e: Math.round(Math.max(e, s + 0.6) * 100) / 100, text: cur.join(' ') });
    cur = [];
  };
  L.forEach(({ w }, k) => { cur.push(w); if (cur.length >= 6 || (/[.,:;?!]$/.test(w) && cur.length >= 3)) flush(k + 1); });
  flush(L.length);
});
cues.forEach((c, i) => { if (cues[i + 1] && c.e > cues[i + 1].s) c.e = cues[i + 1].s; });
const esc = (x) => x.replace(/&/g, '&amp;').replace(/</g, '&lt;');
writeFileSync('compositions/captions.html', `<template>
  <style>
    #root { position: absolute; inset: 0; overflow: hidden; font-family: 'Stack Sans Text', sans-serif; pointer-events: none; }
    .cap { position: absolute; left: 0; right: 0; bottom: 58px; text-align: center; }
    .cap span { display: inline-block; max-width: 1400px; background: rgba(27,26,23,0.82); color: #F4EFE6; font-size: 36px; line-height: 1.25; padding: 9px 24px; border-radius: 10px; }
  </style>
  <div id="root" data-composition-id="captions" data-width="1920" data-height="1080">
${cues.map((c, i) => `    <div id="cap-${i}" class="cap clip" data-start="${c.s}" data-duration="${Math.round((c.e - c.s) * 100) / 100}"><span>${esc(c.text)}</span></div>`).join('\n')}
  </div>
  <script>
    const tl = gsap.timeline({ paused: true });
    window.__timelines['captions'] = tl;
  </script>
</template>
`);
const ts = (x) => `${String(Math.floor(x / 3600)).padStart(2, '0')}:${String(Math.floor((x % 3600) / 60)).padStart(2, '0')}:${(x % 60).toFixed(3).padStart(6, '0')}`;
writeFileSync('assets/vo/captions.vtt', 'WEBVTT\n\n' + cues.map((c) => `${ts(c.s)} --> ${ts(c.e)}\n${c.text}\n`).join('\n'));
console.log('length', LENGTH, 's;', cues.length, 'cues');
console.log(Object.entries(scenes).map(([k, v]) => `${k} ${v.start}+${v.duration}`).join(' | '));
