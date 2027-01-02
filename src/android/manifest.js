// manifest.js — an APK's AndroidManifest.xml, which is compiled XML (AXML): the package, its activities and which one starts.

/** A pool of strings (ResStringPool) at `o`: an array. */
export function stringPool(b, o) {
  const v = new DataView(b.buffer, b.byteOffset, b.length), u16 = (a) => v.getUint16(a, true), u32 = (a) => v.getUint32(a, true);
  const n = u32(o + 8), utf8 = u32(o + 16) & 0x100, start = o + u32(o + 20);
  return Array.from({ length: n }, (_, i) => {
    let p = start + u32(o + 28 + 4 * i);
    if (utf8) { p += b[p] & 128 ? 2 : 1; let len = b[p++]; if (len & 128) len = ((len & 127) << 8) | b[p++]; return new TextDecoder().decode(b.slice(p, p + len)); }
    let len = u16(p); p += 2; if (len & 0x8000) { len = ((len & 0x7fff) << 16) | u16(p); p += 2; }
    let s = ''; for (let k = 0; k < len; k++) s += String.fromCharCode(u16(p + 2 * k)); return s;
  });
}

/** The elements in their order: [{ name, attrs: { name: value }, depth }]; a reference to a resource is its number. `typed`: a value as { type, data, text }, as resources.js has them.
 *  `texts`: the text between elements too, as { text, depth } (depth: the elements it is inside). */
export function readAxml(bytes, typed = false, texts = false) {
  const b = bytes, v = new DataView(b.buffer, b.byteOffset, b.length), u16 = (o) => v.getUint16(o, true), u32 = (o) => v.getUint32(o, true), out = [];
  let strings = [], ids = [], depth = 0;
  for (let o = u16(2); o + 8 <= b.length;) {
    const type = u16(o), size = u32(o + 4); if (size < 8) break;
    if (type === 0x0001) strings = stringPool(b, o);
    else if (type === 0x0180) ids = Array.from({ length: (size - 8) >> 2 }, (_, i) => u32(o + 8 + 4 * i));
    else if (type === 0x0102) {
      const attrs = {}, at = o + 16 + u16(o + 24), step = u16(o + 26), n = u16(o + 28);
      for (let i = 0; i < n; i++) { const a = at + step * i, kind = b[a + 15], data = u32(a + 16); attrs[strings[u32(a + 4)]] = typed ? { type: kind, data, text: kind === 3 ? strings[data] : null, id: ids[u32(a + 4)] || 0 } : kind === 3 ? strings[data] : kind === 0x12 ? data !== 0 : data; }
      out.push({ name: strings[u32(o + 20)], attrs, depth: depth++ });
    } else if (type === 0x0103) depth--;
    else if (type === 0x0104 && texts) out.push({ text: strings[u32(o + 16)] ?? '', depth });
    o += size;
  }
  return out;
}

/**
 * { package, launcher, application, activities, permissions, receivers, providers, meta, version }: the application's name, its Application class by its whole name (or null), the class of the activity a phone starts, by its whole name, and
 * what the manifest says of each activity: { label, theme, screenOrientation... }.
 */
export function readManifest(bytes) {
  const typed = readAxml(bytes, true), all = readAxml(bytes).map((e, i) => ({ ...e, typed: typed[i].attrs })), top = all.find((e) => e.name === 'manifest').attrs, pkg = top.package; const activities = {}, providers = [], meta = [], components = {}, permissions = [], receivers = []; let receiver = null, part = null; let activity = null, kind = '', main = false, launcher = null, app = {}, least = 1;
  const whole = (n) => (n[0] === '.' ? pkg + n : n.includes('.') ? n : `${pkg}.${n}`);
  for (const e of all) {
    if (e.name === 'activity' || e.name === 'activity-alias') activity = whole(e.attrs.targetActivity || e.attrs.name);
    if (e.name === 'application') app = e.attrs;
    if (e.name === 'meta-data' && e.depth === 2) meta.push({ name: String(e.attrs.name), value: e.typed.value ?? null, resource: e.attrs.resource ?? null });   // the application's own, its value typed
    // A component's own <meta-data> (a service's: PackageManager.getServiceInfo with GET_META_DATA), by its whole name.
    if (e.depth === 2) kind = e.name;
    if (e.depth === 2) part = ['activity', 'activity-alias', 'service', 'provider', 'receiver'].includes(e.name) && e.attrs.name ? whole(String(e.attrs.name)) : null;
    if (e.depth === 2 && part) components[part] ||= [];
    if (e.name === 'meta-data' && e.depth === 3 && part) (components[part] ||= []).push({ name: String(e.attrs.name), value: e.typed.value ?? null, resource: e.attrs.resource ?? null });
    // A receiver: its name, the permission a sender needs, the actions its filters hear.
    if (['activity', 'activity-alias', 'service', 'provider', 'receiver'].includes(e.name)) receiver = e.name === 'receiver' ? { name: whole(String(e.attrs.name)), permission: e.attrs.permission ? String(e.attrs.permission) : null, exported: e.attrs.exported !== false && e.attrs.exported !== 'false', actions: [] } : null;
    if (receiver && e.name === 'receiver') receivers.push(receiver);
    if (receiver && e.name === 'action') receiver.actions.push(String(e.attrs.name));
    if (e.name === 'permission' && e.depth === 1) permissions.push({ name: whole(String(e.attrs.name)), protectionLevel: Number(e.attrs.protectionLevel ?? 0) || 0 });   // the application's own
    if (e.name === 'uses-sdk') least = Number(e.attrs.minSdkVersion) || 1;
    if (e.name === 'activity') activities[activity] = { theme: app.theme, label: app.label, ...e.attrs };
    if (e.name === 'provider' && e.attrs.enabled !== false && e.attrs.enabled !== 'false' && (!e.attrs.process || e.attrs.process === pkg)) providers.push({ name: whole(e.attrs.name), order: Number(e.attrs.initOrder) || 0, authority: String(e.attrs.authorities ?? '') });
    if (e.name === 'intent-filter') main = false;
    // What an activity's filters answer (an implicit intent, as Lexica starts its game: its own action).
    if (e.name === 'action' && e.depth === 4 && activity && part && activities[activity] && /^activity/.test(kind)) (activities[activity].actions ||= []).push(String(e.attrs.name));
    if (e.name === 'action' && e.attrs.name === 'android.intent.action.MAIN') main = true;
    if (e.name === 'category' && e.attrs.name === 'android.intent.category.LAUNCHER' && main) launcher ??= activity;
  }
  return { package: pkg, least, launcher, application: app.name ? whole(app.name) : null, activities, permissions, receivers, providers: providers.sort((a, b) => b.order - a.order), meta, components, version: { name: String(top.versionName ?? '1.0'), code: Number(top.versionCode ?? 1) } };
}
