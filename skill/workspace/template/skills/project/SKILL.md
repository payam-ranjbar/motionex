# A project

A project is one video, or one build of a video, in its own folder under `projects/`. A workspace holds as many as
the user wants; each stands on its own.

## Start one
1. Pick a short id with the user, or from their words (`teaser`, `e02-night-shift`).
2. Copy `projects/_template/` to `projects/<id>/` and add a line for it to `projects/README.md`.
3. Fill in `brief.md`:
   - **What the user said about this project**, as written, one fact per line (U1, U2, …).
   - **Settings for this project.** Start from the table in `WORKSPACE.md`. A row the user set differently for this
     project carries their value and the fact it comes from. Rows still "not set" stay that way.
   - **Open.** What the work will need that nobody has said yet. Ask about the ones the next piece of work depends on;
     the rest can wait until something depends on them.
4. Start `notes.md`: the decision log.

## While working
- **Before a piece of work, check what it rests on.** If it depends on a setting that is not set, ask first. Work
  built on a guess has to be redone when the guess is wrong, and the user did not choose it.
- **Use the engine through its own skill.** The tools are bare; they do what their parameters say. The values come
  from this project's settings.
- **Keep the user's work apart from yours.** What they gave is not edited. What you made from it sits beside it.
- **Write decisions down as they happen**, in `notes.md`: what was decided, by whom (their words, or your choice and
  its reason), and what it changed. A choice of yours is one they can overturn, so make it easy to find.
- **Show work in the form the user asked to see it.** If they have not said, ask what they want to see and when.
- **Say what you measured and what you only assume.** You cannot see a picture move or hear a mix; the engine's
  analysis tools measure. When a number and the user disagree, the user is right about what they want.
- Tools for this project alone live in the project (`projects/<id>/tools/<name>/`); ones that will serve other projects
  go in the workspace's `tools/`. The engine finds both (`skills/workspace/SKILL.md`, "The tools").

## The project's timeline (optional)
Every project folder has an editor in the engine, at `<engine>/edit?t=<id>` (the editor's first page lists the
projects). Its cut, the timeline, is kept in this folder as `timeline.json`: tracks of clips on one time axis, the
engine settings of each clip, and how the film is rendered. Use it when it helps; nothing requires it.
- The user can open the editor at any time to watch, scrub, play and cut while you work. What either of you changes
  shows up for the other at once.
- You can change the cut through the engine's timeline API, or by editing `timeline.json` like any other file. The
  engine takes in an edit of the file on its next read. If the file is not a valid timeline, it is not taken in; the
  engine says why.
- A render of the timeline runs as ordinary engine jobs (`POST /v1/timelines/<id>/render`).
- The engine's skill reference `timeline.md` has the format and the API. A change worth remembering goes in
  `notes.md` as usual; the timeline's own history says who changed what, and when.

## Resume one
Read `brief.md`, then `notes.md` from the end backwards until you know: what exists, what the user last said, what is
open, and what the next step was.

## Hand over
At the end of a session, `notes.md` says:
- what exists, and where;
- what the user has seen and what they said about it, in their words;
- what is open, and who it waits for;
- anything that is known to be wrong and not yet fixed.

A project is finished when the user says so. Record that in `brief.md` with the date.
