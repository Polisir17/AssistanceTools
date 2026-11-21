import { buildJsonDocument, searchJsonEntries } from './jsonDocument.js';

let document;
self.onmessage = ({ data }) => {
  try {
    if (data.type === 'format') {
      const start = performance.now();
      document = buildJsonDocument(data.input);
      const { entries, ...view } = document;
      self.postMessage({ type: 'formatted', document: view, elapsed: performance.now() - start });
    } else if (data.type === 'search' && document) {
      const result = searchJsonEntries(document.entries, document.nodes, data.query, data.scope, data.rootId);
      self.postMessage({ type: 'searched', requestId: data.requestId, ...result });
    }
  } catch (error) {
    self.postMessage({ type: 'error', message: error.message });
  }
};
