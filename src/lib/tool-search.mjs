// Finding a tool by what it does: plain word matching over each tool's name, title, summary, description, field
// names and descriptions, and example titles. No model, no index: the catalogue is small and the words are its own.

const WEIGHTS = { name: 6, title: 5, summary: 4, fields: 3, examples: 2, description: 1.5, field_text: 1 };
const STOP = new Set([
  'a',
  'an',
  'the',
  'of',
  'to',
  'in',
  'on',
  'for',
  'and',
  'or',
  'with',
  'from',
  'by',
  'is',
  'it',
  'at',
  'as',
  'how',
  'do',
  'i',
  'my',
  'into',
  'that',
  'this',
  'me',
  'can',
]);

/** Lower-case words of a text; camelCase, dots, dashes and underscores split words. */
export function wordsOf(text) {
  return String(text ?? '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 1 && !STOP.has(w));
}

/** A crude stem: plural and verb endings off, so "cuts", "cutting" and "cut" meet. */
const stem = (w) => (w.length > 4 ? w.replace(/(ing|ed|es|s)$/, '') : w.length > 3 ? w.replace(/s$/, '') : w);

/** True when a query word and a text word are the same word, give or take an ending. */
function same(q, w) {
  if (q === w) return true;
  const a = stem(q);
  const b = stem(w);
  return a === b || (a.length >= 4 && b.startsWith(a)) || (b.length >= 4 && a.startsWith(b));
}

/** Every property name and description of a schema, however deep. */
function schemaText(schema, names = [], texts = [], depth = 0) {
  if (!schema || typeof schema !== 'object' || depth > 8) return { names, texts };
  if (typeof schema.description === 'string') texts.push(schema.description);
  for (const [key, sub] of Object.entries(schema.properties ?? {})) {
    names.push(key);
    schemaText(sub, names, texts, depth + 1);
  }
  for (const sub of Object.values(schema.$defs ?? {})) schemaText(sub, names, texts, depth + 1);
  if (schema.items) schemaText(schema.items, names, texts, depth + 1);
  for (const k of ['oneOf', 'anyOf', 'allOf'])
    for (const sub of schema[k] ?? []) schemaText(sub, names, texts, depth + 1);
  return { names, texts };
}

/**
 * Rank tools against a query.
 * @param {object[]} tools tool infos (name, title, summary, description, input_schema, examples)
 * @param {string} query free words, e.g. "remove green background"
 * @returns {{tool: object, score: number, matched: string[]}[]} tools that match at least one word, best first;
 *   matched: the query words found
 */
export function searchTools(tools, query) {
  const qs = [...new Set(wordsOf(query))];
  if (!qs.length) return [];
  const out = [];
  for (const tool of tools) {
    const { names, texts } = schemaText(tool.input_schema);
    const fields = {
      name: wordsOf(tool.name),
      title: wordsOf(tool.title),
      summary: wordsOf(tool.summary),
      description: wordsOf(tool.description),
      fields: names.flatMap(wordsOf),
      field_text: texts.flatMap(wordsOf),
      examples: (tool.examples ?? []).flatMap((e) => wordsOf(e.title)),
    };
    let score = 0;
    const matched = [];
    for (const q of qs) {
      let best = 0;
      for (const [field, words] of Object.entries(fields)) {
        if (WEIGHTS[field] > best && words.some((w) => same(q, w))) best = WEIGHTS[field];
      }
      if (best) matched.push(q);
      score += best;
    }
    // a tool that covers every word of the query outranks one that covers a few of them strongly
    if (matched.length)
      out.push({ tool, score: Math.round(score * (matched.length / qs.length) * 100) / 100, matched });
  }
  return out.sort((a, b) => b.score - a.score || a.tool.name.localeCompare(b.tool.name));
}
