import { expect, test, type Page } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { readFileSync } from 'node:fs';

const url = pathToFileURL(resolve('dist/vibediff.html')).href;
const open = (page: Page, design: string) => page.goto(url + '#' + design);
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const errors: string[] = [];
test.beforeEach(async ({ page }) => {
  page.on('pageerror', e => errors.push(e.message));
  page.on('request', r => { if (/^https?:/.test(r.url())) errors.push(r.url()); });
});
test.afterEach(() => expect(errors.splice(0)).toEqual([]));

test('the story accounts for both sides of the patch and inventories every test', async ({ page }) => {
  await open(page, 'story');
  const diffs = page.locator('[data-diff]');
  await expect(diffs).toHaveCount(6);
  await expect(page.locator('.expanded')).toHaveCount(2);
  await expect(page.locator('.test-list button:not(.missing)')).toHaveCount(4);
  for (const diff of await diffs.all()) {
    const toggle = diff.locator('.diff-toggle');
    const path = await toggle.locator('span').first().innerText();
    if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
    const rows = await diff.locator('[data-row]').evaluateAll(lines => lines.map(line => ({
      old: line.hasAttribute('data-old'), head: line.hasAttribute('data-new'),
      code: line.querySelector('code')!.textContent!.trimEnd()
    })));
    const contents = (side: 'old' | 'head') => rows.filter(row => row[side]).map(row => row.code + '\n').join('');
    expect(contents('head')).toBe(readFileSync('sample/head/' + path, 'utf8'));
    if (contents('old')) expect(contents('old')).toBe(readFileSync('sample/base/' + path, 'utf8'));
  }
  await button(page, 'Call trace').click();
  await expect(page.locator('.sequence svg')).toContainText('white (fresh)');
  await button(page, 'Mermaid source').click();
  await expect(page.locator('.diagram-source')).toContainText('sequenceDiagram');
  await button(page, 'Module depth').click();
  await expect(page.locator('.depth.Deep')).toHaveCount(2);
  await expect(page.locator('.depth.Shallow')).toHaveCount(2);
  await page.locator('.depth-list button').filter({ hasText: 'onAssetChange' }).click();
  await expect(page.locator('[data-change="events"]')).toBeInViewport();
});

test('drag a removed range, discuss it, resolve it and return after a reload', async ({ page }) => {
  await open(page, 'files');
  const from = button(page, 'Comment on old line 17');
  const to = button(page, 'Comment on old line 19');
  await from.dragTo(to);
  await expect(page.locator('.composer')).toContainText('old L17–old L19');
  await expect(page.locator('.recipient')).toContainText('To T3 · Image service');
  await page.getByLabel('Line comment').fill('Why remove the version check?');
  await page.keyboard.press('Control+Enter');
  const thread = page.locator('.discussion');
  await expect(thread).toContainText('I removed the version check');
  await thread.locator('.thread-context summary').click();
  await expect(thread.locator('.thread-context p')).toContainText('preserve freshness after edits');
  await button(page, 'Choose reviewer').click();
  await page.locator('.reviewers button').filter({ hasText: 'Claude Opus' }).click();
  await button(page, 'Generate sample review').click();
  await button(page, 'Reply').click();
  await expect(thread.locator('.recipient')).toContainText('Reply to T3 · Image service');
  await page.getByRole('textbox', { name: 'Reply' }).fill('How do we test it?');
  await button(page, 'Send reply').click();
  await expect(thread).toContainText('third read');
  await button(page, 'Resolve').click();
  await button(page, 'Mark reviewed').click();
  await button(page, 'Map').click();
  await page.reload();
  await button(page, 'Review notes').click();
  await expect(page.locator('dialog .progress')).toContainText('1 / 6');
  await button(page, 'Resolved').click();
  await page.locator('.thread-link').click();
  await expect(thread).toBeInViewport();
  await expect(thread).toContainText('How do we test it?');
  await expect(thread.getByText('T3 · Image service', { exact: true })).toHaveCount(2);
  await button(page, 'Reopen').click();
  await expect(button(page, 'Reply')).toBeVisible();
});

