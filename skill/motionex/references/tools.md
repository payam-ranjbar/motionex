# motionex tools

Every motionex tool takes a JSON object. Any file input is a ref: a workspace path such as `films/a/tone.wav`, `job:<id>/<output-path>` for an output of an earlier job, `pin:<name>` for everything in a pin, or `pin:<name>#<output-path>` for one output of a pin. The service resolves refs to files before the tool runs; write outputs through the tool that produces them. Tools enforce nothing beyond their own parameters: defaults are neutral, and every opinion (ducking, loudness target, fps, size, codec) is an explicit field or a named preset.

## Index

- **sfx.fetch** (contract) — Bring sounds from a library (freesound, or one an extension adds) into the job as WAV files, measured (where the sound starts, its loudest stretch, its peak) and with their licence and attribution, the same fields whichever library they come from.
- **sfx.search** (contract) — Search a sound library (freesound, or one an extension adds) for recorded sound effects and ambiences, and get candidates with their length, licence, author and a preview link, the same fields whichever library answers.
- **video.generate** (contract) — Make one short clip from a prompt, optionally starting from an image (and ending on one), with the same fields and result whichever provider makes it: a vendor API, an aggregator or your own ComfyUI server. Paid calls are reserved against the workspace's budgets first.
- **voice.list** (contract) — List the voices one voice provider can speak with, as {id, name} plus whatever else the provider knows. Pass an id as voice to voice.speak with the same provider.
- **voice.speak** (contract) — Speak voice-over lines with any voice provider (piper: local, elevenlabs: cloud) and get one WAV per line with the same timing fields, so changing provider changes nothing downstream.
- **audio.levels** — RMS, sample peak and ungated LUFS per time window of an audio or video file, using explicit windows, a fixed step, or a musical bar/beat grid.
- **audio.loudness** — Integrated loudness, loudness range, true peak and sample peak of an audio or video file, optionally with a momentary or short-term loudness curve.
- **audio.mix** — Declarative track/bus mixer: places clips sample-accurately on tracks, sums them to an exact length, optional per-track fx, gain automation, level, sidechain and master stage, and an optional per-cue level table. Plain float sum by default.
- **audio.process** — Run an ordered list of processing steps over audio takes: ffmpeg filters, pitch, tempo, gain, silence trim, pause tightening, fades and peak normalisation, written as wav, flac or mp3, with each file's audible onset and peak time.
- **audio.silence** — Finds silences (including leading and trailing) and where speech ends in an audio or video file, using 10 ms windows and a peak threshold.
- **audio.speech-ratio** — How far a voice sits above its background inside the speech band (default 300-3400 Hz), per line or per given window, with the minimum and median ratio.
- **audio.stats** — Peak, RMS, crest, clipping, DC offset, stereo width, band energy, silence percentage and per-cycle loudness of an audio or video file.
- **image.contact-sheet** — Lay images out in a grid so a set of stills can be reviewed at a glance.
- **image.cutout** — Make a flat background transparent and, when asked, split the picture into separate pieces.
- **image.grade** — Colour-grade stills before they go into a page: ordered steps (Lab cast removal, white balance, saturation, tone curve, exposure, clarity, tint inside or outside a subject mask, vignette, .cube LUT), light sources kept on request, an optional glow layer, and before/after numbers.
- **image.matte** — Cut a figure out of an illustration whose background is a soft blurred glow or a flat colour, and return a PNG with alpha. Flood-fills the smooth background, clears glow trapped in small pockets, keeps the largest figure and softens the edge.
- **media.concat** — Join two or more clips: stream copy for sections rendered with identical settings, or the concat filter to re-encode across differing sources.
- **media.encode** — Encode a video with explicit quality, bitrate, size, scaling, padding, picture fx and audio controls, including fit-to-N-MB two-pass encoding and named delivery presets.
- **media.ffmpeg** — Run an ffmpeg command on workspace files.
- **media.frames** — Grab still frames from a video at given times, as PNG or JPEG, optionally scaled to a width, to eyeball or compare an encode.
- **media.motion** — Measure how much a video's picture changes over time: still stretches, jumps, and the change at given moments.
- **media.mux** — Put an audio track onto a video without re-encoding the video: stream-copy the video and encode (or copy) the audio, with an optional audio delay.
- **media.probe** — Inspect a media file with ffprobe: duration, size, format and bit rate plus a typed per-stream summary of codec, dimensions, frame rate, pixel format, colour tags, sample rate and channels.
- **music.render** — Render a Strudel song to audio with the Mucavex engine: seeded deterministic noise, named section markers and the song's form, optional stems of named parts, a tempo override and an analysis report.
- **music.sounds** — List the sounds the Strudel engine knows: name, kind (synth/sample/soundfont) and bank size, plus the bank names usable with .bank().
- **picture.render** — Render an HTML page that exposes window.__motion (ready, seek(t), duration?, size?) to a video, frame by frame, with optional audio muxed in the same pass.
- **picture.stills** — Write still frames of an HTML page that exposes window.__motion (ready, seek(t), duration?, size?) as PNG or JPEG, at the times you ask for.
- **sfx.freesound** — The Freesound provider of sfx.fetch: bring Freesound sounds into a job as WAV files, measured (attack, loudest stretch, peak), with each sound's licence and a ready credit line in credits.json. Needs the freesound_api_key secret file and network access.
- **sfx.freesound-search** — The Freesound provider of sfx.search: search Freesound's recorded sound effects and ambiences, filtered by licence and length, and list candidates with their licence, author and a preview link. Needs the freesound_api_key secret file and network access.
- **sfx.synth** — Synthesize sound effects from a recipe module: a workspace .mjs or the built-in generic recipes. Each sound is finished (trim, fades, normalise), written as a WAV and measured.
- **timeline.layout** — Lay scenes out from voice-over lines, or cut them to a song's form (scenes in beats or bars, or until bar N): cue times, scene lengths, optional beat snapping, music markers, named times and a grid report. Writes timeline.json and dialogue-clips.json.
- **video.comfyui** — The ComfyUI provider of video.generate: run a saved ComfyUI workflow (API format) on your ComfyUI server as an HTTP API, with the prompt, images, seed and length filled in, and get the clip back. Needs the comfyui_url secret file.
- **video.kling** — The Kling provider of video.generate: Kling 4.0, 3.0 and 2.x clips from a prompt, a first frame or first and last frames, on Kling's API-key API. Needs the kling_api_key secret file.
- **video.minimax** — The MiniMax provider of video.generate: MiniMax H3 (Hailuo 3) clips from a prompt, a first frame or first and last frames, 4 to 15 s, with sound by default. Needs the minimax_api_key secret file.
- **video.openrouter** — The OpenRouter provider of video.generate: many video models behind one key (MiniMax Hailuo, Seedance, Veo, Wan, Runway...), with the real cost of every job reported back. Needs the openrouter_api_key secret file.
- **video.seedance** — The Seedance provider of video.generate: ByteDance Seedance 2.x clips (24 fps, with sound) from a prompt, a first frame or first and last frames, on BytePlus ModelArk. Needs the ark_api_key secret file.
- **voice.elevenlabs** — The ElevenLabs provider of voice.speak: speak lines with an ElevenLabs voice to one WAV per line (plus the original MP3), with speech-start/end times. Needs the elevenlabs_api_key secret file and network access.
- **voice.elevenlabs-voices** — The ElevenLabs provider of voice.list: the voices the key can use, or a catalogue of premade voices when the key may not list them. Needs the elevenlabs_api_key secret file and network access.
- **voice.phonemize** — Show how a Piper voice will pronounce text as IPA, sentence by sentence, without synthesizing any audio. Use it to check a name, write [[raw phonemes]] lines, or debug odd pronunciation.
- **voice.piper** — The Piper provider of voice.speak. Synthesize voice-over lines to 16-bit mono WAV files with a local Piper voice, one file per line, with per-line speech-start/end times and a warning when Piper babbles.
- **voice.piper-voices** — The Piper provider of voice.list: the Piper voices installed in the voice folders, with language, quality, sample rate and speaker count.

# Contracts

A contract is one capability with several providers (voice.speak: piper or elevenlabs). Submit a job with the contract as the tool and pick the provider in the input: `{"tool": "voice.speak", "input": {"provider": "piper", ...}}`. Every provider takes the contract fields below with the same meaning and returns the same result fields, so switching provider changes nothing downstream; each provider's own tool (listed) documents its extra fields.

## sfx.fetch (contract)

**Fetch recorded sound effects (any library provider)**: Bring sounds from a library (freesound, or one an extension adds) into the job as WAV files, measured (where the sound starts, its loudest stretch, its peak) and with their licence and attribution, the same fields whichever library they come from.

Submit {"tool": "sfx.fetch", "input": {"provider": "freesound", "sounds": [{"id": "442773", "name": "splash"}]}} and the service runs the provider's own tool. Find ids with the sfx.search contract. Each sound becomes <name>.wav, and credits.json lists every sound's licence and attribution so the credits of a film can be written from it. The measurements help placement: put a hit so its `onset_s` lands on the cut, and start a texture or an ambience from its `loudest_s` so the busiest part plays under the shot. Each provider's tool documents what it downloads (an original or a preview) and its own fields.

providers: freesound → sfx.freesound · version 1.0.0

outputs: One <name>.wav per sound (PCM WAV) and credits.json. A provider may add files.

| field | type | required | default | description |
| --- | --- | --- | --- | --- |
| provider | string | yes |  | Which library the ids come from: freesound (Freesound, needs its API key), or a provider an extension adds. GET /v1/contracts/sfx.fetch lists them and whether each can run here. |
| sounds | array | yes |  | The sounds to fetch, in order. A sound is the library's id as a string (the file gets a name built from the id) or {id, name}. |
| sounds[] |  |  |  |  |
| licenses | array |  |  | Refuse any sound whose licence is not one of these codes: cc0, by, by-nc, sampling+. The job then fails with invalid-input naming the sound and its licence, before anything is downloaded. Omit to accept every licence (the result still reports each one). |
| licenses[] | enum |  |  | A licence code. |

### Example: Two sounds from Freesound, public domain only

```json
{
  "tool": "sfx.fetch",
  "input": {
    "provider": "freesound",
    "sounds": [
      {
        "id": "442773",
        "name": "splash"
      },
      "188210"
    ],
    "licenses": [
      "cc0"
    ]
  }
}
```

## sfx.search (contract)

**Search recorded sound effects (any library provider)**: Search a sound library (freesound, or one an extension adds) for recorded sound effects and ambiences, and get candidates with their length, licence, author and a preview link, the same fields whichever library answers.

Submit {"tool": "sfx.search", "input": {"provider": "freesound", "query": "rain on a tent"}} and the service runs the provider's own tool with the rest of the input. Every provider takes the fields below with the same meaning and may take its own (sorting, raw filters). Pick sounds from the result and bring them in with the sfx.fetch contract, which converts them to WAV, measures them and keeps their credits. Licences differ per sound: read `license` before using one, and keep the attribution a licence asks for.

providers: freesound → sfx.freesound-search · version 1.0.0

outputs: No files: the result lists the candidates.

| field | type | required | default | description |
| --- | --- | --- | --- | --- |
| provider | string | yes |  | Which library to search: freesound (Freesound, needs its API key), or a provider an extension adds. GET /v1/contracts/sfx.search lists them and whether each can run here. |
| query | string | yes |  | What to look for, in plain words, for example "wooden door creak" or "small classroom murmur". |
| limit | integer |  |  | How many candidates to return at most. Providers apply their own default. |
| min_seconds | number |  |  | Keep only sounds at least this long. Omit for no lower bound. |
| max_seconds | number |  |  | Keep only sounds at most this long. Omit for no upper bound. |
| licenses | array |  |  | Keep only sounds under these licences, as short codes: cc0 (public domain), by (attribution), by-nc (attribution, non-commercial), sampling+ (Creative Commons Sampling Plus). Omit to see every licence the library has. |
| licenses[] | enum |  |  | A licence code. |

### Example: Public-domain door creaks under 5 seconds

```json
{
  "tool": "sfx.search",
  "input": {
    "provider": "freesound",
    "query": "wooden door creak",
    "max_seconds": 5,
    "licenses": [
      "cc0"
    ],
    "limit": 10
  }
}
```

## video.generate (contract)

**Generate a video clip with a model (any provider)**: Make one short clip from a prompt, optionally starting from an image (and ending on one), with the same fields and result whichever provider makes it: a vendor API, an aggregator or your own ComfyUI server. Paid calls are reserved against the workspace's budgets first.

Submit {"tool": "video.generate", "input": {"provider": "kling", "prompt": "...", "seconds": 5}} and the service runs the provider's own tool (GET /v1/contracts/video.generate lists them and whether each can run here). One job makes one clip, <name>.mp4. Generation is slow (one to several minutes) and paid: before the provider is called, the expected price is reserved against the workspace's spending budgets (GET /v1/spend/budgets); a call no budget has room for fails with budget-exceeded and costs nothing. The result's `cost` says what the call cost and whether that amount is the provider's own figure or an estimate from prices/<provider>.json. A task that was paid for but not fetched (a restart, a canceled job, a failed download) is fetched again without a new charge by submitting the same input with `task_id`. Identical requests reuse the earlier clip by default; submit with cache "off" for a new take. The camera: providers with a camera field use it, the others write the moves into the prompt; the result's `camera_applied` says which.

providers: comfyui → video.comfyui (unavailable: secret "comfyui_url" is missing (file comfyui_url in the secrets dir)) · kling → video.kling (unavailable: secret "kling_api_key" is missing (file kling_api_key in the secrets dir)) · minimax → video.minimax (unavailable: secret "minimax_api_key" is missing (file minimax_api_key in the secrets dir)) · openrouter → video.openrouter (unavailable: secret "openrouter_api_key" is missing (file openrouter_api_key in the secrets dir)) · seedance → video.seedance (unavailable: secret "ark_api_key" is missing (file ark_api_key in the secrets dir)) · version 1.0.0

outputs: <name>.mp4 (the clip as the provider made it). A provider may add files.

