import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as os from 'node:os';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const root = path.resolve(__dirname, '..');
const target = path.join(os.homedir(), '.gemini', 'config', 'plugins', 'branch-review');

const ITEMS = [
  'plugin.json',
  'mcp_config.json',
  'hooks.json',
  'hooks',
  'README.md',
  'LICENSE',
  'assets',
  'dist',
  'skills',
];

async function sync() {
  await fs.mkdir(target, { recursive: true });
  for (const item of ITEMS) {
    const src = path.join(root, item);
    const dst = path.join(target, item);
    await fs.rm(dst, { recursive: true, force: true });
    await fs.cp(src, dst, { recursive: true });
  }
  // Remove dev artifacts from installed plugin dir if any existed previously
  for (const stale of ['node_modules', 'src', 'scripts', 'package.json', 'package-lock.json']) {
    await fs.rm(path.join(target, stale), { recursive: true, force: true });
  }
  console.log(`Synced built plugin to ${target}`);
}

sync().catch((err) => {
  console.error(err);
  process.exit(1);
});
