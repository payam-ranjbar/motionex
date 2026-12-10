# motionex backlog: engine quirks found in real productions (not fixed yet)

Found while making real pieces with the deployed service. Each item says what happened, how to reproduce it, and a
suggested fix. Items fixed since are removed from this list; `docs/retro-2026-11.md` records what was fixed and how.

## music.sounds

1. **Listed sounds whose files are missing upstream.** `tom_mallet` resolves to a VCSL URL that answers HTTP 404, so it can
   never play (met again in a later production; `tom2_mallet` works). Since the November round, `music.render` names the
   URL in its skipped-events warning. Suggested fix: probe the sample map once at image build time, and mark or omit
   sounds whose files 404 in `music.sounds`.

## image.contact-sheet

2. **No "all images of a job" shortcut.** Building `images` means listing `job:<id>/<name>` for every still. The skill
   shows the one-line map from `result.stills`. Suggested fix: accept a whole-job ref (`job:<id>`) and expand it to the
   job's image outputs in name order, with an optional glob.

## Measuring a finished cut

3. **No motion measurement.** Whether a film moves cannot be read from stills: a cut passed every still-frame review
   and was then rejected as "too still". The check that separates such a cut compares consecutive frames: the share of
   the film where nothing changes over 0.1 s, the change on each beat against the change around it, and the mean change
   per bar. Today a client has to pull small raw gray frames through `media.ffmpeg` and do the arithmetic itself, because
   `media.frames` stops at 200 frames. Suggested fix: a `media.motion` tool taking `{video, grid?: {bpm, beats_per_bar},
   still_threshold?}` and returning per-frame change, the still stretches, and per-beat and per-bar rows.

4. **No measure of how pictures look.** An image generator filled a style written from memory with its own default
   look, and every check compared the film with that same description, so the wrong look passed until the author saw
   it. Measuring the film's frames against frames of the author's references (near-black share, contrast, colour
   strength, hue families, flat fills against soft ramps, line density) showed the gap at once; it took a host script
   with OpenCV. Suggested fix: an `image.look` tool taking `{images: [{image, group}], width?}` and returning those
   measures per image and the median per group, numbers only, measured at the smallest width by default.

5. **Nothing tells what a voice line says.** A Farsi line was pronounced wrongly and went out, because no tool returns
   text or phonemes from audio, and an agent cannot listen. Suggested fix: a `voice.transcribe` tool (speech to text with
   a language hint, per-word times); `voice.piper` could also return the phonemes it spoke.

## music.render

6. **Always renders from the start.** `picture.render` takes `from_s`/`to_s`; `music.render` takes only `seconds` or
   `cycles`, so changing one bar renders the whole song again (20 full renders, 49 minutes of machine time, in one
   two-day production; a dense score in a later one took over 13 minutes per render). Stems multiply this, since each
   stem is a full render. Suggested fix: `from_cycle`/`to_cycle`, with the same seamless-join guarantee as the picture.

## Cut-outs

7. **Subject masks need a segmentation model.** `image.matte` cuts figures off soft or flat grounds, but generated
   stills with busy backgrounds needed masks from a segmentation model run outside motionex (for `image.grade`'s
   background tint and for parallax). Suggested fix: the `image.cutout` contract designed in `docs/providers.md`, with
   `image.matte` as its first provider and a segmentation model as the second. It adds a model download to the image,
   so it is the owner's decision.

## Sound libraries

8. **Freesound gives previews, not originals.** With an API key, `sfx.freesound` downloads the high-quality MP3
   preview. Original files need Freesound's OAuth2 login. Suggested fix: an optional OAuth2 token secret; with it,
   download the original and report `source: "original"`.

## timeline.layout

9. **A fixed-length scene whose lines run over says nothing.** Scenes in `beats`, `bars` or `until` warn when their
   lines need more time than the scene has; a `duration_s` scene does not, to keep voice-first results unchanged.
   Suggested fix: the same warning for `duration_s` scenes.

## Workspaces

