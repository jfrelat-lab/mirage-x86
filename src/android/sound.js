// sound.js — the sounds of an Android game in the page: its files decoded by the browser (Ogg, MP3: decodeAudioData)
// and mixed as a sound card's samples, in place of SoundPool and MediaPlayer.
const RATE = 44100;

/** `read(path)`: a file's bytes, `exists(path)`; `file(name, music)`: the path of a sound the game names; `decode(bytes)`: [left, right] at 44100 Hz. */
export function gameSounds({ lx, read, exists, file, decode = browserDecode }) {
  const pcm = new Map(), voices = new Map(), volumes = new Map(); let start = -1, frames = 0;
  const load = (path) => {
    if (!pcm.has(path)) {
      const b = read(path); pcm.set(path, null);
      if (b) decode(b).then((v) => pcm.set(path, v), (e) => console.warn(`mirage-android: ${path}: ${e.message}`));
    }
  };
  const drain = () => {
    const now = lx.mono(); if (start < 0 || now - start - frames / RATE > 1) { start = now; frames = 0; }
    const n = Math.max(0, Math.floor((now - start) * RATE) - frames), out = new Int16Array(2 * n); frames += n;
    const sum = new Float32Array(2 * n);
    for (const [name, v] of voices) {
      const c = pcm.get(v.path); if (!c) continue;                       // not decoded yet: it starts when it is
      const [l, r] = c;
      for (let i = 0; i < n; i++) {
        if (v.at >= l.length) { if (!v.loop) { voices.delete(name); break; } v.at = 0; }
        sum[2 * i] += l[v.at] * v.volume; sum[2 * i + 1] += r[v.at++] * v.volume;
      }
    }
    for (let i = 0; i < sum.length; i++) out[i] = Math.max(-32768, Math.min(32767, sum[i] * 32767));
    return { rate: RATE, samples: out };
  };
  lx.setSoundSource(drain, 'android');
  const play = (key, path, loop, volume) => { load(path); voices.set(key, { path, at: 0, loop, volume }); };
  return {
    load: (name) => load(file(name, false)),
    // As the game's own audio class did: volumes to 128, a music already playing goes on, one with no file ends it.
    start(name, loop) { play(name, file(name, false), loop, volumes.get(name) ?? 1); },
    stop: (name) => voices.delete(name),
    volume(name, v) { v /= 128; volumes.set(name, v); if (voices.has(name)) voices.get(name).volume = v; },
    music(name, loop) {
      const path = file(name, true); if (voices.get('\0music')?.path === path) return;
      if (exists(path)) play('\0music', path, loop, 1); else voices.delete('\0music');
    },
    stopMusic: () => voices.delete('\0music'),
    stopAll() { for (const k of voices.keys()) if (k !== '\0music') voices.delete(k); },
  };
}

async function browserDecode(bytes) {
  const b = await new OfflineAudioContext(2, 1, RATE).decodeAudioData(bytes.slice().buffer);
  return [b.getChannelData(0), b.getChannelData(b.numberOfChannels > 1 ? 1 : 0)];
}
