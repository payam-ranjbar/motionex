// The timeline editor (/edit?t=<name>): the human's side of a timeline that agents edit at the same time.
// Scrub, play, cut, trim, move, lock; every engine setting of a clip, track or the render is a form built from the
// engine's own schemas (GET /v1/timelines/_schema), every engine tool can be run from the Tools tab and its output
// placed on the timeline, and a render shows the exact jobs it runs. Classic script: `S` is global on purpose (the
// end-to-end test reads it).
'use strict';
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const name = new URLSearchParams(location.search).get('t');
const SNAP_PX = 8;

async function api(path, opts = {}) {
  const r = await fetch(path, { headers: { 'content-type': 'application/json' }, ...opts });
  const body = await r.json().catch(() => null);
  if (!r.ok) {
    const e = new Error(body?.detail || `${r.status}`);
    e.status = r.status;
    e.body = body;
    throw e;
  }
  return body;
}
const enc = (p) => p.split('/').map(encodeURIComponent).join('/');
const ago = (iso) => {
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  return s < 60 ? `${s | 0}s ago` : s < 3600 ? `${(s / 60) | 0}m ago` : `${(s / 3600) | 0}h ago`;
};
const firstError = (e) => {
  const x = e.body?.errors?.[0];
  return x ? `${x.field}: ${x.message}` : e.message;
};
const T = (name) => `/v1/timelines/${encodeURIComponent(name)}`;

// ---------------------------------------------------------------- list of timelines (no ?t=)
if (!name) listPage();
else start();

function listPage() {
  $('#status').textContent = '';
  $('#app').innerHTML = '<div id="list">loading…</div>';
  Promise.all([api('/v1/projects').catch(() => ({ dir: null, projects: [] })), api('/v1/timelines')]).then(
    ([pj, { timelines }]) => {
      const facts = (t) =>
        `rev ${t.rev} · ${t.tracks} tracks · ${t.clips} clips · ${t.duration_s.toFixed(1)} s · ${esc(t.updated_by)} ${ago(t.updated_at)}`;
      const open = (name) => `<a href="/edit?t=${encodeURIComponent(name)}">${esc(name)}</a>`;
      // every project of the workspace has an editor: its timeline is named like its folder and kept in it
      const projects = pj.projects.length
        ? `<h2>Projects <span class="muted">${esc(pj.dir)}/</span></h2><ul>${pj.projects
            .map(
              (p) => `<li>${p.timeline ? open(p.id) : `<b>${esc(p.id)}</b>`} ${p.title ? `· ${esc(p.title)}` : ''}
          <span class="muted">${p.timeline ? facts(p.timeline) : esc(p.note || 'no timeline yet')}</span>
          ${!p.timeline && !p.note ? `<button data-start="${esc(p.id)}" title="a picture and a sound track, at the size below">Start its timeline</button>` : ''}
          ${p.file_errors ? `<div class="err">${esc(p.file)} was not read: ${esc(p.file_errors[0].field)} ${esc(p.file_errors[0].message)}</div>` : ''}</li>`,
            )
            .join('')}</ul>
        <p class="muted">A project's timeline is kept in its folder as <code>timeline.json</code>, written after every
        change. Nobody has to use this page: agents work with the project's files and the API, and an edit of the file
        is taken in like any other change.</p>`
        : '';
      const named = new Set(pj.projects.map((p) => p.id));
      const others = timelines.filter((t) => !named.has(t.name));
      const rest = others.length
        ? `<ul>${others.map((t) => `<li>${open(t.name)} ${t.title ? `· ${esc(t.title)}` : ''} <span class="muted">${facts(t)}</span></li>`).join('')}</ul>`
        : pj.projects.length
          ? '<p class="muted">None outside the projects.</p>'
          : '<p>No timelines yet.</p>';
      $('#list').innerHTML = `${projects}<h2>${pj.projects.length ? 'Other timelines' : 'Timelines'}</h2>${rest}
      <h3>New timeline</h3>
      <div class="row"><input id="nn" placeholder="name (a-z 0-9 . _ -)"> <input id="nw" type="number" value="1920" title="width">×<input id="nh" type="number" value="1080" title="height">
      <input id="nf" type="number" value="30" title="fps"> fps <button id="mk" class="primary">Create</button></div>
      <p class="muted">An agent creates one with <code>PUT /v1/timelines/&lt;name&gt;</code> (the skill reference <code>timeline.md</code>).</p>`;
      const create = async (n, project) => {
        try {
          await api(T(n), {
            method: 'PUT',
            body: JSON.stringify({
              timeline: {
                format: 'timeline/1',
                ...(project ? { project } : {}),
                fps: Number($('#nf').value) || 30,
                width: Number($('#nw').value) || 1920,
                height: Number($('#nh').value) || 1080,
                tracks: [
                  { id: 'v1', kind: 'picture', name: 'Picture' },
                  { id: 'a1', kind: 'audio', name: 'Sound' },
                ],
                clips: [],
                markers: [],
              },
              author: 'human',
            }),
          });
          location.href = `/edit?t=${encodeURIComponent(n)}`;
        } catch (e) {
          alert(firstError(e));
        }
      };
      $('#mk').onclick = () => create($('#nn').value.trim());
      for (const b of document.querySelectorAll('button[data-start]')) b.onclick = () => create(b.dataset.start, b.dataset.start);
    },
  );
}

// ---------------------------------------------------------------- state
const S = {
  view: null,
  doc: null,
  rev: 0,
  t: 0,
  playing: false,
  clock0: 0,
  t0: 0,
  pps: 60,
  fitted: false,
  sel: new Set(),
  selTrack: null,
  own: new Set(),
  drag: null,
  pending: null,
  urls: new Map(),
  layers: new Map(),
  toastTimer: 0,
  schema: null,
  tools: [],
  prices: [],
  tab: 'inspect',
  renders: new Map(),
  jobs: [],
  audio: null,
  inspKey: '',
  inspDirty: false,
  range: { from: null, to: null },
  folds: new Map(),
  kinds: new Map(),
};
const fps = () => S.doc?.fps || 30;
const dur = () => S.view?.duration_s || 0;
const W = () => S.doc?.width || 1920;
const H = () => S.doc?.height || 1080;
const trackOf = (id) => S.doc.tracks.find((t) => t.id === id);
const end = (c) => c.start_s + c.dur_s;
const r6 = (x) => Math.round(x * 1e6) / 1e6;
/** What a clip holds, from its src; a ref that does not name a file (pin:<name>) is learned from what it resolves to. */
const kindOf = (src) => {
  if (!src) return null;
  const k = extKind(src);
  if (k || !/^(pin|blob|job):/.test(src)) return k;
  if (!S.kinds.has(src)) {
    S.kinds.set(src, null);
    resolvedPath(src)
      .then((p) => {
        S.kinds.set(src, extKind(p));
        if (S.doc) render();
      })
      .catch(() => {});
  }
  return S.kinds.get(src);
};
const extKind = (src) => {
  const p = (src.startsWith('pin:') && src.includes('#') ? src.slice(src.indexOf('#') + 1) : src).toLowerCase();
  if (/\.html?$/.test(p)) return 'page';
  if (/\.(mp4|webm|mov|mkv|m4v)$/.test(p)) return 'video';
  if (/\.(png|jpe?g|webp|gif|avif|svg)$/.test(p)) return 'image';
  if (/\.(wav|mp3|flac|ogg|opus|m4a|aac)$/.test(p)) return 'audio';
  return null;
};
function fmt(t) {
  const f = fps();
  const m = Math.floor(t / 60);
  const s = Math.floor(t % 60);
  const fr = Math.floor((t % 1) * f + 1e-6);
  let out = `${m}:${String(s).padStart(2, '0')}:${String(fr).padStart(2, '0')}`;
  const g = S.doc?.grid;
  if (g) {
    const beat = ((t - (g.offset_s || 0)) * g.bpm) / 60;
    const bpb = g.beats_per_bar || 4;
    if (beat >= 0) out += `  bar ${Math.floor(beat / bpb) + 1}.${Math.floor(beat % bpb) + 1}`;
  }
  return out;
}
function toast(msg) {
  $('#toast').textContent = msg;
  clearTimeout(S.toastTimer);
  S.toastTimer = setTimeout(() => {
    $('#toast').textContent = '';
  }, 7000);
}

