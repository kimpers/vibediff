import { parseArgs } from 'node:util';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { z } from 'zod';
import { capture } from './snapshot.ts';
import { ReviewSession } from './session.ts';
import { generate } from './reviewer.ts';
import { publish, serve } from './publication.ts';

declare const __VERSION__: string;
const version = __VERSION__;
const usage = `VibeDiff ${version} · Story code reviews

In T3, ask $vibediff to review your changes or a GitHub PR.
  vibediff prepare [source] [--connect]   Capture a patch for the current agent
  vibediff finish SESSION                 Validate the filled review.json and publish
  vibediff export SESSION [--embedded]    Portable copy of a finished Story
  vibediff mcp                            Native T3 Story app over stdio

In a terminal
  vibediff [review] [source] [reviewer] [--connect] [--open] [--out FILE]
  vibediff serve SESSION [--ssh HOST] [--port N] [--open]

Sources (local tracked changes against HEAD by default)
  --repo DIR                   Checkout root or directory in a checkout
  --staged                     Index against HEAD
  --untracked                  Also read untracked, non-ignored files
  --base REF [--head REF]      Changes since merge base, through working tree or head
  -- PATH ...                  Repository-relative paths for local Git
  --pr URL|OWNER/REPO#N|N      GitHub pull request, read via gh
  --patch FILE|-               Unified patch from disk or stdin

Reviewers (local source inventory by default)
  --model NAME                 Opt in to a Codex CLI review
  --review-thread ID           Opt in to a different T3 thread for generation
  --connect                    Pin line questions to T3CODE_THREAD_ID at launch
  --analysis FILE              Use a completed JSON file with finish

Output
  --out FILE                   Write a new, standalone HTML file without discussions
  --open                       Open in the default browser
  --no-serve                   Publish a connected review for the native T3 app
  --port N                     Loopback browser listener port (default random)
  --ssh HOST                   Read a remote session over SSH with serve
  --json                       Print machine-readable results
  --help, --version

Review sends nothing by default. Review with --connect also starts the listener.
Prepare and finish never start a listener. Open a finished session using the
vibediff_open MCP tool in T3, or serve it explicitly.\n`;

function output(obj: Record<string, unknown>, json?: boolean) {
  if (json) console.log(JSON.stringify(obj));
  else
    for (const [key, value] of Object.entries(obj)) {
      if (value == null || (Array.isArray(value) && !value.length)) continue;
      console.log(key.padEnd(13), Array.isArray(value) ? value.join('\n              ') : value);
    }
}

async function open(url: string) {
  const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer.exe' : 'xdg-open';
  const child = spawn(cmd, [url], { stdio: 'ignore', detached: true });
  try {
    await once(child, 'spawn');
    child.unref();
  } catch {
    console.error('Could not open the browser. Use the printed location.');
  }
}

