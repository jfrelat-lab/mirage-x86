// confine.js — a page's Worker made a guest's: what would reach outside the machine taken away before the
// guest's code runs (the network, storage, other workers, messages to the page). The Worker's CSP
// (site/_headers) refuses connections whatever is left. Used by the HLE node's worker and PRISM's.
export function confine(G) {
  for (const k of ['fetch', 'XMLHttpRequest', 'WebSocket', 'WebSocketStream', 'EventSource', 'WebTransport', 'importScripts', 'indexedDB', 'caches', 'Worker', 'SharedWorker',
    'BroadcastChannel', 'postMessage', 'close', 'onmessage', 'onmessageerror', 'navigator', 'location', 'FileReaderSync', 'cookieStore', 'storageBuckets', 'RTCPeerConnection', 'RTCDataChannel', 'MessageChannel', 'MessagePort']) {
    try { delete G[k]; } catch { /* not configurable */ }
    try { if (k in G) Object.defineProperty(G, k, { value: undefined, configurable: true, writable: true }); } catch { /* left as it is */ }   // the guest may put its own there (navigator: src/node/modules.js)
  }
}