test('filter files, use a split diff, then extend a selection with Shift', async ({ page }) => {
  await open(page, 'files');
  await page.getByLabel('Filter files').fill('glue');
  await expect(page.locator('.file-row')).toHaveCount(2);
  await page.locator('.file-row').filter({ hasText: 'service.ts' }).click();
  await expect(page.locator('.diff-toggle')).toHaveAttribute('aria-expanded', 'false');
  await page.locator('.diff-toggle').click();
  await button(page, 'Split diff').click();
  await button(page, 'Comment on old line 2').click();
  await expect(page.locator('.composer')).toContainText('old L2');
  await button(page, 'Cancel').click();
  await page.locator('[data-new="6"] .gutter').click();
  await page.locator('[data-new="9"] .gutter').click({ modifiers: ['Shift'] });
  await expect(page.locator('.composer')).toContainText('L6–L9');
  await expect(page.locator('.selected[data-old]')).toHaveCount(0);
  await button(page, 'Unified diff').click();
  await expect(page.locator('.line.selected')).toHaveCount(4);
  await button(page, 'Cancel').click();
  await page.keyboard.press('v');
  await button(page, 'Only unreviewed files').click();
  await expect(page.locator('.file-row')).toHaveCount(1);
});

test('trace an edit across modules, jump to the unsafe write and request a fix', async ({ page }) => {
  await open(page, 'map');
  await button(page, 'Asset edit').click();
  await button(page, 'Next node').click();
  await expect(page.locator('.contract h2')).toHaveText('onAssetChange');
  await button(page, 'Inspect unguarded write').click();
  await expect(page.locator('[data-new="22"]')).toBeInViewport();
  await button(page, 'View the race condition').click();
  await button(page, 'Ask on lines 20–23').click();
  await expect(page.locator('.composer')).toBeInViewport();
  await page.getByLabel('Line comment').fill('Can you suggest a fix?');
  await button(page, 'Send comment').click();
  await expect(page.locator('.discussion')).toContainText('Increment the version');
});

test('queue flags stay distinct from reviewed decisions, with a route back from the recap', async ({ page }) => {
  await open(page, 'queue');
  await page.locator('.verdict button').filter({ hasText: 'Flag' }).click();
  await expect(page.locator('.decision h1')).toContainText('four tests');
  await button(page, 'Reviewed').click();
  await expect(page.locator('.decision h1')).toContainText('delete its replacement');
  await page.locator('.recap-btn').click();
  await expect(page.locator('.recap')).toContainText('1 reviewed · 1 flagged');
  await button(page, 'Review notes').click();
  await page.locator('.flagged-file').click();
  await expect(page.locator('.decision h1')).toContainText('old render');
  await button(page, 'Unflag').click();
  await expect(page.locator('.queue-nav .progress')).toContainText('1 / 6');
});

test('lab compares the missed order, traces the asserted order and links to the full named test', async ({ page }) => {
  await open(page, 'lab');
  const outcome = page.locator('.readback > div').last();
  await expect(outcome).toContainText('Orange · stale');
  await button(page, 'Old first').click();
  await expect(outcome).toContainText('White · fresh');
  await button(page, 'Previous step').click();
  await expect(outcome).toContainText('Waiting for read');
  await button(page, 'Next step').click();
  await page.locator('.case').last().click();
  await expect(page.locator('.assertions')).toContainText("assert.equal(await fresh, 'white')");
  await button(page, 'Open test').click();
  await expect(page.locator('[data-new="42"]')).toBeInViewport();
  await expect(page.locator('.selected').first()).toContainText('starts a new render after an asset changes');
});

test('a local simulation keeps PR notes separate and preserves design feedback', async ({ page }) => {
  await open(page, 'story');
  await button(page, 'Choose reviewer').click();
  await page.locator('.choices button').filter({ hasText: 'Local diff' }).click();
  await page.locator('.reviewers button').filter({ hasText: 'T3 · Second opinion' }).click();
  await button(page, 'Generate sample review').click();
  await expect(button(page, 'Change review source')).toContainText('Working tree');
  await page.locator('.story-intro .risk-link').click();
  await button(page, 'Ask on lines 20–23').click();
  await expect(button(page, 'Choose reviewer')).toContainText('T3 · Second opinion');
  await expect(page.locator('.recipient')).toContainText('To T3 · Image service');
  await page.getByLabel('Line comment').fill('What is missing here?');
  await button(page, 'Send comment').click();
  await expect(page.locator('.discussion')).toContainText('T3 · Image service');
  await button(page, 'Compare designs').click();
  await button(page, 'Favorite Lab').click();
  await page.getByLabel('Lab feedback').fill('Keep the replay');
  await button(page, 'Close dialog').click();
  await button(page, 'Change review source').click();
  await page.locator('.choices button').filter({ hasText: 'GitHub PR' }).click();
  await button(page, 'Generate sample review').click();
  await expect(page.locator('.discussion')).toHaveCount(0);
  await page.reload();
  await button(page, 'Compare designs').click();
  await expect(button(page, 'Favorite Lab')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByLabel('Lab feedback')).toHaveValue('Keep the replay');
});

