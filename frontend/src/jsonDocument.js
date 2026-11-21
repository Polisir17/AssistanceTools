// Validate with the native parser, but format the original tokens so long IDs,
// number spelling, duplicate keys and property order are never rewritten.
export function buildJsonDocument(source) {
  const input = source.replace(/^\uFEFF/, '');
  try { JSON.parse(input); }
  catch (error) {
    const position = /position (\d+)/i.exec(error.message);
    if (position) {
      const before = input.slice(0, Number(position[1]));
      const line = before.split('\n').length;
      throw new Error(`第 ${line} 行，第 ${before.length - before.lastIndexOf('\n')} 列：${error.message}`);
    }
    throw new Error(`JSON 格式错误：${error.message}`);
  }
  const tokens = /"(?:\\[\s\S]|[^"\\])*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null|[{}\[\],:]/g;
  const nodes = [], lines = [], entries = [], stack = [];
  const indents = [''];
  let pendingKey = null, match;
  const decode = (raw) => raw.includes('\\') ? JSON.parse(raw) : raw.slice(1, -1);
  const nextCharacter = (offset) => { while (/\s/.test(input[offset] || '') && offset < input.length) offset++; return offset; };
  while ((match = tokens.exec(input))) {
    const raw = match[0], next = nextCharacter(tokens.lastIndex);
    if (raw === ':') continue;
    if (raw === ',') { lines[lines.length - 1].text += ','; continue; }
    if (raw === '}' || raw === ']') {
      const node = nodes[stack.pop()];
      lines.push({ text: indents[stack.length] + raw, nodeId: node.id, closing: true });
      node.endLine = lines.length - 1;
      continue;
    }
    if (raw[0] === '"' && input[next] === ':') { pendingKey = raw; continue; }
    const parent = stack.length ? nodes[stack[stack.length - 1]] : null;
    const depth = stack.length;
    if (depth > 256) throw new Error('JSON 嵌套超过 256 层，请减少嵌套后重试。');
    if (!indents[depth]) indents[depth] = '  '.repeat(depth);
    const prefix = indents[depth] + (pendingKey === null ? '' : `${pendingKey}: `);
    const node = { id: nodes.length, parent: parent?.id ?? -1, depth, key: pendingKey === null ? null : decode(pendingKey), index: parent?.children.length ?? 0, startLine: lines.length, endLine: lines.length, valueColumn: prefix.length, children: [] };
    nodes.push(node);
    if (parent) parent.children.push(node.id);
    if (pendingKey !== null) entries.push({ nodeId: node.id, kind: 'key', text: node.key, quoted: true, raw: pendingKey.length > 4000 && pendingKey.includes('\\') ? pendingKey : null, line: lines.length, from: indents[depth].length, to: prefix.length - 2 });
    pendingKey = null;
    const container = raw === '{' || raw === '[';
    node.container = container;
    let text = prefix + raw;
    if (container && input[next] === (raw === '{' ? '}' : ']')) {
      text += input[next]; tokens.lastIndex = next + 1;
    } else if (container) stack.push(node.id);
    if (!container) entries.push({ nodeId: node.id, kind: 'value', text: raw[0] === '"' ? decode(raw) : raw, quoted: raw[0] === '"', raw: raw.length > 4000 && raw.includes('\\') ? raw : null, line: lines.length, from: prefix.length, to: text.length });
    lines.push({ text, nodeId: node.id, closing: false });
  }
  return { nodes, lines, entries, text: lines.map((line) => line.text).join('\n') };
}

export const SEARCH_LIMIT = 20000;
export function searchJsonEntries(entries, nodes, query, scope = 'all', rootId = 0, limit = SEARCH_LIMIT) {
  const needle = query.toLowerCase();
  if (!needle) return { matches: [], total: 0 };
  const root = nodes[rootId];
  const matches = [];
  let total = 0;
  for (const entry of entries) {
    if (entry.line < root.startLine || entry.line > root.endLine || (scope !== 'all' && entry.kind !== scope)) continue;
    const index = entry.text.toLowerCase().indexOf(needle);
    if (index >= 0) {
      total++;
      if (matches.length < limit) {
        let offset = index + (entry.quoted ? 1 : 0);
        if (entry.raw) {
          offset = 1;
          for (let decoded = 0; decoded < index; decoded++) {
            offset += entry.raw[offset] === '\\' ? (entry.raw[offset + 1] === 'u' ? 6 : 2) : 1;
          }
        }
        matches.push({ nodeId: entry.nodeId, line: entry.line, from: entry.from, to: entry.to, previewFrom: entry.from + offset, kind: entry.kind });
      }
    }
  }
  return { matches, total };
}

export function visibleJsonLines(document, collapsed, rootId = 0) {
  const root = document.nodes[rootId], visible = [];
  if (!root) return visible;
  for (let line = root.startLine; line <= root.endLine; line++) {
    const row = document.lines[line];
    visible.push(line);
    if (!row.closing && collapsed.has(row.nodeId)) line = document.nodes[row.nodeId].endLine;
  }
  return visible;
}

export function jsonSubtreeText(document, rootId) {
  const root = document.nodes[rootId];
  if (rootId === 0) return document.text;
  return document.lines.slice(root.startLine, root.endLine + 1).map((line, index) => {
    const text = line.text.slice(index === 0 ? root.valueColumn : root.depth * 2);
    return index === root.endLine - root.startLine ? text.replace(/,$/, '') : text;
  }).join('\n');
}
