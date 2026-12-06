// Web Worker: converts one byte range of a PGN file (see localdb.js).
import { convertRange } from './localdb.js';

self.onmessage = async (ev) => {
  const { file, start, end } = ev.data;
  try {
    let pending = 0;
    const result = await convertRange(file, start, end, (n) => {
      pending += n;
      if (pending >= 4 << 20) { self.postMessage({ bytes: pending }); pending = 0; }
    });
    if (pending) self.postMessage({ bytes: pending });
    const buffers = [result.moves, result.offsets, result.w, result.b, result.we, result.be, result.d, result.e].map((a) => a.buffer);
    self.postMessage({ result }, buffers);
  } catch (e) {
    self.postMessage({ error: String((e && e.message) || e) });
  }
};
