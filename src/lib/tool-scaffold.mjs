// `mx tool new`: the first files of a tool a workspace writes for itself. The scaffold is a working tool (it passes
// `mx validate-tools` and runs as a job); what it does is a placeholder the author replaces. It decides nothing about
// what the tool is for.
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

/** A tool name: dotted, lower case, the same rule the registry applies. */
export const TOOL_NAME = /^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$/;
export const SCAFFOLD_LANGS = ['node', 'python'];

const manifest = (name, title, lang) => ({
  name,
  version: '0.1.0',
  title,
  summary: `${title}: say in one line what it does.`,
  description:
    'Say here what the tool does, what each output is and what it never does. Other agents choose tools by this text.',
  kind: lang === 'node' ? 'node' : 'command',
  ...(lang === 'node' ? { handler: 'handler.mjs' } : { command: ['${MX_PYTHON}', 'worker.py'] }),
  deterministic: true,
  cache_default: 'auto',
  resources: { class: 'light', slots: 0 },
  timeout_s: 300,
  ...(lang === 'python' ? { requires: { binaries: ['python'] } } : {}),
  input_schema: {
    type: 'object',
    additionalProperties: false,
    required: ['file'],
    properties: {
      file: {
        type: 'string',
        'x-mx-ref': true,
        description: 'The file to read: a workspace path, job:<id>/<output> or pin:<name>.',
      },
      note: { type: 'string', description: 'Any text; it is copied into the result. Omit for none.' },
    },
  },
  output_schema: {
    type: 'object',
    required: ['bytes', 'note'],
    properties: {
      bytes: { type: 'integer', description: 'Size of the file in bytes.' },
      note: { type: ['string', 'null'], description: 'The note that was given, or null.' },
    },
  },
  examples: [
    {
      title: 'Measure a small text file',
      input: { file: 'notes/hello.txt', note: 'first run' },
      fixtures: { 'notes/hello.txt': { text: 'hello' } },
    },
  ],
});

const nodeHandler = (name) => `// ${name}: replace this placeholder with the tool's work.
//
// input  is validated against tool.json's input_schema: defaults are applied and every file reference is already an
//        absolute path.
// ctx    { outDir, scratchDir, signal, workspace, rawInput, progress(fraction, message), log(message), secret(name),
//          ffmpeg: { path, probePath, run }, lib: { wav, audioIo, signal, ffmpeg, loudness, timespec, paths, errors } }
//        Write results ONLY into ctx.outDir (every file there becomes an output of the job) and temporary files into
//        ctx.scratchDir. Never write into the workspace. Stop when ctx.signal aborts.
// return { result } matching output_schema. For bad input: throw new ctx.lib.errors.ToolError('invalid-input', 'why').
import { stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

export default async function run(input, ctx) {
  ctx.progress(0, 'reading');
  const { size } = await stat(input.file);
  const result = { bytes: size, note: input.note ?? null };
  await writeFile(path.join(ctx.outDir, 'info.json'), \`\${JSON.stringify(result, null, 2)}\\n\`, 'utf8');
  ctx.progress(1, 'done');
  return { result };
}
`;

const pythonWorker = (name) => `# ${name}: replace this placeholder with the tool's work.
#
# The engine runs:  python worker.py <request.json>
# request.json holds {input, out_dir, scratch_dir, workspace, ...}; input is validated against tool.json's
# input_schema, with defaults applied and every file reference already an absolute path.
# Write results ONLY into out_dir (every file there becomes an output of the job) and temporary files into scratch_dir.
# Speak on stdout, one JSON object per line: {"type": "progress"|"log", ...}, then exactly one
# {"type": "result", "result": {...}} or {"type": "error", "error": {"type": "invalid-input", "detail": "why"}}.
import json
import os
import sys


def say(obj):
    print(json.dumps(obj), flush=True)


def main():
    with open(sys.argv[-1], encoding="utf-8") as f:
        req = json.load(f)
    inp = req["input"]
    say({"type": "progress", "fraction": 0, "message": "reading"})
    result = {"bytes": os.path.getsize(inp["file"]), "note": inp.get("note")}
    with open(os.path.join(req["out_dir"], "info.json"), "w", encoding="utf-8") as f:
        json.dump(result, f, indent=2)
    say({"type": "result", "result": result})


if __name__ == "__main__":
    main()
`;

/**
 * Write a new tool folder.
 * @param {{dir: string, name: string, lang?: 'node'|'python', title?: string}} opts dir: the folder that holds tool
 *   folders (a workspace's `tools/`, a project's `tools/`, an extensions folder)
 * @returns {Promise<{dir: string, files: string[]}>} the tool folder and the files written, relative to it
 * @throws {Error & {code: 'bad-name'|'bad-lang'|'exists'}}
 */
export async function scaffoldTool({ dir, name, lang = 'node', title }) {
  const fail = (code, message) => Object.assign(new Error(message), { code });
  if (!TOOL_NAME.test(String(name))) {
    throw fail('bad-name', `"${name}" is not a tool name: use lower case with a dot, such as image.outline`);
  }
  if (!SCAFFOLD_LANGS.includes(lang)) throw fail('bad-lang', `--lang must be one of ${SCAFFOLD_LANGS.join(', ')}`);
  const toolDir = path.join(dir, name);
  if (existsSync(toolDir)) throw fail('exists', `${toolDir} already exists`);
  await mkdir(toolDir, { recursive: true });
  const files = {
    'tool.json': `${JSON.stringify(manifest(name, title ?? name, lang), null, 2)}\n`,
    ...(lang === 'node' ? { 'handler.mjs': nodeHandler(name) } : { 'worker.py': pythonWorker(name) }),
  };
  for (const [file, text] of Object.entries(files)) await writeFile(path.join(toolDir, file), text, 'utf8');
  return { dir: toolDir, files: Object.keys(files) };
}
