# The shared timeline: one cut the human and you edit together

A timeline is a project's cut: tracks of clips on one time axis. It lives in the service, so the human and any
number of agents can change it at the same time without overwriting each other; a project's timeline is also kept
as a file in the project (see "A project's timeline" below). The human
works on it in the browser at `$MX/edit?t=<name>`: they scrub, play, cut, trim, move and delete, lock tracks and
undo. Every change you make appears there at once, flashing, with your name and note in the change list. Every
change they make is a revision you can wait for and read.

A timeline also carries the engine's settings: how each clip looks (the compositor), how a page is loaded, how each
sound sits in the mix (`audio.mix`), and how the film is rendered (`picture.render`, `audio.mix`, `media.mux`,
`media.encode`). The settings are the tools' own fields, checked against the tools' own schemas, and
`POST …/render` turns the timeline into those jobs. The editor page shows every one of them as a form.

Nothing here is required. Use a timeline when a human wants to see and shape the cut while you work; skip it for
a job that is only a render.

## A project's timeline
In a workspace, every folder of `projects/` is a project, and each one has an editor without any setup:
- **Its timeline is named like the folder** (`projects/e02-night-shift/` has the timeline `e02-night-shift`), and the
  editor's first page (`$MX/edit`) lists the projects, each with its timeline or a button that starts one.
  `GET /v1/projects` gives the same list. Folders starting with `_` or `.` are not projects.
- **It is kept in the project**, as `projects/<id>/timeline.json`, written after every change: one track, clip or
  marker per line, so it reads well in a diff and travels with the project in git. The view says where (`file`).
- **The file can be edited**, by you or the human, like any file of the project. On its next read (or within two
  seconds, while the editor is open) the engine takes it in as a change by `file`, and the editor shows it. A project
  that has the file and no timeline yet (a fresh clone) gets its timeline from it. A file that is not a valid
  document is left alone: the timeline stays as it was, the view lists `file_errors`, and the editor says why.
- **Nobody has to use the editor.** The cut is a file and an API; the editor is a view of them.
- Removing a project's timeline moves its file aside too (to `timelines/.removed/` in the state folder).
- The projects folder is `MX_PROJECTS_DIR` (default `projects`, relative to the workspace; empty turns this off).

## The document (`timeline/1`)
```json
{
  "format": "timeline/1",
  "title": "Little Red trailer", "project": "little-red-trailer",
  "fps": 30, "width": 1080, "height": 1920, "background": "#000000",
  "grid": {"bpm": 96, "beats_per_bar": 4, "offset_s": 0.42},
  "tracks": [
    {"id": "v2", "kind": "picture", "name": "Titles"},
    {"id": "v1", "kind": "picture", "name": "Picture"},
    {"id": "a1", "kind": "audio", "name": "Music", "gain_db": -3, "mix": {"fx": "highpass=f=60"}},
    {"id": "a2", "kind": "audio", "name": "FX"}
  ],
  "clips": [
    {"id": "c1", "track": "v1", "start_s": 0, "dur_s": 4.2, "src": "projects/lr/scene.html",
     "page": {"globals": {"TIMELINE": "projects/lr/timeline.json"}, "vars": {"TITLE": "Little Red"}},
     "look": {"fade_in_s": 0.5}, "name": "cold open", "note": "hold on the eyes"},
    {"id": "c2", "track": "v1", "start_s": 4.2, "dur_s": 3, "in_s": 1.5, "src": "job:job_…/clip.mp4",
     "look": {"fit": "cover", "keys": [{"at_s": 0, "scale": 1}, {"at_s": 3, "scale": 1.15, "ease": "in-out"}]}},
    {"id": "c3", "track": "v2", "start_s": 20, "dur_s": 3, "name": "END CARD", "note": "placeholder: logo + date"},
    {"id": "c4", "track": "a1", "start_s": 0, "dur_s": 24, "src": "pin:music/final#music.wav", "mix": {"fade_out_s": 2}},
    {"id": "c5", "track": "a2", "start_s": 4.0, "dur_s": 0.6, "src": "sfx/hit.wav", "mix": {"onset_s": 0.2, "pan": -0.3}}
  ],
  "markers": [{"id": "m1", "at_s": 4.2, "label": "drop"}],
  "render": {"mix": {"preset": "ducked-bed", "master": {"loudness": {"target_lufs": -16}}},
             "deliver": {"preset": "web-720p"}}
}
```
- **Tracks.** `kind` is `picture` (pages, videos, stills, placeholders) or `audio`. The first picture track in the list is
  drawn on top. Optional: `name`, `muted`, `hidden`, `locked`, `gain_db`, and on audio tracks `mix`.
