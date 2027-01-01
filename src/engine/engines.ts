import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { delimiter, dirname, isAbsolute, join, sep } from 'node:path';
import { run } from './command.ts';
import type { PatchFile } from './snapshot.ts';

// Pin the upstream CLI tarballs. Review capture is offline with respect to
// these tools. Only the installer and "engines --install" fetch binaries.
const releases = {
  sem: {
    version: '0.30.1',
    url: 'https://github.com/Ataraxy-Labs/sem/releases/download/v0.30.1/sem-',
    targets: {
      'linux-x64': ['linux-x86_64', 'a673a8448d24294ea63c2a366dbc425beeb63b7653322094f6b4d4345406ffb9'],
      'linux-arm64': ['linux-arm64', '336193dfe156d05eaa9b06c41f69d8798221e29351bc9373f5279c914a9af36e'],
      'darwin-x64': ['darwin-x86_64', '60a6794e43bd4c82c78fe28e7ad69a1ed2a6355bdf11f787bcfb2832ffbef0e3'],
      'darwin-arm64': ['darwin-arm64', '546aa481a0ea34721dc5fa96442ee4792fa2fd64e9e4f8ee3bbc42454344f96f'],
    },
  },
  diffr: {
    version: '0.1.27',
    url: 'https://github.com/devdotfast/whiteboard/releases/download/diffr/0.1.27/diffr-cli-0.1.27-',
    targets: {
      'linux-x64': [
        'x86_64-unknown-linux-gnu',
        '656668020d829d7ddd5d1347be82363b9405e3d258723cd10254f6a0f0c87f86',
      ],
      'linux-arm64': [
        'aarch64-unknown-linux-gnu',
        'c5d18294838a4d849563d5305e05a614a6494a9a8ccce9ff7d88d8353658d808',
      ],
      'darwin-x64': [
        'x86_64-apple-darwin',
        '02fdddd50ec745335811d77e0890c84847c64d4cbc01bbc889c8b9ee6006d9d7',
      ],
      'darwin-arm64': [
        'aarch64-apple-darwin',
        '574516b95ca7894d837d24ad29e8280b883376524db66d3b104b33abf0d49c7d',
      ],
    },
  },
};
type Name = keyof typeof releases;
const platform = process.platform + '-' + process.arch;
const directory = join(homedir(), '.local/share/vibediff/engines');
const managed = (name: Name) => join(directory, name + '-' + releases[name].version + '-' + platform);

export type Pair = { file: PatchFile; old?: string; new?: string };

// Never materialize a link, hidden configuration, or a path that can escape
// the scratch directory. A GitHub path has the same constraints as a local one.
export function sourcePath(path: string) {
  return (
    /\.(?:[cm]?[jt]sx?|py|rb|java|kt|swift|cs|php|rs|go|c|cpp|h|hpp|scala|exs?|dart|zig|sh|lua|vue|svelte|css|sql)$/i.test(
      path
    ) &&
    !/[\\:\x00-\x1f]/.test(path) &&
    path.split('/').every(part => part.length > 0 && !part.startsWith('.'))
  );
}

export function materialize(cwd: string, path: string, content: string) {
  if (!sourcePath(path)) throw new Error('Unsupported analysis path');
  const file = join(cwd, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content, { mode: 0o600, flag: 'wx' });
}

