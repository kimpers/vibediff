import { test, expect, type Page, type Route } from '@playwright/test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { readFileSync, writeFileSync } from 'node:fs';
import { cli, example, harness, source } from './harness.ts';

const errors: string[] = [];
test.beforeEach(({ page }) => {
  page.on('pageerror', err => errors.push(err.message));
});
test.afterEach(() => expect(errors.splice(0)).toEqual([]));

test('Story exposes exact tests, missing coverage and anchored local notes in the portable file', async ({
  page,
}) => {
  const h = harness();
  try {
    const { file } = h.finish(false);
    page.on('request', r => {
      if (/^https?:/.test(r.url())) errors.push(r.url());
    });
    await page.goto(pathToFileURL(file).href);
    await page.getByRole('button', { name: 'Source and connection' }).click();
    await expect(page.getByRole('dialog')).not.toContainText('--ssh');
    await page.getByRole('button', { name: 'Close dialog' }).click();
    await expect(page.locator('.diff.expanded')).toHaveCount(2);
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
  } finally {
    h.dispose();
  }
});

test('a raw patch cannot supply executable markup, and mobile review remains navigable', async ({ page }) => {
  const h = harness();
  try {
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
  } finally {
    h.dispose();
  }
});

test('keyboard navigation reaches short chapters and either side of an offset replacement', async ({ page }) => {
  const h = harness();
  try {
    const path = join(h.cwd, 'short.diff');
    writeFileSync(
      path,
      ['a', 'b']
        .map(key => '--- a/' + key + '.ts\n+++ b/' + key + '.ts\n@@ -94 +94 @@\n-before\n+after\n')
        .join('')
    );
    await page.setViewportSize({ width: 1380, height: 2400 });
    await page.goto(pathToFileURL(h.run('--patch', path).file).href);
    const active = page.locator('.toc-link[aria-current]');
    await page.keyboard.press('j');
    await expect.soft(active).toHaveText('a.ts', { timeout: 1200 });
    await page.keyboard.press('j');
    await expect.soft(active).toHaveText('b.ts', { timeout: 1200 });
    await page.keyboard.press('k');
    await expect.soft(active).toHaveText('a.ts', { timeout: 1200 });
    const diff = page.locator('[data-diff=f1]');
    await diff.getByRole('button', { name: 'Split diff' }).click();
    const deleted = diff.getByRole('button', { name: 'Comment on old line 94' });
    await deleted.focus();
    await page.keyboard.press('Tab');
    await expect(diff.getByRole('button', { name: 'Comment on line 94' })).toBeFocused();
  } finally {
    h.dispose();
  }
});

test('jumping to one of two findings on the same line keeps a draft at its original range', async ({ page }) => {
  const h = harness();
  try {
    const { session, analysis } = h.run('prepare', '--patch', source);
    const review = JSON.parse(readFileSync(example, 'utf8'));
    review.findings.push({ ...review.findings[0], title: 'Inspect the extra fetch' });
    writeFileSync(analysis, JSON.stringify(review));
    await page.goto(pathToFileURL(h.run('finish', session).file).href);
    const diff = page.locator('[data-diff=f2]');
    await diff.getByRole('button', { name: 'Comment on line 4', exact: true }).click();
    await diff.getByLabel('Line comment').fill('Check the window size');
    await expect.soft(diff.locator('.line-risk')).toHaveCount(2, { timeout: 1500 });
    await page.locator('.risk-link').last().click();
    await page.getByRole('button', { name: 'View diff', exact: true }).click();
    await expect(diff.locator('[data-new="6"].selected')).toBeInViewport();
    await expect(diff.locator('.compose-top')).toContainText('L4');
    await expect(diff.getByLabel('Line comment')).toHaveValue('Check the window size');
  } finally {
    h.dispose();
  }
});

test('reply polling recovers after a disconnect and preserves an unrelated progress retry', async ({ page }) => {
  const h = harness();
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
    h.dispose();
  }
});

test('a separate reviewer cannot redirect questions, follow-ups or restored browser state', async ({ page }) => {
  const h = harness();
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
    h.dispose();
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
}) => {
  const h = harness();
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
    let decline = true;
    await page.setViewportSize({ width: 728, height: 880 });
    page.on('request', r => {
      if (/^https?:/.test(r.url())) errors.push(r.url());
    });
    await page.exposeFunction('callTool', async (input: { name: string; arguments: Record<string, unknown> }) => {
      requests.push(input.name);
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
    await send.click();
    await expect(chapter.locator('.discussion')).toContainText('A third item proves another page exists.');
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
    } finally {
      process.kill(pid, 'SIGTERM');
      await pane.close();
    }
  } finally {
    await client.close();
    h.dispose();
  }
});

test('a long Story jumps directly to a distant test in an expanded source file and keeps an extended draft', async ({
  page,
}) => {
  const h = harness();
  try {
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
  } finally {
    h.dispose();
  }
});

test('behavior separates recorded and predicted outputs and links source, assertions and callers on mobile', async ({
  page,
}) => {
  const h = harness();
  try {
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
  } finally {
    h.dispose();
  }
});

test('an inline review queues across files, keeps edits after a decline and sends one correlated T3 turn', async ({
  page,
}) => {
  const h = harness();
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
    h.dispose();
  }
});

test('review since last pass highlights revised lines and reveals hidden evidence without losing a draft', async ({
  page,
}) => {
  const h = harness();
  try {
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
  } finally {
    h.dispose();
  }
});
