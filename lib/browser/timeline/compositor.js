// motionex timeline compositor. Classic script: defines window.MXCompositor.
//
// A timeline's picture is drawn with this one file twice: by the editor's preview (/edit), which calls
// MXCompositor.apply on its own layers while the human scrubs and plays, and by a timeline render, whose compositor
// page calls MXCompositor.mount(window.MX_COMPOSITION) and is captured frame by frame by picture.render. The same
// `look` (fit, opacity, blend, position, scale, rotation, fades, CSS filter, crop, background, keyframes) therefore
// gives the same frame in both.
//
// Every layer is a frame-sized wrapper (opacity, blend mode, background, z order) holding the source element at its
// own size, placed by one transform: fitted into the frame, then moved, scaled and rotated around the frame's centre.
// Clips on one track may overlap: the first picture track in the list is on top, and on one track a clip that starts
// later is drawn over one that started earlier (`zIndex`). Clips that share a source share an element while they
// follow each other; one that overlaps another gets an element of its own (`chains`), so both are seen or heard.
(() => {
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const EASE = {
    linear: (u) => u,
    in: (u) => u * u * u,
    out: (u) => 1 - (1 - u) ** 3,
    'in-out': (u) => (u < 0.5 ? 4 * u * u * u : 1 - (-2 * u + 2) ** 3 / 2),
  };

  /**
   * The element key of each clip: `keyOf(clip)` while it follows the clips before it with that key, then `#1`, `#2`,
   * ... for a clip that overlaps them. Clips are taken by start time, then by their order in the list.
   * @template C
   * @param {C[]} clips
   * @param {(c: C) => string} keyOf
   * @returns {Map<C, string>}
   */
  function chains(clips, keyOf) {
    const out = new Map();
    const ends = new Map();
    const order = clips.map((c, i) => [c, i]).sort((a, b) => a[0].start_s - b[0].start_s || a[1] - b[1]);
    for (const [c] of order) {
      const base = keyOf(c);
      const free = ends.get(base) ?? [];
      ends.set(base, free);
      let k = free.findIndex((e) => e <= c.start_s + 1e-6);
      if (k < 0) k = free.push(0) - 1;
      free[k] = c.start_s + c.dur_s;
      out.set(c, k ? `${base}#${k}` : base);
    }
    return out;
  }

  /** The order of each clip on its track: 0 for the earliest start (ties: the list order). */
  function ranks(clips) {
    const out = new Map();
    const next = new Map();
    const order = clips.map((c, i) => [c, i]).sort((a, b) => a[0].start_s - b[0].start_s || a[1] - b[1]);
    for (const [c] of order) {
      const k = next.get(c.track) ?? 0;
      next.set(c.track, k + 1);
      out.set(c, k);
    }
    return out;
  }

  /** The CSS z-index of a clip: its track level (higher is on top), then its order on the track. */
  const zIndex = (level, order) => String(level * 100000 + Math.min(order, 99999));

  /** A keyframed field at u seconds from the clip's start; `base` when no key gives it. */
  function keyed(look, field, u, base) {
    const keys = (look && Array.isArray(look.keys) ? look.keys : [])
      .filter((k) => typeof k[field] === 'number' && typeof k.at_s === 'number')
      .sort((a, b) => a.at_s - b.at_s);
    if (!keys.length) return base;
    if (u <= keys[0].at_s) return keys[0][field];
    for (let i = 1; i < keys.length; i++) {
      if (u <= keys[i].at_s) {
        const a = keys[i - 1];
        const b = keys[i];
        const span = b.at_s - a.at_s;
        if (span <= 0) return b[field];
        const ease = EASE[a.ease] || EASE.linear;
        return a[field] + (b[field] - a[field]) * ease((u - a.at_s) / span);
      }
    }
    return keys[keys.length - 1][field];
  }

  /** Where a source of size sw x sh sits in a W x H frame: its offset and scale. */
  function fitBox(fit, sw, sh, W, H) {
    if (!(sw > 0 && sh > 0)) return { left: 0, top: 0, sx: 1, sy: 1 };
    if (fit === 'fill') return { left: 0, top: 0, sx: W / sw, sy: H / sh };
    const k = fit === 'cover' ? Math.max(W / sw, H / sh) : fit === 'none' ? 1 : Math.min(W / sw, H / sh);
    return { left: (W - sw * k) / 2, top: (H - sh * k) / 2, sx: k, sy: k };
  }

  /**
   * The state of a layer at u seconds into a clip of length dur: opacity (with fades and keyed opacity), position,
   * scale and rotation (keyed), filter, blend mode, background and crop.
   */
  function state(look, u, dur) {
    const L = look || {};
    let opacity = (L.opacity ?? 1) * keyed(L, 'opacity', u, 1);
    if (L.fade_in_s > 0 && u < L.fade_in_s) opacity *= clamp(u / L.fade_in_s, 0, 1);
    if (L.fade_out_s > 0 && u > dur - L.fade_out_s) opacity *= clamp((dur - u) / L.fade_out_s, 0, 1);
    return {
      opacity: clamp(opacity, 0, 1),
      x: keyed(L, 'x', u, L.x ?? 0),
      y: keyed(L, 'y', u, L.y ?? 0),
      scale: keyed(L, 'scale', u, L.scale ?? 1),
      rotate: keyed(L, 'rotate', u, L.rotate ?? 0),
      fit: L.fit || 'contain',
      filter: L.filter || '',
      blend: L.blend && L.blend !== 'normal' ? L.blend : '',
      background: L.background || '',
      crop: L.crop || null,
    };
  }

  /**
   * Style one layer: `wrap` is frame-sized, `inner` is the source element at its own size sw x sh.
   * @param {{wrap: HTMLElement, inner: HTMLElement}} layer
   * @param {object} look the clip's look
   * @param {number} u seconds from the clip's start
   * @param {number} dur the clip's length
   * @param {number} sw source width (pixels)
   * @param {number} sh source height
   * @param {number} W frame width
   * @param {number} H frame height
   */
  function apply(layer, look, u, dur, sw, sh, W, H) {
    const s = state(look, u, dur);
    const b = fitBox(s.fit, sw, sh, W, H);
    const w = layer.wrap.style;
    w.opacity = String(s.opacity);
    w.mixBlendMode = s.blend;
    w.background = s.background;
    const i = layer.inner.style;
    i.width = `${sw}px`;
    i.height = `${sh}px`;
    i.transform =
      `translate(${W / 2 + s.x}px, ${H / 2 + s.y}px) rotate(${s.rotate}deg) scale(${s.scale}) ` +
      `translate(${-W / 2 + b.left}px, ${-H / 2 + b.top}px) scale(${b.sx}, ${b.sy})`;
    i.filter = s.filter;
    const c = s.crop;
    i.clipPath = c
      ? `inset(${(c.top || 0) / b.sy}px ${(c.right || 0) / b.sx}px ${(c.bottom || 0) / b.sy}px ${(c.left || 0) / b.sx}px)`
      : '';
    return s;
  }

  /** A frame-sized wrapper and the source element inside it. */
  function makeLayer(inner, W, H) {
    const wrap = document.createElement('div');
    Object.assign(wrap.style, {
      position: 'absolute',
      left: '0',
      top: '0',
      width: `${W}px`,
      height: `${H}px`,
      overflow: 'hidden',
      display: 'none',
    });
    Object.assign(inner.style, {
      position: 'absolute',
      left: '0',
      top: '0',
      border: '0',
      margin: '0',
      transformOrigin: '0 0',
      maxWidth: 'none',
    });
    wrap.append(inner);
    return { wrap, inner };
  }

  /** A slate for a clip with no source: its name and note on stripes. */
  function slate(L, W, H) {
    const el = document.createElement('div');
    Object.assign(el.style, {
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      textAlign: 'center',
      boxSizing: 'border-box',
      padding: '8%',
      color: '#ddd',
      font: `${Math.round(Math.min(W, H) / 14)}px system-ui, sans-serif`,
      background: 'repeating-linear-gradient(45deg, #222 0 20px, #262626 20px 40px)',
    });
    const title = document.createElement('div');
    title.textContent = L.name || L.id;
    el.append(title);
    if (L.note) {
      const note = document.createElement('div');
      note.textContent = L.note;
      note.style.fontSize = '50%';
      note.style.opacity = '0.8';
      note.style.marginTop = '0.6em';
      title.append(note);
    }
    return el;
  }

  /** The URL of frame `index` (1-based) of a frames layer. */
  function frameUrl(f, index) {
    return f.base + f.pattern.replace(/%0?(\d*)d/, (_, n) => String(index).padStart(Number(n) || 0, '0'));
  }

  async function loadImage(img, src) {
    const prev = img.getAttribute('src');
    img.setAttribute('src', src);
    try {
      await img.decode();
    } catch {
      // a frame past the end of a short source: keep showing the last good one
      if (prev && prev !== src) {
        img.setAttribute('src', prev);
        await img.decode().catch(() => {});
      }
    }
  }

  async function untilReady(frame, timeoutMs) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeoutMs) {
      const w = frame.contentWindow;
      if (w?.__motion?.ready) {
        await w.document.fonts?.ready;
        return w.__motion;
      }
      await new Promise((r) => setTimeout(r, 50));
    }
    console.error(`timeline compositor: ${frame.getAttribute('src')} never set window.__motion.ready`);
    return null;
  }

  /**
   * Mount a composition on this page and expose the capture contract (window.__motion).
   * @param {{width: number, height: number, fps: number, duration_s: number, background?: string,
   *   layers: {id: string, track: string, z: number, order?: number, start_s: number, dur_s: number, in_s: number,
   *   kind: 'page'|'image'|'frames'|'slate', url?: string, frames?: object, look?: object, name?: string,
   *   note?: string}[]}} comp
   */
  function mount(comp) {
    const W = comp.width;
    const H = comp.height;
    Object.assign(document.documentElement.style, { margin: '0', background: comp.background || '#000' });
    Object.assign(document.body.style, { margin: '0', width: `${W}px`, height: `${H}px`, overflow: 'hidden' });
    const root = document.createElement('div');
    Object.assign(root.style, {
      position: 'relative',
      width: `${W}px`,
      height: `${H}px`,
      overflow: 'hidden',
      background: comp.background || '#000',
    });
    document.body.append(root);

    // One element per track and source: the pieces of a cut clip share it, as in the editor; an overlapping clip
    // of the same source gets its own.
    const entries = new Map();
    const keys = chains(comp.layers, (L) =>
      L.kind === 'page' || L.kind === 'image' ? `${L.track}|${L.url}` : `${L.track}|${L.kind}|${L.id}`,
    );
    for (const L of comp.layers) {
      const key = keys.get(L);
      let e = entries.get(key);
      if (!e) {
        let inner;
        if (L.kind === 'page') {
          inner = document.createElement('iframe');
          inner.setAttribute('scrolling', 'no');
          inner.style.width = `${W}px`;
          inner.style.height = `${H}px`;
          inner.setAttribute('src', L.url);
        } else if (L.kind === 'image' || L.kind === 'frames') {
          inner = document.createElement('img');
          inner.decoding = 'sync';
          if (L.kind === 'image') inner.setAttribute('src', L.url);
        } else inner = slate(L, W, H);
        e = { kind: L.kind, clips: [], motion: null, sw: W, sh: H, ...makeLayer(inner, W, H) };
        e.wrap.style.zIndex = zIndex(L.z, L.order ?? 0);
        root.append(e.wrap);
        entries.set(key, e);
      }
      e.clips.push(L);
    }
    const list = [...entries.values()];

    const motion = {
      ready: false,
      duration: comp.duration_s,
      size: { width: W, height: H },
      async seek(t) {
        const waits = [];
        for (const e of list) {
          const L = e.clips.find((c) => t >= c.start_s - 1e-9 && t < c.start_s + c.dur_s - 1e-9);
          if (!L) {
            e.wrap.style.display = 'none';
            continue;
          }
          e.wrap.style.display = 'block';
          e.wrap.style.zIndex = zIndex(L.z, L.order ?? 0);
          const u = t - L.start_s;
          const local = (L.in_s || 0) + u;
          if (e.kind === 'page' && e.motion) waits.push(Promise.resolve(e.motion.seek(local)).catch(() => {}));
          else if (e.kind === 'frames') {
            const f = L.frames;
            const index = clamp(Math.floor((local - f.t0) * f.fps + 1e-6) + 1, 1, f.count);
            const src = frameUrl(f, index);
            if (e.inner.getAttribute('src') !== src) waits.push(loadImage(e.inner, src));
          }
          e.pending = { L, u };
        }
        await Promise.all(waits);
        for (const e of list) {
          if (!e.pending) continue;
          const { L, u } = e.pending;
          e.pending = null;
          if (e.kind === 'image' || e.kind === 'frames') {
            e.sw = e.inner.naturalWidth || W;
            e.sh = e.inner.naturalHeight || H;
          }
          apply(e, L.look, u, L.dur_s, e.sw, e.sh, W, H);
        }
      },
    };
    window.__motion = motion;

    (async () => {
      const waits = [document.fonts?.ready];
      for (const e of list) {
        if (e.kind === 'page')
          waits.push(
            (async () => {
              await new Promise((r) => {
                if (e.inner.contentDocument?.readyState === 'complete' && e.inner.contentWindow?.__motion) r();
                else e.inner.addEventListener('load', r, { once: true });
              });
              e.motion = await untilReady(e.inner, 60000);
              const size = e.motion?.size;
              if (size?.width && size?.height) {
                e.sw = size.width;
                e.sh = size.height;
              }
              e.inner.style.width = `${e.sw}px`;
              e.inner.style.height = `${e.sh}px`;
            })(),
          );
        else if (e.kind === 'image') waits.push(e.inner.decode().catch(() => {}));
      }
      await Promise.all(waits);
      motion.ready = true;
    })();
    return motion;
  }

  window.MXCompositor = { apply, state, fitBox, keyed, makeLayer, slate, mount, frameUrl, chains, ranks, zIndex };
})();
