// Adds a generated background theme to out/meeting-room-tracker-demo.mp4.
// The theme is synthesized here (soft C-major pad with a slow swell and a light tick every 2 s),
// so there is no licensed music to clear. Run this after record.mjs, because recording replaces the video.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const FF = require('ffmpeg-static');
const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, 'out');
const VIDEO = path.join(OUT, 'meeting-room-tracker-demo.mp4');
const MUSIC = path.join(OUT, 'theme.m4a');
const MUXED = path.join(OUT, 'with-music.mp4');

function run(args) {
  const r = spawnSync(FF, args, { stdio: ['ignore', 'ignore', 'pipe'], encoding: 'utf8' });
  if (r.status !== 0) {
    console.error(r.stderr.split('\n').slice(-12).join('\n'));
    throw new Error(`ffmpeg failed with status ${r.status}`);
  }
}

// Read the video length from ffmpeg's own report.
const probe = spawnSync(FF, ['-i', VIDEO], { encoding: 'utf8' });
const m = /Duration: (\d+):(\d+):([\d.]+)/.exec(probe.stderr);
if (!m) throw new Error('Could not read the video duration');
const seconds = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
const length = (seconds + 1).toFixed(2);
const fadeOutStart = (seconds - 2).toFixed(2);

// Pad: four soft chord tones with a slow swell. Tick: a short click at the start of every 2-second bar.
// Expression has no commas, so it can sit inside the lavfi source unescaped.
const pad =
  '(0.10*sin(2*PI*130.81*t)+0.08*sin(2*PI*164.81*t)+0.07*sin(2*PI*196*t)+0.05*sin(2*PI*246.94*t))*(0.75+0.25*sin(2*PI*0.125*t))';
const bar = '(t-2*floor(t/2))';
const tick = `0.06*sin(2*PI*1046.5*${bar})*exp(-25*${bar})`;
const expr = `${pad}+${tick}`;

run([
  '-y', '-f', 'lavfi', '-i', `aevalsrc=${expr}:s=44100:d=${length}`,
  '-af', `lowpass=f=1800,afade=t=in:st=0:d=2,afade=t=out:st=${fadeOutStart}:d=2,volume=0.7`,
  '-c:a', 'aac', '-b:a', '192k', MUSIC,
]);

run(['-y', '-i', VIDEO, '-i', MUSIC, '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', '-c:a', 'copy', '-shortest', MUXED]);

fs.copyFileSync(MUXED, VIDEO);
fs.unlinkSync(MUXED);
console.log(`Added theme (${length}s) to ${VIDEO}`);