| field | type | required | default | description |
| --- | --- | --- | --- | --- |
| provider | string | yes |  | Who makes the clip: minimax (MiniMax H3), kling, seedance (BytePlus ModelArk), openrouter (many models, one key), comfyui (your ComfyUI server), or a provider an extension adds. GET /v1/contracts/video.generate lists them and whether each can run here. |
| prompt | string | yes |  | What happens in the shot: subject, action, setting, light. May be empty when an image leads (image-to-video). |
| style | string |  |  | The look, kept apart from the prompt so every shot of a project can share it (for example a project's art direction). Added to the prompt as "Style: ...". |
| negative_prompt | string |  |  | What to keep out of the shot. Providers that have no such field add a warning and ignore it. |
| image | ref |  |  | The first frame (image-to-video): a workspace PNG or JPEG, or a job:/pin: ref, for example a graded still or the last frame of the previous shot. |
| end_image | ref |  |  | The last frame, for providers that can end on one (first-and-last-frame). Needs `image`. |
| seconds | number |  |  | Length of the clip. Each provider accepts only some lengths (often 5 or 10, or 6 or 10); its tool says which, and the result's `seconds` is what came back. |
| aspect | string |  |  | Shape, for example 16:9, 9:16 or 1:1. With `image`, most providers follow the image's shape instead. |
| resolution | string |  |  | Resolution class, for example 480p, 720p, 768p, 1080p, 2k or 4k. Each provider accepts only some, per model; its tool says which. |
| model | string |  |  | The provider's model id. Each provider has its own default; its tool lists the ids it knows. |
| camera | array |  |  | Camera moves, in order: static, truck-left, truck-right, pan-left, pan-right, push-in, pull-out, pedestal-up, pedestal-down, tilt-up, tilt-down, zoom-in, zoom-out, shake, tracking. |
| camera[] | enum |  |  | One camera move. |
| seed | integer |  |  | Seed, for providers that take one (a warning otherwise). The same seed and input is not a promise of the same clip with every provider. |
| audio | boolean |  |  | Ask for sound with the picture, for models that can make it (a warning otherwise). |
| name | string |  |  | Output file name without .mp4. |
| max_usd | number |  |  | The most this call may cost. The job fails before any call when the price passes it, and when the provider's price table has no rule for this call, this is the amount reserved. |
| task_id | string |  |  | Fetch an earlier task of this provider instead of starting a new one: no new charge. Its id is in the earlier job's log, result or error. |

### Example: A 5 s shot from a prompt, with a slow push-in

```json
{
  "tool": "video.generate",
  "input": {
    "provider": "kling",
    "prompt": "A lighthouse on a cliff at dusk, waves breaking below",
    "seconds": 5,
    "aspect": "9:16",
    "camera": [
      "push-in"
    ],
    "max_usd": 1
  }
}
```

### Example: Animate a graded still (image-to-video) with a style shared by the project

```json
{
  "tool": "video.generate",
  "input": {
    "provider": "minimax",
    "prompt": "She turns towards the window",
    "image": "projects/upstairs/stills/s04.png",
    "style": "35mm film, soft tungsten light",
    "seconds": 6,
    "name": "s04"
  }
}
```

### Example: Fetch a task that was paid for but not downloaded

```json
{
  "tool": "video.generate",
  "input": {
    "provider": "kling",
    "prompt": "A lighthouse on a cliff at dusk, waves breaking below",
    "task_id": "8590a1c3"
  }
}
```

## voice.list (contract)

**List voices (any voice provider)**: List the voices one voice provider can speak with, as {id, name} plus whatever else the provider knows. Pass an id as voice to voice.speak with the same provider.

Submit {"tool": "voice.list", "input": {"provider": "piper"}}. Piper lists the installed voice files; ElevenLabs asks the API and, when the key may not list voices (a text-to-speech-only key), returns the built-in catalogue of premade voices with a warning.

providers: elevenlabs → voice.elevenlabs-voices · piper → voice.piper-voices · version 1.0.0

| field | type | required | default | description |
| --- | --- | --- | --- | --- |
| provider | string | yes |  | Which provider's voices: piper, elevenlabs, or a provider an extension adds. |
| search | string |  |  | Keep only voices whose id, name or labels contain this text (case-insensitive). |

### Example: Installed Piper voices

```json
{
  "tool": "voice.list",
  "input": {
    "provider": "piper"
  }
}
```

### Example: ElevenLabs voices named like George

```json
{
  "tool": "voice.list",
  "input": {
    "provider": "elevenlabs",
    "search": "george"
  }
}
```

## voice.speak (contract)

**Speak lines (any voice provider)**: Speak voice-over lines with any voice provider (piper: local, elevenlabs: cloud) and get one WAV per line with the same timing fields, so changing provider changes nothing downstream.

Submit {"tool": "voice.speak", "input": {"provider": "piper", ...}} and the service runs the provider's own tool (voice.piper, voice.elevenlabs, or one an extension adds) with the rest of the input. Every provider takes the fields below with the same meaning and may take its own as well: Piper's length_scale or noise_scale, ElevenLabs' model, stability or seed. Each provider's tool documents those fields. List voice ids with the voice.list contract.

providers: elevenlabs → voice.elevenlabs · piper → voice.piper · version 1.0.0

outputs: One <name>.wav per line (PCM WAV). A provider may add files, for example ElevenLabs keeps its original <name>.mp3.

| field | type | required | default | description |
| --- | --- | --- | --- | --- |
| provider | string | yes |  | Which provider speaks: piper (local Piper TTS) or elevenlabs (ElevenLabs, needs its key), or a provider an extension adds. GET /v1/contracts/voice.speak lists them and whether each can run here. |
| voice | string | yes |  | The provider's voice id: a Piper voice name such as en_US-john-medium, or an ElevenLabs voice id such as JBFqnCBsd6RMkjVDRZzb. The voice.list contract lists them. |
| lines | array | yes |  | The lines to speak, in order; each becomes its own WAV file. A line is a plain string (it gets the name line-001, line-002, ...) or {text, name}. |
| lines[] |  |  |  |  |
| speed | number |  |  | Speaking rate: 1 is the voice's own pace, 1.1 is 10% faster, 0.9 slower. Omit to keep the provider's default. Providers may accept a narrower range (ElevenLabs: 0.7 to 1.2). |
| speech_end_threshold_db | number |  |  | Level (dBFS) below which a sample counts as silence when measuring speech_start_s and speech_end_s. Providers default to -40. |

### Example: Two lines with a local Piper voice

```json
{
  "tool": "voice.speak",
  "input": {
    "provider": "piper",
    "voice": "en_US-john-medium",
    "lines": [
      "Hello there.",
      "This is motionex."
    ]
  }
}
```

### Example: The same lines with an ElevenLabs voice, acted

```json
{
  "tool": "voice.speak",
  "input": {
    "provider": "elevenlabs",
    "voice": "JBFqnCBsd6RMkjVDRZzb",
    "lines": [
      {
        "text": "[warmly] Hello there.",
        "name": "hello"
      },
      "This is motionex."
    ],
    "model": "eleven_v3",
    "stability": 0.5
  }
}
```

# Tools

## audio.levels

**Levels by time window**: RMS, sample peak and ungated LUFS per time window of an audio or video file, using explicit windows, a fixed step, or a musical bar/beat grid.

Analysis only. Windows come from an explicit list, a step in seconds or a bar/beat grid. String times (scene ids, cues, bar:n, beat:n) resolve against a timeline JSON using the same grammar as timeline.layout. Silence is reported as null, never -Infinity.

class: audio · deterministic: yes · cache: auto · version 1.1.0

| field | type | required | default | description |
| --- | --- | --- | --- | --- |
| input | ref | yes |  | Audio or video file to measure: a workspace path, job:<id>/<output> or pin:<name>. |
| timeline | ref |  |  | Optional timeline JSON (a timeline.layout result or a timeline/1 document) used to resolve string times in `windows`. Times as strings: a scene id or "scene#cue[.end]" (a timeline.layout result), "marker:<id>" or "clip:<id>[.end]" (a timeline/1 document), "bar:<n>" or "beat:<n>" (0-based, may be fractional: bar:17.25), each with an optional offset in seconds (+0.5) or beats (-1b). |
| tempo | object |  |  | A tempo for bar:, beat: and beat-offset times, given here instead of (or over) the `grid` of `timeline`. With it those times need no timeline file. |
| tempo.bpm | number | yes |  | Beats per minute. |
| tempo.beats_per_bar | number |  |  | Beats in a bar. Omit for the timeline's value, or 4. |
| tempo.offset_s | number |  |  | Where bar 0 falls, in seconds. Omit for the timeline's value, or 0. |
| windows | array |  |  | Explicit windows. Each is measured over [from, to). |
| windows[].name | string |  |  | Optional label copied into the result row. |
| windows[].from | number\|string | yes |  | Window start: seconds or a timespec (scene id, cue, bar:n, beat:n). |
| windows[].to | number\|string | yes |  | Window end: seconds or a timespec (scene id, cue, bar:n, beat:n). |
| step_s | number |  |  | Window length in seconds: [0,s), [s,2s), ... The last window is cut at the duration. |
| grid | object |  |  | Musical windows starting at offset_s, one per bar (default) or beat. |
| grid.bpm | number | yes |  | Tempo in beats per minute. |
| grid.beats_per_bar | integer |  | 4 | Beats in a bar. |
| grid.offset_s | number |  | 0 | Seconds before the first window starts. |
| grid.per | enum |  | "bar" | Window length: one bar or one beat. |
| (one of) |  |  |  | windows \| step_s \| grid |

### Example: One-second windows of a 3 s tone

```json
{
  "input": "tone.wav",
  "step_s": 1
}
```

### Example: Windows on a beat grid

```json
{
  "input": "tone.wav",
  "grid": {
    "bpm": 120,
    "per": "beat"
  }
}
```

### Example: Named window from a timeline

```json
{
  "input": "tone.wav",
  "timeline": "timeline.json",
  "windows": [
    {
      "name": "scene-a",
      "from": "a",
      "to": "a+1"
    }
  ]
}
```

## audio.loudness

**Loudness (EBU R128)**: Integrated loudness, loudness range, true peak and sample peak of an audio or video file, optionally with a momentary or short-term loudness curve.

Measures the first audio stream with ffmpeg's ebur128 filter. Use it to check a mix against a platform target (for example -16 or -14 LUFS), to compare takes, or to find loud moments with the curve. It measures; it never changes anything.

class: audio · deterministic: yes · cache: auto · version 1.0.0

| field | type | required | default | description |
| --- | --- | --- | --- | --- |
| input | ref | yes |  | Audio or video file: a workspace path, job:<id>/<output> or pin:<name>. The first audio stream is measured. |
| curve | object |  |  | Also return a loudness curve. Omit for the summary only. |
| curve.window | enum |  | "momentary" | momentary = 400 ms window, short-term = 3 s window (EBU R128). |
| curve.step_s | number |  | 0.1 | Seconds between curve points. |

### Example: Summary of a file

```json
{
  "input": "tone.wav"
}
```

### Example: Momentary curve every 0.5 s

```json
{
  "input": "tone.wav",
  "curve": {
    "step_s": 0.5
  }
}
```

## audio.mix

**Mix (tracks, buses, pan)**: Declarative track/bus mixer: places clips sample-accurately on tracks, sums them to an exact length, optional per-track fx, gain automation, level, sidechain and master stage, and an optional per-cue level table. Plain float sum by default.

Sums audio clips on named tracks to an exact length. Processing order: (1) track_defaults are merged under each track with the same name; (2) every clip's `at` or `land_at` and every automation point's `at` is resolved (seconds or a timespec against `timeline`), and a clip placed with `land_at` gets its real start, read offset and length; (3) each distinct (src, offset_s, duration_s, fx) is decoded once; (4) optional per-clip leveling; (5) per clip gain, linear fades, the pan law, then mix at its sample position; (6) track fx; (7) track gain_db; (8) optional track `automation` (a gain curve in dB, ramped linearly between its points); (9) optional track `level` (measured after the automation); (10) optional sidechains; (11) mute; (12) bus fx and gain, then the master sum = buses + tracks without a bus; (13) optional master fx/gain/loudness; (14) fit to N samples and write; (15) optional `cues` table, measured on the stems (the tracks after steps 6-10). N = round(duration_s*sample_rate) or the latest clip end. A clip is placed by its start (`at`) or by the moment its sound is heard (`land_at` with `onset_s`: the clip starts early by the lead-in before the onset, and its `duration_s` is counted from the onset). A clip that runs past N is cut at N (a fade-out ends at the cut); a warning names it, with the seconds cut, only when the cut-off part peaks above -50 dBFS after the clip gain, so a file that runs on into silence is not reported. Defaults are neutral: no ducking, no normalisation, no limiter, no automation, no cue table; the default output is 32-bit float WAV so a sum above 0 dBFS does not clip. Pan law: mono into stereo is equal-power. Pan 0 gives 0.7071 per channel (matching ffmpeg's mono upmix); stereo into stereo at pan 0 is the identity; into mono a stereo clip becomes (L+R)/2 and pan is ignored.

class: audio · deterministic: yes · cache: auto · version 1.3.0 · presets: dialogue-anchored, ducked-bed

| field | type | required | default | description |
| --- | --- | --- | --- | --- |
| preset | string |  |  | Optional named mix preset; its settings are merged under this request (the request wins). |
| sample_rate | integer |  | 48000 | Mix sample rate in Hz. Default 48000. |
| channels | enum |  | 2 | Output channel count: 1 (mono) or 2 (stereo). Default 2. |
| duration_s | number |  |  | Exact output length in seconds (rounded to whole samples). Omit to use the end of the latest clip. |
| timeline | ref |  |  | Optional timeline JSON: a timeline.layout result or a timeline/1 document (a project's timeline.json). Times as strings: a scene id or "scene#cue[.end]" (a timeline.layout result), "marker:<id>" or "clip:<id>[.end]" (a timeline/1 document), "bar:<n>" or "beat:<n>" (0-based, may be fractional: bar:17.25), each with an optional offset in seconds (+0.5) or beats (-1b). bar:, beat: and beat offsets need a grid: the timeline's, or `tempo`. |
| tempo | object |  |  | A tempo for bar:, beat: and beat-offset times, given here instead of (or over) the `grid` of `timeline`. With it those times need no timeline file. |
| tempo.bpm | number | yes |  | Beats per minute. |
| tempo.beats_per_bar | number |  |  | Beats in a bar. Omit for the timeline's value, or 4. |
| tempo.offset_s | number |  |  | Where bar 0 falls, in seconds. Omit for the timeline's value, or 0. |
| track_defaults | object |  |  | Per-track-name settings merged UNDER each track with that name (the request's track wins). Presets use this. |
| tracks | array | yes |  | Tracks to sum. Each track holds clips and is processed independently. |
| tracks[] |  |  |  |  |
| buses | array |  |  | Named sub-mixes. Tracks with `bus` sum here before the buses are summed into the master. |
| buses[].name | string | yes |  | Bus name referenced by tracks[].bus. |
| buses[].gain_db | number |  | 0 | Bus fader in dB, applied after the bus fx. Default 0. |
| buses[].fx | string |  |  | Optional ffmpeg -af chain applied to the summed bus (for example "volume=6dB"). |
| sidechain | array |  |  | Optional sidechain compressors. Each one ducks `target` using `key` as the trigger. Omit for no ducking. |
| sidechain[].target | string | yes |  | Track name to compress. |
| sidechain[].key | string | yes |  | Track name whose signal triggers the compressor. |
| sidechain[].threshold | number |  | 0.02 | Detector threshold (linear, 0..1). Default 0.02. |
| sidechain[].ratio | number |  | 6 | Compression ratio. Default 6. |
| sidechain[].attack_ms | number |  | 20 | Attack time in milliseconds. Default 20. |
| sidechain[].release_ms | number |  | 400 | Release time in milliseconds. Default 400. |
| sidechain[].knee | number |  | 2.8 | Soft knee. Default 2.8. |
| sidechain[].makeup | number |  | 1 | Makeup gain (linear). Default 1. |
| sidechain[].lookahead_s | number |  | 0 | Seconds the key is advanced to look ahead. Default 0. |
| master | object |  |  | Final stage. Absent, or neutral (no fx, gain_db 0, no loudness), means the mix is not touched. |
| master.gain_db | number |  | 0 | Master gain in dB. Default 0. |
| master.fx | string |  |  | Optional master ffmpeg -af chain. |
| master.loudness | object |  |  | Optional loudness target for the master stage. |
| master.loudness.target_lufs | number | yes |  | Target integrated loudness in LUFS. |
| master.loudness.true_peak_db | number |  | -1.5 | True-peak ceiling in dBTP. Default -1.5. |
| master.loudness.method | enum |  | "gain+limiter" | How to reach the target: a measured gain plus limiter, or ffmpeg loudnorm. Default "gain+limiter". |
| master.loudness.lra | number |  | 11 | Loudness range target in LU (loudnorm). Default 11. |
| output | object |  |  | Output files. |
| output.name | string |  | "mix.wav" | Output file name. Default "mix.wav". |
| output.format | enum |  | "wav32f" | Output WAV encoding: 32-bit float (no clipping), 24-bit or 16-bit. Default "wav32f". |
| output.stems | boolean |  | false | Also write stems/<track>.wav (32-bit float) for every track, after its fx, gain_db, automation, level and sidechains and before the bus. Default false. |
| output.preview_mp3 | boolean |  | false | Also write a 192 kbps preview.mp3. Default false. |
| cues | object |  |  | Optional per-cue level table: for every clip of `tracks`, the level of its track over the clip's window next to the level of `reference` over the same window, measured on the stems (after the track fx, gain_db, automation, level and sidechains). A level is the K-weighted loudness of the window without gating (BS.1770 weighting, in LUFS); ratio_db = level_db - reference_db, so a positive ratio means the cue sits over the reference. report.json gets `cues` (one row per clip: track, clip index, name, at, end, level_db, reference_db, ratio_db; null where a window is empty or silent; plus land_at, the mix time its onset is heard, for a clip placed with `land_at` or giving `onset_s`) and `cues_summary` (per track: clips, min, median and max ratio_db); the result gets `cues_summary`, and `cues` too when there are at most 100 rows. Omit for no table. |
| cues.reference | string | yes |  | Track to compare every cue against, usually the music. Must name a track. |
| cues.tracks | array |  |  | Tracks whose clips get one row each, in this order. Omit for every track except the reference. |
| cues.tracks[] | string |  |  |  |
| cues.window | enum |  | "audible" | The window measured for each clip: "audible" is the heard part of the clip (cut at the mix end) without its leading and trailing parts more than 30 dB under the clip's own peak (after its gain and fades); "clip" is the whole heard part. Rows report the window as at/end in mix seconds, from the clip's real position however it was placed. Default "audible". |

### Example: Two sine clips on one track

```json
{
  "duration_s": 1,
  "tracks": [
    {
      "name": "tone",
      "clips": [
        {
          "src": "a.wav",
          "at": 0
        },
        {
          "src": "b.wav",
          "at": 0.5
        }
      ]
    }
  ]
}
```

### Example: Dialogue over music (two tracks, fixed length)

```json
{
  "duration_s": 2,
  "tracks": [
    {
      "name": "dialogue",
      "clips": [
        {
          "src": "vo.wav",
          "at": 0.25,
          "fade_in_s": 0.02,
          "fade_out_s": 0.05
        }
      ]
    },
    {
      "name": "music",
      "gain_db": -12,
      "clips": [
        {
          "src": "bed.wav",
          "at": 0
        }
      ]
    }
  ]
}
```

### Example: Gain automation: the music dips 12 dB for a middle section, with ramps in and out

```json
{
  "duration_s": 4,
  "tracks": [
    {
      "name": "music",
      "automation": [
        {
          "at": 1,
          "gain_db": 0
        },
        {
          "at": 1.5,
          "gain_db": -12
        },
        {
          "at": 2.5,
          "gain_db": -12
        },
        {
          "at": 3,
          "gain_db": 0
        }
      ],
      "clips": [
        {
          "src": "bed.wav",
          "at": 0
        }
      ]
    }
  ]
}
```

### Example: Per-cue level table: where each sound effect sits against the music

```json
{
  "duration_s": 2,
  "cues": {
    "reference": "music"
  },
  "tracks": [
    {
      "name": "music",
      "clips": [
        {
          "src": "bed.wav",
          "at": 0
        }
      ]
    },
    {
      "name": "sfx",
      "clips": [
        {
          "src": "hit.wav",
          "at": 0.5,
          "name": "hit-1"
        },
        {
          "src": "hit.wav",
          "at": 1.2,
          "gain_db": -9,
          "name": "hit-2"
        }
      ]
    }
  ]
}
```

### Example: Land a sound on a moment: the hit starts 0.25 s into its file and is heard at 1.0 s for 0.2 s

```json
{
  "duration_s": 2,
  "tracks": [
    {
      "name": "music",
      "clips": [
        {
          "src": "bed.wav",
          "at": 0
        }
      ]
    },
    {
      "name": "sfx",
      "clips": [
        {
          "src": "hit.wav",
          "land_at": 1,
          "onset_s": 0.25,
          "duration_s": 0.2,
          "name": "hit"
        }
      ]
    }
  ]
}
```

## audio.process

**Process audio (pitch, tempo, trim, fades)**: Run an ordered list of processing steps over audio takes: ffmpeg filters, pitch, tempo, gain, silence trim, pause tightening, fades and peak normalisation, written as wav, flac or mp3, with each file's audible onset and peak time.

The voice-fx and cleanup pass, for one file or a batch of takes. Each step does exactly one thing and the steps run in the order given, so a take can be pitched down for a deeper voice, its long pauses tightened, its edges faded and its peak normalised in one job. With no steps and no conversion options a file is only re-encoded. Presets such as deep-hero carry a whole named chain; a request's own steps replace a preset's steps. A step that needs real DSP is an ffmpeg chain, so it appears in the result's chain list in the order it ran; gain, trim, tightening, fades and normalisation are done in memory and do not add a chain. Every output reports `onset_s` (where the file first becomes audible, at or above -30 dBFS, or null when silent) and `peak_at_s` (the time of the sample peak), so a cue can be lined up on the frame where the sound actually starts. Nothing is enforced: no normalisation, no trimming, no resampling unless asked.

class: audio · deterministic: yes · cache: auto · version 1.1.0 · presets: deep-hero, uncanny-villain

| field | type | required | default | description |
| --- | --- | --- | --- | --- |
| inputs | array | yes |  | Audio files to process, in order. Each becomes one output; the same stem twice gets a -2/-3 suffix. |
| inputs[] | ref |  |  | One audio file: a workspace path, job:<id>/<output> or pin:<name>. Its first audio stream is processed. |
| preset | string |  |  | Name of a preset under presets/audio-process/ (deep-hero, uncanny-villain) whose values are merged under this request. Your own fields win; your own steps replace the preset's steps. |
| steps | array |  | [] | Processing steps, applied in order. Each step object holds exactly one operation. Empty means: just decode and re-encode. |
| steps[].filter | string |  |  | An ffmpeg -af chain applied as-is, e.g. "highpass=f=90,acompressor=threshold=0.06" or "bass=g=5:f=110,volume=6dB". File-reading filters (movie, amovie, sendcmd, zmq) are refused. |
| steps[].pitch_semitones | number |  |  | Shift the pitch by this many semitones (negative = deeper) while keeping the duration. Runs as asetrate + aresample + atempo. |
| steps[].tempo | number |  |  | Speed factor with the pitch kept: 2 plays twice as fast, 0.5 half as fast. Duration is divided by it. |
| steps[].gain_db | number |  |  | Multiply the amplitude by this many dB (positive louder, negative quieter). No limiter: integer output formats clip above 0 dBFS. |
| steps[].trim_silence | object |  |  | Remove leading and/or trailing audio below threshold_db, judged by the peak over all channels, keeping keep_s of it. |
| steps[].trim_silence.threshold_db | number |  | -50 | Frames whose peak over all channels is at or below this dBFS count as silence. |
| steps[].trim_silence.start | boolean |  | true | Trim the silent head of the file. |
| steps[].trim_silence.end | boolean |  | true | Trim the silent tail of the file. |
| steps[].trim_silence.keep_s | number |  | 0.03 | Seconds of the silence to keep at each trimmed edge (30 ms by default). |
| steps[].tighten_pauses | object |  |  | Shorten every internal pause longer than max_pause_s to exactly max_pause_s, keeping half of it on each side of the cut. Leading and trailing silence are left alone. |
| steps[].tighten_pauses.max_pause_s | number | yes |  | Longest pause to keep, in seconds. Every longer internal silence is cut down to this. Required. |
| steps[].tighten_pauses.threshold_db | number |  | -40 | A window is silent when its peak over all channels is below this dBFS. |
| steps[].tighten_pauses.window_ms | number |  | 10 | Length of the analysis window in milliseconds. 10 ms is the dialogue-editor default. |
| steps[].fade_in_s | number |  |  | Linear fade in from silence over this many seconds at the start. |
| steps[].fade_out_s | number |  |  | Linear fade out to silence over this many seconds at the end. |
| steps[].normalize_peak_db | number |  |  | Scale the whole file so its absolute sample peak lands exactly at this dBFS (0 = full scale). Rounded/actual peak may differ by the rounding of the output format. |
| format | enum |  | "wav" | Output format: wav = 16-bit, wav24, wav32f = 32-bit float (no clipping), flac, mp3 (192 kbit/s). |
| sample_rate | integer |  |  | Convert the output to this sample rate in Hz. Omit to keep the input rate. |
| channels | enum |  |  | Convert the output to this channel count (1 = mono, 2 = stereo). Omit to keep the input's channel count. |

### Example: Pitch down 2.6 semitones and tighten long pauses

```json
{
  "inputs": [
    "take.wav"
  ],
  "steps": [
    {
      "pitch_semitones": -2.6
    },
    {
      "tighten_pauses": {
        "max_pause_s": 0.35
      }
    }
  ]
}
```

### Example: Deep hero voice preset, mono 48 kHz output

```json
{
  "inputs": [
    "take.wav"
  ],
  "preset": "deep-hero",
  "channels": 1,
  "sample_rate": 48000
}
```

## audio.silence

**Silence map**: Finds silences (including leading and trailing) and where speech ends in an audio or video file, using 10 ms windows and a peak threshold.

Decodes the first audio stream at its native rate and channel count and reports every run of near-silent 10 ms windows at least min_duration_s long, plus leading_s (a silence starting at 0), trailing_s (a silence ending at the file end) and speech_end_s (the last sample above -40 dBFS plus a 30 ms tail). Use it to trim dead air, place voice-over or find gaps. It measures; it never changes anything.

class: audio · deterministic: yes · cache: auto · version 1.0.0

| field | type | required | default | description |
| --- | --- | --- | --- | --- |
| input | ref | yes |  | Audio or video file: a workspace path, job:<id>/<output> or pin:<name>. The first audio stream is analysed at its native rate and channel count. |
| threshold_db | number |  | -50 | A 10 ms window counts as silent when its peak absolute sample over all channels is below this dBFS level. |
| min_duration_s | number |  | 0.1 | Shortest silence to report, in seconds. Shorter runs are ignored. |

### Example: Silence map of a tone with gaps

```json
{
  "input": "clip.wav"
}
```

## audio.speech-ratio

**Speech-to-background ratio**: How far a voice sits above its background inside the speech band (default 300-3400 Hz), per line or per given window, with the minimum and median ratio.

Both signals are downmixed to mono at 48 kHz and band-limited with one RBJ high-pass and one RBJ low-pass. 100 ms frames whose band-limited voice power is below -45 dBFS are dropped, then voice, background and their ratio are averaged over the same frames. Analysis only; it changes nothing.

class: audio · deterministic: yes · cache: auto · version 1.1.0

| field | type | required | default | description |
| --- | --- | --- | --- | --- |
| voice | ref | yes |  | Voice (dialogue) file: a workspace path, job:<id>/<output> or pin:<name>. |
| background | ref | yes |  | Background (music, ambience) file, on the same timeline as the voice. |
| timeline | ref |  |  | Optional timeline JSON (a timeline.layout result or a timeline/1 document) used to resolve string times in `windows`. Times as strings: a scene id or "scene#cue[.end]" (a timeline.layout result), "marker:<id>" or "clip:<id>[.end]" (a timeline/1 document), "bar:<n>" or "beat:<n>" (0-based, may be fractional: bar:17.25), each with an optional offset in seconds (+0.5) or beats (-1b). |
| tempo | object |  |  | A tempo for bar:, beat: and beat-offset times, given here instead of (or over) the `grid` of `timeline`. With it those times need no timeline file. |
| tempo.bpm | number | yes |  | Beats per minute. |
| tempo.beats_per_bar | number |  |  | Beats in a bar. Omit for the timeline's value, or 4. |
| tempo.offset_s | number |  |  | Where bar 0 falls, in seconds. Omit for the timeline's value, or 0. |
| windows | array |  |  | Explicit windows. Omit to find lines automatically from voice activity. |
| windows[].name | string |  |  | Optional label copied into the result row. |
| windows[].from | number\|string | yes |  | Window start: seconds or a timespec (scene id, cue, bar:n, beat:n). |
| windows[].to | number\|string | yes |  | Window end: seconds or a timespec (scene id, cue, bar:n, beat:n). |
| band_hz | array |  | [300,3400] | Speech band as [high-pass, low-pass] corner frequencies in Hz. |
| band_hz[] | number |  |  |  |
| activity_threshold_db | number |  | -40 | Automatic windows: a 100 ms unfiltered-voice frame is active when its RMS is above this dBFS level. |
| min_gap_s | number |  | 0.25 | Automatic windows: merge active runs separated by a gap shorter than this many seconds. |

### Example: Voice over a bass bed

```json
{
  "voice": "voice.wav",
  "background": "bed.wav",
  "windows": [
    {
      "name": "line-1",
      "from": 0,
      "to": 2
    }
  ]
}
```

### Example: Lines found automatically

```json
{
  "voice": "lines.wav",
  "background": "bed.wav"
}
```

## audio.stats

**Audio stats (Mucavex analysis)**: Peak, RMS, crest, clipping, DC offset, stereo width, band energy, silence percentage and per-cycle loudness of an audio or video file.

Runs the vendored Mucavex analyzer over the first audio stream and returns its report unchanged: overall levels (peakDb, rmsDb, crestDb), clippedSamples, dcOffset, silencePct, stereoWidth, a low/mid/high band split, a per-cycle loudness breakdown (when a cycle rate is given) and human-readable warnings. Use it to catch silence, clipping, mud, harshness, a dead stereo field or a section that drops out. It measures; it never changes anything.

class: audio · deterministic: yes · cache: auto · version 1.0.0

| field | type | required | default | description |
| --- | --- | --- | --- | --- |
| input | ref | yes |  | Audio or video file: a workspace path, job:<id>/<output> or pin:<name>. The first audio stream is analysed at 48 kHz stereo. |
| cps | number |  |  | Cycles per second used to break the report down per cycle. Give at most one of cps, bpm or window_s. |
| bpm | number |  |  | Tempo in beats per minute. Converted to cps as bpm / 60 / beats_per_cycle. Give at most one of cps, bpm or window_s. |
| beats_per_cycle | integer |  | 4 | Beats per cycle when cps is derived from bpm (4 = one bar in 4/4). Ignored when bpm is absent. |
| window_s | number |  |  | Length of one analysis cycle in seconds; cps becomes 1 / window_s. Give at most one of cps, bpm or window_s. |

### Example: Stats of a 1 kHz tone

```json
{
  "input": "tone.wav"
}
```

### Example: Per-cycle stats of a 120 BPM track

```json
{
  "input": "tone.wav",
  "bpm": 120
}
```

## image.contact-sheet

**Contact sheet**: Lay images out in a grid so a set of stills can be reviewed at a glance.

Fits each image inside a cell of a fixed width and the first image's height (an image of another shape is shrunk to fit and centred), and lays the cells out with ffmpeg's xstack. Optional labels are drawn with drawtext when that filter is available. A single image is returned as one cell.

class: audio · deterministic: yes · cache: auto · version 1.1.0

| field | type | required | default | description |
| --- | --- | --- | --- | --- |
| images | array | yes |  | Images to put on the sheet, in reading order. Workspace paths, job:<id>/<output> or pin:<name>. As in any list of files, one item may be a set: job:<id> (every output of a job), job:<id>/*.png, or a workspace pattern such as shots/*.png; a set is put in natural order (s2 before s10). |
| images[] | ref |  |  | An image file reference. |
| columns | integer |  | 4 | Number of columns in the grid. |
| cell_width | integer |  | 480 | Width of each cell in pixels; height follows the image's aspect ratio. |
| labels | array\|string |  |  | Caption for each cell: an array with one string per image, or "auto" for the file basenames. Omit for no labels. |
| labels[] | string |  |  |  |
| gap_px | integer |  | 8 | Gap between cells in pixels. |
| background | string |  | "black" | Background colour for the padding and the gaps, as an ffmpeg colour name or 0xRRGGBB value. |
| format | enum |  | "png" | Output image format; writes sheet.png or sheet.jpg. |

### Example: Six stills in a three-column grid

```json
{
  "images": [
    "a.png",
    "b.png",
    "c.png",
    "d.png",
    "e.png",
    "f.png"
  ],
  "columns": 3,
  "cell_width": 160,
  "gap_px": 8
}
```

## image.cutout

**Cut out**: Make a flat background transparent and, when asked, split the picture into separate pieces.

For art on a flat background: a green or blue screen, white paper, black, or any one colour. The background colour is given, or found as the colour most of the image border has. Background pixels become transparent; pixels within `edge_px` of them fade in softly and lose the background colour that was mixed into them; every other pixel is left exactly as it is, so a colour inside the figure that is near the key is not eaten. Two ways to tell the key from the picture: `chroma` (how far the key's strongest channel stands above the other two; right for green and blue screens) and `distance` (plain colour distance; right for white, black and other flat colours); `auto` picks chroma for a strongly coloured key. With `background: "alpha"` nothing is keyed and the image's own transparency is used, so an already transparent sheet can be split. `split` cuts the result into pieces (shapes that do not touch), in reading order by default, and writes one PNG per piece; small detached bits join the nearest piece. Nothing is resized or recoloured apart from the edge pixels. Outputs: cutout.png (or `name`), or one <name>.png per piece, and check.png when asked.

class: encode · deterministic: yes · cache: auto · version 1.0.0

| field | type | required | default | description |
| --- | --- | --- | --- | --- |
| image | ref | yes |  | The image: a workspace path, job:<id>/<output> or pin:<name>. |
| background | string |  | "auto" | The background to remove: "auto" (the colour most of the image border has), a colour as "#rrggbb", or "alpha" (key nothing; use the image's own transparency). |
| method | enum |  | "auto" | How the key colour is told from the picture: chroma (the key's strongest channel against the other two), distance (plain colour distance), or auto (chroma when one channel of the key is at least 80 above both others). |
| tolerance | number |  |  | How far from the key a pixel may be and still be background, in 8-bit colour levels. Omit for 100 (chroma) or 40 (distance). |
| softness | number |  |  | The further range over which an edge pixel goes from transparent to opaque. Omit for 120 (chroma) or 60 (distance). |
| edge_px | integer |  | 2 | Only pixels this close to the background may become partly transparent. 0 gives a hard edge. |
| connected | boolean |  | false | Remove only background that reaches the image border; a patch of the key colour enclosed by the figure stays. |
| despill | boolean |  | true | Take the background colour out of the partly transparent edge pixels. |
| snap | object |  |  | Round the alpha at its ends after keying. Omit to leave it as computed. |
| snap.below | integer |  |  | Alpha at or below this becomes 0. |
| snap.above | integer |  |  | Alpha at or above this becomes 255. |
| split | object |  |  | Cut the result into separate pieces, one PNG each. Omit for one image. |
| split.names | array |  |  | A file name (without .png) for each piece, in `order`. The job fails when fewer pieces are found; when more are found the largest are kept. Omit for piece-01, piece-02, ... |
| split.names[] | string |  |  | One piece's name. |
| split.count | integer |  |  | Keep only this many pieces, the largest. Omit to keep every piece of at least min_px (or as many as `names`). |
| split.min_px | integer |  | 400 | A shape of fewer pixels is not a piece of its own. |
| split.attach_min_px | integer |  | 16 | A shape smaller than min_px but at least this big joins the nearest piece; anything smaller is dropped. |
| split.order | enum |  | "reading" | The order of the pieces: reading (rows top to bottom, left to right in a row), x (left to right), y (top to bottom) or size (largest first). |
| split.row_gap | number |  | 0.2 | Reading order: pieces whose centres differ in height by more than this fraction of the image height are on different rows. |
| split.canvas | enum |  | "trim" | trim: each piece is cropped to itself. common: every piece gets the same canvas size, centred sideways, and pieces of one row keep their height above the row's lowest pixel (frames of one figure stay on their ground line). |
| trim | boolean |  | true | Without `split`: crop the image to what is left. false keeps the full frame. |
| pad_px | integer |  | 0 | Transparent margin kept around a trimmed image or around each piece. |
| name | string |  | "cutout.png" | Output file name without `split`. |
| check_sheet | boolean |  | false | Also write check.png: every result on a dark and on a light ground, to look for halos and cut-off parts. |

### Example: Key a figure off its background; the colour is read from the border

```json
{
  "image": "art/figure.png"
}
```

### Example: A blue-screen sheet of four poses, cut into named sprites that share a ground line

```json
{
  "image": "art/poses.png",
  "background": "#0000ff",
  "split": {
    "names": [
      "idle",
      "run-1",
      "run-2",
      "jump"
    ],
    "canvas": "common"
  },
  "pad_px": 6,
  "check_sheet": true
}
```

### Example: Split an already transparent sheet, largest piece first

```json
{
  "image": "art/props.png",
  "background": "alpha",
  "split": {
    "order": "size",
    "min_px": 1000
  }
}
```

## image.grade

**Grade (colour-grade stills)**: Colour-grade stills before they go into a page: ordered steps (Lab cast removal, white balance, saturation, tone curve, exposure, clarity, tint inside or outside a subject mask, vignette, .cube LUT), light sources kept on request, an optional glow layer, and before/after numbers.

Each image goes through `steps` in order. A step changes only what its own fields say, and a step whose strength is 0 changes nothing; the tool has no look of its own. The ops: `cast` moves a colour cast in CIE Lab (D65, sRGB in): it removes a fraction of one side of a* or b* (yellow = +b*, blue = -b*, red = +a*, green = -a*) and leaves pixels on the other side alone. `balance` is a white balance: it adds the same shift to every pixel's a* and b*, so the greys move and saturated colours keep their chroma relative to each other, where `cast` would drain them. The shift is measured from the image's near-neutral midtones as they are when the step runs ((`target_ab` - their mean a*, b*) x `amount`), or given as `shift_ab` for a cut-out layer with no neutral ground of its own: `balance` in the result reports the shift each image got, to hand to its layers. `saturation` multiplies Lab chroma, everywhere or only in a hue range (`rest` sets the multiplier outside it). `curve` is a per-channel tone curve on sRGB values: an S-shaped `contrast` around `pivot`, `gamma`, a `shoulder` that rolls the highlights off softly and `lift` for the blacks. `exposure` scales linear light by 2^ev. `clarity` adds local contrast to L*: value + amount x (value - blur). `tint` blends toward a colour everywhere, inside or outside the subject mask; `grow` and `feather` hold it off the subject's edge. `vignette` darkens (or, negative, lightens) toward the corners. `lut` applies a .cube 3D LUT with trilinear lookup. `protect` on cast, balance and tint keeps the light sources (`lights`) or the subject (`mask`) as they were. The light mask is found in each image as it entered the grade: bright, saturated pixels in a hue range (orange to yellow by default) and the near-white cores touching them, widened by `spread`; `light_mask.write_masks` writes it out to check. `glow` writes a bloom layer of the light pixels on black, for a page to draw additively (mix-blend-mode: screen or plus-lighter) and pulse. Per image the result gives mean L* and mean a*/b* outside the lights, before and after, and beside them the neutrals: `greys_a`, `greys_b` (mean a*, b* of the near-neutral midtones, set by `neutral`) and `greys_pct` (their share of the opaque pixels). `cast_a`/`cast_b` average everything, so a frame of brick and sky reads as a cast when its greys are neutral; the greys are the white balance. With a mask it also gives the mean L* inside and outside the subject and their ratio in dB. The numbers do not replace looking: put the source and the graded image side by side with image.contact-sheet.

class: encode · deterministic: yes · cache: auto · version 1.1.0

| field | type | required | default | description |
| --- | --- | --- | --- | --- |
| images | array | yes |  | The stills to grade, each with the same steps. |
| images[].image | ref | yes |  | The still: a PNG, JPEG or WebP workspace path, job:<id>/<output> or pin:<name>. Up to 16 megapixels. Its alpha, if any, is kept in a PNG output. |
| images[].name | string |  |  | Base name of the outputs (<name>.png, <name>-glow.png, <name>-lights.png), without folders. Default: the source file's name without its extension. Names must be unique within the call. |
| images[].mask | ref |  |  | The subject's matte (an image.matte output works): white or opaque = subject. Its alpha is used when any pixel is not opaque, otherwise its luminance. A mask of another size is resized to the image (with a warning). |
| steps | array |  | [] | The grade, applied in order. Each step is an object with `op` and that op's fields only; the handler names any field the op does not take. No steps: the images are only measured and re-encoded. |
| steps[].op | enum | yes |  | What the step does. cast: axis, amount, protect. balance: amount, target_ab, shift_ab, min_pct, protect. saturation: amount, hue, rest. curve: contrast, pivot, lift, shoulder, gamma. exposure: ev. clarity: amount, radius. tint: amount, color, where, grow, feather, protect. vignette: amount, softness. lut: file, amount. |
| steps[].axis | enum |  |  | cast (required): the side of the cast to remove: yellow = +b*, blue = -b*, red = +a*, green = -a*. Only pixels on that side change. |
| steps[].amount | number |  |  | Strength; its meaning and range depend on the op. cast (required, 0..1): the fraction of that side's a* or b* removed. balance (0..1, default 1): the fraction of the shift applied, measured or explicit; 1 puts the greys on the target. saturation (required, 0..10): the chroma multiplier (inside the hue range when hue is set). clarity (required, -1..4): local contrast added; negative softens. tint (required, 0..1): how far to blend toward the colour. vignette (required, -1..1): darkening at the corners; negative lightens. lut (0..1, default 1): blend between the original and the LUT. |
| steps[].protect | enum |  |  | cast, balance and tint: what the step leaves as it was. lights: the light mask (lamps, fire, candles, glowing eyes). mask: the subject. none (default): nothing. With mask and an image without one, the step is skipped for that image with a warning. For balance it only limits where the shift lands; the greys are still measured over the whole image. |
| steps[].target_ab | array |  |  | balance: [a*, b*] where the image's near-neutral midtones should land. Absent: [0, 0], neutral grey. A target off zero keeps a wanted warmth or coolness, e.g. the greys of an accepted still. Not with shift_ab. |
| steps[].target_ab[] | number |  |  | One CIELAB a* or b* value. |
| steps[].shift_ab | array |  |  | balance: an explicit [da, db] added to every pixel's a*, b* (times amount). Nothing is measured, so it works on a cut-out layer with no neutral ground of its own: give it the shift its plate got (`balance[].shift_ab` in that result). Absent: the shift is measured. |
| steps[].shift_ab[] | number |  |  | The shift on a* or b*. |
| steps[].min_pct | number |  |  | balance: the smallest share of near-neutral midtones (greys_pct, percent of the opaque pixels) at which the measured shift is trusted. An image with less skips the step: it is listed in skipped_steps, with a warning naming the image. Default 0: any grey pixel is trusted, and only an image with none skips. Not with shift_ab. |
| steps[].hue | object |  |  | saturation: act only on this hue range of the colour wheel (0 red, 60 yellow, 120 green, 180 cyan, 240 blue, 300 magenta). Full strength within a quarter of the width of the centre, fading to nothing at half the width. |
| steps[].hue.center_deg | number | yes |  | Centre of the range in degrees. |
| steps[].hue.width_deg | number | yes |  | Full width of the range in degrees, edge to edge. |
| steps[].rest | number |  |  | saturation with hue: the chroma multiplier for every colour outside the range. Default 1 (unchanged). |
| steps[].contrast | number |  |  | curve: S-curve strength around the pivot; the slope there is 1 + contrast, and black and white stay put. Negative flattens. Absent: no contrast change. |
| steps[].pivot | number |  |  | curve: the sRGB value the contrast curve turns around. Default 0.5 (mid grey). |
| steps[].lift | number |  |  | curve: raises black to this value (v = lift + (1 - lift) v); negative crushes, so values below -lift become black. Absent: blacks stay. |
| steps[].shoulder | number |  |  | curve: soft highlight roll-off over the top `shoulder` of the range; values above white (after an exposure push) roll into white instead of clipping, and white itself lands at 1 - 0.37 x shoulder. Absent: no roll-off. |
| steps[].gamma | number |  |  | curve: midtone power, v^(1/gamma); above 1 brightens the midtones, below 1 darkens them. Absent: unchanged. The curve applies shoulder, then gamma, contrast and lift; gamma or contrast clip values to 0..1 first. |
| steps[].ev | number |  |  | exposure (required): stops; linear light is multiplied by 2^ev. Values above white are kept for a later curve shoulder and clipped only at the end. |
| steps[].radius | number |  |  | clarity: blur radius (Gaussian sigma) as a fraction of the image width, so it scales with the size. Default 0.02. |
| steps[].color | string |  |  | tint: the colour to blend toward, as hex. Default "#000000" (darkening). Blended on sRGB values, like a layer in an image editor. |
| steps[].where | enum |  |  | tint: where to blend. Default everywhere. outside-mask and inside-mask need the image's mask; an image without one skips the step with a warning. |
| steps[].grow | number |  |  | tint: distance (a fraction of the image width) beyond the subject's edge that an outside-mask tint keeps off (and an inside-mask tint reaches). Default 0. |
| steps[].feather | number |  |  | tint: distance (a fraction of the image width) over which the tint fades in beyond the grown edge, so no hard or dark halo touches the subject. Default 0. |
| steps[].softness | number |  |  | vignette: how far in from the corners it reaches, on a scale where the centre is 0 and the corners 1: it starts at 1 - softness. Default 0.5. |
| steps[].file | ref |  |  | lut (required): a .cube 3D LUT (LUT_3D_SIZE 2..129, DOMAIN_MIN/DOMAIN_MAX honoured), applied to the sRGB values with trilinear lookup. |
| light_mask | object |  |  | How the light sources are found, from each image as it entered the grade. Used by protect: lights, by glow, and to leave the lights out of the cast numbers. The defaults pick warm light (orange to yellow); check them with write_masks. |
| light_mask.hue_min_deg | number |  | 15 | Start of the light hue range (0 red, 30 orange, 60 yellow). A start above the end wraps through 0, e.g. 340 to 20 for reds. |
| light_mask.hue_max_deg | number |  | 65 | End of the light hue range in degrees. |
| light_mask.min_value | number |  | 0.75 | Brightness (HSV value, the largest sRGB channel) a coloured pixel needs to count as light. |
| light_mask.min_saturation | number |  | 0.35 | HSV saturation a pixel needs to count as coloured light. Paler pixels can only be cores. |
| light_mask.core_value | number |  | 0.92 | Brightness a near-white pixel needs to count as a light's core (a blown lamp centre); cores count only when they touch the coloured light. |
| light_mask.spread | number |  | 0.01 | Widening, as a fraction of the image width: the mask is full within this distance of the light pixels and fades out over the same distance again. 0 keeps only the pixels themselves. |
| light_mask.write_masks | boolean |  | false | Also write <name>-lights.png, the light mask in grey (white = protected), to check what was found. |
| neutral | object |  |  | Which pixels count as near-neutral midtones: what should be grey when the white balance is right. They give greys_a, greys_b and greys_pct in the result, and a balance step measures its shift from them. A cast stronger than max_chroma pushes the greys out of the limit (greys_pct falls toward 0); raise max_chroma to find them. |
| neutral.max_chroma | number |  | 10 | A pixel is near-neutral when its CIELAB chroma, hypot(a*, b*), is below this. |
| neutral.min_l | number |  | 25 | Lower edge of the midtone band in L* (0 black, 100 white); darker pixels are left out, as shadows carry little colour information. Must be below max_l. |
| neutral.max_l | number |  | 80 | Upper edge of the midtone band in L*; brighter pixels are left out, as clipped highlights read neutral whatever the light was. |
| glow | object |  |  | When present, also write <name>-glow.png: the graded colour of the light pixels in linear light, blurred at each radius, averaged, normalised so the brightest channel reaches `strength`, on black. Absent: no glow layer. |
| glow.radii | array |  | [0.004,0.015,0.05] | Blur radii (Gaussian sigma) as fractions of the image width; a few, from tight to wide, give a hot core with a soft halo. |
| glow.radii[] | number |  |  | One radius as a fraction of the width. |
| glow.strength | number |  | 1 | Level of the brightest channel in linear light after normalising; above 1 clips the brightest part into a wider white core. |
| format | enum |  | "png" | Format of the graded images (<name>.png or <name>.jpg). The glow and light-mask layers are always PNG. |
| quality | integer |  | 92 | JPEG quality, 1 (smallest) to 100 (best). Ignored for PNG. |

### Example: Take the yellow cast out of a lamp-lit still, keep the lamp warm, darken the background behind the subject

```json
{
  "images": [
    {
      "image": "stills/room.ppm",
      "mask": "stills/room-mask.pgm"
    }
  ],
  "steps": [
    {
      "op": "cast",
      "axis": "yellow",
      "amount": 0.6,
      "protect": "lights"
    },
    {
      "op": "curve",
      "contrast": 0.2,
      "shoulder": 0.1
    },
    {
      "op": "tint",
      "amount": 0.35,
      "where": "outside-mask",
      "grow": 0.04,
      "feather": 0.08,
      "protect": "lights"
    },
    {
      "op": "vignette",
      "amount": 0.25
    }
  ],
  "light_mask": {
    "write_masks": true
  },
  "glow": {
    "radii": [
      0.05,
      0.15
    ]
  }
}
```

### Example: Exposure, warm hues richer and the rest calmer, clarity, then half of a LUT, as JPEG

```json
{
  "images": [
    {
      "image": "stills/room.ppm",
      "name": "room-look"
    }
  ],
  "steps": [
    {
      "op": "exposure",
      "ev": 0.3
    },
    {
      "op": "saturation",
      "amount": 1.2,
      "hue": {
        "center_deg": 35,
        "width_deg": 60
      },
      "rest": 0.8
    },
    {
      "op": "clarity",
      "amount": 0.4,
      "radius": 0.1
    },
    {
      "op": "lut",
      "file": "looks/identity.cube",
      "amount": 0.5
    }
  ],
  "format": "jpeg",
  "quality": 90
}
```

### Example: White-balance a street from its own greys: the pink leaves the road and the red car keeps its colour

```json
{
  "images": [
    {
      "image": "stills/street.ppm"
    }
  ],
  "steps": [
    {
      "op": "balance",
      "min_pct": 5
    }
  ]
}
```

### Example: Give a cut-out layer the shift its plate got (no neutral ground of its own to measure)

```json
{
  "images": [
    {
      "image": "layers/car.png"
    }
  ],
  "steps": [
    {
      "op": "balance",
      "shift_ab": [
        -6.43,
        0.08
      ]
    }
  ]
}
```

### Example: A batch of generated stills with their mattes, the same grade on each

```json
{
  "images": [
    {
      "image": "stills/scene-01.png",
      "mask": "mattes/scene-01.png"
    },
    {
      "image": "stills/scene-02.png",
      "mask": "mattes/scene-02.png"
    }
  ],
  "steps": [
    {
      "op": "cast",
      "axis": "yellow",
      "amount": 0.5,
      "protect": "lights"
    },
    {
      "op": "clarity",
      "amount": 0.25
    },
    {
      "op": "tint",
      "amount": 0.4,
      "where": "outside-mask",
      "grow": 0.01,
      "feather": 0.03
    }
  ],
  "glow": {}
}
```

## image.matte

**Matte (cut a figure out of a glow)**: Cut a figure out of an illustration whose background is a soft blurred glow or a flat colour, and return a PNG with alpha. Flood-fills the smooth background, clears glow trapped in small pockets, keeps the largest figure and softens the edge.

For miniature or illustration characters on a broad beige aura (five Persian miniatures on dark grounds was the real case). It smooths the image, flood-fills the background from the border through pixels whose gradient is below `threshold`, clears enclosed smooth pockets (glow trapped between an arm and the body) when they are large, smooth and close in colour to the glow reference, keeps the largest figure component, erodes `erode_px` pixels off the edge and softens the alpha. Output is a PNG with alpha; set `mask` to additionally write a grayscale `mask.png`. It cuts; it never invents colour.

class: encode · deterministic: yes · cache: auto · version 1.0.0

| field | type | required | default | description |
| --- | --- | --- | --- | --- |
| image | ref | yes |  | Illustration to cut: a PNG, JPEG or WebP workspace path, job:<id>/<output> or pin:<name>. Up to 16 megapixels. |
| threshold | number |  | 9 | Gradient (max channel difference after smoothing) below which a pixel counts as smooth background. Raise it to reach further into a soft glow, lower it to stop at faint texture. |
| erode_px | integer |  | 2 | Pixels to erode off the figure edge after the cut, which removes the aura fringe. 0 keeps the edge as found. |
| pockets | object\|boolean |  | {"enabled":true,"min_px":250,"max_grad":2.8,"max_dist":60} | Clear enclosed smooth pockets (glow trapped between an arm and the body). Pass false to skip pocket clearing entirely, or an object: set enabled to false to skip it, and tune min_px (minimum pocket area), max_grad (maximum mean gradient) and max_dist (maximum distance from the glow reference colour). A pocket is cleared only when it is at least min_px pixels, its mean gradient is below max_grad and its mean colour is within max_dist of the glow reference. |
| pockets.enabled | boolean |  | true | Whether to look for and clear enclosed pockets at all. |
| pockets.min_px | integer |  | 250 | Smallest pocket (in pixels) that is considered for clearing. |
| pockets.max_grad | number |  | 2.8 | Maximum mean gradient of a pocket for it to read as glow rather than texture; skin and fabric measured 3.6 or more, glow pockets 1.2 to 2.5. |
| pockets.max_dist | number |  | 60 | Maximum RGB distance between a pocket's mean colour and the glow reference colour for it to be cleared. |
| keep_largest | boolean |  | true | Keep only the largest connected figure component, which drops specks. Set false to keep every component. |
| mask | boolean |  | false | Also write mask.png, a grayscale copy of the matte (white = figure), next to the output. |
| name | string |  | "matte.png" | Output PNG path relative to the job's out folder, for example matte.png or cut/figure.png. |

### Example: Cut a miniature figure off its beige aura

```json
{
  "image": "characters/miniature.png",
  "threshold": 9,
  "erode_px": 2,
  "pockets": {
    "min_px": 250,
    "max_grad": 2.8,
    "max_dist": 60
  },
  "keep_largest": true,
  "mask": false,
  "name": "matte.png"
}
```

## media.concat

**Media concat**: Join two or more clips: stream copy for sections rendered with identical settings, or the concat filter to re-encode across differing sources.

Concatenates video files in order. copy uses the concat demuxer with -c copy (fast, requires identical codecs, resolution and frame rate); reencode uses the concat filter and re-encodes video (and audio when every input has it).

class: encode · deterministic: yes · cache: auto · version 1.0.0

| field | type | required | default | description |
| --- | --- | --- | --- | --- |
| inputs | array | yes |  | Clips to join, in playback order (2 to 200). |
| inputs[] | ref |  |  | A clip: a workspace path, job:<id>/<output> or pin:<name>. |
| mode | enum |  | "copy" | copy = concat demuxer with stream copy (identical settings); reencode = concat filter that re-encodes. |
| video | object |  | {} | Video encoder settings used by reencode; omit (or leave fields out) to accept ffmpeg defaults. Ignored by copy. |
| video.codec | string |  |  | Video codec for reencode, e.g. libx264 (the default) or libx265. |
| video.preset | string |  |  | Encoder preset for reencode, e.g. veryfast or slow. |
| video.crf | integer |  |  | Constant rate factor for reencode (lower is better quality). |
| video.pix_fmt | string |  |  | Pixel format for reencode, e.g. yuv420p (the default). |
| audio | object |  | {} | Audio encoder settings used by reencode when every input has audio. Ignored by copy. |
| audio.codec | string |  | "aac" | Audio codec for reencode (default aac). |
| audio.bitrate_k | integer |  | 192 | Audio bit rate in kbit/s for reencode (default 192). |
| name | string |  | "concat.mp4" | Output file name inside the job's out folder, e.g. concat.mp4. |

### Example: Copy-concat two clips

```json
{
  "inputs": [
    "part1.mp4",
    "part2.mp4"
  ]
}
```

### Example: Re-encode concat with a scale-friendly preset

```json
{
  "inputs": [
    "part1.mp4",
    "part2.mp4"
  ],
  "mode": "reencode",
  "video": {
    "crf": 20
  }
}
```

## media.encode

**Video encoder (delivery)**: Encode a video with explicit quality, bitrate, size, scaling, padding, picture fx and audio controls, including fit-to-N-MB two-pass encoding and named delivery presets.

The delivery encoder. It never guesses: quality (crf or bitrate), scale caps, fps, audio codec/bitrate and colour are explicit inputs. Use target_size_mb to hit a byte budget with a two-pass x264/x265 encode, or a preset from presets/encode/ for a known platform. When the audio codec is copy the stream is not re-encoded and the fit-to-size budget reserves its real source bitrate instead of audio.bitrate_k, so prefer audio: {codec: "copy"} when the source audio is already AAC at the delivery rate (it also avoids a second lossy pass). With target_size_mb, an input file that already fits under the target is returned unchanged (no encode, passthrough true, and a warning says so) when nothing else is asked: no pad, lut, video_fx, replace_audio or fps change, no scale that changes the size (a cap the input already meets is fine), and the input's video codec, pixel format, colour matrix tag, audio codec, sample rate, channels and file extension already match the request. copy_if_fits: false always encodes. Colour is converted only when asked: with video.color set (the default 'bt709') the scale filter maps in_color_matrix=auto/in_range=auto to the requested matrix and TV range, with matching tags; video.color null leaves colour untouched. Scaling never upscales and keeps the aspect ratio. The picture steps run in this order, each only when its field is set: lut (a 3D LUT file), video_fx (your own ffmpeg filter chain), scale, then pad (fit inside a frame, scaling up or down, and fill the rest with a colour, for example a 16:9 master delivered as a 9:16 copy with black above and below, without re-rendering the picture).

class: encode · deterministic: yes · cache: auto · version 1.1.0 · presets: fit-size, instagram-reel, master, telegram-video, vertical-9x16, web-720p

| field | type | required | default | description |
| --- | --- | --- | --- | --- |
| input | ref | yes |  | Video file to encode: a workspace path, job:<id>/<output> or pin:<name>. |
| replace_audio | ref |  |  | Use this file's audio instead of the input's audio. Omit to keep the input audio (if any). |
| preset | string |  |  | Name of an encode preset under presets/encode/ (master, web-720p, fit-size, telegram-video, instagram-reel, vertical-9x16). Explicit fields in this request override the preset. |
| video | object |  |  | Video stream settings. All optional; absent means the encoder default, except that with no crf, bitrate_k or target_size_mb the tool uses crf 18. |
| video.codec | string |  | "libx264" | Video encoder, e.g. libx264, libx265, libvpx-vp9. Default libx264. |
| video.preset | string |  | "medium" | Encoder speed preset, e.g. ultrafast, slow, veryslow. Default medium. |
| video.crf | number |  |  | Constant quality (lower is better/bigger). Ignored when bitrate_k or target_size_mb is set. |
| video.bitrate_k | number |  |  | Target video bitrate in kbit/s. Overrides crf. |
| video.maxrate_k | number |  |  | Maximum video bitrate in kbit/s. bufsize_k defaults to 2x this. |
| video.maxrate_factor | number |  |  | With target_size_mb, maxrate_k = computed video kbps x this factor. Default 1.75 when omitted. |
| video.bufsize_k | number |  |  | Rate-control buffer in kbit/s. Defaults to 2x maxrate_k. |
| video.profile | string |  |  | H.264/H.265 profile, e.g. high, main. |
| video.level | string |  |  | Codec level, e.g. '4.2'. A string so decimals like 4.2 survive. |
| video.gop | integer |  |  | Maximum keyframe interval in frames (-g). |
| video.keyint_min | integer |  |  | Minimum keyframe interval in frames (-keyint_min). |
| video.sc_threshold | integer |  |  | Scene-change threshold (-sc_threshold). 0 disables scene-cut keyframes. |
| video.closed_gop | boolean |  | false | Close every GOP (-flags +cgop), required by some social platforms. |
| video.pix_fmt | string |  | "yuv420p" | Output pixel format. Default yuv420p. |
| video.tune | string |  |  | Encoder tuning, e.g. film, animation, fastdecode. |
| video.x264_params | string |  |  | Extra -x264-params value, passed through verbatim. |
| video.color | string\|null |  | "bt709" | Output colour matrix, e.g. bt709, bt601, smpte240m. Adds an auto->target colour conversion plus matching tags. null adds no conversion and no tags. |
| audio | object |  |  | Audio stream settings applied to the mapped audio (input or replace_audio). |
| audio.codec | string |  | "aac" | Audio encoder, e.g. aac, libopus, copy. Default aac. Use copy when the source audio is already AAC at the delivery rate: the stream is not re-encoded and the fit-to-size budget reserves its real source bitrate (0 when the source has no audio stream). |
| audio.bitrate_k | number |  | 192 | Audio bitrate in kbit/s. Default 192. |
| audio.sample_rate | integer |  |  | Output sample rate in Hz (-ar). Omit to keep the source rate. |
| audio.channels | integer |  |  | Output channel count (-ac). Omit to keep the source layout. |
| scale | object |  |  | Scaling. Explicit width/height win; otherwise max_long_side and max_width cap the size, never upscale, and keep the aspect ratio (the unknown side becomes -2). |
| scale.width | integer |  |  | Exact output width. With height omitted, height is derived (-2). |
| scale.height | integer |  |  | Exact output height. With width omitted, width is derived (-2). |
| scale.max_long_side | integer |  |  | Fit the longer side to this many pixels (never upscales). |
| scale.max_width | integer |  |  | Cap the output width to this many pixels (never upscales). |
| pad | object |  |  | Fit the picture inside width x height and fill the rest with a colour, e.g. a 16:9 master as a 1080x1920 copy with bars above and below, without re-rendering the picture. The picture is scaled up or down to fit (lanczos, display aspect ratio kept, never cropped), then padded to exactly width x height with square pixels (SAR 1). Applied after scale, lut and video_fx. With a chroma-subsampled pixel format such as the default yuv420p, the sizes must be even. Omit for no padding. |
| pad.width | integer | yes |  | Output frame width in pixels. Must be even for yuv420p (the default) and other 4:2:0 or 4:2:2 pixel formats. |
| pad.height | integer | yes |  | Output frame height in pixels. Must be even for yuv420p (the default) and other 4:2:0 pixel formats. |
| pad.color | string |  | "black" | Colour of the bars: an ffmpeg colour name (black, white, gray, navy, ...) or #rrggbb (0xrrggbb also works). Default black. |
| pad.position | enum |  | "center" | Where the picture sits when the bars are above and below it: center (default), top or bottom. Bars at the sides are always split evenly. |
| video_fx | string |  |  | Your own ffmpeg video filter chain (-vf syntax), applied to the input's pixels before scale and pad, for example "noise=alls=8:allf=t" (grain), "vignette=PI/5", "unsharp=5:5:0.6" (sharpening) or "eq=saturation=1.1". It is checked before use: filters and options that read or write files are refused (movie, lut3d, drawtext, subtitles, file=, textfile=, an option read from a file with /option=path, and similar). To apply a LUT file, use the lut field. Omit for none. |
| lut | ref |  |  | A 3D LUT file (.cube, .3dl, .dat, .m3d or .csp) for a colour grade, applied with ffmpeg's lut3d filter first, before video_fx, scale and pad: a workspace path, job:<id>/<output> or pin:<name>. The picture is converted to RGB with its own colour matrix for the LUT, then to the output colour (video.color). Omit for none. |
| fps | number |  |  | Output frame rate (-r). Omit to keep the source rate. |
| two_pass | boolean |  | false | Run a two-pass encode (libx264/libx265 only; ignored for other codecs). Implied by target_size_mb. |
| target_size_mb | number |  |  | Fit the output under this many megabytes (1 MB = 10^6 bytes). Computes a bitrate and runs a two-pass x264/x265 encode. |
| size_margin | number |  | 0.04 | Fraction of the target bitrate held back for container overhead when fitting to a size. Default 0.04. |
| copy_if_fits | boolean |  | true | With target_size_mb: when the input file already fits under the target and nothing else is asked (see the tool description), return it unchanged instead of encoding it, which could only make it bigger or lose quality. false always encodes. Default true. Ignored without target_size_mb. |
| name | string |  | "video.mp4" | Output file name inside the job output, matching ^[\w.-]+$. Default video.mp4. |

### Example: Master preset

```json
{
  "input": "render.mp4",
  "preset": "master"
}
```

### Example: Fit under 1 MB

```json
{
  "input": "render.mp4",
  "target_size_mb": 1,
  "video": {
    "preset": "slow"
  },
  "audio": {
    "bitrate_k": 128
  }
}
```

### Example: Scale to 320 px and replace audio

```json
{
  "input": "render.mp4",
  "replace_audio": "voice.wav",
  "scale": {
    "max_long_side": 320
  }
}
```

### Example: Letterbox a 16:9 master into a 9:16 frame on black

```json
{
  "input": "master.mp4",
  "pad": {
    "width": 1080,
    "height": 1920,
    "color": "black",
    "position": "center"
  },
  "audio": {
    "codec": "copy"
  },
  "name": "vertical.mp4"
}
```

### Example: Grade with a LUT, add grain and a vignette

```json
{
  "input": "master.mp4",
  "lut": "grades/warm.cube",
  "video_fx": "noise=alls=6:allf=t,vignette=PI/5"
}
```

## media.ffmpeg

**FFmpeg command**: Run an ffmpeg command on workspace files.

The escape hatch: run any ffmpeg command with your own arguments. Inputs and outputs are workspace files; filters are checked for file-reading filters.

class: encode · deterministic: no · cache: off · version 1.0.0

| field | type | required | default | description |
| --- | --- | --- | --- | --- |
| args | array | yes |  | The ffmpeg arguments, without the program name. Use {in:NAME} for an input, {out:FILE} for a declared output and {script:NAME} for a script file. An {out:FILE} may be an image-sequence pattern with one %d or %0Nd frame counter (e.g. {out:f-%03d.png}). Bare braces that are not placeholders are passed through to ffmpeg. |
| args[] | string |  |  |  |
| inputs | object |  | {} | Map of input names to file references. The name is used in {in:NAME} placeholders. |
| outputs | array | yes |  | File names to write into the job's output directory. Every plain name must exist after the run. A name may be an image-sequence pattern with exactly one %d or %0Nd frame counter (N 1-9, e.g. f-%03d.png); at least one matching frame must exist, and every matching frame becomes a job output listed in frame order. |
| outputs[] | string |  |  |  |
| scripts | object |  | {} | Map of script names to their contents. Each script is written to a file in the scratch directory and can be used with {script:NAME}. |

### Example: Volume change

```json
{
  "args": [
    "-i",
    "{in:a}",
    "-af",
    "volume=-3dB",
    "{out:quiet.wav}"
  ],
  "inputs": {
    "a": "tone.wav"
  },
  "outputs": [
    "quiet.wav"
  ]
}
```

## media.frames

**Media frames**: Grab still frames from a video at given times, as PNG or JPEG, optionally scaled to a width, to eyeball or compare an encode.

Seeks to each time and writes one image per timestamp using ffmpeg. Use it to check an encode, a transition or a frame-accurate edit. The output names carry the requested time to three decimals.

class: encode · deterministic: yes · cache: auto · version 1.0.0

| field | type | required | default | description |
| --- | --- | --- | --- | --- |
| video | ref | yes |  | Video file to grab frames from: a workspace path, job:<id>/<output> or pin:<name>. |
| times | array | yes |  | Timestamps in seconds (>= 0); one output image is written per entry. |
| times[] | number |  |  |  |
| format | enum |  | "png" | Image format: png (lossless) or jpeg. JPEG output uses the .jpg extension. |
| width | integer |  |  | Optional output width in pixels; the height follows the source aspect ratio (scale=W:-2). Omit to keep the source size. |

### Example: Two frames from a clip

```json
{
  "video": "clip.mp4",
  "times": [
    0.5,
    1.5
  ]
}
```

### Example: Scaled JPEG frame

```json
{
  "video": "clip.mp4",
  "times": [
    1
  ],
  "format": "jpeg",
  "width": 320
}
```

## media.motion

**Motion over time**: Measure how much a video's picture changes over time: still stretches, jumps, and the change at given moments.

Decodes the video to small grey frames and measures the change between them (the mean absolute difference of the pixels, 0-255: 0 = identical frames, about 1 = slow drift, tens = a hard cut or a flash). It reports numbers and judges nothing. Always: the mean, median and peak change, the stretches where nothing moved (`still`), the frames where nearly everything changed at once (`jumps`), and the brightness and contrast of the first and last frame. When asked: the change right on given moments against the change around them (`points`, or `points_every` for a regular step such as every beat), which tells whether something visibly happens on a cue; and the mean and peak change inside given stretches (`spans`, or `spans_every` such as every bar). Times may be seconds or timeline times (bar:, beat:, marker:, clip:, a scene id), with `timeline` and/or `tempo`. The full curve is written to motion.json. Nothing is rendered or changed.

class: encode · deterministic: yes · cache: auto · version 1.0.0

| field | type | required | default | description |
| --- | --- | --- | --- | --- |
| video | ref | yes |  | The video: a workspace path, job:<id>/<output> or pin:<name>. |
| from_s | number |  | 0 | Start of the stretch to analyse, in seconds. |
| to_s | number |  |  | End of the stretch to analyse. Omit for the end of the video. |
| fps | number |  | 30 | Frames per second to analyse at (the video is resampled to it). Times are exact to one such frame. |
| width | integer |  | 96 | Width of the analysis frames in pixels; the height follows the video's shape. Small frames ignore fine grain and noise. |
| still | object |  | {} | What counts as nothing moving. |
| still.threshold | number |  | 0.6 | A change over `span_s` below this is still. |
| still.span_s | number |  | 0.1 | The change is taken over this long (a frame against the one this much later), so slow movement is not mistaken for none. |
| still.min_s | number |  | 0.5 | Only still stretches at least this long are listed; every still moment counts toward still_share. |
| jump_threshold | number |  | 25 | A change from one analysed frame to the next at or above this is listed as a jump (a cut, a flash, a full-frame change). |
| points | array |  |  | Moments to look at: for each, the largest change right on it against the median change around it. Omit for none. |
| points[] |  |  |  |  |
| points_every |  |  |  | Moments at a regular step (every beat, every 2 s) instead of, or added to, `points`. |
| near_s | number |  | 0.05 | Points: a change this close to the moment counts as on it. |
| around_s | number |  |  | Points: the stretch each side that counts as the moment's surroundings. Omit for half the smallest gap between points, or 0.5 s for a single point. |
| stands_out | object |  | {} | When a point's change counts as standing out from its surroundings (reported per point as `stands_out`, and as a share). |
| stands_out.ratio | number |  | 1.5 | The change on the moment is at least this many times the change around it. |
| stands_out.min | number |  | 0.5 | And at least this large in itself. |
| spans | array |  |  | Stretches to summarise: the mean and peak change inside each. Omit for none. |
| spans[].name | string |  |  | A label copied into the result. |
| spans[].from |  | yes |  | Start of the stretch. |
| spans[].to |  | yes |  | End of the stretch. |
| spans_every |  |  |  | Stretches of a regular length (every bar, every 5 s) instead of, or added to, `spans`. |
| timeline | ref |  |  | Optional timeline JSON (a timeline.layout result or a timeline/1 document) for string times. |
| tempo | object |  |  | A tempo for bar: and beat: times and for `unit` beat or bar, given here instead of (or over) the `grid` of `timeline`. |
| tempo.bpm | number | yes |  | Beats per minute. |
| tempo.beats_per_bar | number |  |  | Beats in a bar. Omit for the timeline's value, or 4. |
| tempo.offset_s | number |  |  | Where bar 0 falls, in seconds. Omit for the timeline's value, or 0. |

### Example: Where does a cut stand still, and where does everything change at once?

```json
{
  "video": "out/cut.mp4"
}
```

### Example: Does something visibly happen on every beat, and how much does each bar move?

```json
{
  "video": "out/cut.mp4",
  "tempo": {
    "bpm": 120
  },
  "points_every": {
    "unit": "beat"
  },
  "spans_every": {
    "unit": "bar"
  }
}
```

### Example: The change on three cues of a timeline, and inside one named stretch

```json
{
  "video": "out/cut.mp4",
  "timeline": "timeline.json",
  "points": [
    "marker:door",
    "marker:fall",
    41.2
  ],
  "spans": [
    {
      "name": "title card",
      "from": "clip:title",
      "to": "clip:title.end"
    }
  ],
  "still": {
    "min_s": 1
  }
}
```

## media.mux

**Media mux**: Put an audio track onto a video without re-encoding the video: stream-copy the video and encode (or copy) the audio, with an optional audio delay.

Combines a video file and an audio file into one container. The video stream is always copied; the audio is encoded (aac, opus, mp3) or copied. Use an offset to delay audio and shortest to trim the result to the shorter stream.

class: encode · deterministic: yes · cache: auto · version 1.0.0

| field | type | required | default | description |
| --- | --- | --- | --- | --- |
| video | ref | yes |  | Video source: a workspace path, job:<id>/<output> or pin:<name>. Its first video stream is copied unchanged. |
| audio | ref | yes |  | Audio source: a workspace path, job:<id>/<output> or pin:<name>. Its first audio stream is mapped. |
| audio_codec | enum |  | "aac" | Audio codec: aac, libopus or libmp3lame re-encode; copy passes the source audio through (use only when the container accepts it). |
| audio_bitrate_k | integer |  | 192 | Audio bit rate in kbit/s when the audio is re-encoded; ignored for copy. |
| audio_sample_rate | integer |  |  | Optional audio sample rate in Hz for re-encoding; omit to keep the source rate. |
| audio_offset_s | number |  | 0 | Seconds to delay the audio relative to the video (ffmpeg -itsoffset); 0 starts both together. |
| shortest | boolean |  | false | false (default): the file is exactly as long as the VIDEO; the audio is padded with silence or trimmed to fit. true: ffmpeg -shortest (stops at the shorter stream; with a copied video this can drop the last frames). |
| name | string |  | "video.mp4" | Output file name inside the job's out folder, e.g. video.mp4. |

### Example: Mux a tone onto a clip

```json
{
  "video": "clip.mp4",
  "audio": "tone.wav"
}
```

## media.probe

**Media probe**: Inspect a media file with ffprobe: duration, size, format and bit rate plus a typed per-stream summary of codec, dimensions, frame rate, pixel format, colour tags, sample rate and channels.

Runs ffprobe over a video, audio or image file and returns a compact, machine-friendly summary. Use it to check what a tool produced before muxing, concatenating or encoding. It reads; it never changes anything.

class: light · deterministic: yes · cache: auto · version 1.0.0

| field | type | required | default | description |
| --- | --- | --- | --- | --- |
| input | ref | yes |  | Media file to inspect: a workspace path, job:<id>/<output> or pin:<name>. |
| raw | boolean |  | false | Also include the raw ffprobe JSON (including the absolute file name) under "raw". |

### Example: Probe a WAV file

```json
{
  "input": "tone.wav"
}
```

### Example: Probe with the raw ffprobe JSON

```json
{
  "input": "tone.wav",
  "raw": true
}
```

## music.render

**Music render (Strudel)**: Render a Strudel song to audio with the Mucavex engine: seeded deterministic noise, named section markers and the song's form, optional stems of named parts, a tempo override and an analysis report.

Evaluates Strudel live-coding JavaScript with the same semantics as the strudel.cc REPL and renders it offline to WAV/MP3/FLAC/OGG/Opus/M4A. Named markers (lines like `let DROP = 34;`) let a build move song sections without regenerating the code, and `markers_found` reports the song's form: every numeric marker with the time it lands at (markers count cycles from 0, so at_s = value / cps). `stems` renders named parts (`drums: s("bd*4")`, or `$:` lines by order) to separate files in the same job: each stem is the song again with every other part muted, so a stem costs a render of its own (`stems_only` skips the full mix). Strudel noise is seeded, so identical input gives byte-identical audio. `max_polyphony` must stay high: the engine's old default of 128 steals voices and fades sample voices in long renders. The tool renders; it applies no loudness normalisation, ducking or limiting of its own (`peak_db` is the only gain it will add, and only when asked). It always measures the render's sample peak, warns when an over-hot render would be clamped by the chosen format, and never clips silently. It also measures how loud each part of the render is: `levels` has the RMS level of every cycle of the song and each entry of `markers_found` the level of its section, because a render can succeed with every marker in place and still be a few bars of music and then one stuck tone. When most cycles sit at one level a warning says so; it is a hint to check the render, never an error (a drone or an unchanging loop gets it too).

class: music · deterministic: yes · cache: auto · version 1.2.0

| field | type | required | default | description |
| --- | --- | --- | --- | --- |
| code | string |  |  | Strudel source as a string. Exactly one of `code` and `file` is required. |
| file | ref |  |  | A workspace `.strudel` or `.js` file holding the song: a workspace path, job:<id>/<output> or pin:<name>. Exactly one of `code` and `file` is required. |
| markers | object |  |  | Rewrite named marker lines (`let NAME = value;`) before rendering, e.g. {"DROP": 30}. An unknown name is an invalid-input error that lists the markers found in the song. |
| seconds | number |  |  | Render this many seconds. Wins over `cycles`. Omit both for the engine default of 4 cycles. |
| cycles | number |  |  | Render this many Strudel cycles. Omit both `cycles` and `seconds` for the engine default of 4. |
| cps | number |  |  | Cycles per second. Wins over `bpm`. Omit both to let the song's setcps/setcpm decide. |
| bpm | number |  |  | Beats per minute; converted with cps = bpm / 60 / beats_per_cycle. Omit (with `cps`) to let the song decide. |
| beats_per_cycle | integer |  | 4 | Beats in one cycle, used only when `bpm` is given. 4 means one cycle is a 4/4 bar. |
| tail_s | number |  | 0 | Extra seconds after the last cycle so reverb and release tails are not cut off. |
| sample_rate | integer |  | 48000 | Output sample rate in Hz. |
| format | enum |  | "wav" | Output container/codec. wav is 16-bit PCM, wav32 is 32-bit float (the only format that keeps overs above 0 dBFS); flac/ogg/opus/m4a need ffmpeg. Every other format clamps past ±1.0, which distorts an over-hot render. |
| bitrate_k | integer |  |  | Bitrate in kbps for lossy formats (mp3, opus, m4a). Omit for the encoder default. |
| peak_db | number |  |  | Scale the whole render by one gain so its sample peak lands exactly at this dBFS (for example -1), applied before encoding so nothing clips. Omit to leave the render untouched. `gain_db_applied` reports the gain used. A silent render is not scaled (it gets a warning instead). With `stems`, every stem gets the same gain as the mix, so the stems keep their balance. |
| max_polyphony | integer |  | 4096 | Maximum simultaneous voices. Keep this high: Strudel's default of 128 steals voices, which fades earlier sample voices in long renders. Raise it further for very dense songs. |
| seed | integer |  | 0 | Seed for the Math.random replacement Strudel noise uses. The same seed gives byte-identical audio; change it for a different noise take. |
| analyze | boolean |  | true | Also measure the render (peak/RMS/crest/clipping/warnings) and write analysis.json. |
| offline | boolean |  | false | Only load samples from the sample cache, never the network. A missing sample then fails the render instead of downloading it. |
| name | string |  |  | Output file name for the rendered audio. Default music.<ext>. The extension always follows format (a given .wav/.mp3/... is replaced), e.g. name "score" with format mp3 writes score.mp3. |
| stems | object |  |  | Also render named parts of the song to separate files, e.g. {"drums": ["kick", "hats"], "bass": ["bass"], "lead": ["$1"]}. After the full mix, the song is rendered once more per stem with every part outside the stem muted (the Strudel `_` mute), written to stems/<stem name>.<ext> (and the muted song to stems/<stem name>.strudel) with the same format, length, tail, seed and sample rate. Each stem is a full render, so stems multiply the render time. Unlabelled statements are not parts (Strudel does not play them once a song has labelled parts). An unknown or muted part is invalid-input that lists the parts found in the song. Omit for no stems. |
| stems_only | boolean |  |  | With `stems`, skip the full mix: only the stems are rendered (no music.<ext>, no analysis.json, `analysis` and `peak_db` are null). Saves one render. Cannot be combined with `peak_db`, which scales by the full mix's peak. Omit (or false) to render the full mix too. |
| (one of) |  |  |  | code \| file |

### Example: Two cycles of a sawtooth triad, offline

```json
{
  "code": "note(\"c3 e3 g3\").s(\"sawtooth\").lpf(800)",
  "cycles": 2,
  "offline": true
}
```

### Example: A lead and a bass as two stems, and the bar where the bass enters (synths only, offline)

```json
{
  "code": "let BASS = 1; // the bass enters at cycle 1\nlead: note(\"c4 e4 g4 e4\").s(\"square\").lpf(1200).gain(0.25)\nbass: note(\"c2*2\").s(\"sawtooth\").lpf(300).mask(cat(...Array(BASS).fill(0), 1))",
  "cycles": 2,
  "bpm": 120,
  "offline": true,
  "stems": {
    "lead": [
      "lead"
    ],
    "bass": [
      "bass"
    ]
  }
}
```

### Example: Render a file with rewritten section markers

```json
{
  "file": "songs/theme.strudel",
  "markers": {
    "DROP": 30
  },
  "seconds": 60
}
```

## music.sounds

**Music sounds**: List the sounds the Strudel engine knows: name, kind (synth/sample/soundfont) and bank size, plus the bank names usable with .bank().

Boots the vendored Mucavex engine and its prebake (synth/ZZFX sounds, GM soundfonts, sample banks and drum-machine bank aliases), then returns the registered sound map as a lookup table. Use it before music.render to find a real sound name instead of guessing, e.g. filter for `perc` or `/^gm_dulc/`. `variants` is the number of samples in a bank (the range `n` accepts), or null for synths and soundfonts. `banks` lists every `.bank("...")` name, including drum-machine aliases; the engine lowercases bank lookups, so the returned lowercase names work as-is. Listing reads only the in-memory registry; no audio is loaded, so it works offline with a warm sample cache.

class: light · deterministic: no · cache: off · version 1.0.0

| field | type | required | default | description |
| --- | --- | --- | --- | --- |
| filter | string |  |  | Only return sounds whose name contains this case-insensitive substring. When the value contains a regex metacharacter (`\|`, `^`, `$`, `(`, `[`, `*`, `+`, `?` or `\`), it is treated as a case-insensitive regular expression instead, e.g. `dulcimer\|sitar\|flute`; wrapping it in `/.../` always means regex, e.g. `/^gm_dulc/`. An invalid pattern is an invalid-input error. Omit to return every sound. |
| kind | enum |  | "all" | Only return this kind of sound: `synth` for oscillators/noise, `sample` for sampler banks, `soundfont` for GM instruments, or `all`. |
| offline | boolean |  | false | Only load sample maps and soundfonts from the sample cache, never the network. Omit (false) to allow downloading a missing map. Listing itself never loads audio. |

### Example: List every known sound (needs the warm sample cache)

```json
{}
```

## picture.render

**Picture render**: Render an HTML page that exposes window.__motion (ready, seek(t), duration?, size?) to a video, frame by frame, with optional audio muxed in the same pass.

Serves the page over http from the workspace (plus /_mx/lib/... browser libraries), drives window.__motion.seek(t) for every frame in parallel browser pages, and streams the frames in order into ffmpeg. The page contract: window.__motion = {ready: true, seek(t) -> void | Promise, duration?: seconds, size?: {width, height}}. Size comes from width/height or from window.__motion.size; the end time from to_s or window.__motion.duration. Frames go in as JPEG (quality) or PNG, so the page is lossy only if you ask for JPEG. Colour is converted to BT.709 video range because browsers hand back full-range BT.601 JPEG and RGB PNG. Sections rendered with from_s/to_s join seamlessly because frame times are exact multiples of 1/fps. Use picture.stills for review stills.

class: capture · deterministic: no · cache: off · version 1.0.0

| field | type | required | default | description |
| --- | --- | --- | --- | --- |
| page | ref | yes |  | The HTML page to capture: a workspace path, job:<id>/<output> or pin:<name>. It must set window.__motion = {ready: true, seek(t), duration?, size?}. |
| inject | array |  |  | HTML fragments spliced into the page in order: at the first <!--mx:inject--> marker, else right before </body>. Use it to add a shot list or data without editing the page. |
| inject[] | ref |  |  | An HTML fragment file to splice into the page: a workspace path, job:<id>/<output> or pin:<name>. |
| globals | object |  |  | Window globals defined before the page scripts run: NAME -> any JSON value (written as window.NAME = ...). Names must be JS identifiers. |
| globals_files | object |  |  | Window globals read from JSON files: NAME -> a .json file (workspace path, job:<id>/<output> or pin:<name>). An entry in globals wins over the same name here. |
| query | string |  | "render" | Query string appended to the page URL (without the '?'), so a page can tell capture from preview. |
| width | integer |  |  | Viewport width in pixels. Omit to use window.__motion.size.width. |
| height | integer |  |  | Viewport height in pixels. Omit to use window.__motion.size.height. |
| fps | number |  | 30 | Frames per second. Frame i is captured at t = (round(from_s·fps) + i) / fps. |
| from_s | number |  | 0 | First captured time in seconds. Frames are exact multiples of 1/fps, so sections rendered separately join seamlessly. |
| to_s | number |  |  | End time in seconds (exclusive: the last frame is the one before it). Omit to use window.__motion.duration. |
| workers | integer |  | 4 | How many browser pages render in parallel. Each page loads the page once and keeps its own window, and is warmed up before the first frame is taken. |
| intermediate | enum |  | "jpeg" | Format of the frames handed to ffmpeg: jpeg (small, lossy at jpeg_quality) or png (lossless, slower, bigger). |
| jpeg_quality | integer |  | 95 | JPEG quality of the intermediate frames when intermediate is jpeg. Ignored for png. |
| video | object |  | {} | Encoder settings (passed to ffmpeg as-is; libx264 with crf 18 is the default). |
| video.codec | string |  | "libx264" | Video encoder name, e.g. libx264, libx265, libvpx-vp9, h264_nvenc. |
| video.preset | string |  | "medium" | Encoder preset (libx264/libx265: ultrafast .. veryslow). |
| video.crf | integer |  | 18 | Constant quality value; lower is better and bigger. |
| video.pix_fmt | string |  | "yuv420p" | Output pixel format. yuv420p plays everywhere; yuv444p / yuv420p10le need a matching crf and player. |
| video.color | string |  | "bt709" | Colour space tagged on the output (bt709, bt601, bt2020nc). Frames are converted from full-range BT.601 JPEG / RGB PNG to BT.709 video range. |
| audio | ref |  |  | Optional audio file muxed in the same ffmpeg pass: a workspace path, job:<id>/<output> or pin:<name>. Trimmed to [from_s, to_s] and padded with silence when it is shorter than the video. |
| audio_codec | string |  | "aac" | Audio encoder for the muxed audio stream (aac, libmp3lame, alac, ...). |
| audio_bitrate_k | integer |  | 192 | Audio bitrate in kbit/s (ignored by lossless codecs). |
| warmup | boolean |  | true | Take and discard one cheap screenshot per page before the real frames. Headless Chromium stalls for about 15 s on a fresh page's first screenshot, so leave this on unless you know the pages are warm. |
| frame_timeout_s | number |  | 15 | How long one frame (seek + screenshot) may take before it is retried. |
| frame_retries | integer |  | 3 | Attempts per frame; the frame is re-seeked before every retry. All attempts failing fails the job. |
| ready_timeout_s | number |  | 60 | How long a page may take to set window.__motion.ready = true. |
| offline | boolean |  | false | Block every request whose origin is not the local static server (fonts, CDNs, analytics); each block is recorded in page_errors. The page itself is always served. |
| device_scale_factor | number |  | 1 | Device pixel ratio of the browser contexts. Above 1 renders a page designed for CSS pixels at a higher pixel count. |
| name | string |  | "video.mp4" | Output file name inside the job's out folder, e.g. video.mp4 or picture/act1.mp4. The extension follows the codec. |

### Example: Half a second of a tiny page (end time from window.__motion.duration)

```json
{
  "page": "pages/tiny.html",
  "workers": 1,
  "fps": 10
}
```

### Example: A section with an audio file muxed in

```json
{
  "page": "pages/tiny.html",
  "workers": 1,
  "fps": 10,
  "from_s": 0.2,
  "to_s": 0.5,
  "audio": "tone.wav",
  "video": {
    "crf": 28,
    "preset": "ultrafast"
  }
}
```

## picture.stills

**Picture stills**: Write still frames of an HTML page that exposes window.__motion (ready, seek(t), duration?, size?) as PNG or JPEG, at the times you ask for.

Serves the page over http from the workspace (plus /_mx/lib/... browser libraries), opens one browser page, and seeks to each requested time to write one image. Same page contract as picture.render: window.__motion = {ready: true, seek(t) -> void | Promise, duration?, size?: {width, height}}. Size comes from width/height or from window.__motion.size. Output names carry the time to three decimals, so a review folder can be read in order.

class: capture · deterministic: no · cache: off · version 1.0.0

| field | type | required | default | description |
| --- | --- | --- | --- | --- |
| page | ref | yes |  | The HTML page to capture: a workspace path, job:<id>/<output> or pin:<name>. It must set window.__motion = {ready: true, seek(t), duration?, size?}. |
| inject | array |  |  | HTML fragments spliced into the page in order: at the first <!--mx:inject--> marker, else right before </body>. |
| inject[] | ref |  |  | An HTML fragment file to splice into the page: a workspace path, job:<id>/<output> or pin:<name>. |
| globals | object |  |  | Window globals defined before the page scripts run: NAME -> any JSON value (written as window.NAME = ...). Names must be JS identifiers. |
| globals_files | object |  |  | Window globals read from JSON files: NAME -> a .json file (workspace path, job:<id>/<output> or pin:<name>). An entry in globals wins over the same name here. |
| query | string |  | "render" | Query string appended to the page URL (without the '?'), so a page can tell capture from preview. |
| width | integer |  |  | Viewport width in pixels. Omit to use window.__motion.size.width. |
| height | integer |  |  | Viewport height in pixels. Omit to use window.__motion.size.height. |
| times | array | yes |  | Times in seconds (>= 0); one image is written per entry, named still-<t to 3 decimals, zero-padded to 8 chars, e.g. 0012.500>.<ext>. |
| times[] | number |  |  |  |
| format | enum |  | "png" | Image format: png (lossless) or jpeg (smaller, quality applies). JPEG output uses the .jpg extension. |
| quality | integer |  | 90 | JPEG quality when format is jpeg. Ignored for png. |
| offline | boolean |  | false | Block every request whose origin is not the local static server (fonts, CDNs, analytics); each block is recorded in page_errors. |
| device_scale_factor | number |  | 1 | Device pixel ratio of the browser context. Above 1 renders a page designed for CSS pixels at a higher pixel count. |
| warmup | boolean |  | true | Take and discard one cheap screenshot before the real stills. Headless Chromium stalls for about 15 s on a fresh page's first screenshot, so leave this on. |
| frame_timeout_s | number |  | 15 | How long one still (seek + screenshot) may take before it is retried. |
| frame_retries | integer |  | 3 | Attempts per still; the page is re-seeked before every retry. All attempts failing fails the job. |
| ready_timeout_s | number |  | 60 | How long the page may take to set window.__motion.ready = true. |

### Example: One still of a tiny page

```json
{
  "page": "pages/tiny.html",
  "times": [
    0.125
  ]
}
```

## sfx.freesound

**Sound fetch (Freesound)**: The Freesound provider of sfx.fetch: bring Freesound sounds into a job as WAV files, measured (attack, loudest stretch, peak), with each sound's licence and a ready credit line in credits.json. Needs the freesound_api_key secret file and network access.

Looks every sound up on Freesound (API v2) first, so a sound whose licence is not in `licenses` fails the job before anything is downloaded. Then it downloads each sound's high-quality MP3 preview (an API key gives previews; Freesound's original files need its OAuth2 login, which this tool does not do), converts it to WAV at `sample_rate` and `channels`, and measures it: `onset_s` (where it becomes audible, so a hit can be placed on its cut), `loudest_s` (where its loudest one-second stretch starts, so a texture or ambience can start from its busiest part) and `peak_db`. credits.json lists every sound's title, author, link, licence and a credit line. Licences differ per sound: CC0 needs no credit, CC BY needs the credit line, CC BY-NC forbids commercial use. Identical requests reuse the earlier download (cache "reuse"); submit with cache "off" to download again. Reads the freesound_api_key secret file (an API key from freesound.org/apiv2/apply); the key is sent only in the Authorization header to the API, never to the preview server, and never appears in results or logs. Retries 429, 5xx and network errors.

class: audio · deterministic: no · cache: reuse · version 1.0.0 · implements: sfx.fetch (provider freesound)

| field | type | required | default | description |
| --- | --- | --- | --- | --- |
| sounds | array | yes |  | The sounds to fetch, in order: a Freesound id as a string (the file is named freesound-<id>.wav) or {id, name}. |
| sounds[] |  |  |  |  |
| licenses | array |  |  | Refuse any sound whose licence is not one of these: cc0, by, by-nc, sampling+ (invalid-input before any download). Omit to accept every licence. |
| licenses[] | enum |  |  | A licence code. |
| sample_rate | integer |  | 48000 | Sample rate of the WAV files in Hz. Default 48000. |
| channels | enum |  | 2 | 1 (mono) or 2 (stereo; a mono sound is copied to both). Default 2. |
| format | enum |  | "wav24" | WAV encoding: wav (16-bit), wav24 (24-bit) or wav32f (32-bit float). Default wav24. |

### Example: Two sounds, public domain only

```json
{
  "sounds": [
    {
      "id": "442773",
      "name": "splash"
    },
    "188210"
  ],
  "licenses": [
    "cc0"
  ]
}
```

## sfx.freesound-search

**Sound search (Freesound)**: The Freesound provider of sfx.search: search Freesound's recorded sound effects and ambiences, filtered by licence and length, and list candidates with their licence, author and a preview link. Needs the freesound_api_key secret file and network access.

Runs a Freesound text search (API v2) and returns the candidates in the sfx.search shape, plus Freesound's own fields (downloads, rating). Licence codes map to Freesound's licence filter (cc0 = Creative Commons 0, by = Attribution, by-nc = Attribution NonCommercial, sampling+ = Sampling+); min_seconds and max_seconds become a duration range. `filter` adds any raw Freesound filter (for example `samplerate:48000` or `tag:foley`), and `sort` picks the order. Reads the freesound_api_key secret file (an API key from freesound.org/apiv2/apply); the key is sent only in the Authorization header to the API and never appears in results or logs. Retries 429, 5xx and network errors. Freesound matches EVERY word of a query, so a long query can find nothing where a shorter one finds plenty: a query of several words that finds nothing returns a warning saying so. With `fewer_words: true` such a search is repeated with the last word dropped each time ("woman grunt effort short", then "woman grunt effort", "woman grunt", "woman"), with the same filter, sort, limit and page, until one finds sounds; `query_used` names the query the sounds came from, and a warning names both queries. Put the words that matter most first. Bring a pick into a job with sfx.fetch (provider freesound).

class: light · deterministic: no · cache: off · version 1.1.0 · implements: sfx.search (provider freesound)

| field | type | required | default | description |
| --- | --- | --- | --- | --- |
| query | string | yes |  | What to look for, in plain words, for example "wooden door creak". |
| limit | integer |  | 15 | How many candidates to return at most (one Freesound page). Default 15. |
| min_seconds | number |  |  | Keep only sounds at least this long. |
| max_seconds | number |  |  | Keep only sounds at most this long. |
| licenses | array |  |  | Keep only sounds under these licences: cc0, by, by-nc, sampling+. Omit for every licence. |
| licenses[] | enum |  |  | A licence code. |
| filter | string |  |  | Extra raw Freesound filter terms, added to the licence and length filter, e.g. "tag:foley samplerate:48000". |
| sort | enum |  |  | Result order: score (best text match, Freesound's default), rating_desc, downloads_desc, duration_asc or _desc, created_desc or _asc. Omit for score. |
| page | integer |  |  | Which page of results (of `limit` each). Omit for the first. |
| fewer_words | boolean |  | false | What to do when the query finds nothing. false (default): one search, exactly as written. true: search again with the last word dropped each time, down to the first word alone, until a search finds sounds; the filter, sort, limit and page stay the same. A "quoted phrase" counts as one word. At most one extra request per dropped word. The result's query_used names the query that found the sounds; ask for further pages with that query. |

### Example: Public-domain door creaks under 5 seconds

```json
{
  "query": "wooden door creak",
  "max_seconds": 5,
  "licenses": [
    "cc0"
  ],
  "limit": 10
}
```

### Example: A calm room tone, best rated first

```json
{
  "query": "room tone quiet classroom",
  "min_seconds": 10,
  "sort": "rating_desc"
}
```

### Example: A short effort grunt, falling back to fewer words when all four find nothing

```json
{
  "query": "woman grunt effort short",
  "max_seconds": 3,
  "fewer_words": true
}
```

## sfx.synth

**SFX synthesis**: Synthesize sound effects from a recipe module: a workspace .mjs or the built-in generic recipes. Each sound is finished (trim, fades, normalise), written as a WAV and measured.

Runs a sound-effect recipe and renders each named sound with the shared DSP kit at 48 kHz stereo. A recipe is a workspace .mjs/.js file, or the built-in `generic` recipes. Recipe contract: `export const sounds = { name(kit, params) { /* return [Float32Array, Float32Array] at kit.SR (48000) */ } }` (a sound may be async); optionally `export const finish = { name: { peak_db: -3 } }` for per-sound finish overrides and `export const describe = { name: 'one line' }` for descriptions. `kit` is the DSP kit (osc, noise, filters, envelopes, crush, reverb, echo, pal, rng, ...). `params[name]` is passed through from the request. Every sound is finished with the `finish` options (DC block, head/tail trim, fades, peak normalise), written to `<name>.wav`, and measured. `sounds.json` holds the per-sound results.

class: audio · deterministic: no · cache: off · version 1.1.0

| field | type | required | default | description |
| --- | --- | --- | --- | --- |
| recipe | ref |  |  | Workspace path/ref to a .mjs or .js recipe module exporting `sounds` (and optionally `describe`/`finish`). Exactly one of `recipe` or `builtin` is required. |
| builtin | enum |  |  | Use the built-in generic recipes instead of a workspace module. Exactly one of `recipe` or `builtin` is required. |
| sounds | array |  |  | Sound names to render, in order. Omit to render every sound the recipe exports. |
| sounds[] | string |  |  | A sound name exported by the recipe's `sounds` object. |
| params | object |  |  | Recipe parameters keyed by sound name. Each value is passed to the recipe as its second argument. Built-in params (defaults): rain_bed {seconds 8, density 1, tone 0.5}, glitch_cut {seconds 0.25}, glitch_micro {seconds 0.08}, whoosh_by {seconds 0.9, pitch 1}, swish {seconds 0.35}, thump {seconds 0.6, pitch 1}, burst {seconds 1.2}, ui_blip {pitch 1}. A recipe may export `params` (name -> defaults); unknown keys are then reported in warnings. |
| palette | object |  |  | Named palette audio files that recipes slice with kit.pal(name, k, slot); each is decoded to 48 kHz stereo before the recipe runs. |
| finish | object |  |  | Finish options applied to every sound. These override a recipe's per-sound `finish` export. |
| finish.head | boolean |  | true | Trim leading near-silence (below head_db) before normalising. |
| finish.head_db | number |  | -54 | Head-trim threshold in dBFS (relative to the sound's peak). |
| finish.tail_db | number |  | -62 | Tail-trim threshold in dBFS (relative to the sound's peak). |
| finish.fade_in_s | number |  | 0.002 | Fade-in length in seconds. |
| finish.fade_out_s | number |  | 0.03 | Fade-out length in seconds (capped at a third of the sound). |
| finish.peak_db | number |  | -1 | Target peak in dBFS after normalisation. |
| format | enum |  | "wav24" | WAV bit depth: wav = 16-bit, wav24 = 24-bit, wav32f = 32-bit float. |
| seed | integer |  | 1 | PRNG seed for the kit; the same seed renders the same sound. |
| (one of) |  |  |  | recipe \| builtin |

### Example: Built-in thump

```json
{
  "builtin": "generic",
  "sounds": [
    "thump"
  ]
}
```

### Example: Inline recipe with two sounds

```json
{
  "recipe": "sfx/my.mjs"
}
```

## timeline.layout

**Timeline layout**: Lay scenes out from voice-over lines, or cut them to a song's form (scenes in beats or bars, or until bar N): cue times, scene lengths, optional beat snapping, music markers, named times and a grid report. Writes timeline.json and dialogue-clips.json.

A pure layout helper with two ways in. Voice first: each scene is as long as its lines plus the lead, gaps and tail you ask for (all zero by default, nothing snapped), or a fixed duration_s. Audio lines are measured at their speech end (Piper leaves trailing silence), not their file length. Music first, when the song is made before the picture: write the song's form as the grid (bpm, beats_per_bar, and offset_s = where bar 0 falls), give each scene its length in beats or bars, or let it run until a time ("bar:8", "beat:30" or seconds), then check grid_report in the result: every scene end with its time, its beat and whether it is on a beat. The report is information only; nothing is snapped or refused. Lines in such a scene keep their cues; when they need longer than the scene, a warning gives the overrun and the length is kept. The two ways mix freely, scene by scene. Optional beat snapping, markers that align the music grid to a scene (the music_offset_s / beatOffset), named times, and a per-frame voice envelope are available when you want them. It never renders or mixes anything; it only computes numbers.

class: light · deterministic: yes · cache: auto · version 1.2.0 · presets: voice-driven-classic

| field | type | required | default | description |
| --- | --- | --- | --- | --- |
| defaults | object |  |  | Layout defaults for every scene. All neutral (0, no snapping) unless set. |
| defaults.lead_s | number |  | 0 | Seconds from the scene start to the first line (default 0). |
| defaults.gap_s | number |  | 0 | Seconds between two lines when a line sets no pause_s (default 0). |
| defaults.tail_s | number |  | 0 | Seconds after the last line before the scene ends (default 0). |
| defaults.min_s | number |  | 0 | Minimum scene length in seconds (default 0). |
| defaults.snap_beats | number\|null |  | null | Round every scene length up to a multiple of this many beats (needs grid). null = no snapping (default). |
| grid | object |  |  | Musical grid: the song's form. Required for snap_beats, beats, bars, markers and bar:/beat: times (in times and until). When given, the result has grid_report. |
| grid.bpm | number | yes |  | Beats per minute. |
| grid.beats_per_bar | number |  | 4 | Beats in a bar (default 4). |
| grid.offset_s | number |  | 0 | Seconds from 0 to bar 0 (default 0). bar:/beat: times, beats/bars scenes and grid_report all count from here. |
| preset | string |  |  | Named layout preset from presets/timeline/ (for example voice-driven-classic), merged under this request. |
| scenes | array | yes |  | Scenes in playback order; each starts where the previous one ends. |
| scenes[].id | string | yes |  | Scene id (letters, digits, _ or -), used by times and markers. |
| scenes[].duration_s | number |  |  | Fixed scene length in seconds. Overrides the line-driven length and is used exactly (not snapped). Set at most one of duration_s, beats, bars and until. |
| scenes[].beats | number |  |  | Scene length in beats of grid (needs grid), used exactly: not snapped, min_s ignored. Overrides the line-driven length; lines that need longer give a warning and the length is kept. Set at most one of duration_s, beats, bars and until. |
| scenes[].bars | number |  |  | Scene length in bars of grid (one bar = beats_per_bar beats; needs grid), used exactly like beats. Set at most one of duration_s, beats, bars and until. |
| scenes[].until | number\|string |  |  | The scene ends at this time and fills from its start up to it: seconds, or "bar:<n>[+-off]" / "beat:<n>[+-off]" on grid (0-based, counted from grid.offset_s; n may be fractional, as in bar:17.25; off is seconds, or beats with a b, as in -1b; needs grid). Must be after the scene's start. Lines that need longer give a warning and the end is kept. Set at most one of duration_s, beats, bars and until. |
| scenes[].lead_s | number |  |  | Overrides defaults.lead_s for this scene. |
| scenes[].gap_s | number |  |  | Overrides defaults.gap_s for this scene. |
| scenes[].tail_s | number |  |  | Overrides defaults.tail_s for this scene. |
| scenes[].min_s | number |  |  | Overrides defaults.min_s for this scene. |
| scenes[].snap_beats | number\|null |  |  | Overrides defaults.snap_beats for this scene (null = do not snap this scene). |
| scenes[].lines | array |  |  | Voice-over lines in order. Omit for an empty scene. In a scene of fixed length (duration_s, beats, bars or until) the cues are laid out the same way, from the scene start. |
| scenes[].lines[].audio | ref |  |  | Audio for the line: a workspace path, job:<id>/<output> or pin:<name>. Its speech end (threshold speech_end_threshold_db) sets the cue length. |
| scenes[].lines[].dur_s | number |  |  | Cue length in seconds when there is no audio. |
| scenes[].lines[].text | string |  |  | Caption text, kept in the cue. |
| scenes[].lines[].who | string |  |  | Speaker name, used to group the per-speaker voice envelope. |
| scenes[].lines[].pause_s | number |  |  | Seconds before this line; overrides gap_s for this line (ignored on the first line). |
| scenes[].lines[].tempo | number |  | 1 | Playback speed of the line (default 1). The cue lasts speech_end / tempo seconds. |
| (one of) |  |  |  | audio \| dur_s \| text |
| speech_end_threshold_db | number |  | -40 | dBFS threshold that marks the end of speech in an audio line (default -40). |
| markers | object |  |  | Named markers: each names the scene it sits on and what the music grid should align to there. |
| align_to | string |  |  | Name of the marker whose alignment sets the global music_offset_s (beatOffset). Other markers report their bar index with that offset. |
| times | object |  |  | Named times resolved against the computed timeline, e.g. {"hit": "b#0.end-0.1"}. |
| envelope | object |  |  | Optional per-frame voice loudness for the picture to react to. Only audio lines contribute. |
| envelope.fps | number | yes |  | Frames per second of the envelope. |
| envelope.normalize | enum |  | "peak" | peak = scale so the loudest frame is gain; none = raw RMS. Default peak. |
| envelope.gain | number |  | 1.25 | Multiplier applied before clamping to 0..1 (default 1.25). |
| envelope.per_speaker | boolean |  | true | true = voices keyed by who; false = a single voice array. Default true. |
| extra | object |  |  | Fields copied verbatim into the root of timeline.json (name, size, fps, fonts, poster...). |

### Example: Two scenes from explicit line durations, all defaults neutral

```json
{
  "scenes": [
    {
      "id": "intro",
      "lines": [
        {
          "dur_s": 1,
          "text": "One"
        },
        {
          "dur_s": 2,
          "text": "Two"
        }
      ]
    },
    {
      "id": "outro",
      "lines": [
        {
          "dur_s": 1.5,
          "text": "Three"
        }
      ]
    }
  ]
}
```

### Example: Snap a 3 s scene up to a 2 s bar (4 beats at 120 bpm)

```json
{
  "grid": {
    "bpm": 120,
    "beats_per_bar": 4
  },
  "defaults": {
    "snap_beats": 4
  },
  "scenes": [
    {
      "id": "scene",
      "lines": [
        {
          "dur_s": 3
        }
      ]
    }
  ]
}
```

### Example: Music first: a 132 bpm 4/4 song whose bar 0 falls at 0.5 s, cut in bars and beats and until bar 9; grid_report shows every cut on a beat

```json
{
  "grid": {
    "bpm": 132,
    "beats_per_bar": 4,
    "offset_s": 0.5
  },
  "scenes": [
    {
      "id": "pickup",
      "until": "bar:0"
    },
    {
      "id": "verse",
      "bars": 4,
      "lines": [
        {
          "dur_s": 2.5,
          "text": "They called it a glitch."
        }
      ]
    },
    {
      "id": "fill",
      "beats": 2
    },
    {
      "id": "chorus",
      "until": "bar:9"
    },
    {
      "id": "outro",
      "bars": 1
    }
  ],
  "times": {
    "outro": "outro",
    "bar_9": "bar:9"
  }
}
```

### Example: A drop marker aligns the music grid and a named time points at a cue end

```json
{
  "grid": {
    "bpm": 120
  },
  "scenes": [
    {
      "id": "a",
      "lines": [
        {
          "dur_s": 3
        }
      ]
    },
    {
      "id": "b",
      "lines": [
        {
          "dur_s": 2
        }
      ]
    }
  ],
  "markers": {
    "drop": {
      "scene": "b",
      "align": "bar"
    }
  },
  "align_to": "drop",
  "times": {
    "hit": "b#0.end-0.1"
  }
}
```

### Example: The voice-driven-classic preset

```json
{
  "preset": "voice-driven-classic",
  "grid": {
    "bpm": 120
  },
  "scenes": [
    {
      "id": "a",
      "lines": [
        {
          "dur_s": 1,
          "text": "Hello"
        }
      ]
    }
  ]
}
```

### Example: A cue measured from a WAV's speech end, with a per-speaker voice envelope

```json
{
  "scenes": [
    {
      "id": "s",
      "lines": [
        {
          "audio": "line.wav",
          "text": "hi",
          "who": "narrator"
        }
      ]
    }
  ],
  "envelope": {
    "fps": 10
  }
}
```

## video.comfyui

**Video generation (ComfyUI server)**: The ComfyUI provider of video.generate: run a saved ComfyUI workflow (API format) on your ComfyUI server as an HTTP API, with the prompt, images, seed and length filled in, and get the clip back. Needs the comfyui_url secret file.

The server is reached only through its HTTP API: images are uploaded with POST /upload/image, the filled-in workflow is queued with POST /prompt, the job polls GET /history/<prompt_id> (and GET /queue), and the saved video is downloaded with GET /view. Which model runs, its steps and its sampler are the workflow's; this tool only sets the inputs named in `bind` and `set`. Camera moves are written into the prompt. Secrets (files in the secrets dir, never in a workspace): comfyui_url (the server address, required), comfyui_token (sent as a Bearer token, for a proxy or gateway in front of ComfyUI, optional) and comfyui_org_api_key (passed as extra_data.api_key_comfy_org, for workflows whose API nodes call paid models through comfy.org, optional). Cost: prices/comfyui.json says how calls are billed; by default the server is self-hosted and calls are recorded at 0 USD; a workflow that calls paid API nodes needs a rule there (or max_usd). A task is the server's prompt_id; if the job stops while the server works, submit again with task_id to download the result without queueing it again.

class: video-gen · deterministic: no · cache: reuse · version 1.0.0 · unavailable: secret "comfyui_url" is missing (file comfyui_url in the secrets dir) · implements: video.generate (provider comfyui)

| field | type | required | default | description |
| --- | --- | --- | --- | --- |
| prompt | string | yes |  | What happens in the shot: subject, action, setting, light. May be empty when an image leads (image-to-video). |
| style | string |  |  | The look, kept apart from the prompt so every shot of a project can share it (for example a project's art direction). Added to the prompt as "Style: ...". |
| negative_prompt | string |  |  | What to keep out of the shot. Providers that have no such field add a warning and ignore it. |
| image | ref |  |  | The first frame (image-to-video): a workspace PNG or JPEG, or a job:/pin: ref, for example a graded still or the last frame of the previous shot. |
| end_image | ref |  |  | The last frame, for providers that can end on one (first-and-last-frame). Needs `image`. |
| seconds | number |  |  | Length of the clip, set at bind.seconds (or bind.frames with fps). The workflow's own length is used when it is not bound. |
| aspect | string |  |  | Shape, for example 16:9, 9:16 or 1:1. With `image`, most providers follow the image's shape instead. |
| resolution | string |  |  | Resolution class, for example 480p, 720p, 768p, 1080p, 2k or 4k. Each provider accepts only some, per model; its tool says which. |
| model | string |  |  | A name for the model the workflow runs, for the ledger and the result (default: the workflow file name). The workflow itself decides what runs. |
| camera | array |  |  | Camera moves, in order: static, truck-left, truck-right, pan-left, pan-right, push-in, pull-out, pedestal-up, pedestal-down, tilt-up, tilt-down, zoom-in, zoom-out, shake, tracking. |
| camera[] | enum |  |  | One camera move. |
| seed | integer |  |  | Seed, for providers that take one (a warning otherwise). The same seed and input is not a promise of the same clip with every provider. |
| audio | boolean |  |  | Ask for sound with the picture, for models that can make it (a warning otherwise). |
| name | string |  |  | Output file name without .mp4. |
| max_usd | number |  |  | The most this call may cost. The job fails before any call when the price passes it, and when the provider's price table has no rule for this call, this is the amount reserved. |
| task_id | string |  |  | Fetch an earlier task of this provider instead of starting a new one: no new charge. Its id is in the earlier job's log, result or error. |
| workflow | ref | yes |  | The workflow to run, in ComfyUI's API format (in ComfyUI: Workflow > Export (API)), as a workspace file, for example workflows/hailuo-i2v.api.json. The editor format (with "nodes" and "links") is refused. |
| bind | object | yes |  | Where each request field goes in the workflow, as "<node id>.inputs.<input name>" (node ids are the keys of the API-format file). Fields that are not bound keep the workflow's own values and add a warning. |
| bind.prompt | string | yes |  | The text input that takes the prompt (with style and camera), e.g. "6.inputs.text". |
| bind.negative_prompt | string |  |  | The text input for negative_prompt. |
| bind.image | string |  |  | The LoadImage input that takes the first frame, e.g. "12.inputs.image". The image is uploaded to the server first. |
| bind.end_image | string |  |  | The LoadImage input for the last frame. |
| bind.seed | string |  |  | The seed (or noise_seed) input. |
| bind.seconds | string |  |  | An input that takes the length in seconds. |
| bind.frames | string |  |  | An input that takes the length in frames (needs `fps`: frames = seconds x fps, +1 with frames_plus_one). |
| bind.fps | string |  |  | An input that takes the frame rate. |
| bind.width | string |  |  | An input that takes the width (computed from aspect and resolution, a multiple of 16). |
| bind.height | string |  |  | An input that takes the height. |
| set | object |  |  | Any other node inputs to set, as {"<node id>.inputs.<name>": value}, e.g. {"3.inputs.steps": 30}. |
| fps | number |  |  | The workflow's frame rate, used to turn seconds into frames for bind.frames and set at bind.fps. |
| frames_plus_one | boolean |  | false | Add one frame to the count (models that want 4n+1 or 8n+1 frames, e.g. 121 for 5 s at 24 fps). |
| output_node | string |  |  | The id of the node whose saved video is the clip, when the workflow saves more than one. |

### Example: An image-to-video workflow exported from ComfyUI

```json
{
  "prompt": "She turns towards the window, curtains move in the wind",
  "image": "projects/upstairs/stills/s04.png",
  "workflow": "workflows/i2v.api.json",
  "bind": {
    "prompt": "6.inputs.text",
    "image": "12.inputs.image",
    "seed": "3.inputs.seed",
    "frames": "40.inputs.length"
  },
  "fps": 24,
  "frames_plus_one": true,
  "seconds": 5,
  "seed": 7
}
```

## video.kling

**Video generation (Kling)**: The Kling provider of video.generate: Kling 4.0, 3.0 and 2.x clips from a prompt, a first frame or first and last frames, on Kling's API-key API. Needs the kling_api_key secret file.

Uses Kling's API-key design, where the model is in the path (POST /text-to-video/<model> or /image-to-video/<model>, poll GET /tasks?task_ids=, download outputs[].url; MX_KLING_URL sets the host, default https://api-singapore.klingai.com). Models: kling-4.0 (3 to 30 s, 720p/1080p/4k), kling-4.0-flash (3 to 20 s, 720p), kling-3.0-turbo, kling-v3 (3 to 15 s), kling-v2-6 and kling-v2-5-turbo (5 or 10 s). The legacy access-key/secret-key API (JWT) is not used. Kling reports what each task cost; an amount in USD settles the ledger exactly. The job's id is sent as external_task_id. Camera moves and negative_prompt are written into the prompt (the API has no field for them). The expected price (prices/kling.json) is reserved against the workspace budgets before the task is created; if the job stops after the task was created, submit the same input with task_id to download it without paying again. Identical requests reuse the earlier clip (cache "reuse"); submit with cache "off" for a new take.

class: video-gen · deterministic: no · cache: reuse · version 1.0.0 · unavailable: secret "kling_api_key" is missing (file kling_api_key in the secrets dir) · implements: video.generate (provider kling)

| field | type | required | default | description |
| --- | --- | --- | --- | --- |
| prompt | string | yes |  | What happens in the shot: subject, action, setting, light. May be empty when an image leads (image-to-video). |
| style | string |  |  | The look, kept apart from the prompt so every shot of a project can share it (for example a project's art direction). Added to the prompt as "Style: ...". |
| negative_prompt | string |  |  | What to keep out of the shot. Providers that have no such field add a warning and ignore it. |
| image | ref |  |  | The first frame (image-to-video): a workspace PNG or JPEG, or a job:/pin: ref, for example a graded still or the last frame of the previous shot. |
| end_image | ref |  |  | The last frame (kling-4.0, kling-v3, kling-v2-6). Needs `image`. |
| seconds | number |  |  | Length in whole seconds, per model: 3 to 30 (4.0), 3 to 20 (4.0-flash), 3 to 15 (v3, 3.0-turbo), 5 or 10 (2.x). Default 5. |
| aspect | string |  |  | Shape: 16:9, 9:16 or 1:1 (4.0 adds 21:9, 4:3, 3:4). Not sent with an image: the clip follows the image. |
| resolution | string |  | "720p" | Resolution: 720p (default), 1080p or 4k, per model. |
| model | string |  | "kling-v3" | Kling model id (path name): kling-v3 (default), kling-4.0, kling-4.0-flash, kling-3.0-turbo, kling-v2-6, kling-v2-5-turbo. |
| camera | array |  |  | Camera moves, in order: static, truck-left, truck-right, pan-left, pan-right, push-in, pull-out, pedestal-up, pedestal-down, tilt-up, tilt-down, zoom-in, zoom-out, shake, tracking. |
| camera[] | enum |  |  | One camera move. |
| seed | integer |  |  | Seed, for providers that take one (a warning otherwise). The same seed and input is not a promise of the same clip with every provider. |
| audio | boolean |  |  | Native sound (audio "native") or none ("off"); kling-v3 with sound costs more. Left to the model when absent. |
| name | string |  |  | Output file name without .mp4. |
| max_usd | number |  |  | The most this call may cost. The job fails before any call when the price passes it, and when the provider's price table has no rule for this call, this is the amount reserved. |
| task_id | string |  |  | Fetch an earlier task of this provider instead of starting a new one: no new charge. Its id is in the earlier job's log, result or error. |

### Example: A 5 s first-frame shot

```json
{
  "prompt": "The door opens slowly, dust in the light",
  "image": "projects/upstairs/stills/s02.png",
  "seconds": 5,
  "camera": [
    "push-in"
  ],
  "max_usd": 1
}
```

## video.minimax

**Video generation (MiniMax H3)**: The MiniMax provider of video.generate: MiniMax H3 (Hailuo 3) clips from a prompt, a first frame or first and last frames, 4 to 15 s, with sound by default. Needs the minimax_api_key secret file.

Uses MiniMax's v2 video API (POST /v2/video_generation, poll /v2/query/video_generation/<task_id>, download content.url; MX_MINIMAX_URL sets the host, https://api.minimax.cn in China). Models: MiniMax-H3 (480p, 768p, 2k), -Highspeed, -Lite, -Max and -Max-Turbo (5 to 15 s), -MG (768p, 2k), -NC (fast previews). With an image the clip follows the image's shape. MiniMax reports output seconds, not money: the ledger settles at those seconds times the listed rate. The API takes no seed or negative prompt. Camera moves and negative_prompt are written into the prompt (the API has no field for them). The expected price (prices/minimax.json) is reserved against the workspace budgets before the task is created; if the job stops after the task was created, submit the same input with task_id to download it without paying again. Identical requests reuse the earlier clip (cache "reuse"); submit with cache "off" for a new take.

class: video-gen · deterministic: no · cache: reuse · version 1.0.0 · unavailable: secret "minimax_api_key" is missing (file minimax_api_key in the secrets dir) · implements: video.generate (provider minimax)

| field | type | required | default | description |
| --- | --- | --- | --- | --- |
| prompt | string | yes |  | What happens in the shot: subject, action, setting, light. May be empty when an image leads (image-to-video). |
| style | string |  |  | The look, kept apart from the prompt so every shot of a project can share it (for example a project's art direction). Added to the prompt as "Style: ...". |
| negative_prompt | string |  |  | What to keep out of the shot. Providers that have no such field add a warning and ignore it. |
| image | ref |  |  | The first frame (image-to-video): a workspace PNG or JPEG, or a job:/pin: ref, for example a graded still or the last frame of the previous shot. |
| end_image | ref |  |  | The last frame, for providers that can end on one (first-and-last-frame). Needs `image`. |
| seconds | number |  |  | Length in whole seconds: 4 to 15 (5 to 15 on the Max models). Default 6. |
| aspect | string |  |  | Shape, for example 16:9, 9:16 or 1:1. With `image`, most providers follow the image's shape instead. |
| resolution | string |  | "768p" | Resolution: 480p, 768p (default) or 2k (MiniMax-H3 and -MG only). |
| model | string |  | "MiniMax-H3" | MiniMax video model: MiniMax-H3 (default), MiniMax-H3-Highspeed, MiniMax-H3-Lite, MiniMax-H3-Max, MiniMax-H3-Max-Turbo, MiniMax-H3-MG, MiniMax-H3-NC. |
| camera | array |  |  | Camera moves, in order: static, truck-left, truck-right, pan-left, pan-right, push-in, pull-out, pedestal-up, pedestal-down, tilt-up, tilt-down, zoom-in, zoom-out, shake, tracking. |
| camera[] | enum |  |  | One camera move. |
| seed | integer |  |  | Seed, for providers that take one (a warning otherwise). The same seed and input is not a promise of the same clip with every provider. |
| audio | boolean |  |  | Make sound with the picture (MiniMax's default is true). |
| name | string |  |  | Output file name without .mp4. |
| max_usd | number |  |  | The most this call may cost. The job fails before any call when the price passes it, and when the provider's price table has no rule for this call, this is the amount reserved. |
| task_id | string |  |  | Fetch an earlier task of this provider instead of starting a new one: no new charge. Its id is in the earlier job's log, result or error. |

### Example: A 6 s 768p shot

```json
{
  "prompt": "Rain on a neon street at night, a cyclist passes",
  "seconds": 6,
  "aspect": "9:16",
  "camera": [
    "tracking"
  ],
  "max_usd": 1
}
```

## video.openrouter

**Video generation (OpenRouter)**: The OpenRouter provider of video.generate: many video models behind one key (MiniMax Hailuo, Seedance, Veo, Wan, Runway...), with the real cost of every job reported back. Needs the openrouter_api_key secret file.

Uses OpenRouter's video API (POST /videos, poll GET /videos/<id>, download GET /videos/<id>/content; MX_OPENROUTER_URL sets the host). Any model in GET https://openrouter.ai/api/v1/videos/models can be named, for example minimax/hailuo-3, minimax/hailuo-3-max, bytedance/seedance-2.0, google/veo-3.1; each model has its own lengths, resolutions and shapes, and OpenRouter refuses the ones it does not take (nothing is charged then). OpenRouter reports each job's cost in USD (usage.cost), which settles the ledger exactly; the price table is only for the reservation, so a model it does not list needs max_usd. Kling is not on OpenRouter. Camera moves and negative_prompt are written into the prompt (the API has no field for them). The expected price (prices/openrouter.json) is reserved against the workspace budgets before the task is created; if the job stops after the task was created, submit the same input with task_id to download it without paying again. Identical requests reuse the earlier clip (cache "reuse"); submit with cache "off" for a new take.

class: video-gen · deterministic: no · cache: reuse · version 1.0.0 · unavailable: secret "openrouter_api_key" is missing (file openrouter_api_key in the secrets dir) · implements: video.generate (provider openrouter)

| field | type | required | default | description |
| --- | --- | --- | --- | --- |
| prompt | string | yes |  | What happens in the shot: subject, action, setting, light. May be empty when an image leads (image-to-video). |
| style | string |  |  | The look, kept apart from the prompt so every shot of a project can share it (for example a project's art direction). Added to the prompt as "Style: ...". |
| negative_prompt | string |  |  | What to keep out of the shot. Providers that have no such field add a warning and ignore it. |
| image | ref |  |  | The first frame (image-to-video): a workspace PNG or JPEG, or a job:/pin: ref, for example a graded still or the last frame of the previous shot. |
| end_image | ref |  |  | The last frame, for providers that can end on one (first-and-last-frame). Needs `image`. |
| seconds | number |  |  | Length in whole seconds the model takes. Default 5. |
| aspect | string |  |  | Shape, for example 16:9, 9:16 or 1:1. With `image`, most providers follow the image's shape instead. |
| resolution | string |  |  | Resolution the model takes, for example 480p, 768p, 1080p (the model's own when absent). |
| model | string |  | "minimax/hailuo-3-max" | OpenRouter video model id, for example minimax/hailuo-3-max (default), minimax/hailuo-3, bytedance/seedance-2.0, google/veo-3.1. |
| camera | array |  |  | Camera moves, in order: static, truck-left, truck-right, pan-left, pan-right, push-in, pull-out, pedestal-up, pedestal-down, tilt-up, tilt-down, zoom-in, zoom-out, shake, tracking. |
| camera[] | enum |  |  | One camera move. |
| seed | integer |  |  | Seed, for providers that take one (a warning otherwise). The same seed and input is not a promise of the same clip with every provider. |
| audio | boolean |  |  | Ask for sound with the picture, for models that can make it (a warning otherwise). |
| name | string |  |  | Output file name without .mp4. |
| max_usd | number |  |  | The most this call may cost. The job fails before any call when the price passes it, and when the provider's price table has no rule for this call, this is the amount reserved. |
| task_id | string |  |  | Fetch an earlier task of this provider instead of starting a new one: no new charge. Its id is in the earlier job's log, result or error. |

### Example: A 5 s shot on MiniMax through OpenRouter

```json
{
  "prompt": "A kite rises over a grey beach",
  "seconds": 5,
  "aspect": "9:16",
  "max_usd": 1
}
```

## video.seedance

**Video generation (Seedance)**: The Seedance provider of video.generate: ByteDance Seedance 2.x clips (24 fps, with sound) from a prompt, a first frame or first and last frames, on BytePlus ModelArk. Needs the ark_api_key secret file.

Uses ModelArk's task API (POST /contents/generations/tasks, poll /contents/generations/tasks/<id>, download content.video_url within 24 h; MX_ARK_URL sets the host, default https://ark.ap-southeast.bytepluses.com/api/v3; Volcengine Ark in China is https://ark.cn-beijing.volces.com/api/v3 with its own model ids). Models: dreamina-seedance-2-0-260128 (default, 4 to 15 s, up to 4k), -2-0-fast-260128 and -2-0-mini-260615 (480p/720p), dreamina-seedance-2-5-260628 (4 to 30 s), -2-5-flash-261115. Seedance bills tokens: the ledger settles at usage.completion_tokens times the listed price per million. Seedance 2.x has a minimum charge and a low concurrency limit (3 tasks for individual accounts). Camera moves and negative_prompt are written into the prompt (the API has no field for them). The expected price (prices/seedance.json) is reserved against the workspace budgets before the task is created; if the job stops after the task was created, submit the same input with task_id to download it without paying again. Identical requests reuse the earlier clip (cache "reuse"); submit with cache "off" for a new take.

class: video-gen · deterministic: no · cache: reuse · version 1.0.0 · unavailable: secret "ark_api_key" is missing (file ark_api_key in the secrets dir) · implements: video.generate (provider seedance)

| field | type | required | default | description |
| --- | --- | --- | --- | --- |
| prompt | string | yes |  | What happens in the shot: subject, action, setting, light. May be empty when an image leads (image-to-video). |
| style | string |  |  | The look, kept apart from the prompt so every shot of a project can share it (for example a project's art direction). Added to the prompt as "Style: ...". |
| negative_prompt | string |  |  | What to keep out of the shot. Providers that have no such field add a warning and ignore it. |
| image | ref |  |  | The first frame (image-to-video): a workspace PNG or JPEG, or a job:/pin: ref, for example a graded still or the last frame of the previous shot. |
| end_image | ref |  |  | The last frame, for providers that can end on one (first-and-last-frame). Needs `image`. |
| seconds | number |  |  | Length in whole seconds: 4 to 15 (2.0), 4 to 30 (2.5). Default 5. |
| aspect | string |  |  | Shape, for example 16:9, 9:16 or 1:1. With `image`, most providers follow the image's shape instead. |
| resolution | string |  | "720p" | Resolution: 480p, 720p (default), 1080p or 4k, per model. |
| model | string |  | "dreamina-seedance-2-0-260128" | ModelArk model id: dreamina-seedance-2-0-260128 (default), dreamina-seedance-2-0-fast-260128, dreamina-seedance-2-0-mini-260615, dreamina-seedance-2-5-260628, dreamina-seedance-2-5-flash-261115. |
| camera | array |  |  | Camera moves, in order: static, truck-left, truck-right, pan-left, pan-right, push-in, pull-out, pedestal-up, pedestal-down, tilt-up, tilt-down, zoom-in, zoom-out, shake, tracking. |
| camera[] | enum |  |  | One camera move. |
| seed | integer |  |  | Seed. BytePlus documents it for Seedance 1.0; 2.x models may ignore it. |
| audio | boolean |  |  | Make sound with the picture (Seedance's default is true). |
| name | string |  |  | Output file name without .mp4. |
| max_usd | number |  |  | The most this call may cost. The job fails before any call when the price passes it, and when the provider's price table has no rule for this call, this is the amount reserved. |
| task_id | string |  |  | Fetch an earlier task of this provider instead of starting a new one: no new charge. Its id is in the earlier job's log, result or error. |

### Example: A 5 s 720p shot

```json
{
  "prompt": "A paper boat drifts down a gutter after rain",
  "seconds": 5,
  "aspect": "16:9",
  "camera": [
    "tracking"
  ],
  "max_usd": 1.5
}
```

## voice.elevenlabs

**Voice (ElevenLabs)**: The ElevenLabs provider of voice.speak: speak lines with an ElevenLabs voice to one WAV per line (plus the original MP3), with speech-start/end times. Needs the elevenlabs_api_key secret file and network access.

Performs each line in `lines` with one ElevenLabs voice and writes <name>.wav plus the provider's original <name>.mp3 (pcm_* formats write only the WAV). The result has the same fields as voice.piper (voice.speak contract), plus the model, per-line request ids, the characters billed and, when ElevenLabs reports it, the credits spent. eleven_v3 performs audio tags such as [whispers], [excited] or [laughs] inside the text. Lines are spoken one at a time; requests are retried on 429, 5xx and network errors. Identical requests reuse the earlier take by default (cache "reuse") to save credits: submit with cache "off" for a new take. The API key is read from a secret file and never appears in results or logs. A text-to-speech-only key cannot list voices: voice.list with provider elevenlabs then returns a catalogue of premade voices.

class: elevenlabs · deterministic: no · cache: reuse · version 2.0.0 · implements: voice.speak (provider elevenlabs)

| field | type | required | default | description |
| --- | --- | --- | --- | --- |
| voice | string | yes |  | ElevenLabs voice id, for example JBFqnCBsd6RMkjVDRZzb (George). voice.list with provider elevenlabs lists ids. |
| lines | array | yes |  | The lines to speak, in order; each becomes <name>.wav. A line is a plain string (named line-001, line-002, ...) or {text, name}. |
| lines[] |  |  |  |  |
| model | string |  | "eleven_v3" | ElevenLabs model id. eleven_v3 acts audio tags; eleven_multilingual_v2 is steadier; eleven_flash_v2_5 is the cheapest (about half the credits per character). |
| stability | number |  |  | Voice stability; eleven_v3 takes 0 (creative), 0.5 (natural) or 1 (robust). |
| similarity | number |  |  | Similarity boost to the original voice (maps to similarity_boost). |
| style | number |  |  | Style exaggeration (maps to style). |
| speed | number |  |  | Speaking rate, 1 = the voice's own pace (maps to voice_settings.speed). ElevenLabs accepts 0.7 to 1.2; for more, change the tempo with audio.process. |
| seed | integer |  |  | Seed for repeatable generation when the model supports it; the same seed is used for every line. Omit for varied takes. |
| language | string |  |  | ISO 639-1 language code (maps to language_code), for example en. Omit to let the model detect it. |
| output_format | string |  | "mp3_44100_128" | ElevenLabs output format: mp3_<rate>_<kbps> keeps the MP3 and decodes it to WAV; pcm_<rate> (paid tiers) writes the WAV directly. mp3_44100_128 is the best the Free tier allows. |
| speech_end_threshold_db | number |  | -40 | Level (dBFS) below which a sample counts as silence when measuring speech_start_s and speech_end_s. |

### Example: Two lines with George on eleven_v3

```json
{
  "voice": "JBFqnCBsd6RMkjVDRZzb",
  "lines": [
    "Hello from motionex.",
    {
      "text": "[whispers] Meet me at midnight.",
      "name": "midnight"
    }
  ]
}
```

### Example: Acted line, natural stability, fixed seed

```json
{
  "voice": "nPczCjzI2devNBz1zQrb",
  "lines": [
    {
      "text": "[excited] What's up, everyone!",
      "name": "opener"
    }
  ],
  "model": "eleven_v3",
  "stability": 0.5,
  "seed": 7
}
```

## voice.elevenlabs-voices

**Voices (ElevenLabs)**: The ElevenLabs provider of voice.list: the voices the key can use, or a catalogue of premade voices when the key may not list them. Needs the elevenlabs_api_key secret file and network access.

Returns ElevenLabs voices with their ids, names and labels, so an agent can pick the voice for voice.speak (provider elevenlabs). A key scoped to text-to-speech gets 401 from the voices API: the tool then returns the built-in catalogue of premade voices (source "catalog") with a warning. Reads the elevenlabs_api_key secret file; the key is never logged or returned. Retries 429, 5xx and network errors.

class: light · deterministic: no · cache: off · version 1.1.0 · implements: voice.list (provider elevenlabs)

| field | type | required | default | description |
| --- | --- | --- | --- | --- |
| search | string |  |  | Keep only voices whose id, name or labels contain this text (case-insensitive); omit to list all. |

### Example: List all available voices

```json
{}
```

### Example: Search for a British voice

```json
{
  "search": "british"
}
```

## voice.phonemize

**Phonemize (IPA)**: Show how a Piper voice will pronounce text as IPA, sentence by sentence, without synthesizing any audio. Use it to check a name, write [[raw phonemes]] lines, or debug odd pronunciation.

Reads only the voice config, never the ONNX model, so it is fast and deterministic. The IPA it returns is exactly what voice.piper will synthesize for the same voice: to force a pronunciation, copy the phonemes into a [[ ... ]] block in the line text.

class: light · deterministic: yes · cache: auto · version 1.0.0

| field | type | required | default | description |
| --- | --- | --- | --- | --- |
| voice | string |  |  | Voice name as installed in the voice folders, e.g. en_US-john-medium. Either voice or voice_file is required. |
| voice_file | ref |  |  | A specific .onnx voice file (workspace path, job:<id>/<output> or pin:<name>) with its .onnx.json config beside it. Use instead of voice to pin an exact model. |
| texts | array | yes |  | The texts to phonemize, in order. |
| texts[] | string |  |  | One text. A sentence split is applied by the phonemizer, so punctuation changes the result. [[ ... ]] blocks are returned as raw phonemes, unchanged. |
| (one of) |  |  |  | voice \| voice_file |

### Example: Two short texts with the John voice

```json
{
  "voice": "en_US-john-medium",
  "texts": [
    "Shanghai",
    "Hello there."
  ]
}
```

### Example: Raw phonemes pass through unchanged

```json
{
  "voice": "en_US-norman-medium",
  "texts": [
    "My name is [[ʃˈɒpˌuːə.]]"
  ]
}
```

## voice.piper

**Voice (Piper TTS)**: The Piper provider of voice.speak. Synthesize voice-over lines to 16-bit mono WAV files with a local Piper voice, one file per line, with per-line speech-start/end times and a warning when Piper babbles.

Speaks each line in `lines` with a Piper voice and writes <name or line-001>.wav into the job's output folder. Every take is different (Piper's VITS sampling), so results are never cached. Each line may be a plain string (shorthand for {text}) or an object with an optional name. `speech_start_s` and `speech_end_s` mark where the audible speech begins and ends inside the file, so a cue can be placed on the exact frame without guessing at leading or trailing silence; `speech_s` is their difference. `warnings` lists lines whose speech ran far longer than their text predicts, a sign that Piper is babbling: try another voice or reword the line. Pass raw IPA inside [[ ... ]] when a name must be pronounced exactly, and raise `length_scale` slightly (about 1.1) for gravitas.

class: voice · deterministic: no · cache: off · version 1.2.0 · implements: voice.speak (provider piper)

| field | type | required | default | description |
| --- | --- | --- | --- | --- |
| voice | string |  |  | Voice name as installed in the voice folders, e.g. en_US-norman-medium. Either voice or voice_file is required. |
| voice_file | ref |  |  | A specific .onnx voice file (workspace path, job:<id>/<output> or pin:<name>) with its .onnx.json config beside it. Use instead of voice to pin an exact model. |
| lines | array | yes |  | The lines to speak, in order; each one becomes its own WAV file. A line is either a plain string (shorthand for {"text": "<string>"}) or an object with an explicit text and an optional name. |
| lines[] |  |  |  |  |
| length_scale | number |  |  | Speaking rate control: above 1 is slower (about 1.1 for gravitas), below 1 is faster. Omit to use the voice's own setting (1.0). |
| speed | number |  |  | Speaking rate, the voice.speak way: 1 is the voice's own pace, 1.1 is 10% faster. Sets length_scale to 1/speed, so give speed or length_scale, not both. |
| noise_scale | number |  |  | Generator noise; higher is more varied and expressive, lower is flatter. Omit to use the voice's own setting. |
| noise_w_scale | number |  |  | Phoneme-width noise, i.e. timing variation; lower is more metronomic. Omit to use the voice's own setting. |
| speaker | integer |  |  | Speaker id for a multi-speaker voice. Omit for the voice's default speaker. |
| volume | number |  | 1 | Gain multiplier applied to every line (1 = unchanged, 0.5 = quieter, 2 = louder). Applied after normalisation, and the result is clipped to full scale. |
| normalize_audio | boolean |  | true | Scale each line so its loudest sample reaches full scale (Piper's per-sentence normalisation). false keeps the model's raw levels, which vary per line. |
| speech_end_threshold_db | number |  | -40 | Level (dBFS) below which a sample counts as silence when finding speech_end_s. Lower it for quiet voices, raise it to cut more tail. |
| (one of) |  |  |  | voice \| voice_file |

### Example: Two lines with the Norman voice

```json
{
  "voice": "en_US-norman-medium",
  "lines": [
    {
      "text": "Hello there."
    },
    {
      "text": "This is motionex."
    }
  ]
}
```

### Example: Raw IPA phonemes and a named line

```json
{
  "voice": "en_US-norman-medium",
  "lines": [
    {
      "text": "My name is [[ʃˈɒpˌuːə.]]",
      "name": "ipa-name"
    }
  ]
}
```

## voice.piper-voices

**Voices (Piper)**: The Piper provider of voice.list: the Piper voices installed in the voice folders, with language, quality, sample rate and speaker count.

Lists every <name>.onnx with its <name>.onnx.json config in the voice folders (MX_VOICES_DIRS, /voices in Docker). Pass an id as voice to voice.speak with provider piper, or to voice.piper. Reads only the configs, never the models, so it is instant.

class: light · deterministic: no · cache: off · version 1.0.0 · implements: voice.list (provider piper)

| field | type | required | default | description |
| --- | --- | --- | --- | --- |
| search | string |  |  | Keep only voices whose name, language or labels contain this text (case-insensitive), e.g. en_GB or high. |

### Example: Every installed voice

```json
{}
```

### Example: Only US English voices

```json
{
  "search": "en_US"
}
```