function start() {
  $('#app').innerHTML = `
  <div id="top"><div id="stagebox"><div id="stage"></div></div>
    <div id="side">
      <div id="tabs"><button data-tab="inspect" class="on">Inspect</button><button data-tab="render">Render</button>
        <button data-tab="tools">Tools</button><button data-tab="changes">Changes</button></div>
      <div id="pane-inspect" class="pane on"></div>
      <div id="pane-render" class="pane"></div>
      <div id="pane-tools" class="pane"></div>
      <div id="pane-changes" class="pane"><div id="feed"></div></div>
    </div></div>
  <div id="transport">
    <button id="play" title="Space">▶ Play</button><span id="time">0:00:00</span>
    <button id="cut" title="S: cut the selected clips (or every clip under the playhead) at the playhead">✂ Cut</button>
    <button id="del" title="Delete">Delete</button><button id="mark" title="M">+ Marker</button>
    <button id="undo" title="Ctrl+Z">Undo</button>
    <span class="muted">zoom</span><button id="zout">−</button><button id="zin">+</button><button id="zfit">fit</button>
    <button id="setin" title="I: render range starts at the playhead">in</button><button id="setout" title="O: render range ends at the playhead">out</button>
    <span class="muted">Alt while dragging: no snapping</span><span id="toast"></span></div>
  <div id="tl"><div id="heads"><div class="rhd"></div></div>
    <div id="scroll"><div id="canvas"><div id="ruler"></div><div id="lanes"></div><div id="playhead"></div></div></div></div>`;
  bindUi();
  Promise.all([
    api('/v1/timelines/_schema').then((s) => {
      S.schema = s;
    }),
    api('/v1/tools').then((t) => {
      S.tools = t.tools;
    }),
    api('/v1/prices')
      .then((p) => {
        S.prices = p.prices || [];
      })
      .catch(() => {}),
  ])
    .catch((e) => toast(`could not load the engine schemas: ${e.message}`))
    .then(() => {
      S.inspKey = '';
      if (S.doc) inspect();
      renderToolsPane();
    });
  connect();
  loadRenders();
  requestAnimationFrame(frame);
  setInterval(() => {
    if (S.view) $('#last').textContent = `last change: ${S.view.updated_by} · ${ago(S.view.updated_at)}`;
  }, 1000);
}

// ---------------------------------------------------------------- server
function setView(v, change) {
  if (S.drag) {
    S.pending = { v, change };
    return;
  }
  S.view = v;
  S.doc = v.timeline;
  S.rev = v.rev;
  for (const id of [...S.sel]) if (!S.doc.clips.some((c) => c.id === id)) S.sel.delete(id);
  if (S.selTrack && !trackOf(S.selTrack)) S.selTrack = null;
  $('#title').textContent = `${v.name}${S.doc.title ? ` · ${S.doc.title}` : ''} · rev ${v.rev}`;
  $('#title').title = v.file ? `kept in the project as ${v.file}` : '';
  if (v.file_errors) toast(`${v.file} was not read: ${v.file_errors[0].field} ${v.file_errors[0].message}`);
  if (!S.fitted) {
    fit();
    S.fitted = true;
  }
  render();
  if (change && !S.own.has(change.rev) && change.author !== 'human')
    for (const id of [...change.changed, ...change.created]) {
      const el = document.querySelector(`.clip[data-id="${CSS.escape(id)}"]`);
      if (el) {
        el.classList.remove('flash');
        void el.offsetWidth;
        el.classList.add('flash');
      }
    }
}
function connect() {
  const es = new EventSource(`${T(name)}/events`);
  es.addEventListener('timeline', (e) => {
    setStatus(true);
    setView(JSON.parse(e.data));
    loadFeed();
  });
  es.addEventListener('change', (e) => {
    const d = JSON.parse(e.data);
    setView(d, d.change);
    addFeed(d.change, true);
  });
  es.addEventListener('render', (e) => {
    const rec = JSON.parse(e.data);
    const before = S.renders.get(rec.id);
    S.renders.set(rec.id, rec);
    if (before?.status === 'running' && rec.status !== 'running')
      toast(`render ${rec.id}: ${rec.status}${rec.error ? ` · ${rec.error}` : ''}`);
    renderChip();
    if (S.tab === 'render') drawRenders();
  });
  // the project's timeline.json was edited into something that is not a valid timeline: it was not taken in
  es.addEventListener('file', (e) => {
    const d = JSON.parse(e.data);
    toast(`${d.file} was not read: ${d.errors[0].field} ${d.errors[0].message}`);
  });
  es.addEventListener('removed', () => {
    toast('This timeline was removed.');
    es.close();
    setStatus(false);
  });
  es.onerror = () => setStatus(false);
}
function setStatus(live) {
  $('#dot').className = `dot ${live ? 'live' : 'down'}`;
  $('#status').textContent = live ? 'live' : 'reconnecting';
}
async function send(ops, note) {
  try {
    const v = await api(`${T(name)}/ops`, { method: 'POST', body: JSON.stringify({ ops, author: 'human', note }) });
    S.own.add(v.rev);
    setView(v);
    addFeed(v.change, true);
    return true;
  } catch (e) {
    toast(firstError(e));
    render();
    return false;
  }
}
async function undo() {
  try {
    const v = await api(`${T(name)}/undo`, { method: 'POST', body: JSON.stringify({ author: 'human' }) });
    S.own.add(v.rev);
    setView(v);
    addFeed(v.change, true);
  } catch (e) {
    toast(e.message);
  }
}
async function revertTo(rev) {
  if (!confirm(`Bring the timeline back to revision ${rev}? (This is a new change; nothing is lost.)`)) return;
  try {
    const v = await api(`${T(name)}/revert`, { method: 'POST', body: JSON.stringify({ to_rev: rev, author: 'human' }) });
    S.own.add(v.rev);
    setView(v);
    addFeed(v.change, true);
  } catch (e) {
    toast(e.message);
  }
}
function describe(c) {
  if (c.undo_of) return `undid revision ${c.undo_of}`;
  if (c.to_rev) return `went back to revision ${c.to_rev}`;
  const counts = {};
  for (const o of c.ops || []) counts[o.op] = (counts[o.op] || 0) + 1;
  return Object.entries(counts)
    .map(([k, n]) => `${k.replace('_', ' ')}${n > 1 ? ` ×${n}` : ''}`)
    .join(', ');
}
function addFeed(c, top) {
  if (!c || document.querySelector(`#feed [data-rev="${c.rev}"]`)) return;
  const div = document.createElement('div');
  div.className = 'item';
  div.dataset.rev = c.rev;
  div.innerHTML = `${c.rev > 1 ? '<button title="Bring the timeline back to how it was after this change">back to here</button>' : ''}
    <span class="who">${esc(c.author)}</span> <span class="muted">rev ${c.rev} · ${new Date(c.at).toLocaleTimeString()}</span><br>${esc(describe(c))}
    ${c.note ? `<br><i>${esc(c.note)}</i>` : ''}`;
  div.querySelector('button')?.addEventListener('click', () => revertTo(c.rev));
  top ? $('#feed').prepend(div) : $('#feed').append(div);
}
async function loadFeed() {
  try {
    const h = await api(`${T(name)}/history?limit=50`);
    $('#feed').innerHTML = '';
    for (const b of h.batches.reverse()) addFeed(b, false);
  } catch {}
}