- **Clips.** `start_s` is where the clip sits on the timeline, `dur_s` how long it plays, and `in_s` where in the source
  it starts (default 0). `src` is a ref: a workspace path, `job:<id>/<output>` or `pin:<name>#<output>`. Its extension
  says what it is (`.html` is a page with `window.__motion`, which is seeked to `in_s + (t - start_s)`); a pin
  without `#<output>` says it through the file it points at. With no
  `src`, a clip is a placeholder: a slate with its `name` and `note`. That is how a cut is sketched before its shots
  exist. `gain_db` on an audio clip is its level in the mix.
- **Clips on one track may overlap**, as the engine allows. Overlapping sounds all play: the mixer sums a track's
  clips, then runs the track's `mix` (its fx, bus, gain). On a picture track a clip that starts later is drawn over one
  that started earlier (same start: the later one in the list). So a cue with four layers, or a cross-fade of two
  shots, can sit on one track. The editor shows overlapping clips in rows inside their track.
- **Optional fields:** `title`, `project` (render jobs are counted against it), `fps`, `width` and `height` (the
  frame), `background` (`#rrggbb` under every layer), `duration_s` (otherwise the end of the last clip), `grid` (bars
  and beats on the ruler, and snap points), `meta` (free-form, for your own notes), and `render`.
- **Ids** are unique across tracks, clips and markers. Omit them when adding: the service gives `c<n>`, `v<n>`, `a<n>`
  and `m<n>`, and the answer tells you which (`change.created`).

## Engine settings
Each setting is a slot filled with a tool's own fields. `GET $MX/v1/timelines/_schema` gives every slot's JSON
schema, built from the tools that are loaded, so a field a tool gains is accepted (and shown in the editor) at once.
A setting is checked when it is written; a bad one fails the batch with the field named
(`"/clips/4/mix/pan": "must be <= 1"`).

| Slot | Where | Fields |
|---|---|---|
| `look` | picture clips | The compositor: `fit` (`contain`, `cover`, `fill`, `none`), `opacity`, `blend` (CSS blend modes), `x`, `y`, `scale`, `rotate`, `fade_in_s`, `fade_out_s`, `filter` (a CSS filter: `blur(4px) grayscale(1)`), `crop`, `background`, and `keys` (keyframes over the clip: `at_s` from the clip's start, any of x, y, scale, rotate, opacity, with an `ease`). |
| `page` | page clips | `globals` (`{NAME: ref}`: a JSON file becomes `window.NAME`), `vars` (`{NAME: any JSON}`, inline, at most 8 KB), `inject` (HTML fragments, at most 20), `query` (extra URL parameters, without `?`). |
| `mix` | audio clips | `audio.mix`'s clip fields: `pan`, `fade_in_s`, `fade_out_s`, `onset_s`, `fx`, … |
| `mix` | audio tracks | `audio.mix`'s track fields: `fx`, `bus`, `automation`, `level`, … |
| `render.picture` | the timeline | `picture.render`'s fields: `workers`, `device_scale_factor`, encoder settings, timeouts, … |
| `render.frames` | the timeline | How video clips are read for the capture: `format` (`jpeg`, `png`), `quality`, `fit_frame`. |
| `render.mix` | the timeline | `audio.mix`'s fields: `preset`, `master` (loudness, limiter), buses, `sidechain`, `stems`, … |
| `render.mux` | the timeline | `media.mux`'s fields: audio codec and bitrate. |
| `render.deliver` | the timeline | `media.encode`'s fields (a `preset` such as `web-720p`). Unset, the render ends with the muxed film. |

The timeline fills in the fields it owns: a clip's `src`, `at`, `offset_s`, `duration_s` and `gain_db` come from its
place and trims; a track's mixer `name` is its id in lower case (so ids of audio tracks are `a-z 0-9 _ -`, and that
name is what a `sidechain`'s `target` and `key` refer to; a track's `bus` names one of `render.mix.buses`); `picture.render`'s page, size, fps and section come from the timeline. The schema
endpoint lists each slot's `owned` fields and where they come from. Writing an owned field is refused.

**Merge, don't replace.** `update_clip`, `update_track`, `update_marker` and `set` take `merge`, a JSON merge patch:
objects merge, `null` removes a key, an array replaces the old one. `{"op": "update_clip", "id": "c5", "merge":
{"mix": {"pan": 0.5, "fx": null}}}` changes the pan, drops the fx and keeps the rest of the clip's mix. `set` (in
the same ops) replaces a field whole.

