---
name: motionex
description: Create and direct motion-graphics videos with the motionex service. It covers voice-over (Piper TTS with IPA control, optional ElevenLabs), HTML/JS animation captured to video, music written in Strudel and rendered by Mucavex, synthesized sound effects, mixing and loudness, analysis, and platform encodes, all through an HTTP API or the mx CLI. Use it when asked to make or change a video, explainer, animatic, trailer, ad, reel, short film or title card, or any of its voice, music, sound, mix, picture or encode.
---

# motionex

motionex is a toolbox, not a pipeline. It is one service holding bare tools for voice, picture, music, sound, mix, analysis and encoding. You compose them in any order you like. **Nothing is required or enforced.** You need no voice, no song, no beat grid and no fixed size, and every opinion (ducking, a loudness target, snapping) is a parameter or a named preset you may use or ignore. The craft notes in `references/` are experience from real productions. Treat them as options, never as rules.

## Connect
- **Service**: `MX=${MX_URL:-http://127.0.0.1:8095}`. Check it with `curl -s $MX/readyz`.
- **Workspace**: one folder shared with the service, mounted at `/workspace` inside it. Every file path you give a tool is RELATIVE to the workspace, for example `films/teaser/scene.html`.
  - If you can see that folder (it is usually your project folder), write files there directly.
  - Otherwise upload a file with `curl -X PUT --data-binary @scene.html $MX/v1/files/films/teaser/scene.html`.
- **What exists**:
  - `curl -s "$MX/v1/tools?brief=1"` lists every tool.
  - `curl -s $MX/v1/tools/<name>` gives the full input schema and examples.
  - `curl -s $MX/v1/capabilities` lists voices, presets, the browser and limits.
  - `curl -s "$MX/v1/contracts?brief=1"` lists the **contracts**: one capability with several providers, such as `voice.speak` (piper or elevenlabs). Submit the contract as the tool and pick the provider in the input; the result has the same fields whichever provider speaks.
  - `references/tools.md` (or `GET $MX/v1/skill/references/tools.md`) has every tool's fields, live from the service.

## Call a tool
Write the job to a FILE. Shell-quoting JSON is how mistakes happen.
```bash
cat > jobs/voice.json <<'EOF'
{"tool": "voice.speak", "input": {"provider": "piper", "voice": "en_US-john-medium", "speed": 0.9,
  "lines": [{"name": "intro", "text": "They called it a glitch."}]}}
EOF
curl -s -X POST "$MX/v1/jobs?wait=120" -H 'content-type: application/json' --data @jobs/voice.json
```
- **The response is a Job**: `{id, status, result, outputs: [{name, ref, path, bytes}], error}`. Output file names are fixed by each tool (`music.wav`, `mix.wav`, `line1.wav`…); only a few tools take a `name` field, so check the schema rather than guessing. A request that fails validation returns a problem body (no `id`), so check `status`/`type` before reading `id` in your scripts.
  - `status` is `queued`, `running`, `succeeded`, `failed` or `canceled`.
  - `?wait=N` holds the request up to N seconds (at most 300). If the job is still running you get 202; poll with `curl -s "$MX/v1/jobs/<id>?wait=300"`. Never sleep-loop.
- **Outputs are files** at `outputs[].path`, for example `.mx/jobs/<id>/out/intro.wav`. Read them directly in the workspace, or with `GET $MX/v1/jobs/<id>/outputs/<name>`.
- **Errors** are `application/problem+json` with `errors[]` naming the bad field. A failed job has `error.type` and `error.detail`, and `GET $MX/v1/jobs/<id>/log` gives the tool's log.
- **The `mx` CLI** does the same, with less typing: `mx run voice.piper jobs/voice-input.json --wait`, `mx job <id> --wait`, `mx get job:<id>/intro.wav ./intro.wav`, `mx tools`, `mx contracts`.
  - Inside the container: `docker exec motionex mx ...`.
  - From a checkout of the repo: `node bin/mx.mjs ...`.

## Refs: point at files and earlier outputs
Any input field that takes a file accepts:
- a workspace path: `films/teaser/song.strudel`;
- `job:<id>/<output>`: an output of an earlier job, for example `job:job_01…/intro.wav`;
- `pin:<name>` or `pin:<name>#<output>`: a pinned take or render.

