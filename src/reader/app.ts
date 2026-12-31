import { App } from '@modelcontextprotocol/ext-apps';
import { display, failure } from './bridge';
import type { Exchange } from '../engine/session';

declare const __VERSION__: string;
const app = new App(
  { name: 'VibeDiff', version: __VERSION__ },
  {
    availableDisplayModes: ['inline', 'fullscreen'],
  },
  { autoResize: false }
);

function fit() {
  const context = app.getHostContext();
  const full = context?.displayMode === 'fullscreen';
  const root = document.getElementById('vibediff')!;
  root.dataset.theme = context?.theme ?? 'light';
  root.dataset.fullscreen = String(full);
  root.style.setProperty('--frame', full ? '100dvh' : 'min(100dvh, 860px)');
  if (!full) void app.sendSizeChanged({ height: 860 });
}

async function load(session: string) {
  async function call<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
    const reply = await app.callServerTool({ name, arguments: { session, ...args } });
    if (reply.isError || !reply.structuredContent) {
      const text = reply.content?.find(c => c.type === 'text')?.text;
      throw new Error(text || 'Reopen the review from its original T3 thread.');
    }
    return reply.structuredContent as T;
  }
  try {
    const canExpand = app.getHostContext()?.availableDisplayModes?.includes('fullscreen');
    display(await call('vibediff_load'), {
      mode: 't3',
      comment: comment => call('vibediff_comment', { comment }),
      batch: async batch => (await call<{ messages: Exchange[] }>('vibediff_batch', { batch })).messages,
      state: () => call('vibediff_state'),
      save: (progress, previous) => call('vibediff_save', { progress, previous }),
      open: async url => {
        const result = await app.openLink({ url });
        if (result.isError) throw new Error('The link could not be opened in T3.');
      },
      expand: canExpand
        ? async () => {
            const mode = app.getHostContext()?.displayMode === 'fullscreen' ? 'inline' : 'fullscreen';
            await app.requestDisplayMode({ mode });
          }
        : undefined,
    });
  } catch (err) {
    failure(err, () => load(session));
  }
}

let id: string | undefined;
function start(session: unknown) {
  if (typeof session === 'string' && /^[a-f0-9]{32}$/.test(session) && !id) {
    id = session;
    void load(session);
  }
}
app.ontoolinput = data => start(data.arguments?.session);
app.ontoolresult = result => {
  start(result.structuredContent?.session);
  if (!id) failure(new Error('Use vibediff_open on a finished review from this thread.'));
};
app.onhostcontextchanged = fit;
app
  .connect()
  .then(fit)
  .catch(err => failure(err));
