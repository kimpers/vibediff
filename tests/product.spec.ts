import { test as base, expect, type Page, type Route } from '@playwright/test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { parsePatch } from 'diff';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { cli, example, gitFixture, harness, source } from './harness.ts';
import { engines } from '../src/engine/engines.ts';
import { reviewRequest } from '../src/engine/review.ts';
import type { Report } from '../src/engine/session.ts';

const test = base.extend<{ h: ReturnType<typeof harness> }>({
  h: async ({}, use) => {
    const h = harness();
    try {
      await use(h);
    } finally {
      h.dispose();
    }
  },
});

const errors: string[] = [];
test.beforeEach(({ page }) => {
  page.on('pageerror', err => errors.push(err.message));
});
test.afterEach(() => expect(errors.splice(0)).toEqual([]));

test('Story exposes exact tests, missing coverage and anchored local notes in the portable file', async ({
  page,
  h,
}) => {
  const { file } = h.finish(false);
  page.on('request', r => {
    if (/^https?:/.test(r.url())) errors.push(r.url());
  });
  await page.goto(pathToFileURL(file).href);
  await page.getByRole('button', { name: 'Source and connection' }).click();
  await expect(page.getByRole('dialog')).not.toContainText('--ssh');
  await page.getByRole('button', { name: 'Close dialog' }).click();
  await expect(page.locator('.diff.expanded')).toHaveCount(2);
  const patch = parsePatch(readFileSync(source, 'utf8')).find(p => p.newFileName?.endsWith('/page.ts'))!;
  const lines = await page.locator('[data-diff=f2] [data-row]').evaluateAll(rows =>
    rows.map(row => {
      const prefix = !row.hasAttribute('data-old') ? '+' : !row.hasAttribute('data-new') ? '-' : ' ';
      return prefix + row.querySelector('code')!.textContent!.trimEnd();
    })
  );
  expect(lines).toEqual(patch.hunks.flatMap(h => h.lines));
  await expect(page.locator('.named-tests code').first()).toHaveText('it_renders_all_items');
  await expect(page.locator('.named-tests')).toContainText('skipped or repeated item');
  await expect(page.locator('.mermaid-view img')).toBeVisible();
  await page.getByRole('button', { name: 'Call trace' }).click();
  await page.getByRole('button', { name: 'Mermaid source' }).click();
  await expect(page.locator('.diagram-source')).toContainText('next 4 instead of null');
  await page.getByRole('button', { name: 'Module depth' }).click();
  await expect(page.locator('.depth-list')).toContainText('Callers must know');
  await page.locator('.risk-link').click();
  await expect(page.getByRole('dialog')).toContainText('Use window.length > size');
  await page.getByRole('button', { name: 'View diff', exact: true }).click();
  await expect(page.locator('.selected code')).toHaveText('next: window.length >= size ? start + size : null,');
  await page.keyboard.press('/');
  const search = page.getByRole('textbox', { name: 'Search tests' });
  await search.fill('IT_RENDERS_ALL_ITEMS');
  await expect(page.locator('dialog .test-case')).toHaveCount(1);
  await search.press('Enter');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const tests = page.locator('[data-diff=f4]');
  await expect(tests.locator('.selected').first()).toBeInViewport();
  await expect(tests.locator('.selected').first()).toContainText('it_renders_all_items');
  await tests.getByRole('button', { name: 'Comment on line 10', exact: true }).click();
  await tests.getByLabel('Line comment').fill('Try four items.');
  await tests.getByRole('button', { name: 'Save note' }).click();
  await page.locator('[data-change=f4]').getByRole('button', { name: 'Mark reviewed' }).click();
  await page.reload();
  await expect(page.locator('[data-change=f4]')).toContainText('Reviewed');
  await page.getByRole('button', { name: 'Review notes', exact: true }).first().click();
  await page.locator('.note-row').click();
  await expect(page.locator('[data-discussion]')).toContainText('Try four items.');
  await expect(page.locator('[data-discussion]')).toBeInViewport();
  expect(h.events()).toHaveLength(0);
});

test('independent copies of the same patch keep notes apart and survive a full browser store', async ({
  page,
  h,
}) => {
  const first = h.finish(false);
  const second = h.finish(false);
  const open = async (file: string) => {
    // Two exports can be viewed from the same origin and even the same path.
    await page.route('https://story.invalid/review', route => route.fulfill({ path: file }), { times: 1 });
    await page.goto('https://story.invalid/review');
  };
  await open(first.file);
  const chapter = page.locator('[data-change=f2]');
  await chapter.getByRole('button', { name: 'Mark reviewed' }).click();
  await open(second.file);
  await expect(chapter.getByRole('button', { name: 'Mark reviewed' })).toBeVisible();
  await page.evaluate(() => {
    Storage.prototype.setItem = () => {
      throw new DOMException('Storage full', 'QuotaExceededError');
    };
  });
  await chapter.getByRole('button', { name: 'Comment on line 6', exact: true }).click();
  await chapter.getByLabel('Line comment').fill('Keep this note visible.');
  await chapter.getByRole('button', { name: 'Save note' }).click();
  await expect(chapter.locator('.discussion')).toContainText('Keep this note visible.');
  await expect(page.locator('.notice')).toContainText('Storage unavailable');
  await open(h.run('export', first.session).file);
  await expect(chapter.getByRole('button', { name: 'Reviewed', exact: true })).toBeVisible();
  await page.evaluate(() => {
    for (const key of Object.keys(localStorage)) localStorage.setItem(key, '{}');
  });
  await open(first.file);
  await expect(page.locator('.notice')).toContainText('Storage unavailable');
  await expect(chapter.getByRole('button', { name: 'Mark reviewed' })).toBeVisible();
});

