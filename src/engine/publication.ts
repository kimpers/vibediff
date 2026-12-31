import { randomBytes } from 'node:crypto';
import { linkSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage } from 'node:http';
import { once } from 'node:events';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import { patchImpact } from './impact.ts';
import type { ReviewSession, Report, State, ReaderData, Exchange, Progress } from './session.ts';

function page(report?: Report, embedded = false) {
  // A portable Story contains no session key, origin, conversation or network
  // transport. Source, filenames and model prose can all contain HTML.
  const template = readFileSync(new URL('story.html', import.meta.url), 'utf8');
  if (report?.impact?.extended) report = { ...report, impact: patchImpact(report.files) };
  const boot = JSON.stringify(report ? { report } : { web: true }).replaceAll('<', '\\u003c');
  return template
    .replace('<!--BOOT-->', () => boot)
    .replace('<!--CONNECT-->', report ? "'none'" : "'self'")
    .replace('<!--HEIGHT-->', embedded ? '880px' : '100dvh')
    .replace('<!--LAYOUT-->', embedded ? 'embedded' : 'standalone');
}

// Readers in other processes must see a complete file. Linking instead of
// renaming reserves a message or lock only if nobody else claimed it first.
export function writeAtomic(path: string, contents: string, exclusive = false) {
  const tmp = path + '.' + randomBytes(16).toString('hex');
  writeFileSync(tmp, contents, { mode: 0o600, flag: 'wx' });
  try {
    if (exclusive) linkSync(tmp, path);
    else renameSync(tmp, path);
    return true;
  } catch (error) {
    if (exclusive && (error as NodeJS.ErrnoException).code === 'EEXIST') return false;
    throw error;
  } finally {
    rmSync(tmp, { force: true });
  }
}

export function publish(session: ReviewSession, report: Report, output?: string, embedded = false) {
  const path = output ? resolve(output) : join(session.directory, embedded ? 'embedded.html' : 'index.html');
  const html = page(report, embedded);
  if (output) {
    // In particular, never replace source code by accident with --out.
    writeFileSync(path, html, { mode: 0o600, flag: 'wx' });
  } else writeAtomic(path, html);
  return path;
}

async function body(req: IncomingMessage) {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const data of req) {
    bytes += data.length;
    if (bytes > 1024 * 1024) throw new Error('Request too large.');
    chunks.push(data);
  }
  return JSON.parse(Buffer.concat(chunks).toString());
}

// The CLI can read the same review operations directly or through the
// harness's MCP server over SSH. No remote HTTP listener is required.
export type Reader = {
  data(): ReaderData | Promise<ReaderData>;
  state(): State | Promise<State>;
  comment(input: unknown, signal?: AbortSignal): Exchange | Promise<Exchange>;
  batch(input: unknown, signal?: AbortSignal): Exchange[] | Promise<Exchange[]>;
  saveProgress(input: unknown, previous?: unknown): Promise<Progress | undefined>;
};
export async function serve(session: Reader, port = 0) {
  await session.data(); // Verify this is a finished review before binding a socket.
  const root = '/' + randomBytes(24).toString('hex') + '/';
  const html = page();
  const closing = new AbortController();
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    const json = (value: unknown, status = 200) => {
      res.statusCode = status;
      res.end(JSON.stringify(value));
    };
    // T3 resolves an environment port to localhost. Both loopback spellings
    // must use this listener's port, and a write must match the actual origin.
    const host = req.headers.host;
    const port = req.socket.localPort;
    if ((host !== '127.0.0.1:' + port && host !== 'localhost:' + port) || !req.url?.startsWith(root))
      return json({ error: 'Not found.' }, 404);
    const route = req.url.slice(root.length).split('?', 1)[0];
    try {
      if (req.method === 'GET') {
        if (route === '') {
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          return res.end(html);
        }
        if (route === 'data') return json(await session.data());
        if (route === 'state') return json(await session.state());
      }
      if (req.method === 'POST') {
        if (req.headers.origin !== 'http://' + host || req.headers['content-type'] !== 'application/json') {
          return json({ error: 'Use the original Story tab.' }, 403);
        }
        if (route === 'comment') return json(await session.comment(await body(req), closing.signal));
        if (route === 'batch') return json(await session.batch(await body(req), closing.signal));
        if (route === 'progress') {
          const { previous, ...value } = await body(req);
          const progress = await session.saveProgress(value, previous);
          return json({ saved: true, progress });
        }
      }
      json({ error: 'Not found.' }, 404);
    } catch (err) {
      const error =
        err instanceof z.ZodError || err instanceof SyntaxError
          ? 'Invalid review request.'
          : err instanceof Error && !('code' in err)
            ? err.message
            : 'Could not access the saved review.';
      json({ error }, 400);
    }
  });
  server.once('close', () => closing.abort());
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (typeof address !== 'object' || !address) throw new Error('Could not open the review listener.');
  return { server, url: 'http://127.0.0.1:' + address.port + root };
}
