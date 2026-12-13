import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export default defineConfig(({ command, mode }) => {
  let revision = 'unknown';
  try { revision = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim(); } catch { /* Local exports may lack git metadata. */ }
  const builtAt = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  const release = command === 'serve' ? 'dev' : /^[a-f0-9]{7,40}$/.test(revision) ? `${revision}-${builtAt}` : 'unknown';
  return { plugins: [react(), {
    name: 'archive-private-source-maps', apply: 'build',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ release }) });
    },
    writeBundle(options, bundle) {
      if (mode !== 'production' || !options.dir || !/^[a-f0-9]{7,40}-\d{8}T\d{6}Z$/.test(release)) return;
      const assets = join(options.dir, 'assets');
      const archive = '.debug/hosting-assets';
      const current = join(archive, release);
      mkdirSync(current, { recursive: true });
      for (const path of Object.keys(bundle)) {
        if (!/^assets\/[^/]+$/.test(path) || path.endsWith('.map')) continue;
        copyFileSync(join(options.dir, path), join(current, path.slice('assets/'.length)));
      }
      // Open tabs can still request lazy pages from the recently replaced releases.
      const previous = readdirSync(archive).filter(name => name !== release && /^[a-f0-9]{7,40}-\d{8}T\d{6}Z$/.test(name))
        .sort((a, b) => statSync(join(archive, b)).mtimeMs - statSync(join(archive, a)).mtimeMs);
      for (const [index, name] of previous.entries()) {
        const saved = join(archive, name);
        if (index >= 3 || Date.now() - statSync(saved).mtimeMs > 3 * 86400000) {
          rmSync(saved, { recursive: true });
          continue;
        }
        for (const file of readdirSync(saved)) {
          const target = join(assets, file);
          if (!existsSync(target) && !file.endsWith('.map')) copyFileSync(join(saved, file), target);
        }
      }
    },
    closeBundle() {
      if (mode === 'demo' || mode.startsWith('ios') || !existsSync('dist/assets')) return;
      const archiveRoot = '.debug/sourcemaps';
      const target = join(archiveRoot, release); mkdirSync(target, { recursive: true });
      for (const file of readdirSync('dist/assets').filter(file => file.endsWith('.js.map'))) copyFileSync(join('dist/assets', file), join(target, file));
      writeFileSync(join(target, 'build.json'), JSON.stringify({ release, revision, builtAt }));
      const builds = readdirSync(archiveRoot).filter(file => /^[a-f0-9]{7,40}-\d{8}T\d{6}Z$/.test(file) && existsSync(join(archiveRoot, file, 'build.json')))
        .sort((a, b) => statSync(join(archiveRoot, b)).mtimeMs - statSync(join(archiveRoot, a)).mtimeMs);
      // Diagnostics cover seven days; frequent deployments must not discard
      // yesterday's source maps after just ten builds.
      for (const [index, old] of builds.entries()) if (index >= 100 || Date.now() - statSync(join(archiveRoot, old)).mtimeMs > 7 * 86400000) rmSync(join(archiveRoot, old), { recursive: true });
    },
  }], define: { __APP_RELEASE__: JSON.stringify(release) }, build: { sourcemap: mode.startsWith('ios') ? false : 'hidden' } };
});