## Rendering a timeline
`POST $MX/v1/timelines/<name>/plan` shows the jobs a render would run, with their exact inputs. Nothing runs.
`POST …/render` runs them and answers 202 with the render's record.

| Stage | Tool | What it does |
|---|---|---|
| `frames:<clip>` | `media.ffmpeg` | One per video clip: the part the render uses, as frames at the timeline's fps (the capture browser plays no H.264). Reused when nothing changed. |
| `picture` | `picture.render` | The compositor page draws every picture clip at each frame, with its look: the same code the editor previews with. Pages load in it with their `page` settings. |
| `mix` | `audio.mix` | Every audio track and clip, with their `mix` settings and `render.mix`. |
| `mux` | `media.mux` | The picture and the mix in one file: `video.mp4`. |
| `deliver` | `media.encode` | Only when `render.deliver` is set. |

- **The body** of both: `{from_s?, to_s?, overrides?, author?}`. `from_s`/`to_s` render a section (the mix is cut to
  match: clips trimmed, automation moved). `overrides` merge over `render` for this run only, for example a draft:
  `{"picture": {"device_scale_factor": 0.5}}`.
- **A plan** answers `{rev, range, stages: [{id, tool, why, after, cache?, input}], output, warnings, errors}`. Inputs
  name earlier stages' outputs as `stage:<id>/<output>`. A plan with `errors` is not rendered: `…/render` answers 422
  with the same errors.
- **A render's record:** `GET …/renders` (newest first) and `GET …/renders/<id>`: `status` (`running`, `succeeded`,
  `failed`, `canceled`, `interrupted`), every stage with its `job`, `status`, `progress` and `warnings`, and `output`
  (`{ref, url}`, for example `job:<id>/video.mp4`). `POST …/renders/<id>/cancel` cancels the jobs still running. The
  event stream sends a `render` event as it moves, so the human sees it in the editor.
- **Each stage is an ordinary job**: its log, outputs, cache and cost are the usual ones, labelled
  `timeline <name> · <stage>`. Pin the output as usual when the human likes it.
- **Warnings say what was left out**: a placeholder renders as a slate, a hidden track is not drawn, a source of an
  unknown kind is skipped. A muted audio track goes to the mixer muted.
- **Sound only comes from audio tracks.** A video on a picture track is silent, in the editor and in the render; put the
  same source on an audio track (with the same `start_s` and `in_s`) for its sound. The editor's "+ its sound on an
  audio track" does that.

## The API
| | |
|---|---|
| `PUT /v1/timelines/<name>` | Create (201). The body is the document. Replacing an existing one needs `?base_rev=<rev>`, or a body `{timeline, base_rev, author, note}`. |
| `GET /v1/timelines/<name>` | `{name, rev, updated_at, updated_by, duration_s, timeline}`. With `?since=<rev>&wait=<s>` (at most 300) it waits for a later revision. |
| `POST /v1/timelines/<name>/ops` | `{ops: [...], author, note, base_rev?}`: one batch, applied whole or not at all. |
| `POST /v1/timelines/<name>/undo` | Undo the latest change still in effect. It can be repeated. |
| `POST /v1/timelines/<name>/revert` | `{to_rev}`: bring back any earlier revision, as a new change. |
| `GET /v1/timelines/<name>/history?since=<rev>` | The batches: who, when, the operations, the note. |
| `POST /v1/timelines/<name>/plan` | The jobs a render would run, with their inputs. |
| `POST /v1/timelines/<name>/render` | Run them (202). `GET …/renders`, `GET …/renders/<id>`, `POST …/renders/<id>/cancel`. |
| `GET /v1/timelines/_schema` | The document's fields, the operations, and every engine slot's schema. |
| `GET /v1/timelines` | Every timeline. `DELETE /v1/timelines/<name>` moves one aside; nothing is destroyed. |
| `GET /v1/projects` | The workspace's projects, each with its timeline (or `null`) and its file. |
| `GET /v1/timelines/<name>/events` | Server-sent events: `timeline`, `change`, `render`, `removed`, and `file` when the project's file was edited into something invalid (the editor page uses it). |

The operations (`op` plus fields):
- `add_clip {clip}`, `update_clip {id, set | merge}`, `remove_clip {id}`, `split_clip {id, at_s, new_id?}`.
  - `update_clip` moves a clip (`start_s`, `track`), trims it (`in_s`, `dur_s`) or changes anything else.
  - In `set`, `null` removes an optional field.
  - `split_clip` keeps a fade-in on the left piece and a fade-out on the right one, and moves the right piece's
    keyframes so they stay where they were on the timeline.
