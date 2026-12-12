# Extending motionex

A tool is a folder with a `tool.json` manifest and code, in any language. The engine's own tools are general
primitives; anything more particular is a tool you add. A tool of your own is listed, validated, cached, queued and
chained exactly like a built-in one, and the next agent finds it in `GET /v1/tools` instead of writing it again.

## Where a tool can live
| Place | Origin | Seen by |
|---|---|---|
| `/app/tools` | `builtin` | everyone |
| `/extensions` (the compose file maps `./extensions` there), or the folders of `MX_TOOLS_DIRS` | `extension` | every workspace of this service |
| `<workspace>/tools/<name>/` | `workspace` | this workspace |
| `<workspace>/projects/<id>/tools/<name>/` | `project` | this workspace; kept with the project it was written for |

- **A workspace or project tool needs no restart and no reload.** The first job that names it finds it, and every
  job runs the tool as it is on disk at that moment, so you can edit it between runs (an edit changes the tool's
  hash, so the cache never returns a result of the old code).
- `mx tool new <name>` writes a working starter (`--lang node` or `python`, `--in <folder>`; the default folder is
  `./tools`). Edit `tool.json` and the code, then run it.
- An extension is read at start and on `POST /v1/tools/reload` (`mx tool reload`).
- A tool cannot take the name of a built-in one (unless `MX_ALLOW_OVERRIDE` is set). Name yours for what it does:
  `image.outline`, `text.wrap`, `sheet.pack`.
- `MX_WORKSPACE_TOOLS` renames the workspace folder (`MX_WORKSPACE_TOOLS=mx-tools`) or, set to an empty value, turns
  workspace and project tools off. They are code from the workspace run with the service's own rights: leave them on
  where whoever can write the workspace may also run programs there, and turn them off where that is not so.
- `GET /v1/tools?loose=1` (`mx tools --loose`) lists the scripts in those folders that are **not** tools. Each one
  is work the engine cannot list, cache or share.

## Before you write a helper
1. `mx tools --find "<what you want to do>"` (`GET /v1/tools?q=…`): a tool may already do it. Many small jobs are a
   parameter of an existing tool (`media.ffmpeg` runs any filter graph; `image.cutout` keys and splits;
   `media.motion` measures a render; `timeline.layout` and the time grammar do the beat arithmetic).
2. Several jobs in a row are a **flow** (`api.md`), not a script that submits jobs.
3. When nothing fits, write a tool here rather than a loose script, and leave a note of what was missing:
   `mx gap "<what was needed>" --wrote tools/<name>` (`POST /v1/gaps`). The notes are how a missing primitive
   becomes a built-in one.
4. Keep the tool general: what varies is an input with a description, not a constant in the code. A tool that takes
   a file and options serves the next project; one with a project's names in it serves nobody else.

## Manifest (`tool.json`)
```json
{
  "name": "image.vignette",                 // dotted, equal to the folder name
  "version": "1.0.0", "title": "Vignette", "summary": "Darken the edges of an image.",
  "kind": "command",                         // "node" (handler.mjs) or "command" (any language)
  "command": ["${MX_PYTHON}", "vignette.py"],// variables: MX_PYTHON, MX_NODE, TOOL_DIR
  "deterministic": true, "cache_default": "auto",   // auto needs deterministic: true; else "reuse" or "off"
  "resources": {"class": "audio", "slots": 1},      // classes: light (0 slots), audio, voice, music, capture, encode
  "timeout_s": 300,
  "requires": {"binaries": ["python"]},
  "input_schema": {"type": "object", "additionalProperties": false, "required": ["image"],
    "properties": {
      "image": {"type": "string", "x-mx-ref": true, "description": "Image file (path, job:<id>/<out> or pin:<name>)."},
      "strength": {"type": "number", "minimum": 0, "maximum": 1, "default": 0.5, "description": "0 = none, 1 = strong."}}},
  "examples": [{"title": "default", "input": {"image": "frame.png"}, "run": false}]
}
```
(Real JSON has no comments.)

Schema rules:
- every property has a `description`;
- objects are closed (`additionalProperties: false`);
- file inputs are `{"type": "string", "x-mx-ref": true}`, and the service resolves them to absolute paths before your code runs;
- no `default` inside `oneOf`/`anyOf`.
- a list of file inputs (`{"type": "array", "items": {"type": "string", "x-mx-ref": true}}`) also takes **sets**: a
  glob, a whole job or a pin of one (`api.md`, "Refs"). Your code only ever sees the plain list of paths;
- for times, take `oneOf: [number, string]` and resolve with `ctx.lib.timespec.resolveTime(value, timeline)` after
  `ctx.lib.timespec.readTimelineFile(input.timeline, input.tempo)`: your tool then speaks seconds, `bar:`, `beat:`,
  `marker:` and `clip:` like the built-in ones.

## Node handler (`kind: "node"`)
```js
export default async function run(input, ctx) {
  // input: validated, defaults applied, refs replaced by absolute paths
  // ctx.outDir: write outputs here; ctx.scratchDir: temp files; ctx.signal: abort on cancel
  // ctx.progress(0.5, 'halfway'); ctx.log('...'); await ctx.secret('my_key');
  // ctx.lib: {wav, audioIo, signal, ffmpeg, loudness, timespec, paths, errors}  (shared helpers)
  return { result: { ok: true } };          // every file in outDir becomes an output
}
```
Throw `new ctx.lib.errors.ToolError('invalid-input', 'why')` for bad input. Any other throw becomes `tool-failed`.

## Command tool (any language)
The service writes `request.json` (input, out_dir, scratch_dir, ...) and runs your command with its path as the last argument. Print JSON lines to stdout:
```
{"type":"progress","fraction":0.5,"message":"halfway"}
{"type":"log","message":"anything"}
{"type":"result","result":{"ok":true}}
{"type":"error","error":{"type":"invalid-input","detail":"why"}}
```
- Write outputs into `out_dir`. Exit 0 after the result line.
- Python has `numpy` and `pillow` available in the service's venv (`${MX_PYTHON}`).

## Check your tool
- `mx validate-tools ./tools` (or `./extensions/image.vignette`) validates the manifest, schemas and examples offline.
- From a repo checkout, `node scripts/test.mjs contract image.vignette` runs the contract suite: descriptions, closed schemas, examples run, no writes outside `out_dir`, and determinism.

## Presets
Presets are JSON files in `presets/<kind>/<name>.json` (`encode`, `mix`, `timeline`, `audio-process`). Add your own folder with `MX_PRESETS_DIRS`. A preset is merged UNDER the request, so the request always wins.

## Ideas that fit as extensions
- Whisper transcript checks for takes.
- Formant analysis for pronunciation comparisons.
- A Lottie adapter.
- Image generators.
- A live Strudel studio for the human.
- Publishing to social platforms, which needs explicit human approval per post.