Where a tool takes a *list* of files, an item may be a set: a glob (`stills/*.png`), a whole job (`job:<id>`,
`job:<id>/frame-*.png`) or a pin of one. Where a tool takes a time, it takes seconds or `bar:8`, `beat:12.5`,
`bar:8-1b`, `marker:<id>`, `clip:<id>.end` with a `tempo` or a timeline (`references/api.md`, "Times").

Outputs are **immutable**: a new run never overwrites an old one. Deterministic tools (mix, music, encode, analysis) are **cached**: re-submitting the same input with the same file contents returns the earlier result at once, with `cached_from` set. So re-running a whole chain only redoes what changed. Pass `"cache": "off"` to force a fresh run.

## Chains, and tools of your own
- **Find before you write.** `mx tools --find "<what you want to do>"` (`GET $MX/v1/tools?q=…`) ranks the tools
  against plain words. Much of what looks like a helper script is one tool call: `image.cutout` (key a background,
  split a sheet), `media.motion` (still stretches, jumps, what happens on each beat), `media.ffmpeg` (any filter).
- **Several jobs in a row are a flow**, one JSON file: a step's input uses an earlier step's outputs
  (`"${song/music.wav}"`), results (`"${probe.result.duration_s}"`) or a list (`"each"`), and the service runs the
  steps in order, side by side where it can. `mx flow run flow.json --wait` (`references/api.md`, "Flows").
- **What no tool does becomes a tool**, not a loose script: `mx tool new image.outline` writes a working starter
  in the workspace's `tools/`, where the engine finds it by itself. Leave a note of what was missing with
  `mx gap "<what was needed>"` (`references/extending.md`).

## Keep what the human liked
- **Pin approved work**: `mx pin voice/intro job:<id>/intro.wav`, or `PUT $MX/v1/pins/voice/intro` with `{"ref": "...", "note": "user: love the pause"}`.
  - Re-pinning keeps a history (`GET $MX/v1/pins/voice/intro?history=1`), so rollback is just re-pinning an old ref.
  - Pinning a workspace path freezes a copy, so later edits never change what the pin points to.
- **Piper is non-deterministic.** Every take differs. A take the human liked exists only as its output file, so pin it before you experiment.
- **Offer A/B choices rather than replacing** something the human already heard. In practice "upgrades" (a fancier voice, a busier score, a redesign) were rolled back more than once.
- **Keep a decision log**, `notes.md` in your project: what changed, what the human said, what is settled.

## You cannot hear. They can.
You measure; the human listens. After each audio change:
1. say what you changed and what you measured;
2. say what to listen for;
3. ask ONE specific question ("Is the music too loud under the last line?");
4. make one or two changes per round.

Your "ears" are `audio.loudness`, `audio.levels`, `audio.speech-ratio`, `audio.stats` and `audio.silence`. The human is at `$MX/listen`, the listening room: recent jobs with players, one file with `?ref=<ref>`, A/B with `?compare=<ref>,<ref>`, and a scrubbable live preview with `?page=<workspace .html>&audio=<ref>&timeline=<ref>`. Any workspace file also opens directly at `$MX/w/<path>`, and a shared timeline at `$MX/edit?t=<name>`. When the numbers and the human disagree, the human wins.

The same holds for the look: when the human names a reference look, compare your frames with frames of it, side by side and measured, rather than with your own description of it (`references/grade.md`, "Matching a named look").

## One way to make a film (an example path, not a rule)
Plan first, then make the sound, then make the picture to fit it: sound sets the time, and pictures can be made to any length. `references/workflow.md` explains the order.
1. **Brief and plan**: the story, the length, the platform (shape, any size cap) and the look. These are the human's to
   set. Take them from the request; when it does not say and the work depends on it, ask. Ask a few questions, then write the plan in your notes: what leads (the music or the voice), the sections in order, and per section what is seen, said and heard. Show it before rendering anything slow.
