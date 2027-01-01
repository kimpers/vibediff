import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { version } from '../package.json';

// Publish only the executable and its notices. Other dist files can include
// real, private Stories. Pin each digest directly in this release's installer.
export async function packageRelease(folder: string, binaries: Record<string, string>) {
  mkdirSync(folder, { recursive: true });
  const checksums: string[] = [];
  for (const [platform, path] of Object.entries(binaries)) {
    const name = 'vibediff-' + platform + '.tar.gz';
    const archive = join(folder, name);
    await Bun.Archive.write(
      archive,
      {
        vibediff: { data: Bun.file(path), mode: 0o755 },
        'THIRD_PARTY_NOTICES.txt': Bun.file('dist/THIRD_PARTY_NOTICES.txt'),
      },
      { compress: 'gzip' }
    );
    const digest = new Bun.CryptoHasher('sha256').update(await Bun.file(archive).arrayBuffer()).digest('hex');
    checksums.push(platform + ') expected=' + digest + ' ;;');
    console.log(name, digest);
  }
  const script = await Bun.file('scripts/install.sh').text();
  await Bun.write(
    join(folder, 'install.sh'),
    script.replace('@VERSION@', version).replace('# @DIGESTS@', checksums.join('\n    '))
  );
}
