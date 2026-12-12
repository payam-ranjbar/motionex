# motionex API

Base URL: `MX=${MX_URL:-http://127.0.0.1:8095}`. JSON in and out. Errors are RFC 9457 `application/problem+json`:
`{type: "urn:motionex:problem:<code>", title, status, detail, request_id, errors?: [{field, message}]}`.
`field` is a JSON pointer into what you sent (`/input/lines/0/text`).

## Discover
| Call | Gives |
|---|---|
| `GET /readyz` | 200 when ready (503 with reasons otherwise); `/livez` and `/health` just say the process is up |
| `GET /v1` | name, version, links |
| `GET /v1/capabilities` | ffmpeg version, browser, python, **voices**, **presets** per kind, limits, offline flag |
| `GET /v1/tools?brief=1` | every tool: name, title, summary, available, unavailable_reason |
| `GET /v1/tools?q=<words>` | the tools that match what you want to do, best first, with the words matched (`mx tools --find`) |
| `GET /v1/tools?brief=1&loose=1` | also `loose`: scripts in the workspace's tools folders that are not tools |
| `GET /v1/tools/{name}` | one tool: `input_schema` (with descriptions and defaults), `output_schema`, `examples`, `preset_names`, `implements` |
| `GET /v1/contracts?brief=1` | every contract (one capability, several providers: `voice.speak`, `voice.list`) with its providers and whether each can run here |
| `GET /v1/contracts/{name}` | one contract: the shared `input_schema` and `output_schema`, examples, providers |
| `GET /v1/skill/references/tools.md` | all tools as readable markdown |