2. **Voice drafts** (when there are words): `voice.phonemize` names and odd words first, then `voice.speak` with provider `piper` (local, free) or `elevenlabs` (acted, paid), and `audio.process` for character (pitch, EQ, speed). The measured lengths tell the plan how much room each line needs. Changing provider keeps the file names and timing fields, so nothing downstream changes.
3. **Music**: look sound names up with `music.sounds`, then write a Strudel song for `music.render` with a marker per section. The result's `markers_found` is the song's form; `stems` renders parts separately for balancing. Check it with `audio.levels` per bar, and settle it before cutting to it.
4. **Timing**: `timeline.layout` turns the form or the takes into scene times and cues (`timeline.json`): scenes in `beats` or `bars` (or `until` a bar) when the music leads, scenes from `lines` when the voice leads. You may also hand-write absolute times. `references/editing.md` has the cutting craft.
5. **Picture**: make the shots the timeline asks for, grade stills as one batch with `image.grade` (`references/grade.md`), and build HTML pages that expose `window.__motion`. Review with `picture.stills` and `image.contact-sheet` BEFORE a full render, and when the human named a look, with its reference frames beside yours.
6. **Sound effects**: recorded sounds with `sfx.search` and `sfx.fetch` (provider `freesound`; licences and credits come with each sound), or synthesized with `sfx.synth`. Take their times from the timeline's events.
7. **Mix**: `audio.mix`. The default is a plain sum; add a preset or explicit options. Check with `audio.loudness`, `audio.speech-ratio` and the mix's `cues` report (each effect against the music at its moment).
8. **Render**: `picture.render` with `audio` set. It encodes once, video and audio together.
9. **Check the encode**: `media.frames` and `media.probe`. For an audio-only change later, `media.mux` the new mix onto the existing video (no new render).
10. **Deliver**: the master, and platform copies from `media.encode` (`fit-size` with `audio: {codec: "copy"}` for Telegram, `instagram-reel`, `web-720p`; `pad` or `vertical-9x16` for a different shape without re-rendering; `video_fx` for a finishing LUT or grain). `picture.render` reports `size_bytes` and `bitrate_k`, so you know at once whether a copy is needed.

Every step is replaceable. A music-only piece, a silent loop, a title card or a pure SFX job are all fine.

## Generated video and spending
- **`video.generate`** makes one clip with a video model, the same fields whichever provider makes it: `minimax`
  (MiniMax H3), `kling`, `seedance`, `openrouter` (many models, one key) or `comfyui` (your own ComfyUI server).
  Prompt, `style`, `camera` moves, a first and last frame, length, resolution. `references/video.md` has the fields,
  previews before finals, continuity between shots and ComfyUI workflows.
- **Paid calls are guarded.** Before a paid provider is called, its expected price is reserved against the
  workspace's budgets (`GET/PUT $MX/v1/spend/budgets`); a call with no room fails with `budget-exceeded` and costs
  nothing. Send `"project": "<id>"` on every job so spending is counted per project, and read `GET $MX/v1/spend`
  for the report. Price a batch from `GET $MX/v1/prices` and tell the human the total before submitting it.

## A timeline the human edits with you
When a human wants to see and shape the cut while you work, keep it as a **timeline** in the service
(`references/timeline.md`): tracks of clips (pages, videos, stills, placeholders, sound) on one time axis.
- **Create it:** `PUT $MX/v1/timelines/<name>`. **Change it:** `POST $MX/v1/timelines/<name>/ops` with small batches
  (`split_clip`, `update_clip`, `add_clip`, ...). Sign each batch with `author` and a `note`.
- **The human sees it live** at `$MX/edit?t=<name>`. They can also scrub, cut, trim, move and lock tracks there.
- **Wait for their changes** with `GET $MX/v1/timelines/<name>?since=<rev>&wait=60`. A locked track is theirs.
- **Engine settings live on it**: a clip's `look` (fit, opacity, position, fades, keyframes), a page's `page` (vars,
  globals), a sound's `mix` (pan, fades, onset, fx), a track's `mix`, and the timeline's `render` (picture, mix, mux,
  delivery). They are the tools' own fields; `GET $MX/v1/timelines/_schema` lists them, and the editor shows them as
  forms.
- **Render it**: `POST $MX/v1/timelines/<name>/plan` shows the jobs, `POST …/render` runs them and the film is the
  record's `output.ref`. A section (`from_s`, `to_s`) or a draft override renders faster.

