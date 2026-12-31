import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, copyFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { tmpdir } from 'node:os';

const state = mkdtempSync(resolve(tmpdir(), 'vibediff-example-'));
const cli = (...args) =>
  JSON.parse(
    execFileSync(process.execPath, ['dist/cli.mjs', '--json', ...args], {
      env: { ...process.env, T3CODE_THREAD_ID: undefined, XDG_STATE_HOME: state },
      encoding: 'utf8',
    })
  );
try {
  const { analysis, session } = cli('prepare', '--patch', 'sample/paging.diff');
  copyFileSync('sample/paging.review.json', analysis);
  cli('finish', session);
  cli('verify', session, '--scenario', '1', '--', process.execPath, 'sample/replay-paging.mjs');
  for (const embedded of [false, true]) {
    const { file } = cli('export', session, ...(embedded ? ['--embedded'] : []));
    const target = embedded ? 'dist/example-thread.html' : 'dist/example.html';
    copyFileSync(file, target);
    console.log(target);
  }
} finally {
  rmSync(state, { recursive: true, force: true });
}
