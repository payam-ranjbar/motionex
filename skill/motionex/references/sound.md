# Sound: mixing, loudness, effects

## The mixer (`audio.mix`)
A declarative track/bus mixer that sums clips sample-accurately to an EXACT length:
```json
{"duration_s": 32, "timeline": "job:<layout-id>/timeline.json",
 "tracks": [
   {"name": "dialogue", "clips": [{"src": "pin:teaser/voice/intro", "at": "intro#0"}]},
   {"name": "music", "gain_db": -12, "clips": [{"src": "job:<music-id>/music.wav", "at": 0, "offset_s": 1.73, "fade_out_s": 2}]},
   {"name": "sfx", "clips": [{"src": "job:<sfx-id>/thump.wav", "at": "reveal+0.5", "gain_db": -6}]}],
 "output": {"stems": true, "preview_mp3": true}}
```
- **`at`** is seconds, or a time spec: `"scene"`, `"scene+1.5"`, `"scene#2"` (when cue 2 starts), `"scene#2.end-0.1"` from a `timeline.layout` result; `"marker:drop"`, `"clip:c3.end"` from a shared timeline; `"bar:8"`, `"beat:3"`, `"bar:17.25"`, `"bar:8-1b"` (one beat before bar 8) on a tempo. The tempo comes from the timeline's grid or from `"tempo": {"bpm": 128}` in the mix itself, so a mix on the beat needs no timeline file and no arithmetic. `dialogue-clips.json` from `timeline.layout` is a ready-made clip list.
- **The default is neutral**: a plain float sum, no ducking, no normalising, no limiter, 32-bit float output. Nothing happens unless you ask for it.
- **Options you can ask for**:
  - per clip: `gain_db`, `pan`, fades, `offset_s`/`duration_s`, `fx` (any ffmpeg chain);
  - per track: `fx`, `gain_db`, `level: {relative_to: "dialogue", lu: -9}` or `{lufs: -23}`, `clip_leveling` (evens out takes);
  - `buses`;
  - `sidechain` (ducking, with an optional look-ahead);
  - `master: {fx, gain_db, loudness: {target_lufs, true_peak_db, method}}`.
- **Presets** (`"preset": "dialogue-anchored"`) fill in settings for tracks named `dialogue`, `music` and `sfx`. Your request always wins.

## What real listeners said (use it as evidence, not as rules)
From one narrative short, mixed five times:

| Mix | What it did | Verdict |
|---|---|---|
| 1 | −14 LUFS master, music ducked under every line | "the audio is too loud", "sound effects are too loud" (SFX had been +10 dB) |
| 2 | multiband ducking plus a 0.4 s "suck-out" before the drop | "when it talks it interrupts the music, don't do that" |
| 3 (accepted) | dialogue clip-leveled to one level; music STRAIGHT THROUGH about 8–9 LU under the dialogue with a static −3 dB EQ pocket at 1–4 kHz; SFX about 14 LU under, and nothing under a line within 12 LU of it; master −16 LUFS, limiter at −1.5 dBTP | approved ("play the music seamlessly, a bit louder") |

The accepted balance is the preset `dialogue-anchored`. `ducked-bed` (classic ducking, −14 LUFS) still suits ads and explainers, where the voice must always win. Ask which the piece wants.