test('a raw patch cannot supply executable markup, and mobile review remains navigable', async ({ page, h }) => {
  const literal = '</script><script>document.title="injected"</script>';
  const path = join(h.cwd, 'literal.diff');
  writeFileSync(path, '--- a/t.ts\n+++ b/t.ts\n@@ -1 +1 @@\n-old\n+' + literal + '\n');
  const { file } = h.run('--patch', path);
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto(pathToFileURL(file).href);
  await expect(page.locator('.line.added code')).toHaveText(literal);
  await expect(page.locator('.line script')).toHaveCount(0);
  await expect(page.locator('body')).toContainText('Source inventory only');
  await page.locator('.story-mobile').click();
  await page.keyboard.press('Escape');
  await expect(page.locator('.story-mobile')).toHaveAttribute('aria-expanded', 'false');
  await page.locator('.story-mobile').click();
  await page.locator('.toc-link').last().click();
  await expect(page.locator('.toc')).toBeHidden();
  for (const selector of ['.reader', '.story-bar'])
    expect(await page.locator(selector).evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
});

test.describe('portable Story on a phone', () => {
  test.use({ viewport: { width: 360, height: 780 }, hasTouch: true, isMobile: true });
  test('select and copy a note by touch without access to storage or the clipboard', async ({ page, h }) => {
    const { session } = h.finish(false);
    const { file } = h.run('export', session, '--embedded');
    await page.setContent(
      '<style>body{margin:0}</style><iframe width="360" height="880" sandbox="allow-scripts"></iframe>'
    );
    await page.locator('iframe').evaluate(
      (frame, html) => {
        (frame as HTMLIFrameElement).srcdoc = html;
      },
      readFileSync(file, 'utf8')
    );
    const story = page.frameLocator('iframe');
    await expect(story.locator('.notice')).toContainText('Storage unavailable');
    const helper = story.locator('[data-diff=f3]');
    await helper.locator('.diff-toggle').tap();
    await helper.getByRole('button', { name: 'Comment on line 2' }).tap();
    await helper.getByLabel('Line comment').fill('What happens on a short read?');
    await helper.getByRole('button', { name: 'Save note' }).tap();
    await expect(helper.locator('[data-discussion]')).toContainText('What happens on a short read?');
    await story.getByRole('button', { name: 'Review notes', exact: true }).first().tap();
    await story.getByRole('button', { name: 'Copy review notes' }).tap();
    await expect(story.locator('.manual-copy')).toHaveValue(/test\/fixture.ts.*L2[\s\S]*short read/);
    expect(h.events()).toHaveLength(0);
  });
});

test('keyboard navigation reaches short chapters and selects only one side of a replacement', async ({
  page,
  h,
}) => {
  const path = join(h.cwd, 'short.diff');
  writeFileSync(
    path,
    ['a', 'b']
      .map(key => '--- a/' + key + '.ts\n+++ b/' + key + '.ts\n@@ -94,2 +94,2 @@\n-before\n-old\n+after\n+new\n')
      .join('')
  );
  await page.setViewportSize({ width: 1380, height: 2400 });
  await page.goto(pathToFileURL(h.run('--patch', path).file).href);
  const active = page.locator('.toc-link[aria-current]');
  await page.keyboard.press('j');
  await expect(active).toHaveText('a.ts');
  await page.keyboard.press('j');
  await expect(active).toHaveText('b.ts');
  await page.keyboard.press('k');
  await expect(active).toHaveText('a.ts');
  const diff = page.locator('[data-diff=f1]');
  await diff.getByRole('button', { name: 'Split diff' }).click();
  const deleted = diff.getByRole('button', { name: 'Comment on old line 94' });
  await deleted.focus();
  await page.keyboard.press('Tab');
  await expect(diff.getByRole('button', { name: 'Comment on line 94' })).toBeFocused();
  await page.keyboard.press('Shift+ArrowDown');
  await page.keyboard.press('Enter');
  await expect(diff.locator('.selected code')).toHaveText(['after', 'new']);
  await expect(diff.locator('.compose-top')).toContainText('L94–L95');
  await expect(diff.getByLabel('Line comment')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(diff.locator('.composer')).toHaveCount(0);
});

test('jumping to one of two findings on the same line keeps a draft at its original range', async ({
  page,
  h,
}) => {
  const { session, analysis } = h.run('prepare', '--patch', source);
  const review = JSON.parse(readFileSync(example, 'utf8'));
  review.findings.push({ ...review.findings[0], title: 'Inspect the extra fetch' });
  writeFileSync(analysis, JSON.stringify(review));
  await page.goto(pathToFileURL(h.run('finish', session).file).href);
  const diff = page.locator('[data-diff=f2]');
  await diff.getByRole('button', { name: 'Comment on line 4', exact: true }).click();
  await diff.getByLabel('Line comment').fill('Check the window size');
  await expect(diff.locator('.line-risk')).toHaveCount(2);
  await page.locator('.risk-link').last().click();
  await page.getByRole('button', { name: 'View diff', exact: true }).click();
  await expect(diff.locator('[data-new="6"].selected')).toBeInViewport();
  await expect(diff.locator('.compose-top')).toContainText('L4');
  await expect(diff.getByLabel('Line comment')).toHaveValue('Check the window size');
});

test('reply polling recovers after a disconnect and preserves an unrelated progress retry', async ({
  page,
  h,
}) => {
  const { session } = h.finish(true);
  const server = await h.serve(session);
  try {
    let reads = 0;
    const writes: Route[] = [];
    await page.route(
      '**/progress',
      route => {
        writes.push(route);
      },
      { times: 2 }
    );
    await page.route('**/state', async route => {
      reads++;
      if (reads === 1) return route.fulfill({ status: 503, json: { error: 'Disconnected' } });
      if (reads === 2) {
        const state = await (await route.fetch()).json();
        delete state.messages[0].answer;
        return route.fulfill({ json: state });
      }
      return route.continue();
    });
    await page.goto(server.url);
    const first = page.locator('[data-change=f2]');
    await first.getByRole('button', { name: 'Mark reviewed' }).click();
    await first.getByRole('button', { name: 'Flag for later' }).click();
    await expect.poll(() => writes.length).toBe(1);
    await writes[0].continue();
    await expect.poll(() => writes.length).toBe(2);
    const save = page.getByRole('button', { name: 'Save progress' });
    await expect(save).toBeHidden();
    await writes[1].fulfill({ status: 503, json: { error: 'Progress storage offline' } });
    await first.getByRole('button', { name: 'Comment on line 6', exact: true }).click();
    await first.getByLabel('Line comment').fill('Where is the extra fetch?');
    await first.getByRole('button', { name: 'Send to T3' }).click();
    await page.getByRole('button', { name: 'Reconnect' }).click();
    await expect(first.locator('.discussion')).toContainText('A third item proves another page exists.');
    await expect(page.getByRole('alert')).toContainText('Progress storage offline');
    await page.getByRole('button', { name: 'Dismiss' }).click();
    await save.click();
    await expect
      .poll(async () => (await (await page.request.get(server.url + 'state')).json()).progress)
      .toMatchObject({ viewed: ['f2'], flagged: ['f2'] });
  } finally {
    await server.close();
  }
});

test('a separate reviewer cannot redirect questions, follow-ups or restored browser state', async ({
  page,
  h,
}) => {
  const { session } = h.run(
    'review',
    '--patch',
    source,
    '--review-thread',
    'reviewer',
    '--connect',
    '--no-serve'
  );
  const server = await h.serve(session);
  const turns = () => h.events().filter(e => e.args[1] === 'send');
  try {
    await page.goto(server.url);
    const diff = page.locator('[data-diff=f2]');
    await diff
      .getByRole('button', { name: 'Comment on old line 6', exact: true })
      .dragTo(diff.getByRole('button', { name: 'Comment on old line 7', exact: true }));
    await expect(diff.locator('.composer')).toContainText('old L6–old L7');
    await expect(diff.locator('.recipient')).toContainText('Gallery task');
    await diff.getByLabel('Line comment').fill('Why did we change the end check?');
    expect(turns().map(e => e.args[2])).toEqual(['reviewer']);
    await diff.getByRole('button', { name: 'Send to T3' }).click();
    await expect(diff.locator('.discussion')).toContainText('A third item proves another page exists.');
    await diff.getByRole('button', { name: 'Reply', exact: true }).click();
    await diff.getByLabel('Reply', { exact: true }).fill('Should I check next?');
    await diff.getByRole('button', { name: 'Send reply' }).click();
    await expect(diff.locator('.discussion')).toContainText('Yes, assert next is null.');
    expect(turns().map(e => e.args[2])).toEqual(['reviewer', 'origin', 'origin']);
    const followup = JSON.parse(turns().at(-1)!.input.split('\n\n').at(-1)!);
    expect(followup.file).toBe('src/page.ts');
    expect(followup.excerpt).toContain('end < all.length');
    expect(followup.prior[0].question).toContain('end check');
    await diff.getByRole('button', { name: 'Resolve' }).click();
    await expect
      .poll(async () => (await (await page.request.get(server.url + 'state')).json()).progress.resolved.length)
      .toBe(1);
    await page.reload();
    await expect(diff.getByRole('button', { name: 'Reopen' })).toBeVisible();
  } finally {
    await server.close();
  }
});

// Render the actual app resource in the same opaque-origin sandbox and pass
// every app request across a real stdio MCP connection to the built CLI.
async function mount(page: Page, html: string, session: string, summary: unknown) {
  await page.evaluate(
    ({ html, session, summary }) => {
      const frame = document.createElement('iframe');
      frame.setAttribute('sandbox', 'allow-scripts');
      frame.style.cssText = 'width:100%;height:860px;border:0;display:block';
      document.body.style.margin = '0';
      const send = (message: object) => frame.contentWindow!.postMessage({ jsonrpc: '2.0', ...message }, '*');
      window.addEventListener('message', async ({ data, source }) => {
        if (source !== frame.contentWindow || data?.jsonrpc !== '2.0') return;
        const { id, method, params } = data;
        if (method === 'ui/initialize')
          send({
            id,
            result: {
              protocolVersion: '2026-01-26',
              hostInfo: { name: 't3-code', version: 'fixture' },
              hostCapabilities: { serverTools: {}, serverResources: {}, openLinks: {} },
              hostContext: {
                theme: 'dark',
                displayMode: 'inline',
                availableDisplayModes: ['inline', 'fullscreen'],
                platform: 'desktop',
                containerDimensions: { width: 728, maxHeight: 1200 },
              },
            },
          });
        if (method === 'ui/notifications/initialized') {
          send({ method: 'ui/notifications/tool-input', params: { arguments: { session } } });
          send({ method: 'ui/notifications/tool-result', params: summary });
        }
        if (method === 'tools/call') {
          const call = (window as unknown as { callTool: (p: unknown) => Promise<unknown> }).callTool;
          try {
            send({ id, result: await call(params) });
          } catch {
            send({ id, error: { code: -32000, message: 'Test host declined the action.' } });
          }
        }
        if (method === 'ui/request-display-mode') {
          send({ id, result: { mode: params.mode } });
          send({ method: 'ui/notifications/host-context-changed', params: { displayMode: params.mode } });
        }
      });
      document.body.append(frame);
      frame.srcdoc = html;
    },
    { html, session, summary }
  );
  return page.frameLocator('iframe');
}

test('the inline card keeps host approval and hands the same discussion to the T3 browser on request', async ({
  page,
  h,
}) => {
  const { session } = h.finish(true);
  const client = new Client({ name: 't3-host-fixture', version: '1' });
  const transport = new StdioClientTransport({ command: process.execPath, args: [cli, 'mcp'], env: h.env });
  try {
    await client.connect(transport);
    const { tools } = await client.listTools();
    const open = tools.find(t => t.name === 'vibediff_open')!;
    expect(open._meta?.ui).toMatchObject({ resourceUri: 'ui://vibediff/story.html' });
    for (const tool of tools.filter(t => t !== open)) {
      expect(tool._meta?.ui).toMatchObject({ visibility: ['app'] });
      expect(tool.annotations?.readOnlyHint).toBe(['vibediff_load', 'vibediff_state'].includes(tool.name));
    }
    const summary = await client.callTool({ name: open.name, arguments: { session } });
    expect(summary.structuredContent).toMatchObject({ files: 4, findings: 1, connected: true });
    expect(JSON.stringify(summary)).not.toContain('window.slice');
    const { contents } = await client.readResource({ uri: 'ui://vibediff/story.html' });
    expect(contents[0].mimeType).toBe('text/html;profile=mcp-app');
    expect(contents[0]._meta?.ui).toMatchObject({ permissions: { clipboardWrite: {} } });
    if (!('text' in contents[0])) throw new Error('Missing Story HTML');
    const html = contents[0].text;
    const requests: string[] = [];
    const attempts: string[] = [];
    let decline = true;
    await page.setViewportSize({ width: 728, height: 880 });
    page.on('request', r => {
      if (/^https?:/.test(r.url())) errors.push(r.url());
    });
    await page.exposeFunction('callTool', async (input: { name: string; arguments: Record<string, unknown> }) => {
      requests.push(input.name);
      if (input.name === 'vibediff_comment') attempts.push((input.arguments.comment as { id: string }).id);
      if (decline && input.name === 'vibediff_comment') {
        decline = false;
        throw new Error('Declined');
      }
      return await client.callTool(input);
    });
    const view = await mount(page, html, session, summary);
    await expect(view.locator('h1')).toHaveText('Read one page at a time');
    await view.getByRole('button', { name: 'Source and connection' }).click();
    await expect(view.getByRole('dialog')).toContainText(`vibediff serve ${session} --ssh HOST --open`);
    await expect(view.getByRole('dialog')).toContainText(`$vibediff open ${session} in the T3 browser`);
    await expect(view.getByRole('button', { name: 'Copy T3 browser request' })).toBeVisible();
    await view.getByRole('button', { name: 'Close dialog' }).click();
    await expect(view.locator('#vibediff')).toHaveAttribute('data-theme', 'dark');
    await view.getByRole('button', { name: 'Toggle fullscreen' }).click();
    await expect(view.locator('#vibediff')).toHaveAttribute('data-fullscreen', 'true');
    const chapter = view.locator('[data-change=f2]');
    await chapter.getByRole('button', { name: 'Mark reviewed' }).click();
    expect(requests).toEqual(['vibediff_load']);
    await view.getByRole('button', { name: 'Save progress' }).click();
    await expect(view.getByRole('button', { name: 'Save progress' })).toHaveCount(0);
    await chapter.getByRole('button', { name: 'Comment on line 6', exact: true }).click();
    await chapter.getByLabel('Line comment').fill('Does the last page have a next offset?');
    const send = chapter.getByRole('button', { name: 'Send to T3' });
    await send.click();
    await expect(chapter.getByRole('alert')).toContainText('declined');
    expect(h.events().filter(e => e.args[1] === 'send')).toHaveLength(0);
    await chapter.getByRole('button', { name: 'Comment on line 5', exact: true }).click({ modifiers: ['Shift'] });
    await send.click();
    await expect(chapter.locator('.discussion')).toContainText('A third item proves another page exists.');
    expect(new Set(attempts).size).toBe(2);
    expect(
      h
        .events()
        .filter(e => e.args[1] === 'send')
        .map(e => e.args[2])
    ).toEqual(['origin']);
    await page.locator('iframe').evaluate(el => el.remove());
    const reopened = await mount(page, html, session, summary);
    await expect(reopened.locator('[data-change=f2]')).toContainText('Reviewed');
    await expect(reopened.locator('.discussion')).toContainText('A third item proves another page exists.');
    const pane = await page.context().newPage();
    const { target, pid } = h.run('preview', session);
    try {
      expect(target.kind).toBe('environment-port');
      expect(target.path).toMatch(/^\/[0-9a-f]{48}\/$/);
      const before = requests.slice();
      await pane.goto(`http://localhost:${target.port}${target.path}`);
      await expect(pane.locator('[data-change=f2]')).toContainText('Reviewed');
      const discussion = pane.locator('.discussion');
      await discussion.getByRole('button', { name: 'Reply', exact: true }).click();
      await discussion.getByLabel('Reply', { exact: true }).fill('sounds good!');
      await discussion.getByRole('button', { name: 'Send reply' }).click();
      await expect(discussion).toContainText('Yes, assert next is null.');
      expect(requests).toEqual(before);
      const turns = h.events().filter(e => e.args[1] === 'send');
      expect(turns.map(e => e.args[2])).toEqual(['origin', 'origin']);
      const reply = JSON.parse(turns[1].input.split('\n\n').at(-1)!);
      expect(reply.prior[0].question).toBe('Does the last page have a next offset?');
      expect(reply.question).toBe('sounds good!');
      // The card still has its original view of progress when the pane saves.
      const saved = pane.waitForResponse(r => r.url().endsWith('/progress'));
      await pane.locator('[data-change=f1]').getByRole('button', { name: 'Mark reviewed' }).click();
      expect((await saved).ok()).toBe(true);
      await reopened.locator('[data-change=f2]').getByRole('button', { name: 'Reviewed', exact: true }).click();
      await reopened.locator('[data-change=f3]').getByRole('button', { name: 'Flag for later' }).click();
      await reopened.getByRole('button', { name: 'Save progress' }).click();
      await expect(reopened.getByRole('button', { name: 'Save progress' })).toHaveCount(0);
      const state = await client.callTool({ name: 'vibediff_state', arguments: { session } });
      expect(state.structuredContent).toMatchObject({
        progress: { viewed: ['f1'], flagged: ['f3'], resolved: [] },
      });
    } finally {
      process.kill(pid, 'SIGTERM');
      await pane.close();
    }
  } finally {
    await client.close();
  }
});

test('a long Story jumps directly to a distant test in an expanded source file and keeps an extended draft', async ({
  page,
  h,
}) => {
  const path = join(h.cwd, 'long.diff');
  const patch =
    Array.from({ length: 14 }, (_, i) => {
      const lines = Array.from({ length: 90 }, (_, n) => 'const item' + n + ' = ' + n + ';');
      if (i === 13) lines[76] = "test('it_renders_all_items', () => {";
      if (i === 13) lines[77] = '  assert.equal(render(), items);';
      if (i === 13) lines[78] = '});';
      return [
        '--- /dev/null',
        '+++ b/src/items' + i + '.ts',
        '@@ -0,0 +1,90 @@',
        ...lines.map(x => '+' + x),
      ].join('\n');
    }).join('\n') + '\n';
  writeFileSync(path, patch);
  const { file } = h.run('--patch', path);
  await page.goto(pathToFileURL(file).href);
  const last = page.locator('[data-diff=f14]');
  await expect(last.locator('.diff-toggle')).toHaveAttribute('aria-expanded', 'true');
  await expect(last.locator('.line')).toHaveCount(0);
  await page.getByRole('button', { name: 'Search tests' }).click();
  await page.locator('dialog .test-anchor').click();
  const start = last.getByRole('button', { name: 'Comment on line 77', exact: true });
  await expect(start).toBeInViewport();
  await start.click();
  await last.getByLabel('Line comment').fill('Include the assertion');
  await last.getByRole('button', { name: 'Comment on line 78', exact: true }).click({ modifiers: ['Shift'] });
  await expect(last.locator('.compose-top')).toContainText('L77–L78');
  await expect(last.getByLabel('Line comment')).toHaveValue('Include the assertion');
});

test('behavior separates recorded and predicted outputs and links source, assertions and callers on mobile', async ({
  page,
  h,
}) => {
  const { session } = h.finish(false);
  const probe =
    "const input = JSON.parse(require('fs').readFileSync(0));" +
    "console.log(JSON.stringify({items:'a'.repeat(10000),next:input.side==='old'?null:5}));";
  const { file } = h.run('verify', session, '--scenario', '1', '--', process.execPath, '-e', probe);
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto(pathToFileURL(file).href);
  const chapter = page.locator('[data-change=f2]');
  const scenario = chapter.locator('.scenario');
  await expect(scenario).toContainText('Observed · local run');
  await expect(scenario.locator(':scope > .outputs mark')).toHaveText(['null', '5']);
  await scenario.getByText('Output differs from prediction', { exact: false }).click();
  await expect(scenario.locator('.probe .outputs mark')).toHaveText(['null', '4']);
  await expect(page.locator('[data-change=f1] .scenario')).toContainText('Predicted · not run');
  await scenario.getByRole('button', { name: /it_stops_after_a_short_page/ }).click();
  await expect(page.locator('.selected code')).toContainText('assert.equal');
  await page.getByRole('button', { name: /Intent vs. implementation/ }).click();
  await expect(page.locator('.intent-rows')).toContainText('Unexpected');
  await page.locator('.intent-rows').getByRole('button', { name: 'src/page.ts · L6' }).click();
  await expect(chapter.locator('.selected code')).toContainText('>= size');
  await chapter.getByRole('button', { name: 'Explore page from diff' }).click();
  const callers = page.getByRole('dialog', { name: 'Explore callers' });
  await expect(callers).toContainText('Visible patch lines only');
  await callers.getByRole('button', { name: 'Related types 1' }).click();
  await expect(callers.locator('section .match')).toContainText('export type Page');
  await callers.getByRole('button', { name: 'Callers 1' }).click();
  await callers.locator('section').getByRole('button', { name: 'View diff' }).click();
  await expect(page.locator('[data-change=f1] .selected code')).toContainText('return page(window');
  await page.getByRole('button', { name: 'Explore callers of gallery' }).click();
  await callers.getByRole('button', { name: 'Dependent tests 4' }).click();
  await expect(callers.locator('section .match')).toHaveCount(4);
  await page.keyboard.press('Escape');
  await scenario.getByRole('button', { name: 'Write regression test' }).click();
  const draft = await page.getByLabel('Draft comment 1').inputValue();
  expect(draft.length).toBeLessThanOrEqual(8000);
  expect(draft).toMatch(/Observed after.*"next":5/);
  expect(draft).toContain('ends with next = null');
  await page.getByRole('button', { name: 'Save notes', exact: true }).click();
  await page.reload();
  await expect(chapter.locator('.discussion')).toContainText('Write test');
  expect(h.events()).toHaveLength(0);
  for (const selector of ['.reader', '.story-bar', '.scenario'])
    expect(
      await page
        .locator(selector)
        .first()
        .evaluate(el => el.scrollWidth - el.clientWidth)
    ).toBe(0);
});

test('an inline review queues across files, keeps edits after a decline and sends one correlated T3 turn', async ({
  page,
  h,
}) => {
  const client = new Client({ name: 't3-batch-fixture', version: '1' });
  try {
    const { session } = h.finish(true);
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [cli, 'mcp'], env: h.env }));
    const { contents } = await client.readResource({ uri: 'ui://vibediff/story.html' });
    if (!('text' in contents[0])) throw new Error('Missing Story HTML');
    const writes: string[] = [];
    await page.exposeFunction('callTool', async (input: { name: string; arguments: Record<string, unknown> }) => {
      if (!['vibediff_load', 'vibediff_state'].includes(input.name)) {
        writes.push(input.name);
        if (writes.length === 1) throw new Error('Declined');
      }
      return await client.callTool(input);
    });
    await page.setViewportSize({ width: 728, height: 880 });
    const view = await mount(page, contents[0].text, session, { structuredContent: { session } });
    const gallery = view.locator('[data-change=f1]');
    const pageChange = view.locator('[data-change=f2]');
    const review = view.getByRole('dialog', { name: 'Review drafts' });
    await view.locator('.risk-link').click();
    await view.getByRole('dialog').getByRole('button', { name: 'Write regression test' }).click();
    await expect(review.getByLabel('Draft comment 1')).toHaveValue(/second page has next set to null/);
    await review.getByRole('button', { name: 'Keep reviewing' }).click();
    await gallery.getByRole('button', { name: 'Comment on line 6', exact: true }).click();
    await gallery.getByLabel('Comment type').selectOption('Suggestion');
    await gallery.getByLabel('Line comment').fill('Name this value lookahead.');
    await gallery.getByRole('button', { name: 'Add to review' }).click();
    await expect(gallery.locator('.queued')).toContainText('Draft · Suggestion');
    await pageChange.getByRole('button', { name: 'Write regression test' }).click();
    await review.locator('summary').nth(1).click();
    await review.getByRole('button', { name: 'Remove comment 1' }).click();
    await expect(review.locator('details[open]')).toContainText('src/gallery.ts');
    await expect(review.getByLabel('Draft comment 2')).toHaveValue(/Four items.*offset 2/);
    await review.getByLabel('Draft comment 1').fill('Check the reader contract.');
    await review.getByRole('button', { name: 'Keep reviewing' }).click();
    await view.getByRole('button', { name: 'Review drafts' }).click();
    expect(writes).toEqual([]);
    const submit = review.getByRole('button', { name: 'Submit review & request edits' });
    await submit.click();
    await expect(review.getByRole('alert')).toContainText('declined');
    await expect(review.getByLabel('Draft comment 1')).toHaveValue('Check the reader contract.');
    expect(h.events().filter(e => e.args[1] === 'send')).toHaveLength(0);
    await submit.click();
    await expect(review).toHaveCount(0);
    await expect(gallery.locator('.discussion')).toContainText('Response for src/gallery.ts L6 · Suggestion');
    await expect(pageChange.locator('.discussion')).toContainText('Response for src/page.ts L6 · Write test');
    expect(writes).toEqual(['vibediff_batch', 'vibediff_batch']);
    expect(
      h
        .events()
        .filter(e => e.args[1] === 'send')
        .map(e => e.args[2])
    ).toEqual(['origin']);
    await expect(view.locator('.draft-bar')).toHaveCount(0);
  } finally {
    await client.close();
  }
});