// Neither engine should discover a reviewer's login, summary provider, Git
// configuration, or repository plugins. Only materialize plain source files.
export async function isolated<T>(use: (options: { cwd: string; env: NodeJS.ProcessEnv }) => Promise<T>) {
  const root = mkdtempSync(join(tmpdir(), 'vibediff-analysis-'));
  try {
    const cwd = join(root, 'tree');
    mkdirSync(cwd);
    const env = {
      PATH: (process.env.PATH ?? '').split(delimiter).filter(isAbsolute).join(delimiter),
      HOME: root,
      TMPDIR: root,
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CEILING_DIRECTORIES: root,
      DO_NOT_TRACK: '1',
      SEM_NO_TELEMETRY: '1',
      DIFFR_CONFIG_DIR: join(root, 'diffr'),
      CI: 'true',
      LANG: 'C.UTF-8',
    };
    return await use({ cwd, env });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

async function version(name: Name, path: string) {
  if (!isAbsolute(path) || !statSync(path, { throwIfNoEntry: false })?.isFile()) return;
  const output = await isolated(options =>
    run(path, ['--version'], { ...options, limit: 2048, timeout: 3000 })
  );
  // In particular, GNU Parallel's unrelated "sem" must never receive a patch.
  return new RegExp('^' + name + ' (\\d+\\.\\d+\\.\\d+)$').exec(output.trim())?.[1];
}

async function download(name: Name) {
  const release = releases[name];
  const target = release.targets[platform as keyof typeof release.targets];
  if (!target) throw new Error('No pinned build for ' + platform);
  const [suffix, digest] = target;
  const response = await fetch(release.url + suffix + '.tar.gz', { signal: AbortSignal.timeout(90_000) });
  if (!response.ok) throw new Error('Download failed');
  const bytes = await response.arrayBuffer();
  if (new Bun.CryptoHasher('sha256').update(bytes).digest('hex') !== digest)
    throw new Error('Checksum mismatch');
  const binary = (await new Bun.Archive(bytes).files(name)).get(name);
  if (!binary || binary.size > 160_000_000) throw new Error('Unexpected engine archive');
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const tmp = mkdtempSync(join(directory, '.install-'));
  try {
    const path = join(tmp, name);
    writeFileSync(path, await binary.bytes(), { mode: 0o700, flag: 'wx' });
    if ((await version(name, path)) !== release.version) throw new Error('Unexpected engine version');
    renameSync(path, managed(name));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

async function locate(name: Name, install: boolean, checkout: string) {
  const override = process.env['VIBEDIFF_' + name.toUpperCase()];
  if (override) {
    const found = await version(name, override).catch(() => undefined);
    return found ? { path: override, version: found } : undefined;
  }
  const path = managed(name);
  const pinned = releases[name].version;
  if ((await version(name, path).catch(() => undefined)) === pinned) return { path, version: pinned };
  // Use the same managed location even if an interactive shell happens to
  // have a copy on PATH. A later SSH or MCP invocation may use a bare PATH.
  if (install) {
    await download(name);
    return { path, version: pinned };
  }
  // A repository can supply a node_modules/.bin or another PATH entry.
  // Don't probe project-local commands or send source to a namesake binary.
  for (const dir of new Set((process.env.PATH ?? '').split(delimiter).filter(isAbsolute))) {
    try {
      const candidate = realpathSync(join(dir, name));
      if (candidate.startsWith(checkout + sep) || dir.includes('node_modules/.bin')) continue;
      const found = await version(name, candidate);
      if (found === pinned) return { path: candidate, version: found };
    } catch {
      // Not installed here.
    }
  }
}

export async function engines(install = false, checkout = process.cwd()) {
  if (process.env.VIBEDIFF_ENGINES === 'off') return {};
  const [sem, diffr] = await Promise.allSettled([
    locate('sem', install, checkout),
    locate('diffr', install, checkout),
  ]);
  // An installer can recheck availability after a failed download. Let the
  // other tool finish first so the report always includes its final state.
  if (sem.status === 'rejected') throw sem.reason;
  if (diffr.status === 'rejected') throw diffr.reason;
  return { sem: sem.value, diffr: diffr.value };
}

export async function engineStatus(install = false) {
  const found = await engines(install);
  const fallback = process.env.VIBEDIFF_ENGINES === 'off' ? 'Disabled' : 'Unavailable';
  return { sem: found.sem?.version ?? fallback, diffr: found.diffr?.version ?? fallback };
}