- `add_track {track, index?}`, `update_track {id, set | merge, index?}`, `remove_track {id}` (removes its clips too).
- `add_marker {marker}`, `update_marker {id, set | merge}`, `remove_marker {id}`.
- `set {fields | merge}`: `title`, `project`, `fps`, `width`, `height`, `background`, `duration_s`, `grid`, `meta`,
  `render`.
- `replace {timeline}`: the whole document.

A batch is checked on its final state, so you may move clips through each other inside one batch (swap two shots in
one call). A failed batch changes nothing. It answers 422 and lists `errors[]` with the field, for example
`"/ops/1/at_s": "must be inside the clip (4.2 to 7.2 s)"`, or `"/clips/5/track": "there is no track \"v9\""`.

## Working alongside the human
- **Sign every batch.** Set `author` (`"agent:editor"`) and a short `note` saying why ("cut on the downbeat",
  "shot 4 regenerated"). The human reads them in the change list.
- **A locked track is theirs.** Any change to its clips fails with "track … is locked". Do not unlock it to get your way.
  Ask them, or offer the change on another track.
- **See what they did before you act.** `GET /v1/timelines/<name>?since=<your last rev>&wait=60` waits for their next
  change. `GET …/history?since=<rev>` says exactly what changed, with `author: "human"`. Their trims, cuts and settings
  are decisions: keep them unless they ask otherwise.
- **`base_rev` is for read-modify-write.** When a change depends on what you read (a whole `replace`, or a time computed
  from other clips), send `base_rev`. A 409 `rev-conflict` means someone changed the timeline since your read: read it
  again and redo the change. Small edits by id (move this clip, merge this setting) need no `base_rev`.
- **Undo is cheap and nothing is lost.** Every revision stays in the history. `revert {to_rev}` brings any of them
  back, and the human has the same buttons.
- **Link the human to it:** `$MX/edit?t=<name>`. On the page:
  - Space plays; clicking or dragging the ruler scrubs. I and O set the render range at the playhead.
  - S cuts at the playhead: the selected clips, or every clip under it on an unlocked track.
  - Delete removes the selected clips; M adds a marker; Ctrl+Z undoes; Esc clears the selection.
  - Drag a clip to move it; drag its edges to trim. It snaps to clips, markers, the playhead, beats and a sound's
    onset; hold Alt to drag without snapping.
  - **Inspect**: every field of the selected clip, track (click its name) or the timeline, as forms from the engine's
    schemas, with each field's description, default and limits. Fades show as ramps on the clips and an onset as a
    dashed line.
  - **Render**: the range, a draft switch, the render settings, "Show the jobs" (the plan), Render, and the renders
    with their stages, progress, logs and the finished film.
  - **Tools**: any engine tool, run from a form built from its schema (with its examples and presets); its outputs
    can be placed at the playhead or swapped into the selected clip. A paid provider asks first.
  - The preview draws looks with the same compositor as the render, and plays each sound's gain, pan and fades. The
    rest of the mix (fx, buses, automation, the master) is heard in a render.

## Recipes
- **From `timeline.layout`:** make one picture clip per scene (`start_s` = scene start, `dur_s` = scene length,
  `src` = the scene page or shot), one audio clip for the music, and markers from the layout's markers. Put the song's
  form in `grid` so the human cuts on the beat.
- **Storyboard first:** placeholders (no `src`) with `name` and `note` for every planned shot. Fill in `src` as the
  shots are made: `update_clip {id, set: {src}}`. The human watches the board turn into the film.
- **Swap a take:** `update_clip {id, set: {src: "job:<new id>/clip.mp4"}}` keeps its place, trims and look.
- **A hit on the beat:** give the sound its `mix.onset_s` (from `sfx.fetch`, `audio.process` or `voice.piper`); then
  dragging it snaps the onset, not the clip's start, to beats and markers.
- **One page, many cards:** the same `.html` on several clips with different `page.vars` (`{"TITLE": "…"}`), so one
  template makes every title card.
- **Duck the music under a voice:** name the tracks (`a-music`, `a-voice`) and set `render.mix.sidechain` (or a
  `preset`) with those names.
- **Drafts first:** render a section (`from_s`, `to_s`) with the draft override, then the whole film once.
- **Deliver copies:** set `render.deliver` (`{"preset": "fit-size", …}`) for the platform copy; the muxed master is
  still an output of the `mux` stage.
