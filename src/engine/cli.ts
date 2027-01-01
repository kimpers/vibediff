import { parseArgs } from 'node:util';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { fork, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { z } from 'zod';
import { ReviewSession } from './session.ts';
import { generate } from './reviewer.ts';
import { serve } from './publication.ts';
import { engines } from './engines.ts';

declare const __VERSION__: string;
const version = __VERSION__;
const usage = `VibeDiff ${version} · Story code reviews

In T3, ask $vibediff to review your changes or a GitHub PR.
  vibediff prepare [source] [--connect]   Capture a patch for the current agent
  vibediff finish SESSION [--analysis FILE]  Validate review.json or the specified draft
  vibediff verify SESSION --scenario N -- PROGRAM [ARGS...]
                                         Run a trusted local probe for both sides
  vibediff preview SESSION --json         Start a private reader for T3's browser pane
  vibediff export SESSION [--embedded]    Portable copy of a finished Story
  vibediff mcp                            Native T3 Story app over stdio

In a terminal
  vibediff [review] [source] [reviewer] [--connect] [--open] [--out FILE]
  vibediff serve SESSION [--ssh HOST] [--port N] [--open]
  vibediff update [--check]               Install the latest release or only check
  vibediff doctor                         Check this installation and show T3 setup
  vibediff engines [--install]             Check or install sem and diffr on this harness

Sources (local tracked changes against HEAD by default)
  --repo DIR                   Checkout root or directory in a checkout
  --staged                     Index against HEAD
  --untracked                  Also read untracked, non-ignored files
  --base REF [--head REF]      Changes since merge base, through working tree or head
  -- PATH ...                  Repository-relative paths for local Git
  --pr URL|OWNER/REPO#N|N      GitHub pull request, read via gh
  --patch FILE|-               Unified patch from disk or stdin
  --callers                    Include candidate callers beyond the patch in the private reader
  --no-engines                 Use Git and name matching only, without sem or diffr
  --since SESSION              Review another pass, reusing the previous source by default

Reviewers (local source inventory by default)
  --model NAME                 Opt in to a Codex CLI review
  --review-thread ID           Opt in to a different T3 thread for generation
  --connect                    Pin line questions to T3CODE_THREAD_ID at launch
  --goal TEXT                  Requirement to check against the patch (repeatable)

Output
  --out FILE                   Write a new, standalone HTML file without discussions
  --embedded                   Fixed-height HTML with review, finish or export
  --open                       Open in the default browser (private listener with --callers)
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

// The reader must outlive the turn that opens the pane. Return its private
// target over IPC only after it is listening, without leaving a URL in a log.
const previewChild = process.env.VIBEDIFF_PREVIEW_CHILD === '1' && process.send?.bind(process);
async function launchPreview(session: string, json?: boolean) {
  const child = fork(new URL(import.meta.url), ['preview', session], {
    detached: true,
    stdio: 'ignore',
    execArgv: [],
    env: { ...process.env, VIBEDIFF_PREVIEW_CHILD: '1' },
  });
  try {
    const reply = await new Promise<Record<string, unknown>>((resolve, reject) => {
      child.once('message', message => resolve(message as Record<string, unknown>));
      child.once('error', reject);
      child.once('exit', () => reject(new Error('The Story reader exited before it was ready.')));
    });
    if (reply.error) throw new Error(String(reply.error));
    output(reply, json);
  } finally {
    if (child.connected) child.disconnect();
    child.unref();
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
      callers: bool,
      'no-engines': bool,
      install: bool,
      since: string,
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
      goal: { ...string, multiple: true },
      scenario: string,
      out: string,
      port: string,
      ssh: string,
      open: bool,
      'no-serve': bool,
      json: bool,
      embedded: bool,
      check: bool,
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
  const source = [
    'repo',
    'staged',
    'untracked',
    'base',
    'head',
    'pr',
    'patch',
    'connect',
    'json',
    'goal',
    'callers',
    'no-engines',
    'since',
  ];
  const dest = ['open', 'out', 'json', 'embedded'];
  const options: Record<string, string[]> = {
    prepare: source,
    review: [...source, ...dest, 'model', 'review-thread', 'port', 'no-serve'],
    serve: ['open', 'json', 'port', 'ssh'],
    preview: ['json'],
    finish: [...dest, 'analysis'],
    verify: ['scenario', 'json'],
    export: dest,
    mcp: [],
    update: ['check', 'json'],
    doctor: ['json'],
    engines: ['install', 'json'],
  };
  if (!Object.hasOwn(options, command)) throw new Error('Unknown command. See vibediff --help.');
  const resume = ['finish', 'serve', 'preview', 'export', 'verify'].includes(command);
  if (resume ? args.length !== 2 : args.length > 1)
    throw new Error(resume ? 'Expected a single session ID.' : 'Use -- before repository paths.');
  const bad = Object.keys(v).find(key => !options[command].includes(key));
  if (bad || (paths.length && !['prepare', 'review', 'verify'].includes(command)))
    throw new Error((bad ? '--' + bad : 'Paths') + ' cannot be used with ' + command + '.');
  if (command === 'engines') {
    const tools = await engines(v.install);
    const fallback = process.env.VIBEDIFF_ENGINES === 'off' ? 'Disabled' : 'Unavailable';
    return output({ sem: tools.sem?.version ?? fallback, diffr: tools.diffr?.version ?? fallback }, v.json);
  }
  if (command === 'update' || command === 'doctor') {
    const installer = fileURLToPath(new URL('../scripts/install-local.mjs', import.meta.url));
    const result = spawnSync(
      process.execPath,
      [
        installer,
        ...(command === 'doctor' ? ['--doctor'] : []),
        ...(v.check ? ['--check'] : []),
        ...(v.json ? ['--json'] : []),
      ],
      { stdio: 'inherit' }
    );
    if (result.error) throw result.error;
    process.exitCode = result.status ?? 1;
    return;
  }
  if (command === 'mcp') return (await import('./t3app.ts')).startApp(version);
  if (command === 'preview' && !previewChild) return launchPreview(args[1], v.json);
  if (v.model && v['review-thread']) throw new Error('Choose one review generator.');
  if (v['no-serve'] && (v.port || v.open))
    throw new Error('--no-serve cannot be combined with --port or --open.');
  const port = v.port ? z.coerce.number().int().min(0).max(65535).parse(v.port) : 0;

  async function listener(id: string, info: Record<string, unknown> = {}) {
    const remote = v.ssh ? await (await import('./t3app.ts')).overSsh(v.ssh, id, version) : undefined;
    try {
      const { url, server } = await serve(remote?.reader ?? new ReviewSession(id), port);
      const stop = () => {
        server.close();
        server.closeAllConnections();
      };
      process.once('SIGINT', stop);
      process.once('SIGTERM', stop);
      if (command === 'preview' && previewChild) {
        const { port, pathname } = new URL(url);
        const idle = setTimeout(stop, 2 * 60 * 60_000);
        server.on('request', req => {
          if (req.url?.startsWith(pathname)) idle.refresh();
        });
        server.once('close', () => clearTimeout(idle));
        previewChild({
          session: id,
          pid: process.pid,
          target: { kind: 'environment-port', port: Number(port), path: pathname },
        });
      } else {
        output({ session: id, ...info, url }, v.json);
        if (!v.json) console.error('Keep this window open. Press Ctrl+C to stop sharing with this browser.');
      }
      if (v.open) await open(url);
      await once(server, 'close');
    } finally {
      await remote?.close();
    }
  }

  if (command === 'serve' || command === 'preview') return listener(args[1]);
  if (command === 'verify') {
    const session = new ReviewSession(args[1]);
    const number = z.coerce.number().int().positive().parse(v.scenario);
    const { report, file } = await session.verify(number, paths);
    output({ file, scenario: number, ...report.scenarios[number - 1].observation }, v.json);
    return;
  }
  if (command === 'export') {
    const session = new ReviewSession(args[1]);
    const { file } = await session.export(v);
    output({ file }, v.json);
    if (v.open) await open(pathToFileURL(file).href);
    return;
  }
  async function publishReview(session: ReviewSession, generator: string, analysis?: string, connected = false) {
    let result;
    try {
      result = await session.finish(generator, analysis, v);
    } catch (error) {
      if (command === 'review' && analysis) {
        console.error('Review saved at ' + analysis + '. Correct it and run vibediff finish ' + session.id);
      }
      throw error;
    }
    const { file, report } = result;
    const info = {
      file,
      generator,
      files: report.files.length,
      tests: report.files.reduce((n, f) => n + f.tests.length, 0),
      findings: report.findings.length,
      scenarios: report.scenarios.length,
      engines: report.analysis,
      warnings: report.warnings,
    };
    if (command === 'review' && !v['no-serve'] && (connected || v.port || (v.open && report.impact?.extended)))
      return listener(session.id, info);
    const reader = report.impact?.extended ? 'vibediff serve ' + session.id + ' --open' : undefined;
    output({ session: session.id, ...info, reader }, v.json);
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
  const inherit =
    v.since && !(v.repo || v.staged || v.untracked || v.base || v.head || v.pr || v.patch || paths.length);
  const scope = inherit
    ? undefined
    : {
        cwd: resolve(v.repo ?? '.'),
        staged: v.staged,
        untracked: v.untracked,
        base: v.base,
        head: v.head,
        pr: v.pr,
        patch: v.patch,
        paths,
      };
  const goals = v.goal && [...new Set(z.array(z.string().trim().min(1)).parse(v.goal))];
  const { session, snapshot, connected } = await ReviewSession.create({
    source: scope,
    connect: v.connect,
    since: v.since,
    goals,
    callers: v.callers,
    noEngines: v['no-engines'],
  });
  if (command === 'prepare') return output(session.prepare(), v.json);
  const generated =
    v.model || v['review-thread'] ? await generate(snapshot, v.model, v['review-thread']) : undefined;
  const draft = generated && session.prepare(generated.review);
  return publishReview(session, generated?.generator ?? 'Source inventory', draft?.analysis, connected);
}

main().catch(error => {
  const message =
    error instanceof z.ZodError
      ? error.issues
          .slice(0, 10)
          .map(issue => (issue.path.join('.') + ' ' + issue.message).trimStart())
          .join('\n')
      : error.message;
  if (previewChild && process.connected) previewChild({ error: message });
  else console.error('VibeDiff · ' + message);
  process.exitCode = 1;
});