// ---------------------------------------------------------------- timeline view
function fit() {
  const w = $('#scroll').clientWidth - 40;
  S.pps = Math.max(4, Math.min(400, w / Math.max(5, dur() * 1.05)));
}
function zoom(f, aroundX) {
  const sc = $('#scroll');
  const x = aroundX ?? sc.clientWidth / 2;
  const t = (sc.scrollLeft + x) / S.pps;
  S.pps = Math.max(2, Math.min(2000, S.pps * f));
  render();
  sc.scrollLeft = t * S.pps - x;
}
function clipTags(c, tr) {
  const tags = [];
  if (c.look) tags.push(...Object.keys(c.look).map((k) => (k === 'keys' ? `${c.look.keys.length} keys` : k)));
  if (c.page) tags.push(...Object.keys(c.page));
  if (c.mix) tags.push(...Object.keys(c.mix).filter((k) => !/^fade_/.test(k)));
  if (c.gain_db !== undefined && tr.kind === 'audio') tags.push(`${c.gain_db} dB`);
  return tags.length ? ` · ${esc(tags.join(' · '))}` : '';
}
// Clips on one track may overlap (the engine sums overlapping sounds and draws a later picture clip over an earlier
// one), so a track shows them in rows: each clip takes the first row that is free at its start.
const ROW_H = 18;
function rowsOf(clips) {
  const rows = new Map();
  const ends = [];
  const order = clips.map((c, i) => [c, i]).sort((a, b) => a[0].start_s - b[0].start_s || a[1] - b[1]);
  for (const [c] of order) {
    let r = ends.findIndex((e) => e <= c.start_s + 1e-6);
    if (r < 0) r = ends.push(0) - 1;
    ends[r] = end(c);
    rows.set(c, r);
  }
  const n = Math.max(1, ends.length);
  return { rows, n, height: n === 1 ? 46 : Math.max(46, 6 + n * ROW_H) };
}
function render() {
  if (!S.doc) return;
  const total = Math.max(dur(), S.t) + 10;
  $('#canvas').style.width = `${total * S.pps}px`;
  const steps = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];
  const step = steps.find((s) => s * S.pps >= 70) ?? 600;
  const label = (t) =>
    `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}${step < 1 ? `.${Math.round((t % 1) * 10)}` : ''}`;
  let r = '';
  for (let i = 0, t = 0; t <= total; i++, t = i * step) r += `<div class="tick" style="left:${t * S.pps}px">${label(t)}</div>`;
  const { from, to } = S.range;
  if (from !== null || to !== null) {
    const a = from ?? 0;
    const b = to ?? dur();
    r += `<div class="range" style="left:${a * S.pps}px;width:${Math.max(0, b - a) * S.pps}px"></div>`;
  }
  $('#ruler').innerHTML = r;
  let heads = `<div class="rhd"><span class="muted">tracks</span><button data-add="picture" title="add a picture track on top">+ picture</button><button data-add="audio" title="add an audio track">+ audio</button></div>`;
  let lanes = '';
  for (const tr of S.doc.tracks) {
    const on = S.doc.clips.filter((x) => x.track === tr.id);
    const { rows, n, height } = rowsOf(on);
    heads += `<div class="hd ${S.selTrack === tr.id ? 'sel' : ''}" data-track="${esc(tr.id)}" style="height:${height}px"><div class="n" title="click: this track's settings">${esc(tr.name || tr.id)} <span class="k">${tr.kind} · ${esc(tr.id)}${tr.mix ? ' · mix' : ''}${n > 1 ? ` · ${on.length} clips in ${n} rows` : ''}</span></div>
      <div class="b"><button data-t="muted" class="${tr.muted ? 'on' : ''}" title="mute">M</button>
      ${tr.kind === 'picture' ? `<button data-t="hidden" class="${tr.hidden ? 'on' : ''}" title="hide">H</button>` : ''}
      <button data-t="locked" class="${tr.locked ? 'on' : ''}" title="lock: nobody (human or agent) can change its clips">🔒</button></div></div>`;
    lanes += `<div class="lane" data-track="${esc(tr.id)}" style="height:${height}px">`;
    for (const c of on) {
      const row = n > 1 ? `;top:${3 + rows.get(c) * ROW_H}px;bottom:auto;height:${ROW_H - 2}px` : '';
      const k = kindOf(c.src);
      const fx = tr.kind === 'audio' ? c.mix : c.look;
      const fi = fx?.fade_in_s ? `<div class="fi" style="width:${Math.min(c.dur_s, fx.fade_in_s) * S.pps}px"></div>` : '';
      const fo = fx?.fade_out_s ? `<div class="fo" style="width:${Math.min(c.dur_s, fx.fade_out_s) * S.pps}px"></div>` : '';
      const onset =
        tr.kind === 'audio' && typeof c.mix?.onset_s === 'number' && c.mix.onset_s >= (c.in_s || 0) && c.mix.onset_s - (c.in_s || 0) <= c.dur_s
          ? `<div class="on" title="onset: where the sound is heard (it snaps to beats and markers)" style="left:${(c.mix.onset_s - (c.in_s || 0)) * S.pps}px"></div>`
          : '';
      lanes += `<div class="clip ${tr.kind} ${k ? '' : 'ph'} ${n > 1 ? 'stack' : ''} ${S.sel.has(c.id) ? 'sel' : ''} ${tr.locked ? 'locked' : ''}" data-id="${esc(c.id)}"
        style="left:${c.start_s * S.pps}px;width:${Math.max(2, c.dur_s * S.pps)}px${row}${c.color ? `;background:${c.color}` : ''}" title="${esc(c.name || c.src || c.id)}${c.note ? `\n${esc(c.note)}` : ''}">
        ${fi}${fo}${onset}<div class="edge l"></div>${esc(c.name || (c.src ? c.src.split(/[/#]/).pop() : c.id))}<div class="sub">${c.dur_s.toFixed(2)} s${clipTags(c, tr)}</div><div class="edge r"></div></div>`;
    }
    lanes += '</div>';
  }
  $('#heads').innerHTML = heads;
  let overlay = '';
  const g = S.doc.grid;
  if (g) {
    const spb = 60 / g.bpm;
    const bpb = g.beats_per_bar || 4;
    const showBeats = spb * S.pps >= 8;
    for (let i = 0, t = g.offset_s || 0; t <= total; i++, t = (g.offset_s || 0) + i * spb) {
      if (t < 0) continue;
      if (i % bpb === 0 || showBeats) overlay += `<div class="grid ${i % bpb === 0 ? 'bar' : ''}" style="left:${t * S.pps}px"></div>`;
    }
  }
  for (const m of S.doc.markers)
    overlay += `<div class="marker" style="left:${m.at_s * S.pps}px${m.color ? `;border-color:${m.color}` : ''}"><span>${esc(m.label || '')}</span></div>`;
  $('#lanes').innerHTML = lanes;
  for (const el of $('#canvas').querySelectorAll('.grid,.marker')) el.remove();
  $('#canvas').insertAdjacentHTML('beforeend', overlay);
  inspect();
  if (S.tab === 'render') drawRenderSettings();
  syncStage();
}

