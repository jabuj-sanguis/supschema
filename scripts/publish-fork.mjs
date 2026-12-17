// Publishes the packages of this fork to the npm registry of GitHub Packages, which takes only packages scoped to the
// repository's owner: @supschema/core as @<owner>/supschema-core. Their dependencies on each other become aliases,
// "@supschema/core": "npm:@<owner>/supschema-core@<version>", so the code keeps importing @supschema/*, and so does
// an application installing them as aliases too. Switching to the original packages later changes only the versions.
//
// Run after `pnpm build` in a throwaway checkout, it rewrites the package.json files (.github/workflows/publish-fork.yml):
// node scripts/publish-fork.mjs <owner> <version> [--dry-run]
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const [owner, version, ...flags] = process.argv.slice(2);
if (!owner || !version) throw new Error('Usage: node scripts/publish-fork.mjs <owner> <version> [--dry-run]');
const dryRun = flags.includes('--dry-run');
const root = path.resolve(import.meta.dirname, '..');
const repository = process.env.GITHUB_REPOSITORY && `https://github.com/${process.env.GITHUB_REPOSITORY}.git`;

const packages = JSON.parse(
  execFileSync('pnpm', ['-r', 'ls', '--json', '--depth', '-1'], { cwd: root, encoding: 'utf8' }),
).filter((p) => !p.private);
const ours = new Set(packages.map((p) => p.name));
const forkName = (name) => `@${owner.toLowerCase()}/supschema-${name.replace(/^@supschema\//, '')}`;
const alias = (deps) =>
  deps &&
  Object.fromEntries(
    Object.entries(deps).map(([name, spec]) => [name, ours.has(name) ? `npm:${forkName(name)}@${version}` : spec]),
  );

for (const { path: dir } of packages) {
  const file = path.join(dir, 'package.json');
  const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
  manifest.name = forkName(manifest.name);
  manifest.version = version;
  for (const key of ['dependencies', 'optionalDependencies', 'peerDependencies']) manifest[key] = alias(manifest[key]);
  // Only for developing this repository, and they may refer to its packages
  delete manifest.devDependencies;
  manifest.publishConfig = { registry: 'https://npm.pkg.github.com' };
  if (repository) manifest.repository = { type: 'git', url: repository, directory: path.relative(root, dir) };

  const json = JSON.stringify(manifest, null, 2);
  if (json.includes('workspace:')) throw new Error(`${file}: a workspace dependency is left`);
  fs.writeFileSync(file, json + '\n');
  execFileSync('npm', ['publish', ...(dryRun ? ['--dry-run'] : [])], { cwd: dir, stdio: 'inherit' });
}
