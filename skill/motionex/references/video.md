# Generated video: video.generate and spending

`video.generate` makes one short clip with a video model. It is a contract: the same fields and result whichever
provider makes the clip, so a shot list can move from one provider to another, or a preview can use a cheap model
and the final a better one, without rewriting the jobs after it.

| Provider | Tool | Secret file | Notes |
|---|---|---|---|
| `minimax` | `video.minimax` | `minimax_api_key` | MiniMax H3 (Hailuo 3), 4 to 15 s, 480p/768p/2k, sound by default |
| `kling` | `video.kling` | `kling_api_key` | Kling 4.0 / 3.0 / 2.x, 3 to 30 s by model; reports the real cost |
| `seedance` | `video.seedance` | `ark_api_key` | Seedance 2.x on BytePlus ModelArk, 24 fps, sound by default |
| `openrouter` | `video.openrouter` | `openrouter_api_key` | many models behind one key (Hailuo, Seedance, Veo, Wan...); reports the real cost |
| `comfyui` | `video.comfyui` | `comfyui_url` (+ `comfyui_token`) | your ComfyUI server, running a saved workflow |

`GET $MX/v1/contracts/video.generate` lists the providers and whether each can run here (its secret is present).

## A job
```json
{"tool": "video.generate", "project": "upstairs", "label": "s04-preview",
 "input": {"provider": "kling", "model": "kling-v3", "prompt": "She turns towards the window",
           "image": "projects/upstairs/stills/s04.png", "style": "35mm film, soft tungsten light",
           "camera": ["push-in"], "seconds": 5, "name": "s04", "max_usd": 1}}
```
- **Always send `project`** (the job field, next to `tool`): the spend ledger and the budgets count by it.
- `prompt` says what happens. `style` is the look, kept apart so every shot of a project can share the same text.
  `camera` takes up to three moves in order (`static`, `pan-left`, `push-in`, `tracking`...). No current provider API
  has a reliable camera field, so every provider writes the moves into the prompt, as it does `negative_prompt`
  ("Avoid: ..."). The result's `prompt` is exactly what the provider received.
- `image` is the first frame (image-to-video), `end_image` the last. With an image most providers follow its shape,
  not `aspect`.
- `seconds`, `resolution`, `model`: each provider takes only some values per model, and refuses others before
  anything is paid, naming what it takes.
- `max_usd` caps this call. With no price for the model in `prices/<provider>.json`, it is required, and it is the
  amount reserved.
- The result: `file` (`<name>.mp4`), measured `seconds`, `width`, `height`, `fps`, `has_audio`, `task_id`, `cost`
  (`usd`, `estimated`, `charged`) and `warnings` (fields the provider ignored, a length it changed).

Generation takes one to several minutes: submit with `?wait=300` and poll the job. Submit the shots of a storyboard
as separate jobs at once; the service runs four at a time (resource class `video-gen`), and the providers have their
own limits (Seedance 2.x: 3 tasks per individual account).

## Before spending: budgets
Paid calls are reserved against the workspace's budgets before the provider is called. A call no budget has room for
fails with `budget-exceeded` and costs nothing. A call that costs money and falls under no budget at all is refused
too: set budgets first.
```bash
curl -s -X PUT $MX/v1/spend/budgets -H 'content-type: application/json' \
  --data '{"budgets": [{"id": "upstairs", "project": "upstairs", "limit_usd": 10}]}'
curl -s $MX/v1/spend/budgets              # spent, reserved and left of each
curl -s "$MX/v1/spend?group=project"      # what was spent, by project (or provider, model, day...)
curl -s $MX/v1/prices                     # what each provider's calls are expected to cost
```
Plan a storyboard's cost before submitting: seconds x the price per second of the model in `GET /v1/prices`, per
shot, against what `GET /v1/spend/budgets` says is left. Tell the human the total and ask before a large batch.
Money spent outside the service (an image tool on a subscription, a top-up) can be recorded with `POST /v1/spend`
so the project's report is whole. `docs/spend.md` in the repo has the details.

## Previews, then finals
- Draft with a cheap model or a low resolution (MiniMax-H3-NC or -Lite at 480p, kling-4.0-flash,
  dreamina-seedance-2-0-mini at 480p), show the human, then make the chosen shots with the better model.
- Keep what was approved: `mx pin upstairs/s04 job:<id>/s04.mp4`. Identical requests reuse the earlier clip for free
  (cache `reuse`); send `"cache": "off"` only when a new take is wanted, because it is paid again.
- Continuity between shots: take the last frame of a clip (`media.frames`) as the `image` of the next.
- A clip is material, not a film: cut, grade, mix and encode it with the other tools (`media.concat`,
  `media.encode`, `audio.mix`, `picture.render` with a page that plays the clip).

## When a job stops
A task that was created is paid for even if the job is canceled, times out or the service restarts; the ledger
counts it. The task id is in the job's log, result or error: submit the same input with `"task_id": "<id>"` to
download it without paying again. Providers keep results for a while only (MiniMax and Seedance 7 days for the task,
Seedance's video link 24 h; Kling 30 days).

## ComfyUI: your own server
`video.comfyui` runs a workflow you built in ComfyUI on your server, through its HTTP API only.
1. In ComfyUI, build and test the workflow, then **Workflow > Export (API)** and save the file in the workspace,
   for example `workflows/h3-i2v.api.json`. The editor format is refused.
2. Find the node ids (the keys of that file) of the inputs to fill: the prompt text, the first-frame LoadImage, the
   seed, the length.
3. Bind them:
```json
{"tool": "video.generate", "project": "upstairs",
 "input": {"provider": "comfyui", "workflow": "workflows/h3-i2v.api.json",
           "bind": {"prompt": "6.inputs.text", "image": "12.inputs.image", "seed": "3.inputs.seed", "frames": "40.inputs.length"},
           "fps": 24, "frames_plus_one": true, "seconds": 5, "seed": 7,
           "prompt": "She turns towards the window", "image": "projects/upstairs/stills/s04.png",
           "set": {"3.inputs.steps": 30}}}
```
Unbound fields keep the workflow's own values (with a warning). The server's address is the `comfyui_url` secret
file, never a workspace file. A workflow whose nodes call paid models through comfy.org (partner nodes) is billed to
the comfy.org account in `comfyui_org_api_key`: ComfyUI reports no cost through its API, so give `prices/comfyui.json`
the real price (in `MX_PRICES_DIRS`) or pass `max_usd`.