// ---------------------------------------------------------------- inspector: every field of what is selected
function selected() {
  const c = S.doc.clips.find((x) => S.sel.has(x.id));
  if (c) return { kind: 'clip', item: c, track: trackOf(c.track) };
  if (S.selTrack) return { kind: 'track', item: trackOf(S.selTrack) };
  return { kind: 'timeline', item: S.doc };
}
function refSuggestions() {
  const out = new Set();
  for (const c of S.doc?.clips ?? []) if (c.src) out.add(c.src);
  for (const j of S.jobs) for (const o of j.outputs || []) out.add(`job:${j.id}/${o.name}`);
  return [...out];
}
const pickedRef = () => S.doc.clips.find((x) => S.sel.has(x.id))?.src ?? null;
function section(host, title, sub, schema, value, onChange, extra = {}) {
  const d = document.createElement('details');
  d.className = 'sect';
  // open by default (every setting in sight); a section the user folds stays folded, per kind of section
  const key = `${host.id || host.className}|${title}`;
  d.open = S.folds.has(key) ? S.folds.get(key) : (extra.open ?? true);
  d.addEventListener('toggle', () => S.folds.set(key, d.open));
  d.innerHTML = `<summary>${esc(title)} <span class="muted">${esc(sub || '')}</span></summary>${extra.note ? `<div class="note">${extra.note}</div>` : ''}<div class="body"></div>`;
  host.append(d);
  if (!schema) {
    d.querySelector('.body').innerHTML = '<div class="note">This engine tool is not loaded, so its settings cannot be shown.</div>';
    return d;
  }
  SchemaForm.render(d.querySelector('.body'), schema, value, {
    onChange,
    refs: refSuggestions,
    picked: pickedRef,
    owned: extra.owned,
    preview: extra.preview,
    choices: extra.choices,
  });
  return d;
}
/** "show all help": every field's description, not only those of set and focused fields (kept per browser). */
function helpToggle() {
  const on = localStorage.getItem('mx-edit-help') === '1';
  document.body.classList.toggle('helpall', on);
  const d = document.createElement('div');
  d.className = 'pane-head';
  d.innerHTML = `<label title="Field descriptions come from the engine tools' own schemas"><input type="checkbox"${on ? ' checked' : ''}> show every field's help</label>`;
  d.querySelector('input').onchange = (e) => {
    localStorage.setItem('mx-edit-help', e.target.checked ? '1' : '0');
    document.body.classList.toggle('helpall', e.target.checked);
  };
  return d;
}
function slot(nameOf) {
  return S.schema?.slots?.[nameOf];
}
function inspect() {
  const pane = $('#pane-inspect');
  if (!S.doc || !pane) return;
  const sel = selected();
  const key = `${S.schema ? 1 : 0}|${sel.kind}|${JSON.stringify(sel.item)}|${sel.kind === 'clip' ? JSON.stringify(sel.track) : ''}`;
  if (key === S.inspKey) return;
  if (pane.contains(document.activeElement) && document.activeElement.matches('input,textarea,select')) {
    S.inspDirty = true;
    return;
  }
  S.inspKey = key;
  S.inspDirty = false;
  pane.innerHTML = '';
  const core = S.schema?.core;
  if (!core) {
    pane.innerHTML = '<div class="note">loading the engine schemas…</div>';
    return;
  }
  pane.append(helpToggle());
  const head = document.createElement('div');
  pane.append(head);
  if (sel.kind === 'clip') {
    const c = sel.item;
    const tr = sel.track;
    const k = kindOf(c.src);
    head.innerHTML = `<h3>Clip ${esc(c.name || c.id)}</h3><div class="note">${esc(c.id)} on ${esc(tr.name || tr.id)} (${tr.kind}) · ${k || (c.src ? 'file' : 'placeholder')}
      ${c.src ? ` · <a href="${esc(previewUrl(c))}" target="_blank">open source</a>` : ''}${tr.locked ? ' · <b>track locked</b>' : ''}</div>`;
    const patch = (field) => (p) => send([{ op: 'update_clip', id: c.id, merge: field ? { [field]: p } : p }]);
    const coreVal = Object.fromEntries(Object.entries(c).filter(([x]) => x in core.clip.properties));
    section(pane, 'Clip', 'place, trim, source', core.clip, coreVal, patch(null));
    if (tr.kind === 'picture') {
      const s = slot('clip.look');
      section(pane, 'Look', 'fit, opacity, position, fades, filter, keyframes', s?.schema, c.look, patch('look'), {
        note: 'Drawn by the compositor, the same in this preview and in the render.',
      });
    }
    if (k === 'page')
      section(pane, 'Page', 'globals, vars, inject, query', core.page, c.page, patch('page'), {
        note: 'How the page is loaded, in the preview and in the render alike.',
      });
    if (tr.kind === 'audio') {
      const s = slot('clip.mix');
      section(pane, 'Mix', `${s?.tool ?? 'audio.mix'} clip fields`, s?.schema, c.mix, patch('mix'), {
        owned: s?.owned,
        preview: s?.preview,
        note: 'Heard while editing: gain, pan, fades. Heard in the render only: fx, and the track, bus and master settings.',
      });
    }
    const acts = document.createElement('div');
    acts.className = 'row';
    if (tr.kind === 'picture' && k === 'video')
      acts.innerHTML += '<button data-act="sound" title="the render uses a video\'s sound only from an audio track">+ its sound on an audio track</button>';
    if (k === 'audio' || (tr.kind === 'audio' && k === 'video'))
      acts.innerHTML += '<button data-act="onset" title="move the clip so its onset (mix.onset_s) is on the playhead">onset to playhead</button>';
    acts.innerHTML += '<button data-act="del">delete</button>';
    pane.append(acts);
    acts.onclick = (e) => {
      const a = e.target.closest('[data-act]')?.dataset.act;
      if (a === 'del') send([{ op: 'remove_clip', id: c.id }]);
      if (a === 'sound') placeRef(c.src, 'audio', { at: c.start_s, dur: c.dur_s, in_s: c.in_s, name: c.name });
      if (a === 'onset') {
        const on = c.mix?.onset_s ?? 0;
        send([{ op: 'update_clip', id: c.id, set: { start_s: r6(Math.max(0, S.t - (on - (c.in_s || 0)))) } }], 'onset on the playhead');
      }
    };
  } else if (sel.kind === 'track') {
    const t = sel.item;
    head.innerHTML = `<h3>Track ${esc(t.name || t.id)}</h3><div class="note">${t.kind} · id ${esc(t.id)}${t.kind === 'audio' ? ` · mixer name <code>${esc(t.id.toLowerCase())}</code>` : ''}</div>`;
    const coreVal = Object.fromEntries(Object.entries(t).filter(([x]) => x in core.track.properties));
    section(pane, 'Track', '', core.track, coreVal, (p) => send([{ op: 'update_track', id: t.id, merge: p }]));
    if (t.kind === 'audio') {
      const s = slot('track.mix');
      section(pane, 'Mix', `${s?.tool ?? 'audio.mix'} track fields`, s?.schema, t.mix, (p) => send([{ op: 'update_track', id: t.id, merge: { mix: p } }]), {
        owned: s?.owned,
        note: 'Heard in the render (fx, bus, automation, level). Buses and sidechains are set in Render › Mix.',
      });
    }
    const acts = document.createElement('div');
    acts.className = 'row';
    acts.innerHTML = '<button data-act="up">move up</button><button data-act="down">move down</button><button data-act="rm">remove track</button>';
    pane.append(acts);
    acts.onclick = (e) => {
      const a = e.target.closest('[data-act]')?.dataset.act;
      const i = S.doc.tracks.indexOf(t);
      if (a === 'up' && i > 0) send([{ op: 'update_track', id: t.id, index: i - 1 }]);
      if (a === 'down' && i < S.doc.tracks.length - 1) send([{ op: 'update_track', id: t.id, index: i + 1 }]);
      if (a === 'rm' && confirm(`Remove track ${t.id} and its clips?`)) send([{ op: 'remove_track', id: t.id }]);
    };
  } else {
    head.innerHTML = `<h3>Timeline</h3><div class="note">Click a clip or a track name for its settings. The render's settings are in the Render tab.</div>`;
    const coreVal = Object.fromEntries(Object.entries(S.doc).filter(([x]) => x in core.timeline.properties));
    section(pane, 'Timeline', 'frame, fps, grid', core.timeline, coreVal, (p) => send([{ op: 'set', merge: p }]));
    if (S.doc.markers.length) {
      const m = document.createElement('div');
      m.innerHTML = `<h3>Markers</h3>${S.doc.markers
        .map((x) => `<div class="row"><code>${x.at_s.toFixed(3)} s</code> <input data-m="${esc(x.id)}" value="${esc(x.label || '')}" placeholder="label"> <button data-go="${x.at_s}">go</button> <button data-rm="${esc(x.id)}">×</button></div>`)
        .join('')}`;
      pane.append(m);
      m.addEventListener('change', (e) => {
        const id = e.target.dataset.m;
        if (id) send([{ op: 'update_marker', id, merge: { label: e.target.value || null } }]);
      });
      m.addEventListener('click', (e) => {
        if (e.target.dataset.go) seek(Number(e.target.dataset.go));
        if (e.target.dataset.rm) send([{ op: 'remove_marker', id: e.target.dataset.rm }]);
      });
    }
  }
}

