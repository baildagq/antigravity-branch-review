import * as esbuild from 'esbuild';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const root = path.resolve(__dirname, '..');

async function buildInlinedKatexCss() {
  const katexDir = path.join(root, 'node_modules/katex/dist');
  const rawCss = await fs.readFile(path.join(katexDir, 'katex.min.css'), 'utf8');

  const fontFiles = new Set();
  let css = rawCss.replace(
    /src:\s*url\((fonts\/[^)]+\.woff2)\)\s*format\("woff2"\)[^;}]*/g,
    (_, relPath) => {
      fontFiles.add(relPath);
      return `src:url("@@KATEX_FONT:${relPath}@@") format("woff2")`;
    }
  );

  const fontMap = new Map();
  for (const relPath of fontFiles) {
    const buf = await fs.readFile(path.join(katexDir, relPath));
    fontMap.set(relPath, `data:font/woff2;base64,${buf.toString('base64')}`);
  }

  css = css.replace(/@@KATEX_FONT:([^@]+)@@/g, (_, relPath) => fontMap.get(relPath) || '');
  return { css, fontCount: fontMap.size };
}

async function build() {
  const [css, katexRes, mermaidJs, jsResult] = await Promise.all([
    fs.readFile(path.join(root, 'src/ui/styles.css'), 'utf8'),
    buildInlinedKatexCss(),
    fs.readFile(path.join(root, 'node_modules/mermaid/dist/mermaid.min.js'), 'utf8'),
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
  const safeMermaid = mermaidJs.replace(/<\/script/gi, '<\\/script');
  const safeJs = js.replace(/<\/script/gi, '<\\/script');

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>Branch Review</title>
<style>
${katexRes.css}
</style>
<style>
${css}
</style>
</head>
<body>
<div id="app"></div>
<script>
${safeMermaid}
</script>
<script type="module">
${safeJs}
</script>
</body>
</html>`;

  await fs.mkdir(path.join(root, 'dist'), { recursive: true });
  await fs.writeFile(path.join(root, 'dist/app.html'), html, 'utf8');
  console.log(
    `Built dist/app.html (${(Buffer.byteLength(html) / 1024).toFixed(1)} KiB, ${katexRes.fontCount} KaTeX woff2 fonts + Mermaid inlined)`
  );
}

build().catch((err) => {
  console.error(err);
  process.exit(1);
});
