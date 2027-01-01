import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';

export const cli = resolve('dist/cli.mjs');
export const source = resolve('sample/paging.diff');
export const example = resolve('sample/paging.review.json');

export function gitFixture(cwd: string) {
  const git = (...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Fixture');
  git('config', 'user.email', 'fixture@example.invalid');
  git('config', 'commit.gpgsign', 'false');
  mkdirSync(join(cwd, 'tests'));
  return {
    cwd,
    git,
    write: (name: string, contents: string | Buffer) => writeFileSync(join(cwd, name), contents),
  };
}

export function harness() {
  const cwd = mkdtempSync(join(tmpdir(), 'vibediff-harness-'));
  const env = {
    PATH: cwd + delimiter + process.env.PATH,
    HOME: cwd,
    XDG_STATE_HOME: join(cwd, 'state'),
    T3CODE_THREAD_ID: 'origin',
    SAMPLE: example,
    PATCH: source,
    LOG: join(cwd, 'calls'),
    BEHAVIOR: join(cwd, 'behavior'),
  };
  const write = (path: string, body: string) => writeFileSync(path, body, { mode: 0o700 });
  // Use unique executables on an isolated PATH. No developer auth or home is
  // passed to these fake providers, even when the suite runs inside T3.
  for (const name of ['t3', 'codex', 'gh']) {
    write(
      join(cwd, name),
      `#!${process.execPath}
const fs = require('node:fs');
const env = process.env;
const args = process.argv.slice(2);
const input = fs.readFileSync(0,'utf8');
const behavior = fs.existsSync(env.BEHAVIOR) ? fs.readFileSync(env.BEHAVIOR,'utf8') : '';
const print = obj=>console.log(JSON.stringify(obj));
const event = {name:'${name}',args,input};
if (args.includes('--output-schema')) event.schema = JSON.parse(fs.readFileSync(args[args.indexOf('--output-schema')+1], 'utf8'));
fs.appendFileSync(env.LOG,JSON.stringify(event)+'\\n');
const sample = JSON.parse(fs.readFileSync(env.SAMPLE,'utf8'));
if (behavior==='incomplete') sample.tests.pop();
if (event.name==='t3') {
  const threadId=args[2];
  if (args[1]==='show') print({thread:{threadId,title:threadId==='origin'?'Gallery task':'Review only',
    link:'https://app.t3.codes/threads/'+(behavior==='moved'?'other':'harness')+'/'+threadId,
    pendingRequestCount:behavior==='pending'?1:0}});
  else if (args[1]==='send' && args[3]==='-' && args.includes('--wait')) {
    if (behavior==='unreadable') { console.log('private provider response'); process.exit(1); }
    if (behavior==='waiting') { print({threadId,status:'waiting'}); process.exit(2); }
    if (behavior==='in-flight') {
      setInterval(() => {}, 60_000); // Remain pending until the listener aborts the turn.
      return;
    }
    if (event.schema?.properties.replies) {
      const { comments } = JSON.parse(input.split('\\n\\n').at(-1));
      const replies = comments.map(c=>({id:c.id,answer:'Response for '+c.file+' '+c.selection+' · '+c.kind})).reverse();
      if (behavior==='missing-reply') replies.pop();
      if (behavior==='duplicate-reply') replies[0].id = replies[1].id;
      if (behavior==='blank-reply') replies[0].answer = '  ';
      print({threadId,status:'completed',output:{replies}});
    }
    else if (args.includes('--output-schema')) print({threadId,status:'completed',output:sample});
    else {
      const data = JSON.parse(input.split('\\n\\n').at(-1));
      print({threadId,status:'completed',reply:data.prior.length?'Yes, assert next is null.':'A third item proves another page exists.'});
    }
  } else process.exit(2);
} else if (event.name==='codex') {
  if (!args.includes('--output-schema') || !args.includes('read-only') || args.at(-1)!=='-') process.exit(3);
  if (behavior==='auth') { console.error('Not logged in. Private provider detail.'); process.exit(1); }
  fs.writeFileSync(args[args.indexOf('--output-last-message')+1],JSON.stringify(sample));
} else {
  if (args[0]!=='api' || args[1]!=='--method' || args[2]!=='GET') process.exit(4);
  const count=fs.readFileSync(env.LOG,'utf8').trim().split('\\n').length;
  if (args.includes('Accept: application/vnd.github.diff')) process.stdout.write(fs.readFileSync(env.PATCH));
  else if (behavior==='archive' && args.at(-1).includes('/git/trees/')) {
    print({tree:Array.from({length:32}, (_,i)=>({path:'src/'+i+'.ts',mode:'100644',type:'blob',sha:'c'.repeat(40),size:52}))});
  }
  else if (behavior==='archive' && args.at(-1).includes('/zipball/')) process.stdout.write(fs.readFileSync(env.HOME+'/pr.zip'));
  else if (behavior==='callers' && args.at(-1).includes('/git/trees/')) {
    print({tree:[{path:'client.ts',mode:'100644',type:'blob',sha:'c'.repeat(40),size:52}]});
  }
  else if (behavior==='callers' && args.at(-1).includes('/git/blobs/')) {
    process.stdout.write('const beyondPatch = gallery(read, 42);');
  }
  else if (args.includes('Accept: application/vnd.github.raw+json')) {
    if (behavior!=='assertion') process.exit(5);
    process.stdout.write(fs.readFileSync(env.HOME+'/head'));
  }
  else if (behavior==='assertion') print({title:'Update assertion',changed_files:1,additions:1,deletions:1,
    head:{sha:'a'.repeat(40),repo:{full_name:'fork/gallery'}},base:{sha:'b'.repeat(40)}});
  else print({title:'Bound the read',changed_files:behavior==='short'?5:4,additions:31,deletions:6,
    head:{sha:(behavior==='drift'&&count===3?'d':'a').repeat(40),repo:{full_name:'fork/gallery'}},base:{sha:'b'.repeat(40)}});
}
`
    );
  }
  function run(...args: string[]) {
    return JSON.parse(
      execFileSync(process.execPath, [cli, '--json', ...args], { env, cwd, encoding: 'utf8', stdio: 'pipe' })
    );
  }
  function finish(connected: boolean) {
    const prepared = run('prepare', '--patch', source, ...(connected ? ['--connect'] : []));
    copyFileSync(example, prepared.analysis);
    return run('finish', prepared.session);
  }
  async function serve(session: string, ...options: string[]) {
    const child = spawn(process.execPath, [cli, 'serve', session, '--json', ...options], {
      env,
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let details = '';
    child.stderr.on('data', chunk => {
      details += chunk;
    });
    const stdout = createInterface({ input: child.stdout });
    const line = (await stdout[Symbol.asyncIterator]().next()).value;
    if (!line) throw new Error(details || 'No URL returned by serve');
    const { url }: { url: string } = JSON.parse(line);
    const request = (route: string, body?: unknown, headers?: Record<string, string>) =>
      fetch(
        url + route,
        body === undefined
          ? {}
          : {
              method: 'POST',
              headers: { origin: new URL(url).origin, 'content-type': 'application/json', ...headers },
              body: JSON.stringify(body),
            }
      );
    return {
      url,
      request,
      async json(route: string, body?: unknown, status = 200) {
        const response = await request(route, body);
        assert.equal(response.status, status);
        return response.json();
      },
      close: async () => {
        if (child.exitCode === null) {
          const closed = once(child, 'close');
          child.kill('SIGTERM');
          await closed;
        }
      },
    };
  }
  return {
    env,
    cwd,
    run,
    finish,
    serve,
    behavior: (s: string) => {
      write(env.BEHAVIOR, s);
      write(env.LOG, '');
    },
    events: (): { name: string; args: string[]; input: string; schema?: unknown }[] =>
      existsSync(env.LOG)
        ? readFileSync(env.LOG, 'utf8')
            .trim()
            .split('\n')
            .filter(Boolean)
            .map(s => JSON.parse(s))
        : [],
    dispose: () => rmSync(cwd, { recursive: true, force: true }),
  };
}