// ---------------------------------------------------------------- render: settings, plan, renders
function drawRenderSettings() {
  const host = $('#pane-render .settings');
  if (!host || !S.schema) return;
  const key = JSON.stringify(S.doc.render ?? {});
  if (host.dataset.key === key) return;
  if (host.contains(document.activeElement) && document.activeElement.matches('input,textarea,select')) return;
  host.dataset.key = key;
  host.innerHTML = '';
  const sections = [
    ['picture', 'Picture', 'picture.render: workers, encoder, scale, timeouts'],
    ['frames', 'Video frames', 'how video clips are read for the capture'],
    ['mix', 'Mix', 'audio.mix: preset, buses, sidechain, master loudness, stems'],
    ['mux', 'Mux', 'media.mux: audio codec and bitrate'],
    ['deliver', 'Deliver', 'media.encode, when set: a delivery copy (presets)'],
  ];
  for (const [k, title, sub] of sections) {
    const s = slot(`render.${k}`);
    const val = S.doc.render?.[k];
    const d = section(host, title, sub + (val ? ` · set: ${SchemaForm.summary(val)}` : ''), s?.schema, val, (p) => send([{ op: 'set', merge: { render: { [k]: p } } }]), {
      owned: s?.owned,
      open: Boolean(val),
      choices: s?.preset_names ? { preset: s.preset_names } : undefined,
      note: k === 'deliver' && !val ? 'Not set: the render ends with the muxed film. Set any field (a preset, for example) to add a delivery encode.' : '',
    });
    d.dataset.k = k;
  }
}
function renderRenderPane() {
  const pane = $('#pane-render');
  pane.innerHTML = `
    <div class="pane-head"></div>
    <h3>Render</h3>
    <div class="row">from <input id="rfrom" type="number" step="any" placeholder="0"> to <input id="rto" type="number" step="any" placeholder="end"> s
      <button id="rclear" title="the whole timeline">whole</button></div>
    <div class="row"><label><input type="checkbox" id="rdraft"> draft (half size: picture device_scale_factor 0.5)</label></div>
    <div class="row"><button id="rplan">Show the jobs</button><button id="rgo" class="primary">Render</button></div>
    <div class="note">A render runs ordinary engine jobs, one per step: frames of each video clip (media.ffmpeg), the picture (picture.render of the compositor page), the mix (audio.mix), the mux (media.mux) and, when set, the delivery (media.encode). "Show the jobs" lists them with their exact inputs.</div>
    <div id="rplanout"></div>
    <h3>Settings</h3><div class="settings"></div>
    <h3>Renders</h3><div id="rlist"></div>`;
  pane.querySelector('.pane-head').replaceWith(helpToggle());
  const syncRange = () => {
    $('#rfrom').value = S.range.from ?? '';
    $('#rto').value = S.range.to ?? '';
  };
  syncRange();
  $('#rfrom').onchange = () => {
    S.range.from = $('#rfrom').value === '' ? null : Number($('#rfrom').value);
    render();
  };
  $('#rto').onchange = () => {
    S.range.to = $('#rto').value === '' ? null : Number($('#rto').value);
    render();
  };
  $('#rclear').onclick = () => {
    S.range = { from: null, to: null };
    syncRange();
    render();
  };
  $('#rplan').onclick = async () => {
    try {
      showPlan(await api(`${T(name)}/plan`, { method: 'POST', body: JSON.stringify(renderBody()) }));
    } catch (e) {
      $('#rplanout').innerHTML = `<div class="err">${esc(firstError(e))}</div>`;
    }
  };
  $('#rgo').onclick = async () => {
    try {
      const rec = await api(`${T(name)}/render`, { method: 'POST', body: JSON.stringify({ ...renderBody(), author: 'human' }) });
      S.renders.set(rec.id, rec);
      drawRenders();
      renderChip();
    } catch (e) {
      $('#rplanout').innerHTML = `<div class="err">${esc(firstError(e))}</div>${(e.body?.errors || [])
        .slice(1)
        .map((x) => `<div class="err">${esc(x.field)}: ${esc(x.message)}</div>`)
        .join('')}`;
    }
  };
  drawRenderSettings();
  drawRenders();
}
function renderBody() {
  const body = {};
  if (S.range.from !== null) body.from_s = S.range.from;
  if (S.range.to !== null) body.to_s = S.range.to;
  if ($('#rdraft')?.checked) body.overrides = { picture: { device_scale_factor: 0.5 } };
  return body;
}
function showPlan(p) {
  const out = $('#rplanout');
  out.innerHTML = `<div class="note">revision ${p.rev} · ${p.range.from_s}–${p.range.to_s} s · ${p.stages.length} job(s)${p.output ? ` · the film is ${esc(p.output.stage)}/${esc(p.output.name)}` : ''}</div>
    ${p.errors.map((x) => `<div class="err">${esc(x.field)}: ${esc(x.message)}</div>`).join('')}
    ${p.warnings.map((w) => `<div class="warn">${esc(w)}</div>`).join('')}
    ${p.stages
      .map(
        (s) => `<div class="stage-card"><b>${esc(s.id)}</b> · <span class="tool">${esc(s.tool)}</span>${s.after.length ? ` <span class="muted">after ${esc(s.after.join(', '))}</span>` : ''}${s.cache ? ` <span class="badge">cache ${esc(s.cache)}</span>` : ''}
          <div class="muted">${esc(s.why)}</div>
          <details><summary>input <button data-copy="${esc(s.id)}" title="copy {tool, input}: run it by hand with POST /v1/jobs">copy</button></summary><pre>${esc(JSON.stringify(s.input, null, 1))}</pre></details></div>`,
      )
      .join('')}`;
  out.onclick = (e) => {
    const id = e.target.dataset.copy;
    if (!id) return;
    const s = p.stages.find((x) => x.id === id);
    navigator.clipboard?.writeText(JSON.stringify({ tool: s.tool, input: s.input }, null, 1));
    toast(`copied the ${id} job (stage:… refs are the outputs of earlier stages)`);
  };
}
async function loadRenders() {
  try {
    const { renders } = await api(`${T(name)}/renders`);
    for (const r of renders) S.renders.set(r.id, r);
    renderChip();
    if (S.tab === 'render') drawRenders();
  } catch {}
}
function renderChip() {
  const list = [...S.renders.values()].sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
  const r = list[0];
  if (!r) return;
  const running = r.stages.filter((s) => s.status === 'running' || s.status === 'queued').map((s) => s.id);
  $('#rchip').innerHTML = `render <span class="st-${r.status}">${r.status}</span>${running.length ? ` · ${esc(running.join(', '))}` : ''}`;
}
function drawRenders() {
  const host = $('#rlist');
  if (!host) return;
  const list = [...S.renders.values()].sort((a, b) => (a.created_at < b.created_at ? 1 : -1)).slice(0, 10);
  host.innerHTML = list.length
    ? list
        .map(
          (r) => `<div class="stage-card"><b>${esc(r.id)}</b> <span class="st-${r.status}">${r.status}</span> <span class="muted">rev ${r.rev} · ${r.range.from_s}–${r.range.to_s} s · ${esc(r.author)} · ${ago(r.created_at)}</span>
        ${r.status === 'running' ? `<button data-cancel="${esc(r.id)}">cancel</button>` : ''}
        ${r.error ? `<div class="err">${esc(r.error)}</div>` : ''}
        ${r.stages
          .map(
            (s) => `<div><span class="tool">${esc(s.id)}</span> <span class="muted">${esc(s.tool)}</span> <span class="st-${s.status}">${s.status}${s.cached ? ' (reused)' : ''}</span>
            ${s.job ? `<a href="/v1/jobs/${esc(s.job)}" target="_blank" class="muted">job</a> <a href="/v1/jobs/${esc(s.job)}/log" target="_blank" class="muted">log</a>` : ''}
            ${s.message ? `<span class="muted">${esc(s.message)}</span>` : ''}${(s.warnings || []).map((w) => `<div class="warn">${esc(w)}</div>`).join('')}
            ${s.status === 'running' ? `<div class="bar"><i style="width:${Math.round((s.progress || 0) * 100)}%"></i></div>` : ''}</div>`,
          )
          .join('')}
        ${r.status === 'succeeded' && r.output ? `${/\.(mp4|webm|mov)$/i.test(r.output.name) ? `<video class="result" controls src="${esc(r.output.url)}"></video>` : `<audio controls src="${esc(r.output.url)}"></audio>`}
          <div class="row"><a href="${esc(r.output.url)}" target="_blank">${esc(r.output.ref)}</a><button data-place="${esc(r.output.ref)}" title="put the render on a new track, to compare it with the cut">place on the timeline</button></div>` : ''}
        </div>`,
        )
        .join('')
    : '<div class="note">No renders yet.</div>';
  host.onclick = async (e) => {
    const c = e.target.dataset.cancel;
    if (c) await api(`${T(name)}/renders/${c}/cancel`, { method: 'POST' }).catch((x) => toast(x.message));
    const p = e.target.dataset.place;
    if (p) placeRef(p, kindOf(p), { at: 0, newTrack: true, name: 'render' });
  };
}

