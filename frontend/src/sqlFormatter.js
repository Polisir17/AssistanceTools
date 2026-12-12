const separator = /[\r\n\t,，;；]/;
const horizontalSpace = /[ \u00a0\u3000]/;

// Read Excel cells and quoted CSV values without converting barcodes to numbers.
function readValues(input, splitSpaces) {
  const values = [];
  let value = '';
  let quote = '';
  let closedQuote = false;
  const flush = () => { values.push(value); value = ''; closedQuote = false; };
  for (let i = 0; i < input.length; i++) {
    const character = input[i];
    if (quote) {
      if (character === quote) {
        if (input[i + 1] === quote) { value += quote; i++; }
        else { quote = ''; closedQuote = true; }
      } else value += character;
    } else if (separator.test(character) || (splitSpaces && horizontalSpace.test(character))) {
      flush();
    } else if ((character === "'" || character === '"') && !value.trim() && !closedQuote) {
      value = ''; quote = character;
    } else {
      if (closedQuote && character.trim()) throw new Error('引号后出现了额外内容，请用换行、制表符或逗号分隔每个值。');
      value += character;
    }
  }
  if (quote) throw new Error('有一处引号未闭合，请补齐引号后再复制。');
  flush();
  return values;
}

// Oracle rejects more than 1000 expressions in one IN list (ORA-01795).
export const IN_LIST_LIMIT = 1000;

export function formatSqlValues(input, options = {}) {
  const { quote = 'single', spaces = 'remove', deduplicate = false, multiline = false, parentheses = false, splitSpaces = false, column = 'barcode' } = options;
  try {
    const source = readValues(input, splitSpaces)
      .map((value) => spaces === 'remove' ? value.replace(/[\s\u200b]+/g, '') : value.trim())
      .filter(Boolean);
    const unique = [...new Set(source)];
    const values = deduplicate ? unique : source;
    const wrap = (value) => quote === 'none' ? value : quote === 'double'
      ? `"${value.replace(/"/g, '""')}"` : `'${value.replace(/'/g, "''")}'`;
    const join = (list) => list.map(wrap).join(multiline ? ',\n' : ', ');
    const group = (content) => multiline ? `(\n${content}\n)` : `(${content})`;
    let output;
    let chunks = values.length ? 1 : 0;
    if (values.length > IN_LIST_LIMIT) {
      // Too many for one IN list: emit a full condition, one IN per 1000 values.
      const field = column.trim() || 'barcode';
      const parts = [];
      for (let i = 0; i < values.length; i += IN_LIST_LIMIT) parts.push(`${field} IN ${group(join(values.slice(i, i + IN_LIST_LIMIT)))}`);
      chunks = parts.length;
      output = `(\n${parts.join('\nOR ')}\n)`;
    } else {
      const content = join(values);
      output = content && parentheses ? group(content) : content;
    }
    return { output, count: values.length, total: source.length, duplicates: source.length - unique.length, chunks, error: '' };
  } catch (error) {
    return { output: '', count: 0, total: 0, duplicates: 0, chunks: 0, error: error.message };
  }
}
