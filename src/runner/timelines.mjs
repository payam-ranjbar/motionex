// Timelines: the editable cut of each project, shared by the human (the editor page) and agents (the API). Each
// timeline is a folder under <stateDir>/timelines/<name>/ holding an append-only log of the batches applied to it
// (log.jsonl, the source of truth) and the current state (timeline.json, a snapshot rebuilt from the log when they
// disagree). Every batch raises the revision by one and records who made it, so the history shows who changed what,
// any earlier revision can be restored, and a writer that read an older revision can be refused instead of
// overwriting a change it has not seen. Subscribers hear about every batch (the editor page streams them).
//
// Projects: when the workspace has a projects folder (MX_PROJECTS_DIR, default "projects"), every folder in it is a
// project, and the timeline named like the folder is that project's timeline. It is also kept as a file in the
// project, <projects>/<id>/timeline.json, written after every change, so the cut travels with the project (in its
// git history) and can be read without the API. The file can be edited too: a file that changed outside the engine
// (or a project that has the file and no timeline yet, as after a fresh clone) is taken in as a change by "file",
// when it is a valid document; an invalid one is left alone and its errors are reported (`file_errors`).
import { appendFile, copyFile, mkdir, readdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { problem } from '../lib/problem.mjs';
import {
  applyOps,
  checkDoc,
  docDuration,
  emptyDoc,
  formatDoc,
  TIMELINE_NAME,
  TimelineError,
} from '../lib/timeline-doc.mjs';

/** The file a project's timeline is kept in, inside the project folder. */
export const PROJECT_FILE = 'timeline.json';
/** How often a timeline that someone is watching looks at its project file, in ms. */
const FILE_POLL_MS = 2000;

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Write a temp file then rename it over the destination, retrying on Windows sharing violations. */
async function atomicWrite(file, text) {
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  await writeFile(tmp, text, 'utf8');
  for (let attempt = 0; ; attempt += 1) {
    try {
      await rename(tmp, file);
      return;
    } catch (e) {
      if ((e?.code === 'EPERM' || e?.code === 'EBUSY') && attempt < 9) {
        await delay(20);
        continue;
      }
      throw e;
    }
  }
}

/** A TimelineError as a 422 problem naming the bad fields. */
function invalid(err) {
  if (err instanceof TimelineError) return problem('invalid-request', err.message, { errors: err.errors });
  return err;
}

/** The author of a batch: a short label ("human", "agent:editor"); never required. */
function authorOf(author) {
  if (author === undefined || author === null || author === '') return 'api';
  if (typeof author !== 'string' || author.length > 100 || /[\r\n]/.test(author)) {
    throw problem('invalid-request', 'author must be a one-line string of at most 100 characters');
  }
  return author;
}

function noteOf(note) {
  if (note === undefined || note === null) return undefined;
  if (typeof note !== 'string' || note.length > 2000)
    throw problem('invalid-request', 'note must be a string of at most 2000 characters');
  return note;
}

/**
 * @typedef {{rev: number, at: string, author: string, note?: string, ops: object[], undo_of?: number, to_rev?: number}} Batch
 * @typedef {{rev: number, doc: object, updated_at: string, updated_by: string}} State
 */

/**
 * Create the timeline store.
 * @param {{stateDir: string, now?: () => Date, engine?: (doc: object, at?: string) => {field: string, message: string}[],
 *   projectsDir?: string|null, workspace?: string|null}} opts
 *   `engine` checks the engine settings of every new state (not of replayed history); `projectsDir` is the folder
 *   whose sub-folders are projects (null: no projects); `workspace` is what paths in messages are relative to
 */
export function createTimelines({ stateDir, now = () => new Date(), engine, projectsDir = null, workspace = null }) {
  const root = path.join(stateDir, 'timelines');
  /** @type {Map<string, State>} */
  const cache = new Map();
  /** @type {Map<string, Set<(event: object) => void>>} */
  const listeners = new Map();
  /** @type {Map<string, Promise<unknown>>} writes to one timeline run one at a time */
  const queues = new Map();

  const dirOf = (name) => {
    if (typeof name !== 'string' || !TIMELINE_NAME.test(name)) {
      throw problem(
        'invalid-request',
        'a timeline name is 1-64 characters: lowercase letters, digits, ".", "_" and "-"',
      );
    }
    return path.join(root, name);
  };

  // ---- project files
  /** @type {Map<string, {mtimeMs: number, size: number}>} the project file as last written or read */
  const fileSeen = new Map();
  /** @type {Map<string, {field: string, message: string}[]>} why a project file was not taken in */
  const fileErrors = new Map();
  /** @type {Map<string, string|null>} the project file of a timeline, relative to the workspace (null: none) */
  const fileRel = new Map();
  /** @type {Map<string, NodeJS.Timeout>} */
  const pollers = new Map();
  const relOf = (p) =>
    path
      .relative(workspace ?? path.dirname(projectsDir ?? '.'), p)
      .split(path.sep)
      .join('/');

  /** The project file of a timeline, when a project folder of that name exists. */
  async function fileOf(name) {
    if (!projectsDir || !TIMELINE_NAME.test(name)) return null;
    const dir = path.join(projectsDir, name);
    let isDir = false;
    try {
      isDir = (await stat(dir)).isDirectory();
    } catch {
      // no such project
    }
    const file = isDir ? path.join(dir, PROJECT_FILE) : null;
    fileRel.set(name, file && relOf(file));
    return file;
  }

  /** A project file that was not taken in: keep its errors and tell whoever watches (once per new problem). */
  function rejectFile(name, file, errors) {
    const before = fileErrors.get(name);
    fileErrors.set(name, errors);
    if (isDeepStrictEqual(before, errors)) return;
    for (const fn of listeners.get(name) ?? []) {
      try {
        fn({ name, file_problem: { file: relOf(file), errors } });
      } catch {
        // a broken subscriber must not break the reader
      }
    }
  }

  /** Keep the project file in step with the store (the store is the truth; a failed write is reported). */
  async function writeFileOf(name, doc) {
    const file = await fileOf(name);
    if (!file) return;
    try {
      await atomicWrite(file, formatDoc(doc));
      const st = await stat(file);
      fileSeen.set(name, { mtimeMs: st.mtimeMs, size: st.size });
      fileErrors.delete(name);
    } catch (e) {
      fileErrors.set(name, [{ field: '/', message: `could not write ${relOf(file)}: ${e?.message ?? e}` }]);
    }
  }

  /**
   * Take in the project file when it changed outside the engine, or when it is all there is of the timeline. Called
   * before every read and write of a timeline (never inside `serial`: it may write itself).
   */
  async function syncFile(name) {
    const file = await fileOf(name);
    if (!file) return;
    let st;
    try {
      st = await stat(file);
    } catch {
      return; // no file yet: the next change writes it
    }
    const seen = fileSeen.get(name);
    if (seen && seen.mtimeMs === st.mtimeMs && seen.size === st.size) return;
    let text;
    try {
      text = await readFile(file, 'utf8');
    } catch {
      return;
    }
    fileSeen.set(name, { mtimeMs: st.mtimeMs, size: st.size });
    const state = await load(name);
    if (state && text === formatDoc(state.doc)) {
      fileErrors.delete(name);
      return;
    }
    let doc;
    try {
      doc = JSON.parse(text);
    } catch (e) {
      rejectFile(name, file, [{ field: '/', message: `${relOf(file)} is not JSON: ${e.message}` }]);
      return;
    }
    const errors = checkDoc(doc, '', { engine });
    if (errors.length) {
      rejectFile(name, file, errors);
      return;
    }
    fileErrors.delete(name);
    if (state && isDeepStrictEqual(doc, state.doc)) return;
    await serial(name, async () => {
      const prev = await load(name);
      const applied = applyOrThrow(prev?.doc ?? emptyDoc(), [{ op: 'replace', timeline: doc }]);
      await commit(name, prev, applied, {
        author: 'file',
        note: `${prev ? 'edited as' : 'read from'} ${relOf(file)}`,
      });
    });
  }

  /** @returns {Promise<Batch[]>} */
  async function readLog(name) {
    let text;
    try {
      text = await readFile(path.join(dirOf(name), 'log.jsonl'), 'utf8');
    } catch (e) {
      if (e?.code === 'ENOENT') return [];
      throw e;
    }
    const batches = [];
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      try {
        batches.push(JSON.parse(line));
      } catch {
        // a torn last line from a crash mid-write: that batch never happened
      }
    }
    return batches;
  }

  /** The state after every batch up to and including `toRev`. */
  function replay(log, toRev = Number.POSITIVE_INFINITY) {
    let doc = emptyDoc();
    let last = null;
    for (const b of log) {
      if (b.rev > toRev) break;
      doc = applyOps(doc, b.ops).doc;
      last = b;
    }
    return last ? { rev: last.rev, doc, updated_at: last.at, updated_by: last.author } : null;
  }

  /** @returns {Promise<State|null>} */
  async function load(name) {
    const hit = cache.get(name);
    if (hit) return hit;
    const dir = dirOf(name);
    let state = null;
    try {
      state = JSON.parse(await readFile(path.join(dir, 'timeline.json'), 'utf8'));
    } catch (e) {
      if (e?.code !== 'ENOENT' && !(e instanceof SyntaxError)) throw e;
    }
    const log = await readLog(name);
    const lastRev = log.length ? log[log.length - 1].rev : 0;
    if (!state || state.rev !== lastRev) {
      state = replay(log);
      if (state) await atomicWrite(path.join(dir, 'timeline.json'), JSON.stringify(state));
    }
    if (state) cache.set(name, state);
    return state;
  }

  async function mustLoad(name) {
    const state = await load(name);
    if (!state) throw problem('not-found', `no timeline "${name}"`);
    return state;
  }

  /** Run writes to one timeline one after another. */
  function serial(name, fn) {
    const prev = queues.get(name) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    queues.set(
      name,
      next.catch(() => {}),
    );
    return next;
  }

  function checkBase(state, baseRev) {
    if (baseRev === undefined || baseRev === null) return;
    if (!Number.isInteger(baseRev)) throw problem('invalid-request', 'base_rev must be a whole number');
    if (baseRev !== state.rev) {
      throw problem(
        'rev-conflict',
        `the timeline is at revision ${state.rev}, not ${baseRev}; read it again and redo the change`,
        {
          rev: state.rev,
        },
      );
    }
  }

  /** The public view of a timeline. */
  function view(name, state) {
    return {
      name,
      rev: state.rev,
      updated_at: state.updated_at,
      updated_by: state.updated_by,
      duration_s: docDuration(state.doc),
      ...(fileRel.get(name) ? { file: fileRel.get(name) } : {}),
      ...(fileErrors.has(name) ? { file_errors: fileErrors.get(name) } : {}),
      timeline: state.doc,
    };
  }

  /** One line of a list of timelines. */
  function summary(name, s) {
    return {
      name,
      rev: s.rev,
      title: s.doc.title ?? null,
      project: s.doc.project ?? null,
      updated_at: s.updated_at,
      updated_by: s.updated_by,
      duration_s: docDuration(s.doc),
      tracks: s.doc.tracks.length,
      clips: s.doc.clips.length,
      ...(fileRel.get(name) ? { file: fileRel.get(name) } : {}),
    };
  }

  /** The project folders, in natural order (ep2 before ep10). */
  async function projectIds() {
    if (!projectsDir) return [];
    let entries = [];
    try {
      entries = await readdir(projectsDir, { withFileTypes: true });
    } catch (e) {
      if (e?.code !== 'ENOENT') throw e;
    }
    return entries
      .filter((e) => e.isDirectory() && !/^[._]/.test(e.name))
      .map((e) => e.name)
      .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  }

  /** A project's title: the first "# " heading of its README.md, BRIEF.md or notes.md. */
  async function titleOf(dir) {
    for (const f of ['README.md', 'BRIEF.md', 'notes.md']) {
      let text;
      try {
        text = (await readFile(path.join(dir, f), 'utf8')).slice(0, 4096);
      } catch {
        continue;
      }
      const m = /^#\s+(.+)$/m.exec(text);
      if (m) return m[1].trim().slice(0, 200);
    }
    return null;
  }

  /** Append a batch, write the snapshot, tell the subscribers. */
  async function commit(name, prev, applied, { author, note, extra = {} }) {
    const rev = (prev?.rev ?? 0) + 1;
    const at = now().toISOString();
    /** @type {Batch} */
    const batch = { rev, at, author, ...(note ? { note } : {}), ...extra, ops: applied.ops };
    const dir = dirOf(name);
    await mkdir(dir, { recursive: true });
    await appendFile(path.join(dir, 'log.jsonl'), `${JSON.stringify(batch)}\n`, 'utf8');
    const state = { rev, doc: applied.doc, updated_at: at, updated_by: author };
    await atomicWrite(path.join(dir, 'timeline.json'), JSON.stringify(state));
    cache.set(name, state);
    await writeFileOf(name, applied.doc);
    const change = {
      rev,
      at,
      author,
      ...(note ? { note } : {}),
      ...extra,
      changed: applied.changed,
      created: applied.created,
      removed: applied.removed,
      ops: applied.ops,
    };
    const out = { ...view(name, state), change };
    for (const fn of listeners.get(name) ?? []) {
      try {
        fn(out);
      } catch {
        // a broken subscriber must not break the write
      }
    }
    return out;
  }

  function applyOrThrow(doc, ops) {
    try {
      return applyOps(doc, ops, { engine });
    } catch (e) {
      throw invalid(e);
    }
  }

  return {
    async open() {
      await mkdir(root, { recursive: true });
    },

    /** Every timeline, newest change first (a project's timeline that exists only as its file is read first). */
    async list() {
      for (const id of await projectIds()) if (TIMELINE_NAME.test(id)) await syncFile(id).catch(() => {});
      let names = [];
      try {
        names = (await readdir(root, { withFileTypes: true }))
          .filter((e) => e.isDirectory() && TIMELINE_NAME.test(e.name))
          .map((e) => e.name);
      } catch (e) {
        if (e?.code !== 'ENOENT') throw e;
      }
      const out = [];
      for (const name of names) {
        const s = await load(name).catch(() => null);
        if (!s) continue;
        out.push(summary(name, s));
      }
      return out.sort((a, b) => (a.updated_at < b.updated_at ? 1 : -1));
    },

    /**
     * The workspace's projects (the folders of the projects folder, not starting with "." or "_"), each with its
     * timeline when it has one. The editor's first page lists them, so every project has an editor without setup.
     */
    async projects() {
      if (!projectsDir) return { dir: null, projects: [] };
      const out = [];
      for (const id of await projectIds()) {
        const dir = path.join(projectsDir, id);
        const named = TIMELINE_NAME.test(id);
        if (named) await syncFile(id).catch(() => {});
        const s = named ? await load(id).catch(() => null) : null;
        out.push({
          id,
          path: relOf(dir),
          title: s?.doc.title ?? (await titleOf(dir)),
          timeline: s ? summary(id, s) : null,
          file: named ? relOf(path.join(dir, PROJECT_FILE)) : null,
          ...(fileErrors.has(id) ? { file_errors: fileErrors.get(id) } : {}),
          ...(named ? {} : { note: 'this folder name cannot name a timeline (1-64 of a-z 0-9 . _ -)' }),
        });
      }
      return { dir: relOf(projectsDir), projects: out };
    },

    async get(name) {
      dirOf(name);
      await syncFile(name);
      return view(name, await mustLoad(name));
    },

    /** Create a timeline, or replace a whole one (then base_rev must be its current revision). */
    async put(name, doc, { base_rev, author, note } = {}) {
      dirOf(name);
      const who = authorOf(author);
      const why = noteOf(note);
      await syncFile(name);
      return serial(name, async () => {
        const prev = await load(name);
        if (prev && (base_rev === undefined || base_rev === null)) {
          throw problem(
            'rev-conflict',
            `timeline "${name}" exists (revision ${prev.rev}); send base_rev to replace it`,
            {
              rev: prev.rev,
            },
          );
        }
        if (prev) checkBase(prev, base_rev);
        const errors = checkDoc(doc, '', { engine });
        if (errors.length) throw problem('invalid-request', 'the timeline is not valid', { errors });
        const applied = applyOrThrow(prev?.doc ?? emptyDoc(), [{ op: 'replace', timeline: doc }]);
        return { created: !prev, ...(await commit(name, prev, applied, { author: who, note: why })) };
      });
    },

    /** Apply a batch of operations (all or nothing). */
    async apply(name, { ops, base_rev, author, note } = {}) {
      dirOf(name);
      const who = authorOf(author);
      const why = noteOf(note);
      await syncFile(name);
      return serial(name, async () => {
        const prev = await mustLoad(name);
        checkBase(prev, base_rev);
        return commit(name, prev, applyOrThrow(prev.doc, ops), { author: who, note: why });
      });
    },

    /** The batches after revision `since` (at most `limit`, the newest ones). */
    async history(name, { since = 0, limit = 200 } = {}) {
      dirOf(name);
      await syncFile(name);
      const state = await mustLoad(name);
      const log = await readLog(name);
      const after = log.filter((b) => b.rev > since);
      return { name, rev: state.rev, batches: after.slice(Math.max(0, after.length - limit)) };
    },

    /** Restore the timeline as it was at revision `to_rev`, as a new batch (nothing is lost). */
    async revert(name, { to_rev, base_rev, author, note } = {}) {
      dirOf(name);
      const who = authorOf(author);
      const why = noteOf(note);
      await syncFile(name);
      return serial(name, async () => {
        const prev = await mustLoad(name);
        checkBase(prev, base_rev);
        if (!Number.isInteger(to_rev) || to_rev < 1 || to_rev > prev.rev) {
          throw problem('invalid-request', `to_rev must be a revision from 1 to ${prev.rev}`);
        }
        const then = replay(await readLog(name), to_rev);
        const applied = applyOrThrow(prev.doc, [{ op: 'replace', timeline: then.doc }]);
        return commit(name, prev, applied, { author: who, note: why, extra: { to_rev } });
      });
    },

    /**
     * Undo the latest batch that is still in effect (earlier undos are skipped, so undo can be repeated).
     * The undo is itself a batch, so `revert` can bring the change back.
     */
    async undo(name, { base_rev, author, note } = {}) {
      dirOf(name);
      const who = authorOf(author);
      const why = noteOf(note);
      await syncFile(name);
      return serial(name, async () => {
        const prev = await mustLoad(name);
        checkBase(prev, base_rev);
        const log = await readLog(name);
        const byRev = new Map(log.map((b) => [b.rev, b]));
        let rev = prev.rev;
        while (rev > 0 && byRev.get(rev)?.undo_of) rev = byRev.get(rev).undo_of - 1;
        if (rev <= 1) throw problem('invalid-request', 'nothing to undo: the timeline is as it was created');
        const then = replay(log, rev - 1);
        const applied = applyOrThrow(prev.doc, [{ op: 'replace', timeline: then.doc }]);
        return commit(name, prev, applied, { author: who, note: why, extra: { undo_of: rev } });
      });
    },

    /**
     * Move a timeline aside (to timelines/.removed/), so nothing a person made is ever destroyed by one call. A
     * project's file goes with it (beside the folder), or the next read would take it in again.
     */
    async remove(name) {
      const dir = dirOf(name);
      await syncFile(name);
      return serial(name, async () => {
        await mustLoad(name);
        const trash = path.join(root, '.removed');
        await mkdir(trash, { recursive: true });
        const stamp = now().toISOString().replace(/[:.]/g, '-');
        await rename(dir, path.join(trash, `${name}-${stamp}`));
        const file = await fileOf(name);
        if (file) {
          const aside = path.join(trash, `${name}-${stamp}.${PROJECT_FILE}`);
          try {
            await rename(file, aside);
          } catch (e) {
            if (e?.code === 'EXDEV') {
              await copyFile(file, aside);
              await unlink(file);
            } else if (e?.code !== 'ENOENT') throw e;
          }
          fileSeen.delete(name);
        }
        cache.delete(name);
        for (const fn of listeners.get(name) ?? []) {
          try {
            fn({ name, removed: true });
          } catch {
            // ignore
          }
        }
        return { name, removed: true };
      });
    },

    /** Tell a timeline's subscribers something that is not a change of the document (a render's progress). */
    publish(name, event) {
      for (const fn of listeners.get(name) ?? []) {
        try {
          fn({ name, ...event });
        } catch {
          // a broken subscriber must not break the publisher
        }
      }
    },

    /** Hear every change to one timeline. Returns the function that stops it. */
    subscribe(name, fn) {
      dirOf(name);
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name).add(fn);
      if (projectsDir && !pollers.has(name)) {
        const timer = setInterval(() => syncFile(name).catch(() => {}), FILE_POLL_MS);
        timer.unref?.();
        pollers.set(name, timer);
      }
      return () => {
        listeners.get(name)?.delete(fn);
        if (listeners.get(name)?.size === 0) {
          listeners.delete(name);
          clearInterval(pollers.get(name));
          pollers.delete(name);
        }
      };
    },

    /** Stop every file watch (for a clean shutdown). */
    close() {
      for (const t of pollers.values()) clearInterval(t);
      pollers.clear();
    },

    /** Wait until the timeline is past revision `since`, or `ms` pass. Resolves to the current view. */
    async waitPast(name, since, ms, signal) {
      dirOf(name);
      await syncFile(name);
      const state = await mustLoad(name);
      if (state.rev > since || ms <= 0) return view(name, state);
      await new Promise((resolve) => {
        const done = () => {
          clearTimeout(timer);
          stop();
          signal?.removeEventListener?.('abort', done);
          resolve();
        };
        const stop = this.subscribe(name, (e) => {
          if (e.removed || e.rev > since) done();
        });
        const timer = setTimeout(done, ms);
        signal?.addEventListener?.('abort', done, { once: true });
      });
      return view(name, await mustLoad(name));
    },
  };
}