// ---------------------------------------------------------------- tools: every engine tool, run from here
function priceOf(tool) {
  const provider = tool.name.split('.').pop();
  const list = Array.isArray(S.prices) ? S.prices : Object.values(S.prices || {});
  return list.find((p) => p.provider === provider) ?? null;
}
function renderToolsPane() {
  const pane = $('#pane-tools');
  if (!pane) return;
  const groups = {};
  for (const t of S.tools) (groups[t.name.split('.')[0]] ??= []).push(t);
  pane.innerHTML = `<h3>Run an engine tool</h3>
    <div class="row"><select id="tsel" style="flex:1"><option value="">choose a tool…</option>${Object.entries(groups)
      .map(
        ([g, ts]) =>
          `<optgroup label="${esc(g)}">${ts.map((t) => `<option value="${esc(t.name)}"${t.available ? '' : ' disabled'}>${esc(t.name)}${t.title ? ` · ${esc(t.title)}` : ''}${t.available ? '' : ' (unavailable)'}</option>`).join('')}</optgroup>`,
      )
      .join('')}</select></div>
    <div id="tdesc" class="note"></div><div id="tform"></div>
    <h3>Jobs from here</h3><div id="tjobs"><div class="note">Outputs can be placed on the timeline at the playhead, or swapped into the selected clip.</div></div>`;
  let current = null;
  let input = {};
  let exampleIx = '';
  const draw = () => {
    const t = current;
    if (!t) {
      $('#tdesc').innerHTML = '';
      $('#tform').innerHTML = '';
      return;
    }
    const price = priceOf(t);
    $('#tdesc').innerHTML = `${esc(t.summary || '')}${t.available ? '' : `<div class="err">${esc(t.unavailable_reason || 'unavailable')}</div>`}
      ${price ? `<div class="warn">Paid provider: every call is reserved against the workspace budgets first. ${esc(price.note || '')}</div>` : ''}
      ${t.examples?.length ? `<div class="row">examples <select id="tex"><option value="">—</option>${t.examples.map((x, i) => `<option value="${i}"${String(i) === exampleIx ? ' selected' : ''}>${esc(x.title || `example ${i + 1}`)}</option>`).join('')}</select></div>` : ''}`;
    const host = document.createElement('div');
    $('#tform').innerHTML = '';
    $('#tform').append(host);
    SchemaForm.render(host, t.input_schema, input, {
      onChange: (p) => {
        input = SchemaForm.merge(input, p);
        draw();
      },
      refs: refSuggestions,
      picked: pickedRef,
      choices: t.preset_names ? { preset: t.preset_names } : undefined,
    });
    const run = document.createElement('div');
    run.className = 'row';
    run.innerHTML = `<button id="trun" class="primary"${t.available ? '' : ' disabled'}>Run ${esc(t.name)}</button><button id="tjson">as JSON</button><button id="treset">clear</button>`;
    $('#tform').append(run);
    $('#tex')?.addEventListener('change', (e) => {
      exampleIx = e.target.value;
      if (exampleIx === '') return;
      input = structuredClone(t.examples[Number(exampleIx)].input || {});
      draw();
    });
    $('#treset').onclick = () => {
      input = {};
      exampleIx = '';
      draw();
    };
    $('#tjson').onclick = () => {
      const txt = prompt('The job input as JSON (edit and OK to use it):', JSON.stringify(input));
      if (txt === null) return;
      try {
        input = JSON.parse(txt);
        draw();
      } catch (e) {
        toast(e.message);
      }
    };
    $('#trun').onclick = () => runTool(t, input, price);
  };
  $('#tsel').onchange = () => {
    current = S.tools.find((t) => t.name === $('#tsel').value) || null;
    input = {};
    exampleIx = '';
    draw();
  };
  drawJobs();
}
async function runTool(t, input, price) {
  if (price && !confirm(`${t.name} calls a paid provider. Run it?`)) return;
  try {
    const job = await api('/v1/jobs', {
      method: 'POST',
      body: JSON.stringify({ tool: t.name, input, project: S.doc?.project ?? null, label: `edit · ${t.name}` }),
    });
    S.jobs.unshift(job);
    drawJobs();
    followJob(job.id);
  } catch (e) {
    toast(firstError(e));
  }
}
async function followJob(id) {
  for (;;) {
    let j;
    try {
      j = await api(`/v1/jobs/${id}?wait=2`);
    } catch {
      return;
    }
    const i = S.jobs.findIndex((x) => x.id === id);
    if (i >= 0) S.jobs[i] = j;
    drawJobs();
    if (['succeeded', 'failed', 'canceled'].includes(j.status)) return;
  }
}
function drawJobs() {
  const host = $('#tjobs');
  if (!host || !S.jobs.length) return;
  host.innerHTML = S.jobs
    .slice(0, 12)
    .map(
      (j) => `<div class="stage-card"><b class="tool">${esc(j.tool)}</b> <span class="st-${j.status}">${j.status}${j.cached_from ? ' (reused)' : ''}</span>
      <a class="muted" href="/v1/jobs/${esc(j.id)}" target="_blank">job</a> <a class="muted" href="/v1/jobs/${esc(j.id)}/log" target="_blank">log</a>
      ${j.status === 'running' || j.status === 'queued' ? `<div class="muted">${esc(j.progress?.message || '')}</div><div class="bar"><i style="width:${Math.round((j.progress?.fraction || 0) * 100)}%"></i></div>` : ''}
      ${j.error ? `<div class="err">${esc(j.error.detail || j.error.message || j.error.code || '')}</div>` : ''}
      ${(j.result?.warnings || []).map((w) => `<div class="warn">${esc(w)}</div>`).join('')}
      ${(j.outputs || [])
        .slice(0, 40)
        .map((o) => {
          const ref = `job:${j.id}/${o.name}`;
          const k = kindOf(o.name);
          return `<div class="row"><a href="/v1/jobs/${esc(j.id)}/outputs/${enc(o.name)}" target="_blank">${esc(o.name)}</a>${k ? ` <button data-place="${esc(ref)}" data-k="${k}">place at playhead</button><button data-swap="${esc(ref)}" title="replace the selected clip's source, keeping its place and trims">swap into clip</button>` : ''}</div>`;
        })
        .join('')}
      ${j.result ? `<details><summary class="muted">result</summary><pre>${esc(JSON.stringify(j.result, null, 1))}</pre></details>` : ''}</div>`,
    )
    .join('');
  host.onclick = (e) => {
    const p = e.target.dataset.place;
    if (p) placeRef(p, e.target.dataset.k);
    const s = e.target.dataset.swap;
    if (s) {
      const c = S.doc.clips.find((x) => S.sel.has(x.id));
      if (!c) return toast('Select a clip first.');
      send([{ op: 'update_clip', id: c.id, merge: { src: s } }], 'swapped the source');
    }
  };
}

// ---------------------------------------------------------------- placing a source on the timeline
async function mediaDuration(ref, kind) {
  if (kind === 'image') return 3;
  if (kind === 'page') {
    const url = await sourceUrl(ref, 'page');
    return new Promise((resolve) => {
      const f = document.createElement('iframe');
      f.style.cssText = 'position:absolute;left:-9999px;width:320px;height:180px';
      f.src = url;
      let n = 0;
      const tick = () => {
        const d = f.contentWindow?.__motion?.duration;
        if (typeof d === 'number' && d > 0) done(d);
        else if (n++ > 100) done(5);
        else setTimeout(tick, 50);
      };
      const done = (d) => {
        f.remove();
        resolve(d);
      };
      f.onload = tick;
      document.body.append(f);
    });
  }
  const url = await sourceUrl(ref, kind);
  return new Promise((resolve) => {
    const el = document.createElement(kind === 'video' ? 'video' : 'audio');
    el.preload = 'metadata';
    el.onloadedmetadata = () => resolve(Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 5);
    el.onerror = () => resolve(5);
    el.src = url;
  });
}
function freeOn(track, a, b) {
  return !S.doc.clips.some((c) => c.track === track.id && c.start_s < b - 1e-6 && end(c) > a + 1e-6);
}
function newTrackId(kind) {
  const p = kind === 'audio' ? 'a' : 'v';
  let n = 0;
  for (const x of [...S.doc.tracks, ...S.doc.clips, ...S.doc.markers]) {
    const m = new RegExp(`^${p}(\\d+)$`).exec(x.id);
    if (m) n = Math.max(n, Number(m[1]));
  }
  return `${p}${n + 1}`;
}
async function placeRef(ref, kind, o = {}) {
  const tkind = kind === 'audio' ? 'audio' : 'picture';
  const d = o.dur ?? (await mediaDuration(ref, kind));
  const at = r6(o.at ?? S.t);
  const fits = (t) => t && t.kind === tkind && !t.locked && !o.newTrack;
  // the track the human picked takes it even where it overlaps (both play); otherwise the first free one
  const picked = S.doc.tracks.find((t) => t.id === S.selTrack);
  const track = fits(picked) ? picked : S.doc.tracks.filter(fits).find((t) => freeOn(t, at, at + d));
  const ops = [];
  let tid = track?.id;
  if (!tid) {
    tid = newTrackId(tkind);
    ops.push({ op: 'add_track', track: { id: tid, kind: tkind, name: o.name || (tkind === 'audio' ? 'Sound' : 'Picture') }, ...(tkind === 'picture' ? { index: 0 } : {}) });
  }
  const clip = { track: tid, start_s: at, dur_s: r6(d), src: ref };
  if (o.in_s) clip.in_s = o.in_s;
  if (o.name) clip.name = o.name;
  ops.push({ op: 'add_clip', clip });
  send(ops, `placed ${ref}`);
}

