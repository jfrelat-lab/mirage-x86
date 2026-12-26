// asound.js — libasound.so.2 (ALSA's library) for MIRAGE-LINUX: the simple PCM playback the intros of
// 2008-2010 open by dlopen("libasound.so") — snd_pcm_open, snd_pcm_set_params, snd_pcm_writei — played
// on the emulated sound device that /dev/dsp is (linux.js: lx.dspFormat, lx.dspPlay), so a full buffer
// paces the writer as the card would. Retrospection (TiTS + FRequency, 2009) called a null pointer when
// the library was missing.

const FORMAT = { 1: 'U8', 2: 'S16_LE', 14: 'FLOAT_LE' };      // SND_PCM_FORMAT_*
const EINVAL = 22;

export function asound() {
  const st = { format: 'S16_LE', ch: 2, rate: 44100, handle: 0 };
  const frameBytes = () => st.ch * (st.format === 'U8' ? 1 : st.format === 'S16_LE' ? 2 : 4);
  return {
    soname: 'libasound.so.2', links: ['libasound.so'],
    state: st,
    fns: {
      // snd_pcm_open(&pcm, name, stream, mode): one playback device, its handle a block of its own.
      snd_pcm_open: ['ppii', (x, pcmp, name, stream) => {
        if (stream !== 0) return -EINVAL;                       // SND_PCM_STREAM_PLAYBACK only
        if (!st.handle) st.handle = x.alloc(16);
        x.w32(pcmp, st.handle);
        return 0;
      }],
      // snd_pcm_set_params(pcm, format, access, channels, rate, soft_resample, latency)
      snd_pcm_set_params: ['puuuuuu', (x, pcm, format, access, ch, rate) => {
        if (!FORMAT[format] || ch < 1 || ch > 2) return -EINVAL;
        Object.assign(st, { format: FORMAT[format], ch, rate });
        x.lx.dspFormat(rate, format === 1 ? 8 : 0x10, ch);
        return 0;
      }],
      // snd_pcm_writei(pcm, buffer, frames): the frames written, after waiting for room as a blocking
      // device does; float samples go to the card as 16 bits.
      snd_pcm_writei: ['ppu', (x, pcm, buf, frames) => {
        let bytes = x.bytes(buf, frames * frameBytes());
        if (st.format === 'FLOAT_LE') {
          const f = new Float32Array(bytes.slice().buffer), out = new Uint8Array(f.length * 2);
          for (let i = 0; i < f.length; i++) { const v = Math.round(Math.max(-1, Math.min(1, f[i])) * 32767); out[2 * i] = v & 255; out[2 * i + 1] = (v >> 8) & 255; }
          bytes = out;
        }
        const r = x.lx.dspPlay(bytes);
        if (r === x.lx.BLOCK) return r;
        return r < 0 ? r : Math.floor(r / (st.format === 'FLOAT_LE' ? st.ch * 2 : frameBytes()));
      }],
      // The long way to the same parameters (FMOD, in Unity's Linux player): a configuration filled one call at a time, then
      // set. Its block is the caller's; the sizes near what is asked are what the caller asked.
      snd_pcm_hw_params_sizeof: ['', () => 64],
      snd_pcm_hw_params_any: ['pp', () => { st.want = { format: 2, ch: 2, rate: 44100 }; return 0; }],
      snd_pcm_hw_params_set_access: ['ppu', (x, pcm, hw, access) => (access === 3 ? 0 : -EINVAL)],      // RW_INTERLEAVED: snd_pcm_writei's
      snd_pcm_hw_params_set_format: ['ppi', (x, pcm, hw, format) => { if (!FORMAT[format]) return -EINVAL; st.want.format = format; return 0; }],
      snd_pcm_hw_params_set_channels: ['ppu', (x, pcm, hw, ch) => { if (ch < 1 || ch > 2) return -EINVAL; st.want.ch = ch; return 0; }],
      snd_pcm_hw_params_set_rate: ['ppui', (x, pcm, hw, rate) => { st.want.rate = rate; return 0; }],
      snd_pcm_hw_params_set_rate_near: ['pppp', (x, pcm, hw, rate) => { st.want.rate = x.r32(rate); return 0; }],
      snd_pcm_hw_params_set_buffer_size_near: ['ppp', () => 0],
      snd_pcm_hw_params_set_period_size_near: ['pppp', () => 0],
      snd_pcm_hw_params: ['pp', (x) => {
        const { format, ch, rate } = st.want || { format: 2, ch: 2, rate: 44100 };
        Object.assign(st, { format: FORMAT[format], ch, rate });
        x.lx.dspFormat(rate, format === 1 ? 8 : 0x10, ch);
        return 0;
      }],
      snd_pcm_nonblock: ['pi', () => 0],
      snd_pcm_readi: ['ppu', () => -EINVAL],
      // The devices by name: one, "default".
      snd_device_name_hint: ['ipp', (x, card, iface, out) => {
        if (!st.hints) { st.hints = x.alloc(64); x.w32(st.hints, st.hints + 16); x.w32(st.hints + 4, 0); }
        x.w32(out, st.hints); return 0;
      }],
      snd_device_name_get_hint: ['pp', (x, hint, id) => {
        const s = { NAME: 'default', DESC: 'MIRAGE' }[x.str(id)];           // IOID: NULL, both ways; the string is the caller's to free
        if (!s) return 0;
        // A page of its own as glibc's malloc heads one it mapped (8 bytes unused before the chunk, its size with IS_MMAPPED): free() unmaps it.
        const at = x.alloc(0x1000); x.w32(at + 8, 8); x.w32(at + 12, 0xff8 | 2);
        x.write(at + 16, new TextEncoder().encode(s + '\0')); return at + 16;
      }],
      snd_device_name_free_hint: ['p', () => 0],
      snd_pcm_prepare: ['p', () => 0],
      snd_pcm_drain: ['p', () => 0],
      snd_pcm_drop: ['p', () => 0],
      snd_pcm_close: ['p', () => 0],
      snd_pcm_recover: ['pii', () => 0],
      snd_strerror: ['i', (x) => (st.empty ||= x.alloc(1))],      // "", in the library's memory
    },
  };
}