## Time and cost (rough)
- **Picture**: the container has no GPU. A 22 s 1080p30 canvas page took about 2 minutes with 6 workers (≈5 s of render per second of video); a 30 s 1080×1920 page with five large images, canvas filters and particles took about 4.5 minutes with 4 workers (≈9 s per second). Simple DOM/SVG pages are faster; heavy blur, filters and WebGL slower. Iterate with stills, a 960×540 draft or a `from_s`/`to_s` section, and render the full 1080p once.
- **Music**: a 60–90 s score takes 3–12 minutes to render. Run it while you work on picture.
- **Piper**: seconds per line.
- **Mix and encode**: seconds to a minute; a two-pass delivery encode takes 1–2 minutes.
- **ElevenLabs**: about 1 credit per character on `eleven_v3` (half on `eleven_flash_v2_5`); `result.credits` reports what a job spent. Identical requests reuse the earlier take for free.

## Gotchas
- **Pronunciation**: Piper voices read espeak phonemes, and the `john` voice is British phonemes read by an American speaker. If a name comes out wrong, check it with `voice.phonemize`, then write raw IPA in the text: `"My name is [[ʃˈɒpˌuːə.]]"`. The final punctuation goes INSIDE the brackets.
- **Frames must be reproducible**: animate from the time passed to `seek(t)`. Use no `Math.random()` (use a seeded PRNG), no `Date`, and no free-running CSS animation unless the page uses the WAAPI adapter. Load fonts before setting `ready`.
- **fx chains can clip**: check `peak_db` and the warnings in the results.
- **The mixer default is a plain sum**: 32-bit float, no limiter. Ask for loudness explicitly when you want it.
- **Size caps**: Telegram bots allow 50 MB, and Instagram reels need H.264, a closed GOP and AAC at 48 kHz. Use `media.encode` presets.
- **Music renders take minutes**: render variants in parallel jobs, not in sequence.
- **Read `warnings` on every result.** They carry the facts you cannot see: skipped or transcoded samples, clipping, a babbling Piper line, a clip cut by the mix length, a loudness or true-peak target that was missed.
- **Piper can babble** on one-word lines (one voice made 3.5 s of a single "HA!"). `voice.piper` warns; try another voice.
- **A clip is heard at its onset, not its start.** `audio.process` and `sfx.fetch` report `onset_s`, and `voice.piper` `speech_start_s`. In `audio.mix`, a clip with `land_at` and `onset_s` lands on the moment by itself.
- **A render that succeeded is not yet a render that is right.** `music.render` returns the level of every cycle (`levels`); read it before the cue goes into a mix.

## References
- `references/api.md`: endpoints, job lifecycle, refs, pins, files, errors, and curl and CLI recipes.
- `references/tools.md`: every tool, with fields, defaults and examples (generated live).
- `references/timeline.md`: the shared timeline: the document, edit operations, revisions and conflicts, the editor page, working alongside the human.
- `references/video.md`: generated video (`video.generate` and its providers), previews and finals, budgets and spend, ComfyUI workflows.
- `references/picture.md`: the `__motion` contract, the optional Motion runtime and GSAP, adapters, stills review, fonts, lip sync, "juice".
- `references/voice.md`: providers (`voice.speak`, `voice.list`), voices, speed, IPA and pronunciation, character fx, ElevenLabs direction.
- `references/music.md`: a Strudel cheat sheet, section markers, polyphony, reading the analysis.
- `references/sound.md`: mix options and what real listeners accepted or rejected, loudness targets, recorded and synthesized effects.
- `references/workflow.md`: the order of work: a plan first, then sound, then picture; what to redo when something changes.
- `references/editing.md`: cutting to the form, dialogue cuts, J- and L-cuts, a sound for every shot, cards, endings.
- `references/grade.md`: post-processing and colour: where to grade, protecting lights and subjects, one look across a film, delivery copies.
- `references/pacing.md`: held beats, hits in the silences, comedy timing, cutting on the beat, impacts vs landings, cues on the frame, the rule of three.
- `references/review-and-delivery.md`: review loops, encode presets, platform limits, covers.
- `references/collaboration.md`: briefs, parallel agents (one file per act), decision logs.
- `references/extending.md`: add your own tool (any language), presets and extensions.
- `references/example-tiny-film.md`: a complete 6-second film as a sequence of jobs (copy the shapes).
- Optional, in the repo and not served here: `skill/suggested/beat-film-quality` (quality rules and a gate that measures motion, beat hits and levels of a finished cut) and `skill/suggested/beat-film-workflow` (a working path with checkpoints).