test('review since last pass highlights revised lines and reveals hidden evidence without losing a draft', async ({
  page,
  h,
}) => {
  const first = h.finish(false);
  const patch = join(h.cwd, 'fix.diff');
  writeFileSync(patch, readFileSync(source, 'utf8').replace('>= size', '> size'));
  const next = h.run('prepare', '--since', first.session, '--patch', patch);
  const review = JSON.parse(readFileSync(example, 'utf8'));
  review.snapshot = JSON.parse(readFileSync(next.analysis, 'utf8')).snapshot;
  review.scenarios[0].after = review.scenarios[0].before;
  review.findings = [];
  review.followUps = [
    {
      number: 1,
      status: 'Addressed',
      reason: 'Only an extra item creates a next offset.',
      evidence: [{ file: 'f2', side: 'new', line: 6 }],
    },
  ];
  writeFileSync(next.analysis, JSON.stringify(review));
  await page.goto(pathToFileURL(h.run('finish', next.session).file).href);
  await expect(page.locator('.last-pass')).toContainText('1 new or updated · 3 unchanged');
  await expect(page.locator('.follow-up')).toContainText('Addressed');
  await expect(page.locator('[data-change=f4]')).toBeHidden();
  await page.locator('.follow-up .source-links button').click();
  await expect(page.locator('[data-revised].selected code')).toContainText('window.length > size');
  const chapter = page.locator('[data-change=f2]');
  await chapter.getByRole('button', { name: 'Comment on line 6', exact: true }).click();
  await chapter.getByLabel('Line comment').fill('Keep this draft.');
  await chapter.getByRole('button', { name: /it_stops_after_a_short_page/ }).click();
  await expect(page.locator('[data-change=f4] .selected')).toBeInViewport();
  await expect(chapter.getByLabel('Line comment')).toHaveValue('Keep this draft.');
  await page.getByRole('button', { name: 'Hide unchanged' }).click();
  await expect(page.locator('[data-change=f4]')).toBeHidden();
  await page.getByRole('button', { name: 'Show all files' }).click();
  await expect(page.locator('[data-change=f4]')).toBeVisible();
});

