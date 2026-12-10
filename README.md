# motionex

Bare motion-graphics tools for AI agents, in one Docker service. An agent writes HTML scenes, Strudel songs and SFX recipes into a shared workspace, then calls tools over HTTP to voice, score, mix, render and check a finished video.

## Made with it: ON THE ONE

Five vertical music videos, each made end to end by one autonomous coding agent from a one-page brief: song, voice, sound effects, mix, picture and render. **[Watch them with sound →](https://payam-ranjbar.github.io/motionex/)**

<table>
<tr>
<td align="center"><a href="https://payam-ranjbar.github.io/motionex/#ep1"><img src="site/media/ep1-preview.webp" width="150" alt="EP1 Kickdrum Kaiju: a wireframe speaker-cone giant in a neon city"></a><br><b>Kickdrum Kaiju</b><br><sub>hard techno · 132 bpm</sub></td>
<td align="center"><a href="https://payam-ranjbar.github.io/motionex/#ep2"><img src="site/media/ep2-preview.webp" width="150" alt="EP2 One Pixel: pixels rain in and form a smiling face"></a><br><b>One Pixel</b><br><sub>deep house · 122 bpm</sub></td>
<td align="center"><a href="https://payam-ranjbar.github.io/motionex/#ep3"><img src="site/media/ep3-preview.webp" width="150" alt="EP3 Heist on the Offbeat: a comic-book vault bursts open"></a><br><b>Heist on the Offbeat</b><br><sub>funk breakbeat · 110 bpm</sub></td>
<td align="center"><a href="https://payam-ranjbar.github.io/motionex/#ep4"><img src="site/media/ep4-preview.webp" width="150" alt="EP4 Run Loop: two-colour risograph ink and a torn sheet"></a><br><b>Run Loop</b><br><sub>driving techno · 128 bpm</sub></td>
<td align="center"><a href="https://payam-ranjbar.github.io/motionex/#ep5"><img src="site/media/ep5-preview.webp" width="150" alt="EP5 The Sun Swallower: a jewelled serpent spits out a smiling sun"></a><br><b>The Sun Swallower</b><br><sub>Persian techno · 124 bpm</sub></td>
</tr>
</table>

Five [pi](https://pi.dev) agents (DeepSeek V4.1 Flash) ran in parallel against one service: 20–62 minutes and under $1 of model time per episode. Their briefs, scenes, songs, SFX recipes, every job they submitted and their own production notes are in [`examples/on-the-one/`](examples/on-the-one/).

## Tools

| Area | Tools |
|---|---|
| Voice | `voice.speak` contract: `piper` (local TTS, raw IPA) or `elevenlabs` (acted, optional), one result shape; `voice.list`; `voice.phonemize`; `audio.process` (pitch, tempo, trim, tighten pauses, fx) |
| Picture | `picture.render` (any page with `window.__motion` → H.264, audio muxed in one encode), `picture.stills`, `image.contact-sheet`, `image.grade` (batch colour steps with protected lights, subject masks, glow layers, before/after numbers), `image.matte` |
| Music | `music.render` (Strudel via the vendored Mucavex engine, section markers and the song's form, stems, seeded, polyphony 4096) |
| Sound | `sfx.search` / `sfx.fetch` contracts: `freesound` (recorded effects with licences, credits and measured attacks, optional); `sfx.synth` (DSP kit + recipes); `audio.mix` (exact-length track/bus mixer, gain automation, per-cue level report; neutral by default; presets) |
| Analysis | `audio.loudness`, `audio.levels`, `audio.speech-ratio`, `audio.stats`, `audio.silence`, `media.probe`, `media.frames` |
| Generated video | `video.generate` contract: `minimax` (MiniMax H3), `kling`, `seedance` (BytePlus ModelArk), `openrouter` (many models, one key), `comfyui` (your own ComfyUI server, as an API); prompt, style, camera moves, first and last frames |
| Timeline | the project's cut as tracks of clips, kept by the service with revisions: agents edit it over the API while the human scrubs, cuts, trims and moves clips at `/edit` and sees every agent change live. Clips, tracks and the render carry the engine's settings (look, page, mix, render), checked against the tools' schemas, and `POST …/render` turns the timeline into the usual jobs ([`timeline.md`](skill/motionex/references/timeline.md)) |
| Spend | every paid call reserved against the workspace's budgets before it is made (`/v1/spend`, `/v1/spend/budgets`), recorded per project, provider and model ([`docs/spend.md`](docs/spend.md)) |
| Timing | `timeline.layout` (optional: scenes from voice lines or in beats and bars of the music's grid, a grid report, music markers, time specs) |
| Delivery | `media.encode` (pad to a new shape, a finishing filter; presets: master, web-720p, fit-size, telegram-video, instagram-reel, vertical-9x16), `media.mux`, `media.concat`, `media.ffmpeg` (escape hatch) |

**Design rule: do not enforce.** Every tool is a primitive. Every opinion is a parameter or a named preset, and every default is neutral. Outputs are immutable and pinnable; deterministic tools are cached. New tools are folders with a manifest, written in any language, and can be mounted from outside the image. **One capability, several providers**: a contract such as `voice.speak` names the shared fields and result, and any tool can implement it (`{"tool": "voice.speak", "input": {"provider": "elevenlabs", ...}}`), so switching provider changes nothing downstream. See [`docs/providers.md`](docs/providers.md).

The skill that teaches agents how to use it lives in [`skill/motionex/`](skill/motionex/SKILL.md). The service also serves it at `/v1/skill`. What real productions taught us is in [`docs/retro-2026-11.md`](docs/retro-2026-11.md); known open issues are in [`docs/backlog.md`](docs/backlog.md).

## Run it
```bash
docker compose up --build -d                     # http://127.0.0.1:8095 (loopback only)
MX_WORKSPACE_HOST=/path/to/project docker compose up -d   # share a project folder with the service
curl -s http://127.0.0.1:8095/readyz
```
- **Workspace**: the host folder `./workspace` (or `MX_WORKSPACE_HOST`) is mounted at `/workspace`. Tool inputs are paths relative to it.
- **Workspaces**: a workspace is a folder of its own that holds a user's settings, the skills an agent follows there and its
  projects. `mx workspace init <folder>` creates one from the template in `skill/workspace/template/`; the
  steps are in `skill/workspace/SKILL.md`. The template decides nothing about the films.
- **Editor**: open http://127.0.0.1:8095/edit to see the workspace's projects and a project's timeline (kept in the project as `timeline.json`, so using the editor is optional), scrub and play it, and cut, trim and move clips while agents edit the same timeline. Every engine setting of a clip, track or the render is a form built from the tools' schemas; the Render tab shows the jobs and runs them, and the Tools tab runs any tool and places its output on the timeline.
- **Listening room**: open http://127.0.0.1:8095/listen. It shows recent jobs with players, A/B (`?compare=ref,ref`), and live page previews.
- **Secrets** are files: copy `compose.local.example.yaml` to `compose.local.yaml` and put the ElevenLabs key in `secrets/elevenlabs_api_key`.
- **Samples**: Strudel sample banks download into the `motionex-cache` volume on first use (`offline: true` uses only the cache).

## Give an agent the skill
- **Claude Code**: `docker exec motionex mx skill install /tmp/s && docker cp motionex:/tmp/s/motionex ~/.claude/skills/`, or copy `skill/motionex` into `~/.claude/skills/`.
- **pi**: `pi --skill <repo>/skill/motionex`.
- **Anything else**: `GET /v1/skill/SKILL.md` and `GET /v1/skill/references/<file>`.

Two optional skills sit in [`skill/suggested/`](skill/suggested/README.md): quality rules with a measuring gate for short films cut to music, and a working path with checkpoints. They are opinions on top of the toolbox; the service enforces none of them.

## Use it
```bash
cat > job.json <<'EOF'
{"tool": "voice.piper", "input": {"voice": "en_US-john-medium", "lines": [{"name": "hi", "text": "Hello there."}]}}
EOF
curl -s -X POST "http://127.0.0.1:8095/v1/jobs?wait=60" -H 'content-type: application/json' --data @job.json
docker exec motionex mx tools        # the same API through the CLI
```

## Develop
- Node 24, Python 3.12 (`uv venv .venv && uv pip install -r py/requirements.txt`), and Piper voices in `./voices`.
- `npm test` runs unit, tools, contract and integration tests on the host (ffmpeg from `ffmpeg-static`; Edge or Chromium through playwright-core).
- `node scripts/test.mjs docker` runs the opt-in Docker tests. `node scripts/test.mjs e2e` (with `MX_E2E_URL`) runs the acceptance film.
- `AGENTS.md` is the contract for coding agents: the tool manifest, handler and command protocol, shared modules, tests.

## Licence
[AGPL-3.0-or-later](LICENSE), because the image includes the AGPL Mucavex/Strudel renderer. See [`NOTICE.md`](NOTICE.md) for Piper (GPL), ffmpeg (GPL), Chromium, GSAP and the voices.