## Jobs
Submit:
```bash
curl -s -X POST "$MX/v1/jobs?wait=120" -H 'content-type: application/json' \
  -H 'Idempotency-Key: teaser-voice-v1' --data @jobs/voice.json
```
- **The body**: `{tool, input, cache?, label?, project?, note?, timeout_s?}`.
  - `tool` may be a contract: `{"tool": "voice.speak", "input": {"provider": "elevenlabs", ...}}` runs the provider's tool (`voice.elevenlabs`) with the rest of the input. The job then has `tool` (the tool that ran), `contract` and `provider`. An unknown provider is a 422 that lists the installed ones.
  - `cache` is `auto` (the tool's default), `reuse` or `off`.
  - `label`, `project` and `note` are your own tags; filter on them later.
- **`Idempotency-Key` is optional.** Re-sending the same key with the same body returns the same job, with the header `idempotent-replay: true`, so it is safe to retry. The same key with a different body gives a 422.
- **The status code**: 200 when the job is already finished (it ran within `wait`, or came from the cache); 202 otherwise. `Location: /v1/jobs/{id}`.

Follow, cancel, clean up:
| Call | Purpose |
|---|---|
| `GET /v1/jobs/{id}?wait=300` | the job; holds until it finishes (up to 300 s). Use this instead of sleep loops |
| `GET /v1/jobs/{id}/events?after=N&wait=60` | progress, log and state events after seq N (long-poll) |
| `GET /v1/jobs/{id}/log` | the tool's stderr: why it failed, ffmpeg messages, page errors |
| `POST /v1/jobs/{id}/cancel` | cancel; kills its processes, including browsers |
| `GET /v1/jobs?tool=&status=&label=&project=&limit=` | newest first; `tool` may be a contract name; `full=1` includes inputs |
| `GET /v1/jobs/{id}/outputs/{name}` | download an output (Range supported) |
| `DELETE /v1/jobs/{id}` | delete its output files (refused when pinned) |

A job: `{id, tool, contract, provider, status, progress: {fraction, message}, input, inputs: [{pointer, ref, path, sha256}], result, outputs: [{name, ref, path, sha256, bytes, media_type}], error: {type, title, detail, retryable}, cached_from, created_at, started_at, finished_at}`.

Job error types:
- `invalid-input`: you sent something the tool cannot use; the detail says what.
- `input-unreadable`: a referenced file is missing or broken.
- `tool-failed`: see the log.
- `timeout` and `interrupted`: retryable.
- `canceled`
- `out-of-memory`
- `provider-error`, `rate-limited`, `network`: ElevenLabs.
- `invalid-output`

## Refs
Every file input takes one of:
- `films/a/scene.html`: a workspace path, relative POSIX, no `..`.
- `job:<id>/<output>`: an output of a succeeded job. Outputs can be nested, for example `job:<id>/stems/dialogue.wav`.
- `pin:<name>`, or `pin:<name>#<output>` for a pin of a whole job.
- `GET /v1/refs/resolve?ref=...` returns `{kind, path, sha256, bytes}`.

**Sets.** Where a tool takes a *list* of files (`image.contact-sheet` `images`, any list whose items are refs), an
item may also name several files at once; it is replaced by its members, in natural order (`f2` before `f10`):
- a workspace glob: `projects/a/stills/*.png`, `renders/**/frame-*.png` (`*` and `?` stay inside a folder, `**`
  crosses folders);
- `job:<id>`: every output of the job, or `job:<id>/<glob>`: `job:<id>/frame-*.png`;
- `pin:<name>` of a whole job, or `pin:<name>#<glob>`.

A set that matches nothing is an error. The job records the expanded list, so what it used is exact.

## Times
Where a tool takes a time it takes seconds, or a string resolved against a `timeline` file and/or a `tempo` input
(`{bpm, beats_per_bar?, offset_s?}`; with a tempo no timeline file is needed):
- `bar:<n>`, `beat:<n>`: counted from 0, may be fractional (`bar:17.25`);
- `marker:<id>`, `clip:<id>`, `clip:<id>.end`: of a shared timeline (`timeline/1`);
- a scene id, `scene#<cue>`, `scene#<cue>.end`: of a `timeline.layout` result;
- each with an offset in seconds (`bar:8+0.25`, `marker:drop-0.1s`) or in beats (`bar:8-1b`).

`audio.mix`, `audio.levels`, `audio.speech-ratio`, `media.motion` and `timeline.layout` take them; a page gets the
same with `Motion.time("bar:8")` (`picture.md`).

## Flows (several jobs in one file)
A flow is a list of steps. A step is a job; its input may use what an earlier step made, so a chain needs no script
that submits, waits and copies ids. Steps start as soon as the steps they use are done, and independent steps run
side by side. Deterministic steps come from the cache, so running a flow again only redoes what changed.
```json
{"name": "teaser", "project": "film-a", "vars": {"bpm": 120, "shots": [0.5, 2, 4]},
 "steps": [
  {"id": "song",  "tool": "music.render", "input": {"song": "song.strudel"}},
  {"id": "stills", "tool": "picture.stills", "each": "${vars.shots}",
                   "input": {"page": "scene.html", "times": ["${item}"]}},
  {"id": "sheet", "tool": "image.contact-sheet", "input": {"images": "${stills.jobs}"}},
  {"id": "mix",   "tool": "audio.mix", "input": {"tempo": {"bpm": "${vars.bpm}"},
                   "tracks": [{"name": "music", "clips": [{"src": "${song/music.wav}", "at": 0}]}]}}]}
```
| In a string of `input` or `each` | Becomes |
|---|---|
| `${vars.<path>}` | a value of the flow's `vars` |
| `${<step>/<output>}` | `job:<id>/<output>`: one output file of that step |
| `${<step>}` | `job:<id>`: the step's job (all its outputs, where a list of files is taken) |
| `${<step>.result.<path>}` | a value of the step's result (`${song.result.duration_s}`, `${probe.result.streams.0.width}`) |
| `${<step>.jobs}`, `${<step>.results}` | lists, one entry per job of the step (an `each` step has several) |
| `${item}`, `${item.<path>}`, `${index}` | in a step with `each`: the current item and its position from 0 |

A string that is exactly one `${…}` becomes the value itself (a number stays a number, a list a list); inside a
longer string it is written into the text. A step also takes `after: [ids]` (wait without using), `cache`, `label`
and `timeout_s`. `on_error: "continue"` on the flow lets steps that do not use the failed one finish; the default
stops the flow.

| Call | Purpose |
|---|---|
| `POST /v1/flows?wait=300` | start a flow (the body is the document); 200 when it has ended, else 202 |
| `POST /v1/flows/check` | check it without running: errors, and what each step waits for |
| `GET /v1/flows/{id}?wait=300` | the record: `status`, and per step `status`, `jobs`, `count`, `done`, `cached`, `error` |
| `GET /v1/flows` | recent flows |
| `POST /v1/flows/{id}/cancel` | stop it; its running jobs are canceled |

Every step is an ordinary job (`GET /v1/jobs/{id}`), tagged with the flow's `project` and a note naming the flow.

## Gaps (what no tool did)
`POST /v1/gaps` with `{need, tried?, wrote?, project?, by?}` leaves a note that something was missing;
`GET /v1/gaps` reads them, newest first. Leave one whenever you write a helper because no tool fitted.

Small workspace inputs (5 MB or less) are snapshotted into `.mx/blobs/` when a job is submitted, so you can always see exactly what a job used.

## Pins (approved takes and renders)
```bash
curl -s -X PUT $MX/v1/pins/teaser/voice/intro -H 'content-type: application/json' \
  -d '{"ref": "job:job_0193.../intro.wav", "note": "user approved, warmer read"}'
curl -s "$MX/v1/pins/teaser/voice/intro?history=1"   # every earlier target; re-PUT an old ref to roll back
curl -s $MX/v1/pins                                  # all pins
curl -s -X DELETE $MX/v1/pins/teaser/voice/intro
```
- Pin names are lowercase, may contain `/`, and never contain `#`.
- `"ref": "job:<id>"` (no output) pins a whole job; use it later as `pin:<name>#<output>`.

## Files (when you cannot write the workspace folder directly)
| Call | Purpose |
|---|---|
| `PUT /v1/files/{path}` | raw body; `--data-binary @local.file`; 201 `{path, bytes, sha256}` |
| `PUT /v1/files/{path}?from=<ref>` | server-side copy of a ref into the workspace |
| `GET /v1/files/{path}` | download (Range, ETag) |
| `GET /v1/files?prefix=films&recursive=1` | list |
| `DELETE /v1/files/{path}[?recursive=1]` | delete |

`.mx/` is motionex state: it is readable, but you cannot write it through the API.

## Preview in a browser
- `GET /w/{path}` serves workspace files over http, so a human can open `http://127.0.0.1:8095/w/films/a/scene.html`.
  A page can be composed from its URL, the same way in a browser and in a capture: `mx_globals=NAME:path,…` (a JSON
  file as `window.NAME`), `mx_inject=path|path` (HTML fragments) and `mx_vars=<base64url of a JSON object>` (each key
  as a global; vars win over globals).
- `GET /_mx/lib/motion/runtime.js`, `/_mx/lib/motion/adapters.js` and `/_mx/lib/gsap/gsap.min.js` are the optional libraries. GSAP's plugins are under `/_mx/lib/gsap/`.
- `GET /listen` is the listening room for the human: `?ref=<ref>` (one file), `?compare=<ref>,<ref>` (A/B), `?page=<path>&audio=<ref>&timeline=<ref>` (live preview).

## Timelines (the cut the human and you edit together)
- `PUT /v1/timelines/<name>` creates one, `GET` reads it (`?since=<rev>&wait=<s>` waits for the next change),
  `POST /v1/timelines/<name>/ops` applies a batch of edits, `/undo` and `/revert {to_rev}` go back, `/history` lists
  who changed what, `/events` streams changes. A stale `base_rev` answers 409 `rev-conflict`.
- Clips, tracks and the timeline carry engine settings (`look`, `page`, `mix`, `render`), checked against the tools'
  own schemas; `GET /v1/timelines/_schema` lists them. Edit them with `merge` (a JSON merge patch) in an op.
- `POST /v1/timelines/<name>/plan` lists the jobs a render would run; `POST …/render` runs them (202, with the render's
  record); `GET …/renders`, `GET …/renders/<id>` and `POST …/renders/<id>/cancel` follow them.
- `GET /edit?t=<name>` is the editor page for the human; `/edit` lists the projects and timelines. The format,
  settings and operations are in `timeline.md`.
- `GET /v1/projects`: the workspace's projects (the folders of `projects/`), each with its timeline. A project's
  timeline is named like its folder and kept in it as `timeline.json`; an edit of that file is taken in as a change.

## mx CLI
```
mx tools [name] [--json]
mx run <tool> <input.json|-> [--wait[=s]] [--label L] [--project P] [--cache auto|reuse|off] [--key K] [--json]
mx job <id> [--wait] [--json]    mx jobs [--tool T] [--status S]    mx events <id> --follow    mx cancel <id>
mx put <local> <workspace-path>  mx get <path|job:..|pin:..> <local>
mx pin <name> <ref> [--note N]   mx unpin <name>   mx pins [name] [--history]
mx skill install <dir>           mx validate-tools <dir>
mx tools --find "<words>"        mx tools --loose
mx tool new <name> [--in DIR] [--lang node|python]             mx tool reload
mx flow run <flow.json|-> [--wait[=s]] [--var K=V]...           mx flow check <flow.json>
mx flow <id> [--wait]            mx flow cancel <id>            mx flows
mx gap "<what was needed>" [--tried T] [--wrote FILE] [--project P]   mx gaps
```
- The input file holds only the tool INPUT, not the `{tool, input}` envelope.
- Exit codes: 0 succeeded, 1 failed, 2 canceled, 3 still running, 64 usage error, 69 service unreachable.
- `MX_URL` overrides the address.