async function main() {
  const string = { type: 'string' } as const;
  const bool = { type: 'boolean' } as const;
  const {
    values: v,
    positionals,
    tokens,
  } = parseArgs({
    allowPositionals: true,
    tokens: true,
    options: {
      repo: string,
      staged: bool,
      untracked: bool,
      base: string,
      head: string,
      pr: string,
      patch: string,
      model: string,
      'review-thread': string,
      connect: bool,
      analysis: string,
      out: string,
      port: string,
      ssh: string,
      open: bool,
      'no-serve': bool,
      json: bool,
      embedded: bool,
      version: { ...bool, short: 'v' },
      help: { ...bool, short: 'h' },
    },
  });
  if (v.help) return process.stdout.write(usage);
  if (v.version) return console.log(version);
  for (const [key, value] of Object.entries(v)) {
    if (typeof value === 'string' && !value.trim()) throw new Error('Missing --' + key + ' value.');
  }
  const dash = tokens.find(t => t.kind === 'option-terminator');
  const paths = dash ? process.argv.slice(3 + dash.index) : [];
  const args = positionals.slice(0, positionals.length - paths.length);
  const command = args[0] ?? 'review';
  if (!['prepare', 'finish', 'review', 'serve', 'export', 'mcp'].includes(command))
    throw new Error('Unknown command. See vibediff --help.');
  const resume = ['finish', 'serve', 'export'].includes(command);
  if (resume ? args.length !== 2 : args.length > 1)
    throw new Error(resume ? 'Expected a single session ID.' : 'Use -- before repository paths.');
  const source = ['repo', 'staged', 'untracked', 'base', 'head', 'pr', 'patch', 'connect', 'json'];
  const dest = ['open', 'out', 'json', 'embedded'];
  const allowed =
    command === 'prepare'
      ? source
      : command === 'review'
        ? [...source, ...dest, 'model', 'review-thread', 'port', 'no-serve']
        : command === 'serve'
          ? ['open', 'json', 'port', 'ssh']
          : command === 'finish'
            ? [...dest, 'analysis']
            : command === 'export'
              ? dest
              : [];
  const bad = Object.keys(v).find(key => !allowed.includes(key));
  if (bad || (paths.length && (resume || command === 'mcp')))
    throw new Error((bad ? '--' + bad : 'Paths') + ' cannot be used with ' + command + '.');
  if (command === 'mcp') return (await import('./t3app.ts')).startApp(version);
  if (v.model && v['review-thread']) throw new Error('Choose one review generator.');
  if (v['no-serve'] && (v.port || v.open))
    throw new Error('--no-serve cannot be combined with --port or --open.');
  if (command === 'review' && v.port && !v.connect)
    throw new Error('--port requires serve or a connected review.');
  const port = v.port ? z.coerce.number().int().min(0).max(65535).parse(v.port) : 0;

  async function listener(id: string, info: Record<string, unknown> = {}) {
    const remote = v.ssh ? await (await import('./t3app.ts')).overSsh(v.ssh, id, version) : undefined;
    try {
      const { url, server } = await serve(remote?.reader ?? new ReviewSession(id), port);
      output({ session: id, ...info, url }, v.json);
      if (!v.json) console.error('Keep this window open. Press Ctrl+C to stop sharing with this browser.');
      const stop = () => {
        server.close();
        server.closeAllConnections();
      };
      process.once('SIGINT', stop);
      process.once('SIGTERM', stop);
      if (v.open) await open(url);
      await once(server, 'close');
    } finally {
      await remote?.close();
    }
  }

  if (command === 'serve') return listener(args[1]);
  if (command === 'export') {
    const session = new ReviewSession(args[1]);
    const file = publish(session, session.data().report, v.out, v.embedded);
    output({ file }, v.json);
    if (v.open) await open(pathToFileURL(file).href);
    return;
  }
  async function publishReview(session: ReviewSession, generator: string, analysis?: string) {
    let report;
    try {
      report = session.finish(generator, analysis);
    } catch (error) {
      if (command === 'review' && analysis) {
        console.error('Review saved at ' + analysis + '. Correct it and run vibediff finish ' + session.id);
      }
      throw error;
    }
    const file = publish(session, report, v.out, v.embedded);
    const info = {
      file,
      generator,
      files: report.files.length,
      tests: report.files.reduce((n, f) => n + f.tests.length, 0),
      findings: report.findings.length,
      warnings: report.warnings,
    };
    if (command === 'review' && v.connect && !v['no-serve']) return listener(session.id, info);
    output({ session: session.id, ...info }, v.json);
    if (v.open) await open(pathToFileURL(file).href);
  }
  if (command === 'finish') {
    const session = new ReviewSession(args[1]);
    const analysis = v.analysis || join(session.directory, 'review.json');
    return publishReview(
      session,
      process.env.T3CODE_THREAD_ID ? 'T3 · invoking thread' : 'Agent review',
      analysis
    );
  }
  const snapshot = await capture({
    cwd: resolve(v.repo ?? '.'),
    staged: v.staged,
    untracked: v.untracked,
    base: v.base,
    head: v.head,
    pr: v.pr,
    patch: v.patch,
    paths,
  });
  const session = await ReviewSession.create(snapshot, !!v.connect);
  if (command === 'prepare') return output(session.prepare(), v.json);
  const generated =
    v.model || v['review-thread'] ? await generate(snapshot, v.model, v['review-thread']) : undefined;
  const draft = generated && session.prepare(generated.review);
  return publishReview(session, generated?.generator ?? 'Source inventory', draft?.analysis);
}

main().catch(error => {
  const message =
    error instanceof z.ZodError
      ? error.issues
          .slice(0, 10)
          .map(issue => issue.path.join('.') + ' ' + issue.message)
          .join('\n')
      : error.message;
  console.error('VibeDiff · ' + message);
  process.exitCode = 1;
});
