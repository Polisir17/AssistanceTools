import { compareTexts } from './diffEngine.js';

self.onmessage = ({ data }) => {
  try {
    const start = performance.now();
    const result = compareTexts(data.left, data.right, data.options);
    const elapsed = performance.now() - start;
    self.postMessage({ type: 'compared', requestId: data.requestId, result, elapsed },
      [result.types.buffer, result.rowA.buffer, result.rowB.buffer, result.hunkStarts.buffer, result.hunkEnds.buffer]);
  } catch (error) {
    self.postMessage({ type: 'error', requestId: data.requestId, message: error.message || String(error) });
  }
};