// ---------------------------------------------------------------- interaction
function timeAt(clientX) {
  const r = $('#canvas').getBoundingClientRect();
  return Math.max(0, (clientX - r.left) / S.pps);
}
function seek(t) {
  S.t = Math.max(0, t);
  if (S.playing) {
    S.t0 = S.t;
    S.clock0 = performance.now();
  }
}
function snapPoints(skip) {
  const pts = [0, S.t];
  for (const c of S.doc.clips) if (!skip.has(c.id)) pts.push(c.start_s, end(c));
  for (const m of S.doc.markers) pts.push(m.at_s);
  const g = S.doc.grid;
  if (g) {
    const spb = 60 / g.bpm;
    for (let t = g.offset_s || 0; t <= dur() + 30; t += spb) if (t >= 0) pts.push(t);
  }
  return pts;
}
function snap(values, pts, alt) {
  if (alt) return 0;
  let best = 0;
  let bestD = SNAP_PX / S.pps;
  for (const v of values)
    for (const p of pts) {
      const d = Math.abs(p - v);
      if (d < bestD) {
        bestD = d;
        best = p - v;
      }
    }
  return best;
}
function setTab(tab) {
  S.tab = tab;
  for (const b of document.querySelectorAll('#tabs button')) b.classList.toggle('on', b.dataset.tab === tab);
  for (const p of document.querySelectorAll('.pane')) p.classList.toggle('on', p.id === `pane-${tab}`);
  if (tab === 'render') renderRenderPane();
}
function bindUi() {
  $('#play').onclick = togglePlay;
  $('#cut').onclick = cut;
  $('#del').onclick = del;
  $('#mark').onclick = mark;
  $('#undo').onclick = undo;
  $('#zin').onclick = () => zoom(1.5);
  $('#zout').onclick = () => zoom(1 / 1.5);
  $('#zfit').onclick = () => {
    fit();
    render();
  };
  $('#setin').onclick = () => setRange('from');
  $('#setout').onclick = () => setRange('to');
  $('#tabs').onclick = (e) => {
    const b = e.target.closest('button[data-tab]');
    if (b) setTab(b.dataset.tab);
  };
  $('#pane-inspect').addEventListener('focusout', () =>
    setTimeout(() => {
      if (S.inspDirty && !$('#pane-inspect').contains(document.activeElement)) {
        S.inspKey = '';
        inspect();
      }
    }, 0),
  );
  $('#scroll').addEventListener(
    'wheel',
    (e) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        zoom(e.deltaY < 0 ? 1.2 : 1 / 1.2, e.clientX - $('#scroll').getBoundingClientRect().left);
      }
    },
    { passive: false },
  );
  $('#heads').addEventListener('click', (e) => {
    const add = e.target.closest('button[data-add]');
    if (add) {
      const kind = add.dataset.add;
      const id = newTrackId(kind);
      send([{ op: 'add_track', track: { id, kind, name: kind === 'audio' ? 'Sound' : 'Picture' }, ...(kind === 'picture' ? { index: 0 } : {}) }]);
      return;
    }
    const b = e.target.closest('button[data-t]');
    const hd = e.target.closest('.hd');
    if (!hd) return;
    const id = hd.dataset.track;
    if (b) {
      const tr = trackOf(id);
      send([{ op: 'update_track', id, set: { [b.dataset.t]: !tr[b.dataset.t] } }]);
      return;
    }
    S.selTrack = id;
    S.sel.clear();
    setTab('inspect');
    render();
  });
  const ruler = $('#ruler');
  ruler.addEventListener('pointerdown', (e) => {
    ensureAudio();
    ruler.setPointerCapture(e.pointerId);
    seek(timeAt(e.clientX));
    const mv = (ev) => seek(timeAt(ev.clientX));
    ruler.addEventListener('pointermove', mv);
    ruler.addEventListener('pointerup', () => ruler.removeEventListener('pointermove', mv), { once: true });
  });
  $('#lanes').addEventListener('pointerdown', (e) => {
    ensureAudio();
    const el = e.target.closest('.clip');
    if (!el) {
      if (!e.shiftKey) S.sel.clear();
      S.selTrack = null;
      seek(timeAt(e.clientX));
      render();
      return;
    }
    const c = S.doc.clips.find((x) => x.id === el.dataset.id);
    S.selTrack = null;
    if (e.shiftKey) S.sel.has(c.id) ? S.sel.delete(c.id) : S.sel.add(c.id);
    else if (!S.sel.has(c.id)) {
      S.sel.clear();
      S.sel.add(c.id);
    }
    for (const x of document.querySelectorAll('.clip.sel')) x.classList.toggle('sel', S.sel.has(x.dataset.id));
    el.classList.toggle('sel', S.sel.has(c.id));
    if (S.tab !== 'inspect' && S.tab !== 'tools') setTab('inspect');
    inspect();
    if (trackOf(c.track).locked) return;
    const mode = e.target.classList.contains('l') ? 'l' : e.target.classList.contains('r') ? 'r' : 'move';
    S.drag = { el, c, mode, x0: e.clientX, orig: structuredClone(c), pts: snapPoints(new Set([c.id])), moved: false };
    el.setPointerCapture(e.pointerId);
    el.addEventListener('pointermove', dragMove);
    el.addEventListener('pointerup', dragEnd, { once: true });
  });
  addEventListener('keydown', (e) => {
    if (e.target.matches('input,textarea,select')) return;
    if (e.key === ' ') {
      e.preventDefault();
      togglePlay();
    } else if (e.key === 's' || e.key === 'S') cut();
    else if (e.key === 'Delete' || e.key === 'Backspace') del();
    else if (e.key === 'm' || e.key === 'M') mark();
    else if (e.key === 'i' || e.key === 'I') setRange('from');
    else if (e.key === 'o' || e.key === 'O') setRange('to');
    else if (e.key === 'Escape') {
      S.sel.clear();
      S.selTrack = null;
      render();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      undo();
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      seek(S.t + (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 1 : 1 / fps()));
    } else if (e.key === 'Home') seek(0);
    else if (e.key === 'End') seek(dur());
    else if (e.key === '+' || e.key === '=') zoom(1.5);
    else if (e.key === '-') zoom(1 / 1.5);
  });
  addEventListener('resize', layoutStage);
}
function setRange(which) {
  S.range[which] = r6(S.t);
  if (S.range.from !== null && S.range.to !== null && S.range.to <= S.range.from) S.range[which === 'from' ? 'to' : 'from'] = null;
  render();
  if (S.tab === 'render') renderRenderPane();
  toast(`render range ${S.range.from ?? 0} – ${S.range.to ?? 'end'} s (Render tab)`);
}
function dragMove(e) {
  const d = S.drag;
  const o = d.orig;
  const dt = (e.clientX - d.x0) / S.pps;
  if (Math.abs(e.clientX - d.x0) > 2) d.moved = true;
  if (d.mode === 'move') {
    let s = Math.max(0, o.start_s + dt);
    const vals = [s, s + o.dur_s];
    // an audio clip's onset snaps too: it is where the sound is heard
    if (typeof o.mix?.onset_s === 'number') vals.push(s + o.mix.onset_s - (o.in_s || 0));
    s += snap(vals, d.pts, e.altKey);
    d.c.start_s = Math.max(0, s);
    const lane = document.elementsFromPoint(e.clientX, e.clientY).find((x) => x.classList?.contains('lane'));
    const tr = lane && trackOf(lane.dataset.track);
    if (tr && tr.kind === trackOf(o.track).kind && !tr.locked && lane !== d.el.parentElement) {
      lane.append(d.el);
      d.c.track = tr.id;
    }
  } else if (d.mode === 'l') {
    let s = Math.min(end(o) - 1 / fps(), Math.max(0, o.start_s + dt, o.start_s - (o.in_s || 0)));
    s += snap([s], d.pts, e.altKey);
    d.c.start_s = s;
    d.c.dur_s = end(o) - s;
    d.c.in_s = Math.max(0, (o.in_s || 0) + (s - o.start_s));
  } else {
    let e2 = Math.max(o.start_s + 1 / fps(), end(o) + dt);
    e2 += snap([e2], d.pts, e.altKey);
    d.c.dur_s = e2 - o.start_s;
  }
  d.el.style.left = `${d.c.start_s * S.pps}px`;
  d.el.style.width = `${d.c.dur_s * S.pps}px`;
}
function dragEnd() {
  const d = S.drag;
  d.el.removeEventListener('pointermove', dragMove);
  S.drag = null;
  const set = {};
  for (const k of ['start_s', 'dur_s', 'in_s', 'track'])
    if (d.c[k] !== d.orig[k] && !(k === 'in_s' && !d.c[k] && !d.orig[k]))
      set[k] = typeof d.c[k] === 'number' ? r6(d.c[k]) : d.c[k];
  Object.assign(d.c, d.orig); // the server's answer is the truth
  if (S.pending) {
    const p = S.pending;
    S.pending = null;
    setView(p.v, p.change);
    addFeed(p.change, true);
  }
  if (d.moved && Object.keys(set).length) send([{ op: 'update_clip', id: d.c.id, set }]);
  else render();
}
function cut() {
  const t = S.t;
  const under = S.doc.clips.filter((c) => c.start_s < t - 1e-4 && end(c) > t + 1e-4 && !trackOf(c.track).locked);
  const targets = S.sel.size ? under.filter((c) => S.sel.has(c.id)) : under;
  if (!targets.length) return toast('Nothing to cut under the playhead.');
  send(targets.map((c) => ({ op: 'split_clip', id: c.id, at_s: r6(t) })));
}
function del() {
  if (S.sel.size) send([...S.sel].map((id) => ({ op: 'remove_clip', id })));
}
function mark() {
  send([{ op: 'add_marker', marker: { at_s: r6(S.t) } }]);
}
function togglePlay() {
  ensureAudio();
  S.playing = !S.playing;
  $('#play').textContent = S.playing ? '❚❚ Pause' : '▶ Play';
  if (S.playing) {
    if (S.t >= dur()) S.t = 0;
    S.t0 = S.t;
    S.clock0 = performance.now();
  }
}

