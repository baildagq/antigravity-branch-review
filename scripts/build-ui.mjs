import * as esbuild from 'esbuild';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const root = path.resolve(__dirname, '..');

async function build() {
  const [css, jsResult] = await Promise.all([
    fs.readFile(path.join(root, 'src/ui/styles.css'), 'utf8'),
    esbuild.build({
      entryPoints: [path.join(root, 'src/ui/app.ts')],
      bundle: true,
      format: 'esm',
      target: 'es2022',
      minify: true,
      write: false,
    }),
  ]);

  const js = jsResult.outputFiles[0].text;
  const safeJs = js.replace(/<\/script/gi, '<\\/script');

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>Branch Review</title>
<style>
${css}
</style>
</head>
<body>
<div id="app"></div>
<script type="module">
${safeJs}
</script>
</body>
</html>`;

  await fs.mkdir(path.join(root, 'dist'), { recursive: true });
  await fs.writeFile(path.join(root, 'dist/app.html'), html, 'utf8');
  console.log(`Built dist/app.html (${(Buffer.byteLength(html) / 1024).toFixed(1)} KiB)`);
}

build().catch((err) => {
  console.error(err);
  process.exit(1);
});
