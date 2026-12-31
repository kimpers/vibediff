import { readFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import { run } from './command.ts';
import { reviewRequest, reviewSchema } from './review.ts';
import type { Snapshot } from './snapshot.ts';

// T3 includes percent-encoded command IDs in delegated thread IDs. Keep the
// opaque value intact for both CLI calls and the identity check on the reply.
const threadId = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.:%-]*$/, 'Expected a T3 thread ID.');
const threadInfo = z.object({
  thread: z.object({
    threadId,
    title: z.string(),
    link: z.string().optional(),
    archived: z.boolean().optional(),
    pendingRequestCount: z.number().optional(),
  }),
});
type Destination = { id: string; home?: string; link?: string };
type Origin = Destination & { title: string };

function cliArgs(action: string, { id, home }: Destination) {
  return ['thread', action, ...(home ? ['--base-dir', home] : []), threadId.parse(id)];
}

function destination(id: string): Destination {
  const home = process.env.T3CODE_HOME;
  return { id, home: home ? resolve(home) : undefined };
}

function response(raw: string) {
  try {
    const result = JSON.parse(raw);
    if (result && typeof result === 'object') return result;
  } catch {
    // Never echo an unstructured provider response into the discussion.
  }
  throw new Error('T3 returned an unreadable response. Check the thread before trying again.');
}

async function inspect(target: Destination, signal?: AbortSignal) {
  const raw = await run('t3', [...cliArgs('show', target), '--messages', '0', '--json'], {
    cwd: tmpdir(),
    timeout: 15_000,
    signal,
  });
  const { thread } = threadInfo.parse(response(raw));
  if (thread.threadId !== target.id || (target.link && thread.link !== target.link) || thread.archived)
    throw new Error('The selected T3 thread is unavailable.');
  return thread;
}

// Capture once, in the invoking process. Never take the return address from
// the review, the browser, a remote URL, the walkthrough model or a reply.
export async function invokingThread(): Promise<Origin> {
  const id = process.env.T3CODE_THREAD_ID;
  if (!id)
    throw new Error(
      'Run --connect from the T3 thread that should receive questions. No thread ID was supplied by T3.'
    );
  const target = destination(id);
  const thread = await inspect(target);
  return { ...target, link: thread.link, title: thread.title || 'Invoking T3 thread' };
}

async function send(target: Destination, prompt: string, schema?: string, signal?: AbortSignal) {
  const thread = await inspect(target, signal);
  if (thread.pendingRequestCount)
    throw new Error('The thread needs input in T3. Answer there before sending another question.');
  const args = [...cliArgs('send', target), '-', '--wait', '--json'];
  if (schema) args.push('--output-schema', schema);
  const raw = await run('t3', args, {
    cwd: tmpdir(),
    input: prompt,
    timeout: 15 * 60_000,
    accept: [1, 2],
    signal,
  });
  if (!raw.trim()) throw new Error('T3 returned no reply. Check the thread before trying again.');
  const result = response(raw);
  if (result.threadId !== target.id) throw new Error('T3 returned a reply for another thread.');
  if (result.status !== 'completed')
    throw new Error(
      result.status === 'waiting'
        ? 'This turn needs your input in T3. Check the thread before trying again.'
        : 'T3 did not complete the request. Check the thread before trying again.'
    );
  return result;
}

export async function ask(origin: Origin, prompt: string, signal?: AbortSignal): Promise<string> {
  const result = await send(origin, prompt, undefined, signal);
  if (typeof result.reply !== 'string' || !result.reply.trim())
    throw new Error('No response text. See the turn in T3.');
  return result.reply.trim();
}

const replies = z.strictObject({
  replies: z.array(z.strictObject({ id: z.string(), answer: z.string() })),
});

export async function askReview(origin: Origin, prompt: string, ids: string[], signal?: AbortSignal) {
  const dir = await mkdtemp(join(tmpdir(), 'vibediff-replies-'));
  try {
    const path = join(dir, 'replies.json');
    await writeFile(path, JSON.stringify(z.toJSONSchema(replies, { target: 'draft-7' })));
    const response = await send(origin, prompt, path, signal);
    const result = replies.safeParse(response.output);
    const answers = new Map(result.data?.replies.map(r => [r.id, r.answer.trim()]));
    // Never guess which line an out-of-order, missing or extra answer belongs to.
    if (result.data?.replies.length !== ids.length || ids.some(id => !answers.get(id)))
      throw new Error('T3 did not return one answer per comment. Check the original thread before resending.');
    return answers;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export async function generate(s: Snapshot, model?: string, reviewThread?: string) {
  if (reviewThread && reviewThread === process.env.T3CODE_THREAD_ID) {
    throw new Error(
      'This thread is already running. Use vibediff prepare and finish to write the review here without waiting on yourself.'
    );
  }
  const dir = await mkdtemp(join(tmpdir(), 'vibediff-review-'));
  try {
    const prompt = reviewRequest(s);
    const schema = join(dir, 'review.schema.json');
    // Keep the provider contract structural. The full local validator still
    // enforces non-blank prose, positive lines and exact source references.
    const structure = z.toJSONSchema(reviewSchema, {
      target: 'draft-7',
      override: ({ jsonSchema }) => {
        delete jsonSchema.minLength;
        delete jsonSchema.exclusiveMinimum;
        delete jsonSchema.maximum;
      },
    });
    await writeFile(schema, JSON.stringify(structure));
    if (reviewThread) {
      const result = await send(destination(reviewThread), prompt, schema);
      if (!result.output) throw new Error('T3 returned no structured review. Inspect the turn in T3.');
      return { generator: 'T3 reviewer', review: JSON.stringify(result.output, null, 2) };
    }
    if (!model?.trim()) throw new Error('Provide a model or an existing T3 review thread.');
    const answer = join(dir, 'answer.json');
    await run(
      'codex',
      [
        'exec',
        '--ephemeral',
        '--skip-git-repo-check',
        '--sandbox',
        'read-only',
        '--web-search',
        'disabled',
        '--model',
        model,
        '--output-schema',
        schema,
        '--output-last-message',
        answer,
        '-',
      ],
      { cwd: dir, input: prompt, timeout: 15 * 60_000 }
    );
    return { generator: 'Codex · ' + model, review: await readFile(answer, 'utf8') };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
