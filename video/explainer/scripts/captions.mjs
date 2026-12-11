// Captions from the script's own words (the recogniser mishears names), timed by
// the recognised word times: each script word takes the time of the recognised word
// at the same relative position in its line. Phrases of up to six words.
import { readFileSync, writeFileSync } from 'node:fs';
import { LINES } from './tts.mjs';
import { STARTS } from './narration.mjs';

const asr = JSON.parse(readFileSync('assets/vo/transcript.json', 'utf8'));
const ids = Object.keys(STARTS);
const cues = [];
ids.forEach((id, n) => {
  const from = STARTS[id] - 0.5, to = n + 1 < ids.length ? STARTS[ids[n + 1]] - 0.5 : 999;
  const heard = asr.filter((w) => w.start >= from && w.start < to);
  const words = LINES[id].split(/\s+/);
  const time = (i) => {
    if (!heard.length) return STARTS[id] + i * 0.3;
    const j = Math.min(heard.length - 1, Math.round((i / Math.max(1, words.length - 1)) * (heard.length - 1)));
    return heard[j].start;
  };
  const end = heard.length ? heard[heard.length - 1].end : STARTS[id] + words.length * 0.3;
  let cur = [];
  const flush = (k) => {
    if (!cur.length) return;
    const s = time(k - cur.length), e = k < words.length ? time(k) : end + 0.25;
    cues.push({ s: Math.round(s * 100) / 100, e: Math.round(Math.max(e, s + 0.6) * 100) / 100, text: cur.join(' ') });
    cur = [];
  };
  words.forEach((w, k) => {
    cur.push(w);
    if (cur.length >= 6 || /[.,:;?!]$/.test(w) && cur.length >= 3) flush(k + 1);
  });
  flush(words.length);
});
// No overlaps.
cues.forEach((c, i) => { if (cues[i + 1] && c.e > cues[i + 1].s) c.e = cues[i + 1].s; });
const esc = (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const html = `<template>
  <style>
    #root { position: absolute; inset: 0; overflow: hidden; font-family: 'Stack Sans Text', sans-serif; pointer-events: none; }
    .cap { position: absolute; left: 0; right: 0; bottom: 64px; text-align: center; }
    .cap span { display: inline-block; max-width: 1400px; background: rgba(26,10,34,0.78); color: #FFF4E8; font-size: 38px; line-height: 1.25; padding: 10px 26px; border-radius: 14px; }
  </style>
  <div id="root" data-composition-id="captions" data-width="1920" data-height="1080">
${cues.map((c, i) => `    <div id="cap-${i}" class="cap clip" data-start="${c.s}" data-duration="${Math.round((c.e - c.s) * 100) / 100}"><span>${esc(c.text)}</span></div>`).join('\n')}
  </div>
  <script>
    const tl = gsap.timeline({ paused: true });
    window.__timelines['captions'] = tl;
  </script>
</template>
`;
writeFileSync('compositions/captions.html', html);
writeFileSync('assets/vo/captions.vtt', 'WEBVTT\n\n' + cues.map((c) => `${ts(c.s)} --> ${ts(c.e)}\n${c.text}\n`).join('\n'));
function ts(x) { const h = Math.floor(x / 3600), m = Math.floor((x % 3600) / 60), s = (x % 60).toFixed(3).padStart(6, '0'); return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${s}`; }
console.log(cues.length, 'cues');
