import { readFileSync } from 'node:fs';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from '@modelcontextprotocol/ext-apps/server';
import {
  ReviewSession,
  batchSchema,
  progressSchema,
  questionSchema,
  reviewId,
  type Progress,
} from './session.ts';

// This server has no free-form shell, recipient or filesystem tools. The agent
// opens a finished session. The rest of the API belongs only to the Story app.
export async function startApp(version: string) {
  const server = new McpServer({ name: 'vibediff', version });
  const closing = new AbortController();
  const resourceUri = 'ui://vibediff/story.html';
  const input = { session: reviewId };
  const read = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
  const write = { readOnlyHint: false, destructiveHint: false, idempotentHint: true };
  const app = { ui: { visibility: ['app'] } };
  const result = (structuredContent: Record<string, unknown>, text = 'OK') => ({
    content: [{ type: 'text' as const, text }],
    structuredContent,
  });
  registerAppResource(server, 'VibeDiff Story', resourceUri, {}, async () => ({
    contents: [
      {
        uri: resourceUri,
        mimeType: RESOURCE_MIME_TYPE,
        text: readFileSync(new URL('app.html', import.meta.url), 'utf8'),
        _meta: {
          ui: {
            prefersBorder: false,
            csp: { connectDomains: [], resourceDomains: [] },
            permissions: { clipboardWrite: {} },
          },
        },
      },
    ],
  }));
  registerAppTool(
    server,
    'vibediff_open',
    {
      title: 'Open VibeDiff Story',
      description:
        'Display a finished VibeDiff review inline. Use the session returned by vibediff finish. Accepts no code or thread ID.',
      _meta: { ui: { resourceUri, visibility: ['model'] } },
      inputSchema: input,
      annotations: read,
    },
    ({ session }) => {
      const { report, thread } = new ReviewSession(session).data();
      const summary = {
        session,
        title: report.title,
        files: report.files.length,
        findings: report.findings.length,
        connected: !!thread,
      };
      return result(summary, report.title + ' · ' + summary.files + ' files · ' + summary.findings + ' findings');
    }
  );
  server.registerTool(
    'vibediff_load',
    {
      title: 'Read this Story',
      inputSchema: input,
      _meta: app,
      annotations: read,
    },
    ({ session }) => result(new ReviewSession(session).data())
  );
  server.registerTool(
    'vibediff_state',
    {
      title: 'Check for replies',
      inputSchema: input,
      _meta: app,
      annotations: read,
    },
    ({ session }) => result(new ReviewSession(session).state())
  );
  server.registerTool(
    'vibediff_comment',
    {
      title: 'Save a line comment and send it to the invoking thread if connected',
      inputSchema: { ...input, comment: questionSchema },
      _meta: app,
      annotations: { ...write, openWorldHint: true },
    },
    async ({ session, comment }) => result(await new ReviewSession(session).comment(comment, closing.signal))
  );
  server.registerTool(
    'vibediff_batch',
    {
      title: 'Submit one review to the invoking thread, including any requested edits',
      inputSchema: { ...input, batch: batchSchema },
      _meta: app,
      annotations: { ...write, openWorldHint: true },
    },
    ({ session, batch }) => result({ messages: new ReviewSession(session).batch(batch, closing.signal) })
  );
  server.registerTool(
    'vibediff_save',
    {
      title: 'Save review progress locally',
      inputSchema: { ...input, progress: progressSchema, previous: progressSchema.optional() },
      _meta: app,
      annotations: { ...write, openWorldHint: false },
    },
    async ({ session, progress, previous }) =>
      result({ saved: true, progress: await new ReviewSession(session).saveProgress(progress, previous) })
  );
  const stop = () => {
    if (closing.signal.aborted) return;
    closing.abort();
    void server.close();
  };
  process.stdin.once('end', stop);
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  process.once('SIGHUP', stop);
  await server.connect(new StdioServerTransport());
}

// For a browser on a different computer, speak the same review operations
// through SSH stdio. The remote command is fixed and contains no review data.
export async function overSsh(host: string, session: string, version: string) {
  reviewId.parse(session);
  if (!/^(?:[a-zA-Z0-9_][\w.-]*@)?[a-zA-Z0-9_][\w.-]*$/.test(host)) {
    throw new Error('Provide an SSH config alias or user@host. Configure ports and identity in SSH config.');
  }
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js');
  type RemoteClient = InstanceType<typeof Client>;
  let connecting: Promise<RemoteClient> | undefined;
  function connect() {
    const client = new Client({ name: 'vibediff-ssh', version });
    const transport = new StdioClientTransport({
      command: 'ssh',
      args: [
        '-T',
        '-o',
        'BatchMode=yes',
        '-o',
        'ConnectTimeout=15',
        '-o',
        'ServerAliveInterval=15',
        '-o',
        'ServerAliveCountMax=2',
        '--',
        host,
        `sh -c 'export PATH="$HOME/.local/bin:$PATH"; exec vibediff mcp'`,
      ],
      env: process.env.SSH_AUTH_SOCK ? { SSH_AUTH_SOCK: process.env.SSH_AUTH_SOCK } : {},
      maxBufferSize: 160 * 1024 * 1024,
    });
    // Closing an earlier, failed transport can finish after a new handshake.
    const reset = () => {
      if (connecting === attempt) connecting = undefined;
    };
    const attempt = client.connect(transport).then(
      () => client,
      async () => {
        reset();
        await client.close();
        throw new Error('Cannot reach VibeDiff over SSH. Check the host alias and the remote CLI installation.');
      }
    );
    client.onclose = reset;
    return attempt;
  }
  async function call<T>(name: string, args: Record<string, unknown> = {}) {
    // A later refresh may reconnect, but never replay a message on transport failure.
    const client = await (connecting ??= connect());
    const reply = await client.callTool({ name, arguments: { session, ...args } });
    if (reply.isError || !reply.structuredContent) {
      const detail = Array.isArray(reply.content)
        ? reply.content.find(block => block?.type === 'text' && typeof block.text === 'string')?.text
        : undefined;
      throw new Error(detail || 'Remote review operation failed. Check the session on the harness.');
    }
    return reply.structuredContent as T;
  }
  const reader: import('./publication.ts').Reader = {
    data: () => call('vibediff_load'),
    state: () => call('vibediff_state'),
    comment: comment => call('vibediff_comment', { comment }),
    batch: async batch =>
      (await call<{ messages: import('./session.ts').Exchange[] }>('vibediff_batch', { batch })).messages,
    saveProgress: async (progress, previous) =>
      (await call<{ progress?: Progress }>('vibediff_save', { progress, previous })).progress,
  };
  return {
    reader,
    close: async () => {
      await (await connecting?.catch(() => undefined))?.close();
    },
  };
}
