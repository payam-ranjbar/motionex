// A form for a JSON Schema value, built from the schema itself: the editor uses it for every engine setting (the
// tools' own input schemas, as GET /v1/timelines/_schema and GET /v1/tools give them), so every field a tool has is
// shown, with its description, default and limits, and a field a tool gains appears without a change here.
//
// SchemaForm.render(container, schema, value, opts) draws the form. A change is reported as a JSON merge patch at the
// root (`null` removes a field; arrays are replaced whole), so the caller can send it as it is (`merge` on a timeline
// op) or apply it to a local copy (SchemaForm.merge). Unset fields show their default as a placeholder.
(() => {
  const esc = (s) =>
    String(s ?? '').replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
    );
  const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  const show = (v) => (typeof v === 'string' ? v : JSON.stringify(v));

  /** JSON merge patch (RFC 7386). */
  function merge(target, patch) {
    if (!isObj(patch)) return structuredClone(patch);
    const out = isObj(target) ? structuredClone(target) : {};
    for (const [k, v] of Object.entries(patch)) {
      if (v === null) delete out[k];
      else out[k] = merge(out[k], v);
    }
    return out;
  }

  /** Follow a local $ref ("#/$defs/x") against the root schema; merge the referring schema's own keywords over it. */
  function deref(schema, root) {
    let s = schema || {};
    for (let i = 0; i < 10 && s.$ref; i++) {
      const target = s.$ref
        .replace(/^#\//, '')
        .split('/')
        .reduce((o, k) => o?.[k.replace(/~1/g, '/').replace(/~0/g, '~')], root);
      const { $ref, ...own } = s;
      void $ref;
      s = { ...(target || {}), ...own };
    }
    return s;
  }

  const types = (s) => (Array.isArray(s.type) ? s.type : s.type ? [s.type] : []);

  /** What kind of input a schema gets. */
  function widget(s) {
    const t = types(s);
    if (s.enum) return 'enum';
    if (s.oneOf || s.anyOf) return 'json';
    if (t.length === 1 && t[0] === 'boolean') return 'bool';
    if (t.length === 1 && (t[0] === 'number' || t[0] === 'integer')) return 'number';
    if (t.length === 1 && t[0] === 'string') return s['x-mx-ref'] ? 'ref' : 'string';
    if (t.includes('number') && t.includes('string') && t.length === 2) return 'numstr';
    if (t.length === 1 && t[0] === 'object') {
      if (s.properties && Object.keys(s.properties).length) return 'object';
      if (isObj(s.additionalProperties)) return 'map';
      return 'json';
    }
    if (t.length === 1 && t[0] === 'array') return 'array';
    if (s.properties) return 'object';
    return 'json';
  }

  /** A one-line summary of what is set in a value (for collapsed sections). */
  function summary(value) {
    if (!isObj(value)) return value === undefined ? '' : show(value);
    const keys = Object.keys(value);
    return keys.length ? keys.join(', ') : '';
  }

  function help(s) {
    const bits = [];
    if (s.description) bits.push(esc(s.description));
    const lim = [];
    if (s.minimum !== undefined) lim.push(`≥ ${s.minimum}`);
    if (s.exclusiveMinimum !== undefined) lim.push(`> ${s.exclusiveMinimum}`);
    if (s.maximum !== undefined) lim.push(`≤ ${s.maximum}`);
    if (s.pattern) lim.push(`pattern ${esc(s.pattern)}`);
    if (lim.length) bits.push(`<span class="lim">${lim.join(' · ')}</span>`);
    return bits.length ? `<div class="help">${bits.join(' ')}</div>` : '';
  }

  /**
   * Draw a form.
   * @param {HTMLElement} el
   * @param {object} schema an object schema (may use $ref into its own $defs)
   * @param {object} value the current value (undefined = nothing set)
   * @param {object} opts
   * @param {(patch: object) => void} opts.onChange called with a merge patch at the root
   * @param {() => string[]} [opts.refs] suggestions for ref fields (x-mx-ref)
   * @param {() => string|null} [opts.picked] the ref a "use selected" button fills in
   * @param {Record<string, string>} [opts.owned] fields the timeline fills in: name -> from where (shown, read-only)
   * @param {Record<string, string[]>} [opts.choices] extra suggestions per field path ("preset": [...])
   * @param {string[]|'all'|null} [opts.preview] fields the editor previews (marked), 'all', or null
   */
  function render(el, schema, value, opts) {
    const root = schema;
    const uid = `sf${Math.random().toString(36).slice(2, 8)}`;
    let n = 0;
    const lists = new Map();

    function fieldHtml(key, s0, v, path, depth) {
      const s = deref(s0, root);
      const w = widget(s);
      const id = `${uid}-${n++}`;
      const set = v !== undefined;
      const def = s.default !== undefined ? show(s.default) : '';
      const pathStr = path.join('.');
      const prev =
        opts.preview === 'all' || (Array.isArray(opts.preview) && depth === 0 && opts.preview.includes(key))
          ? ' <span class="badge pv" title="the editor plays this while you edit">preview</span>'
          : '';
      const reset = set ? `<button type="button" class="x" data-reset="${esc(pathStr)}" title="unset (use the default)">×</button>` : '';
      const tip = s.description ? ` title="${esc(s.description)}"` : '';
      const label = `<label for="${id}" class="k${set ? ' set' : ''}"${tip}>${esc(key)}${prev}</label>${reset}`;
      const attrs = `id="${id}" data-path="${esc(pathStr)}" data-w="${w}"`;
      if (w === 'object') {
        const inner = Object.entries(s.properties || {})
          .map(([k, ps]) => fieldHtml(k, ps, isObj(v) ? v[k] : undefined, [...path, k], depth + 1))
          .join('');
        return `<details class="obj"${set && depth < 1 ? ' open' : ''}><summary>${label} <span class="sum">${esc(summary(v))}</span></summary>${help(s)}<div class="kids">${inner}</div></details>`;
      }
      let input;
      if (w === 'enum') {
        const optsHtml = s.enum
          .map((x) => `<option value="${esc(JSON.stringify(x))}"${set && JSON.stringify(v) === JSON.stringify(x) ? ' selected' : ''}>${esc(show(x))}</option>`)
          .join('');
        input = `<select ${attrs}><option value="">${def ? `(default: ${esc(def)})` : '(not set)'}</option>${optsHtml}</select>`;
      } else if (w === 'bool') {
        const sel = (x) => (set && v === x ? ' selected' : '');
        input = `<select ${attrs}><option value="">${def ? `(default: ${esc(def)})` : '(not set)'}</option><option value="true"${sel(true)}>true</option><option value="false"${sel(false)}>false</option></select>`;
      } else if (w === 'number') {
        const step = types(s)[0] === 'integer' ? '1' : 'any';
        input = `<input type="number" step="${step}" ${attrs} value="${set ? esc(v) : ''}" placeholder="${esc(def)}"${s.minimum !== undefined ? ` min="${s.minimum}"` : ''}${s.maximum !== undefined ? ` max="${s.maximum}"` : ''}>`;
      } else if (w === 'string' || w === 'numstr' || w === 'ref') {
        const choices = (opts.choices || {})[pathStr] || (w === 'ref' ? null : null);
        let list = '';
        if (w === 'ref' || choices) {
          const lid = `${id}-l`;
          lists.set(lid, w === 'ref' ? 'refs' : choices);
          list = ` list="${lid}"`;
        }
        const long = w === 'string' && (s.maxLength || 0) > 300;
        input = long
          ? `<textarea rows="2" ${attrs} placeholder="${esc(def)}">${set ? esc(v) : ''}</textarea>`
          : `<input type="text" ${attrs}${list} value="${set ? esc(show(v)) : ''}" placeholder="${esc(def)}">`;
        if (w === 'ref' && opts.picked)
          input += `<button type="button" class="pick" data-pick="${esc(pathStr)}" title="use the selected clip's source">⇠ clip</button>`;
      } else if (w === 'array' && !types(deref(s.items || {}, root)).some((t) => t === 'object' || t === 'array') && !deref(s.items || {}, root).properties) {
        // a list of plain values: one per line
        input = `<textarea rows="${Math.min(6, Math.max(2, (v || []).length + 1))}" ${attrs} data-lines="1" placeholder="one per line">${set ? esc((v || []).map(show).join('\n')) : ''}</textarea>`;
      } else {
        // objects with free keys, arrays of objects, unions: JSON
        input = `<textarea rows="${set ? Math.min(12, JSON.stringify(v, null, 1).split('\n').length + 1) : 2}" ${attrs} data-json="1" spellcheck="false" placeholder="${esc(def || 'JSON')}">${set ? esc(JSON.stringify(v, null, 1)) : ''}</textarea>`;
      }
      return `<div class="f${set ? ' isset' : ''}">${label}${input}${help(s)}</div>`;
    }

    const props = deref(schema, root).properties || {};
    const owned = opts.owned || {};
    const ownedHtml = Object.keys(owned).length
      ? `<details class="owned"><summary>${Object.keys(owned).length} field(s) the timeline fills in</summary><ul>${Object.entries(owned)
          .map(([k, from]) => `<li><code>${esc(k)}</code> ← ${esc(from)}</li>`)
          .join('')}</ul></details>`
      : '';
    el.innerHTML = `<div class="sform">${ownedHtml}${Object.entries(props)
      .map(([k, ps]) => fieldHtml(k, ps, isObj(value) ? value[k] : undefined, [k], 0))
      .join('')}</div>`;

    // datalists
    for (const [lid, src] of lists) {
      const dl = document.createElement('datalist');
      dl.id = lid;
      const items = src === 'refs' ? (opts.refs ? opts.refs() : []) : src;
      dl.innerHTML = [...new Set(items)].map((x) => `<option value="${esc(x)}">`).join('');
      el.append(dl);
    }

    const patchAt = (path, v) => {
      const patch = {};
      let o = patch;
      path.forEach((k, i) => {
        if (i === path.length - 1) o[k] = v;
        else o = o[k] = {};
      });
      return patch;
    };
    const schemaAt = (path) => {
      let s = deref(schema, root);
      for (const k of path) s = deref((s.properties || {})[k] || {}, root);
      return s;
    };

    el.addEventListener('change', (e) => {
      const t = e.target.closest('[data-path]');
      if (!t || !el.contains(t)) return;
      const path = t.dataset.path.split('.');
      const s = schemaAt(path);
      const raw = t.value;
      let v;
      try {
        if (raw === '') v = null;
        else if (t.dataset.w === 'enum') v = JSON.parse(raw);
        else if (t.dataset.w === 'bool') v = raw === 'true';
        else if (t.dataset.w === 'number') v = Number(raw);
        else if (t.dataset.w === 'numstr') v = /^-?\d+(\.\d+)?$/.test(raw.trim()) ? Number(raw) : raw;
        else if (t.dataset.lines) {
          const it = deref(s.items || {}, root);
          v = raw
            .split('\n')
            .map((x) => x.trim())
            .filter(Boolean)
            .map((x) => (types(it).includes('number') || types(it).includes('integer') ? Number(x) : x));
        } else if (t.dataset.json) v = JSON.parse(raw);
        else v = raw;
      } catch (err) {
        t.classList.add('bad');
        t.title = `not valid JSON: ${err.message}`;
        return;
      }
      t.classList.remove('bad');
      opts.onChange(patchAt(path, v));
    });
    el.addEventListener('click', (e) => {
      const r = e.target.closest('[data-reset]');
      if (r) return opts.onChange(patchAt(r.dataset.reset.split('.'), null));
      const p = e.target.closest('[data-pick]');
      if (p) {
        const ref = opts.picked?.();
        if (ref) opts.onChange(patchAt(p.dataset.pick.split('.'), ref));
      }
    });
  }

  window.SchemaForm = { render, merge, deref, summary };
})();