**Later productions (vertical beat-driven shorts, no voice-over):**
- **Glitter is loud to people.** Bright sparkle and "ching" SFX with sharp attacks were "too crisp and loud" even 6–10 dB under the music. Low-pass them (about 4.5–5 kHz), soften the attack (10 ms or more) and keep them about 15 dB under the music.
- **Vocal cues are instruments.** Shouts and counts ("yek! do! se!", "jaan!", a demon's "HA… HA") worked; a crowd "hey!" was cut ("bad"). Each cue said ONCE beat the repeats (five "jaan"s became two), and a long echo tap reads as a second shout, so double with short taps (30–60 ms) instead.
- **Match cue levels by absolute speech-band level**, `voice_db` from `audio.speech-ratio`, when the brief says "at the level of the other cues". The ratio over the music changes with whatever the music is doing under each cue.

## Measure with your "ears"
- **`audio.loudness`**: integrated LUFS, LRA, true peak, and a curve (`curve: {step_s: 0.5}`) to find loud spots.
- **`audio.speech-ratio {voice, background}`**: voice versus everything else in the speech band (300–3400 Hz), per line. In the accepted mix it was 14–23 dB before the climax, and 6–8 dB at the climax, where the lines got harder to hear. Under about 10 dB, ask the human whether the words are clear.
- **`audio.levels`**: levels per window, scene (with a timeline) or bar/beat. Check that a hit actually lands, and how loud the drop is.
- **`audio.silence`**: gaps, the leading and trailing silence, and the speech end.

## Loudness targets (a choice, not a law)
- **−14 LUFS**: what streaming platforms normalise to; punchy.
- **−16 LUFS**: calmer, and good for narrative pieces. It was chosen after "too loud" at −14.
- **Telegram** does not normalise, so your master is what people hear.
- **True peak**: keep it at −1 to −1.5 dBTP for lossy encodes. `gain+limiter` now honours the TRUE-peak ceiling (it re-limits on inter-sample overshoot and warns if it cannot). AAC adds roughly 0.1–0.4 dB, so master about 0.3–0.5 dB under the delivery ceiling, and measure the encoded MP4 with `audio.loudness`.
- **Fades at the cut**: a clip longer than the mix (`duration_s`) gets its `fade_out_s` applied at the mix end, its audible end.
- **`gain+limiter`** iterates until the limited mix lands on the target (±0.3 LU). If the material is too peaky to get there under the ceiling, the result says so in `warnings`; lower the target, or tame the transients (a gentle compressor on the drums or the bus) first. Pushing a master louder costs transient snap: check the drop with `audio.levels` afterwards.

## Recorded effects (`sfx.search`, `sfx.fetch`)
Two contracts with library providers (today `freesound`, which needs the `freesound_api_key` secret file):
```json
{"tool": "sfx.search", "input": {"provider": "freesound", "query": "wooden door creak", "licenses": ["cc0"], "max_seconds": 5}}
{"tool": "sfx.fetch", "input": {"provider": "freesound", "sounds": [{"id": "<id from the search>", "name": "door"}], "licenses": ["cc0"]}}
```
- `sfx.fetch` writes `<name>.wav` and `credits.json`, and measures each sound: `onset_s` (where it becomes audible),
  `loudest_s` (where its loudest stretch starts) and `peak_db`.
- **Read the licence of every sound.** Public-domain sounds need no credit; attribution licences need the credit line
  the result gives you; non-commercial licences rule a sound out of commercial work. `licenses` on both calls keeps
  the others out.
- **Search like a sound editor**: name the source and the action ("rope creak under tension"), not the feeling. Try a
  few phrasings and listen to the previews (`preview` links) or measure the candidates before choosing.
- **Freesound matches every word of a query**, so a long query can find nothing where a shorter one finds plenty
  ("woman grunt effort short": none; "woman grunt": six). Put the words that matter most first. A search that finds
  nothing says so in `warnings`. `fewer_words: true` searches again with the last word dropped each time and reports
  the query that worked in `query_used`; use that query for further pages.
- **Place by the measurements**: a hit's onset on its cut; a texture or an ambience from its loudest stretch.
- **To put a sound on a moment**, give the clip `land_at` (the moment) and `onset_s` (as `sfx.fetch`,
  `sfx.synth` or `audio.process` reports it) instead of `at`; the mixer starts the clip early by the lead-in. `duration_s` then counts
  from the moment the sound is heard. Read the warnings: a landing too close to 0 trims the lead-in.
- **Tame ambience beds before levelling them.** Recordings of fire, rain or crowds carry pops and peaks; levelling
  them by loudness can make those peaks jump out. A gentle compressor and a limiter in the clip's `fx` first help.
- **J- and L-cuts** are clip placement: let a scene's ambience start before its picture and run on after it
  (`editing.md`).

## Sound effects (`sfx.synth`)
- **Built-in generic recipes**, pure synthesis and seeded: `rain_bed`, `glitch_cut`, `glitch_micro`, `whoosh_by`, `swish`, `thump`, `burst`, `ui_blip`. Each takes `params`.
- **Your own recipes**: a `.mjs` in the workspace exporting `sounds = {name(kit, params) { return [L, R]; }}`. `kit.rng()` returns the next random number (0..1) from the seeded stream, not a generator: write `const r = () => kit.rng();`.
  - `kit` has noise generators, oscillators, bells, filters (`svf`, `lp`, `hp`, `bpf`), saturation, bitcrush, stutter, reverb, echo, envelopes, resampling and `pal(name, k, slot)` for slicing palette audio.
  - A palette is any audio you pass in, for example one-shots rendered from Strudel sample banks with `music.render` (`s("gong")` and so on).
- **What worked**:
  - Fewer, better cues: 192 cues went down to 85, and it sounded better.
  - Tie SFX to picture events: a glitch hit on every cut, an impact on every freeze.
  - Put hits in the silences, not over words.