10. **A workspace outside the mounted folder works through the file API.** Several workspaces can share the engine by
    mounting the folder that contains them, and a workspace that is not under the mount can upload, run and download
    (`CLAUDE.md`, "The mounted folder"). What is still missing: `picture.render` and `picture.stills` capture pages
    from the mounted folder only, so a page that lives elsewhere is rendered on the host or copied in, and uploaded
    inputs stay until the caller deletes them. Suggested fix: a scratch area for uploads that a job cleans up when it
    ends, or a second read-only mount.

## Generated video and spend (added 2026-11-29)

11. **The video providers are tested against fakes, not the live APIs.** Every request and answer shape comes from the
    vendors' docs (2026-11-29) and is exercised by `test/tools/video-*.test.mjs` against local fakes; no live call has
    been made yet. Unconfirmed in the docs: MiniMax v2 image items (`image_url` with a `role`), Kling's `/tasks`
    answer shape and whether its result URLs need the key, Seedance 2.x `seed`. Suggested fix: one small live call
    per provider (480p or 720p, the shortest length, a 1 USD budget), and correct the adapter from what comes back.
12. **Command tools cannot reserve money.** `ctx.spend` is an IPC request from a node handler; the JSONL protocol of
    command tools is one-way. Suggested fix: a `spend` request line answered on the tool's stdin, when a paid command
    tool appears.
13. **ComfyUI partner-node credits are not read back.** A workflow that calls paid models through comfy.org reports its
    cost only as a WebSocket text frame ("Price: N credits", 211 credits per USD), so the ledger keeps the estimate
    from `prices/comfyui.json`. Suggested fix: listen on `/ws?clientId=` for the job's frames and settle from them.
14. **Two older HTTP clients.** `src/lib/elevenlabs.mjs` and `src/lib/freesound.mjs` keep their own retry code;
    `src/lib/http.mjs` now does the same for every new provider. Suggested fix: move both onto it.
15. **Not covered by video.generate yet:** reference images and videos (MiniMax H3, Kling omni, Seedance), edit and
    extend (Seedance 2.x, Kling `base_video`, OpenRouter `previous_job_id`), MiniMax's v1 Hailuo models with their
    bracket camera commands, Kling's legacy `camera_control` (JWT API). Each is a provider field to add when a project
    needs it.

## The shared timeline (added 2026-12-03)

16. **Rendering a timeline: what is left.** `POST /v1/timelines/<name>/render` now runs the timeline as jobs (frames
    per video clip, `picture.render` of the compositor page, `audio.mix`, `media.mux`, optional `media.encode`), and
    the editor previews with the same compositor. Still open: transitions between clips (a cross-fade is two
    overlapping clips with fades today, on one track or two), clip speed, a video's sound taken automatically (it must be
    placed on an audio track), the compositor's CSS blend and filter depend on the capture browser matching the
    preview browser, the preview hears only gain, pan and fades (fx, buses, automation and the master only in a
    render), and a render is not cached as a whole (its stages are, where their tools cache).
17. **Editor gaps.** No redo button (a `revert` to the undone revision does it), no ripple edits, no waveforms or
    thumbnails on the clips, no proxies for heavy video, keyframes are edited as JSON rather than on the clip, and
    audio sync is corrected when it drifts past 0.2 s. Every engine setting has a form, but forms for unions
    (`oneOf`) and arrays of objects are JSON fields.
18. **Who is editing.** Changes show their author after the fact; there is no live presence ("the agent is working
    on track v1") and no way for an agent to propose a change the human accepts or rejects.

## Left open on purpose (owner's decision)
- Image generation is outside motionex. Studios that use an image model (a local CLI on the host, with the
  user's own login) wrap it themselves: attachments with named roles, the saved path, refusals and retries. A
  contract would give one result shape, but the provider runs on the host, not in the container. Its usage is
  recorded with `POST /v1/spend` (billing `subscription`) so a project's spend report is whole.
- The Docker image is about 2.3 GB.
- A Windows file-rename race in the agent dispatcher (outside this repo).
