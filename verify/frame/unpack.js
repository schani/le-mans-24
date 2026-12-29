// reads what packTrack in save.mjs has written
export function unpackTrack(b) { const n = new Uint32Array(b, 0, 1)[0], j = JSON.parse(new TextDecoder().decode(new Uint8Array(b, 4, n))); let p = 4 + n + (-n & 3); const vertices = new Uint32Array(b, p, j.floats); p += j.floats * 4; return { ...j, vertices, indices: new Uint32Array(b, p, j.words) }; }