test('a second thread can launch the same PR without reading or rerouting the other discussion', async ({ page }) => {
  await page.goto(url + '?from=second-opinion#files');
  await button(page, 'Comment on old line 19').click();
  await expect(page.locator('.recipient')).toContainText('To T3 · Second opinion');
  await page.getByLabel('Line comment').fill('Why is this guard gone?');
  await button(page, 'Send comment').click();
  await expect(page.locator('.discussion')).toContainText('T3 · Second opinion');
  await expect(page.locator('.discussion')).toContainText('The previous code compared versions');
  await button(page, 'Lab').click();
  await page.reload();
  await button(page, 'Review notes').click();
  await expect(page.locator('.thread-link')).toContainText('Why is this guard gone?');
  await open(page, 'files');
  await button(page, 'Review notes').click();
  await expect(page.locator('.discussion-list')).toContainText('Started in T3 · Image service');
  await expect(page.locator('.discussion-list')).toContainText('No discussions yet');
});

test('extend a keyboard selection across multiple lines before typing', async ({ page }) => {
  await open(page, 'files');
  await button(page, 'Comment on line 1').focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Shift+ArrowDown');
  await page.keyboard.press('Shift+ArrowDown');
  await expect(page.locator('.line.selected')).toHaveCount(3);
  await page.keyboard.press('Enter');
  await expect(page.locator('.compose-top')).toContainText('L2–L4');
  await expect(page.getByLabel('Line comment')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('.composer')).toHaveCount(0);
});

test('the embedded review accepts comments and exports feedback without host permissions', async ({ page }) => {
  await page.setContent('<iframe width="712" height="880" sandbox="allow-scripts"></iframe>');
  await page.locator('iframe').evaluate((frame, html) => {
    (frame as HTMLIFrameElement).srcdoc = html;
  }, readFileSync('dist/thread.html', 'utf8'));
  const preview = page.frameLocator('iframe');
  const click = (name: string) => preview.getByRole('button', { name, exact: true }).click();
  await preview.locator('.story-intro .risk-link').click();
  await click('Ask on lines 20–23');
  await preview.getByLabel('Line comment').fill('Why can the prior job write?');
  await click('Send comment');
  await expect(preview.locator('.discussion')).toContainText('unconditional');
  await click('Compare designs');
  await expect(preview.locator('.compare')).toContainText('Kept in this preview');
  await click('Favorite Map');
  await click('Copy feedback');
  await expect(preview.getByLabel('Text to copy')).toHaveValue(/Preferred design — Map/);
});

test.describe('phone review', () => {
  test.use({ viewport: { width: 360, height: 780 }, hasTouch: true, isMobile: true });
  test('follow a diagram node and comment on a test helper by touch', async ({ page }) => {
    await open(page, 'story');
    const diagram = page.locator('.mermaid-view');
    expect(await diagram.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await diagram.locator('[data-id="flight"]').tap();
    await expect(page.locator('[data-change="flight"]')).toBeInViewport();
    await button(page, 'All changed files').tap();
    await page.locator('.file-picker button').filter({ hasText: 'test/renderer.ts' }).tap();
    const helper = page.locator('[data-diff="renderer"]');
    await helper.locator('.diff-toggle').tap();
    await helper.locator('[data-new="3"] .gutter').tap();
    await page.getByLabel('Line comment').fill('Can I finish the new job first?');
    await button(page, 'Send comment').tap();
    await expect(helper.locator('.discussion')).toContainText('jobs[1]');
    await button(page, 'Lab').tap();
    await button(page, 'Review notes').tap();
    await page.locator('.thread-link').tap();
    await expect(helper.locator('.discussion')).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  });
});