// ---------------------------------------------------------------- preview: the compositor's look, the mix's gain/pan/fades
async function resolvedPath(ref) {
  if (!/^(job|pin|blob):/.test(ref)) return ref;
  if (S.urls.has(ref)) return S.urls.get(ref);
  const p = api(`/v1/refs/resolve?ref=${encodeURIComponent(ref)}`).then((r) => r.path);
  S.urls.set(ref, p);
  return p;
}
async function pageQuery(page) {
  const q = [];
  const g = [];
  for (const [k, ref] of Object.entries(page?.globals || {})) g.push(`${k}:${await resolvedPath(ref)}`);
  if (g.length) q.push(`mx_globals=${encodeURIComponent(g.join(','))}`);
  const inj = [];
  for (const ref of page?.inject || []) inj.push(await resolvedPath(ref));
  if (inj.length) q.push(`mx_inject=${encodeURIComponent(inj.join('|'))}`);
  if (page?.vars && Object.keys(page.vars).length) {
    const b64 = btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(page.vars))))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    q.push(`mx_vars=${b64}`);
  }
  if (page?.query) q.push(page.query);
  return q;
}
async function sourceUrl(ref, kind, page) {
  const p = await resolvedPath(ref);
  if (kind === 'page') {
    const q = await pageQuery(page);
    return `/w/${enc(p)}?${['preview', ...q].join('&')}`;
  }
  return `/v1/files/${enc(p)}`;
}
function previewUrl(c) {
  if (/^job:(job_[0-9a-f]{32})\/(.+)$/.test(c.src)) {
    const m = /^job:(job_[0-9a-f]{32})\/(.+)$/.exec(c.src);
    return `/v1/jobs/${m[1]}/outputs/${enc(m[2])}`;
  }
  if (c.src.startsWith('pin:')) return `/v1/refs/resolve?ref=${encodeURIComponent(c.src)}`;
  return kindOf(c.src) === 'page' ? `/w/${enc(c.src)}` : `/v1/files/${enc(c.src)}`;
}
function layoutStage() {
  const box = $('#stagebox');
  const st = $('#stage');
  if (!box || !S.doc) return;
  const k = Math.min(box.clientWidth / W(), box.clientHeight / H());
  Object.assign(st.style, {
    width: `${W()}px`,
    height: `${H()}px`,
    transform: `scale(${k})`,
    left: `${(box.clientWidth - W() * k) / 2}px`,
    top: `${(box.clientHeight - H() * k) / 2}px`,
    background: S.doc.background || '#000',
  });
}
function ensureAudio() {
  if (S.audio || !window.AudioContext) return;
  try {
    S.audio = new AudioContext();
    for (const L of S.layers.values()) if (L.kind === 'sound') wire(L);
  } catch {}
}
function wire(L) {
  if (L.graph || !S.audio) return;
  try {
    const src = S.audio.createMediaElementSource(L.el);
    const g = S.audio.createGain();
    const p = S.audio.createStereoPanner();
    src.connect(g).connect(p).connect(S.audio.destination);
    L.graph = { g, p };
  } catch {}
}
/** One layer per track and source: the pieces of a cut clip share one element, as in the render. */
const baseKey = (c) =>
  `${c.track}|${c.src ? `${kindOf(c.src)}|${c.src}|${JSON.stringify(c.page || {})}` : `slate:${c.id}|${c.name || ''}|${c.note || ''}`}`;
// clips of one source share an element while they follow each other; an overlapping one gets its own (as in a render)
const keyOf = (c) => S.keys?.get(c) ?? baseKey(c);
function layer(c) {
  const key = keyOf(c);
  let L = S.layers.get(key);
  if (L) return L;
  const kind = kindOf(c.src);
  const track = trackOf(c.track);
  L = { key, track: c.track, kind, el: null, inner: null, motion: null, last: -1, sw: W(), sh: H() };
  if (track.kind === 'audio' || kind === 'audio') {
    L.el = new Audio();
    L.kind = 'sound';
    L.el.preload = 'auto';
    wire(L);
  } else {
    let inner;
    if (kind === 'video') {
      inner = document.createElement('video');
      inner.playsInline = true;
      inner.muted = true; // the render takes a video's sound only from an audio track
      inner.preload = 'auto';
      inner.addEventListener('loadedmetadata', () => {
        L.sw = inner.videoWidth || W();
        L.sh = inner.videoHeight || H();
      });
    } else if (kind === 'image') {
      inner = document.createElement('img');
      inner.addEventListener('load', () => {
        L.sw = inner.naturalWidth || W();
        L.sh = inner.naturalHeight || H();
      });
    } else if (kind === 'page') {
      inner = document.createElement('iframe');
      inner.style.width = `${W()}px`;
      inner.style.height = `${H()}px`;
      inner.addEventListener('load', async () => {
        const w = inner.contentWindow;
        for (let i = 0; i < 200 && !w.__motion?.ready; i++) await new Promise((r) => setTimeout(r, 50));
        L.motion = w.__motion || null;
        const size = L.motion?.size;
        L.sw = size?.width || W();
        L.sh = size?.height || H();
        L.last = -1;
      });
    } else {
      L.kind = 'slate';
      inner = MXCompositor.slate(c, W(), H());
    }
    const made = MXCompositor.makeLayer(inner, W(), H());
    L.el = made.wrap;
    L.inner = made.inner;
    $('#stage').append(L.el);
  }
  if (c.src && L.kind !== 'slate') {
    const target = L.kind === 'sound' ? L.el : L.inner;
    sourceUrl(c.src, kind, c.page)
      .then((u) => {
        target.src = u;
      })
      .catch(() => toast(`cannot resolve ${c.src}`));
  }
  S.layers.set(key, L);
  return L;
}
function syncStage() {
  if (!S.doc) return;
  layoutStage();
  S.keys = MXCompositor.chains(S.doc.clips, baseKey);
  S.ranks = MXCompositor.ranks(S.doc.clips);
  const live = new Set(S.doc.clips.map(keyOf));
  for (const [key, L] of S.layers)
    if (!live.has(key)) {
      L.el.pause?.();
      L.inner?.pause?.();
      L.el.remove();
      S.layers.delete(key);
    }
  for (const c of S.doc.clips) layer(c);
}
/** The z-index of a picture clip, as a render computes it: its track's level, then its order on the track. */
const zOf = (c) =>
  MXCompositor.zIndex(S.doc.tracks.length - S.doc.tracks.findIndex((t) => t.id === c.track), S.ranks?.get(c) ?? 0);
function syncMedia(el, want, on) {
  if (!on) {
    if (!el.paused) el.pause();
    return;
  }
  if (S.playing) {
    if (el.paused) {
      try {
        el.currentTime = want;
      } catch {}
      el.play().catch(() => {});
    } else if (Math.abs(el.currentTime - want) > 0.2) {
      try {
        el.currentTime = want;
      } catch {}
    }
  } else {
    if (!el.paused) el.pause();
    if (Math.abs(el.currentTime - want) > 0.5 / fps()) {
      try {
        el.currentTime = want;
      } catch {}
    }
  }
}
function soundLevel(c, track, u) {
  if (track.muted) return 0;
  let g = 10 ** (((c.gain_db || 0) + (track.gain_db || 0)) / 20);
  const m = c.mix || {};
  if (m.fade_in_s > 0 && u < m.fade_in_s) g *= Math.max(0, u / m.fade_in_s);
  if (m.fade_out_s > 0 && u > c.dur_s - m.fade_out_s) g *= Math.max(0, (c.dur_s - u) / m.fade_out_s);
  return g;
}
function frame(now) {
  requestAnimationFrame(frame);
  if (!S.doc) return;
  if (S.playing) {
    S.t = S.t0 + (now - S.clock0) / 1000;
    if (S.t >= dur()) {
      S.t = dur();
      togglePlay();
    }
  }
  $('#playhead').style.left = `${S.t * S.pps}px`;
  $('#time').textContent = `${fmt(S.t)} / ${fmt(dur()).split('  ')[0]}`;
  if (S.playing) {
    const sc = $('#scroll');
    const x = S.t * S.pps;
    if (x > sc.scrollLeft + sc.clientWidth - 40) sc.scrollLeft = x - 80;
  }
  const active = new Map();
  for (const c of S.doc.clips) if (S.t >= c.start_s && S.t < end(c)) active.set(keyOf(c), c);
  for (const [key, L] of S.layers) {
    const c = active.get(key);
    const track = trackOf(L.track);
    if (!track) continue;
    const on = !!c && !(track.hidden && L.kind !== 'sound');
    const u = c ? S.t - c.start_s : 0;
    const local = c ? (c.in_s || 0) + u : 0;
    if (L.kind === 'sound') {
      syncMedia(L.el, local, on);
      if (c) {
        const g = soundLevel(c, track, u);
        if (L.graph) {
          L.graph.g.gain.value = g;
          L.graph.p.pan.value = Math.max(-1, Math.min(1, c.mix?.pan ?? 0));
          L.el.volume = 1;
        } else L.el.volume = Math.max(0, Math.min(1, g));
      }
      continue;
    }
    L.el.style.display = on ? 'block' : 'none';
    if (!on) {
      if (L.kind === 'video') syncMedia(L.inner, local, false);
      continue;
    }
    L.el.style.zIndex = zOf(c);
    if (L.kind === 'video') syncMedia(L.inner, local, true);
    else if (L.kind === 'page' && L.motion && Math.abs(local - L.last) > 1e-4) {
      L.last = local;
      try {
        L.motion.seek(local);
      } catch {}
    }
    MXCompositor.apply({ wrap: L.el, inner: L.inner }, c.look, u, c.dur_s, L.sw, L.sh, W(), H());
  }
}