// Explicit opt-in keeps the normal suite offline even on a clean machine.
if (process.env.VIBEDIFF_TEST_ENGINES)
  test('sem and diffr preserve staged evidence and comment lines in the inline card', async ({ page, h }) => {
    const { sem, diffr } = await engines();
    if (!sem || !diffr) throw new Error('Install the pinned tools with node dist/cli.mjs engines --install');
    Object.assign(h.env, { VIBEDIFF_SEM: sem.path, VIBEDIFF_DIFFR: diffr.path });
    const repo = join(h.cwd, 'repo');
    mkdirSync(repo);
    const { git, write } = gitFixture(repo);
    git('config', 'grep.column', 'true');
    const before = `export function page(size: number) {
  const label = "Ä⛵" + 32;
  const n = size > 2;
  return n ? label : "";
}

export function isEmpty(rows: string[]) {
  return !rows.length;
}

export function formatName(a:string) { return a.trim(); }

export class Inbox {
  render() { return "empty"; }
}
export class Outbox {
  render() { return "empty"; }
}
`;
    const caller = `import { page as count } from './page';
export function load(n: number) {
  return count(n) || "missing";
}
`;
    const rust =
      'pub fn extensions() -> Vec<i32> {\n    vec![1]\n}\n\n#[cfg(test)]\nmod tests {\n    use super::*;\n    #[test]\n    fn supports_quarto() {\n        assert_eq!(extensions(), vec![1]);\n    }\n}\n';
    write('page.ts', before);
    write('client.ts', caller);
    write('lib.rs', rust);
    write('old.ts', 'export function dropMe(){ return 1; }\n');
    write(
      'other.ts',
      'const hash = { page: (x: number) => x };\nexport function request(x:number){ return hash.page(x); }\n'
    );
    write(
      'page.test.ts',
      "import { load } from './client';\nimport { test } from 'node:test';\ntest('it_renders_all_items', () => assert.equal(load(3), 'Ä⛵32'));\n"
    );
    git('add', '.');
    git('commit', '-qm', 'test: base');
    write(
      'page.ts',
      before
        .replace('32', '34')
        .replace('size >', 'size >=')
        .replace('isEmpty', 'hasNoRows')
        .replaceAll('"empty"', '"none"')
        .replace('a.trim()', '    a.trim()')
    );
    write('client.ts', caller.replace('missing', 'none'));
    write('lib.rs', rust.replace('vec![1]', 'vec![1, 2]'));
    write(
      'extra.test.ts',
      `import { test } from 'node:test';
import { load } from './client';
test('it_handles_absence', () => {
  const value = load(0);
  assert.ok(value);
  assert.equal(value, 'none');
  assert.notEqual(value, 'missing');
});
`
    );
    git('rm', '-q', 'old.ts');
    git('add', '.');
    write('client.ts', 'export function localOnly(){return "UNSTAGED";}\n');
    const status = git('status', '--porcelain');
    const { file, session } = h.run('--repo', repo, '--staged', '--callers', '--connect', '--no-serve');
    expect(git('status', '--porcelain')).toEqual(status);
    const report: Report = JSON.parse(readFileSync(join(file, '..', 'story.json'), 'utf8'));
    expect(report.analysis).toEqual({ sem: sem.version, diffr: diffr.version, files: 5, eligible: 5 });
    expect(report.warnings).toEqual([]);
    expect(report.files.find(f => f.path === 'old.ts')?.entities?.[0]).toMatchObject({
      name: 'dropMe',
      change: 'deleted',
      line: 1,
      side: 'old',
    });
    const rustFn = report.impact!.symbols.find(s => s.name === 'extensions')!;
    expect(rustFn.references).toMatchObject([{ name: 'supports_quarto', kind: 'Test' }]);
    const prompt = reviewRequest(report);
    for (const output of [prompt, readFileSync(file, 'utf8')]) {
      expect(output).toContain('load calls page');
      expect(output).not.toMatch(/UNSTAGED|it_renders_all_items|hash\.page/);
    }

    const client = new Client({ name: 'engine-host-fixture', version: '1' });
    try {
      await client.connect(
        new StdioClientTransport({ command: process.execPath, args: [cli, 'mcp'], env: h.env })
      );
      const summary = await client.callTool({ name: 'vibediff_open', arguments: { session } });
      const { contents } = await client.readResource({ uri: 'ui://vibediff/story.html' });
      if (!('text' in contents[0])) throw new Error('Missing Story HTML');
      const html = contents[0].text;
      await page.exposeFunction('callTool', (input: { name: string; arguments: Record<string, unknown> }) =>
        client.callTool(input)
      );
      await page.setViewportSize({ width: 728, height: 880 });
      const view = await mount(page, html, session, summary);
      await expect(view.getByRole('img', { name: 'Static calls' })).toBeVisible();
      const change = view.locator('[data-change]').filter({ hasText: 'hasNoRows' });
      await expect(change.locator('.symbol-links code').filter({ hasText: 'render()' })).toHaveText([
        'Inbox.render()',
        'Outbox.render()',
      ]);
      const lines = change.locator('[data-row]');
      const count = report.files.find(f => f.path === 'page.ts')!.rows.length;
      await expect(lines).toHaveCount(count);
      await expect(change.locator('[data-new="2"] code')).toHaveText('  const label = "Ä⛵" + 34;');
      await expect(change.locator('[data-new="2"] mark')).toHaveText('34');
      await change.getByRole('button', { name: 'Explore callers of page', exact: true }).click();
      const dialog = view.getByRole('dialog');
      await expect(dialog).toContainText('it_renders_all_items → load → page');
      await dialog.getByRole('button', { name: 'Possible matches 1' }).click();
      await expect(dialog.locator('section')).toContainText('hash.page');
      await dialog.getByRole('button', { name: 'Close dialog' }).click();
      await change.getByRole('button', { name: 'Fold regions' }).click();
      await expect(change.locator('[data-new="2"]')).toHaveCount(0);
      await change.getByRole('button', { name: 'Split diff' }).click();
      await expect(change.locator('[data-old="2"]')).toHaveCount(0);
      await change.locator('.entities summary').click();
      await expect(change.locator('.entities')).toContainText('isEmpty → hasNoRows');
      await expect(change.locator('.entities')).toContainText('structure unchanged');
      await change.locator('.entities button').filter({ hasText: 'page' }).click();
      await expect(change.locator('[data-new="2"].selected')).toBeVisible();
      await change.getByRole('button', { name: 'Comment on old line 2', exact: true }).click();
      await change.getByLabel('Line comment').fill('What happens at the boundary?');
      await change.getByRole('button', { name: 'Send to T3' }).click();
      await expect(change.locator('.discussion')).toContainText('A third item proves another page exists.');
      const sent = h.events().find(e => e.args[1] === 'send')!;
      expect(sent.args[2]).toBe('origin');
      const payload = JSON.parse(sent.input.split('\n\n').at(-1)!);
      expect(payload.selection).toBe('old L2');
      expect(payload.excerpt).toContain('"Ä⛵" + 32;');
      await change.getByRole('button', { name: 'Unified diff' }).click();
      await expect(lines).toHaveCount(count);
      const tests = view.locator('[data-change]').filter({ hasText: 'it_handles_absence' });
      await expect(tests.locator('.file-category')).toContainText('diffr · test');
      await tests.locator('.diff-toggle').click();
      await tests.getByRole('button', { name: 'Fold regions' }).click();
      await expect(tests.locator('[data-new="3"]')).toContainText('it_handles_absence');
      await tests.getByRole('button', { name: /Expand test body/ }).click();
      await expect(tests.locator('[data-new="4"]')).toContainText('load(0)');
    } finally {
      await client.close();
    }
  });
