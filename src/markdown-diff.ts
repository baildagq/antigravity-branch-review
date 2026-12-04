import MarkdownIt from 'markdown-it';
import { diffArrays, diffLines } from 'diff';
import katex from 'katex';

type MarkdownItInstance = InstanceType<typeof MarkdownIt>;

export interface PreviewBlock {
  id: string;
  status: 'unchanged' | 'added' | 'deleted' | 'modified';
  kind:
    | 'heading'
    | 'paragraph'
    | 'list_item'
    | 'blockquote'
    | 'code'
    | 'mermaid'
    | 'table'
    | 'hr'
    | 'math_block';
  listType?: 'ul' | 'ol';
  listOrder?: number;
  html: string;
  oldHtml?: string;
  newHtml?: string;
  oldStartLine?: number;
  oldEndLine?: number;
  newStartLine?: number;
  newEndLine?: number;
  rawSnippet: string;
}

export interface MarkdownPreviewResult {
  filePath: string;
  absPath: string;
  counts: {
    added: number;
    deleted: number;
    modified: number;
  };
  blocks: PreviewBlock[];
}

interface ParsedBlock {
  kind: PreviewBlock['kind'];
  tag: string;
  listType?: 'ul' | 'ol';
  listOrder?: number;
  rawMd: string;
  plainText: string;
  html: string;
  startLine: number;
  endLine: number;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderKatexSafe(tex: string, displayMode: boolean): string {
  try {
    return katex.renderToString(tex.trim(), {
      displayMode,
      throwOnError: false,
      strict: 'ignore',
      output: 'html',
    });
  } catch {
    return `<code class="katex-fallback">${escapeHtml(tex)}</code>`;
  }
}

// Custom KaTeX plugin for markdown-it supporting $...$, $$...$$, \(...\), \[...\]
function katexPlugin(md: MarkdownItInstance): void {
  // Block math: $$ ... $$ and \[ ... \]
  md.block.ruler.before(
    'fence',
    'math_block',
    (state, startLine, endLine, silent) => {
      const pos = state.bMarks[startLine] + state.tShift[startLine];
      const max = state.eMarks[startLine];
      const firstLine = state.src.slice(pos, max);

      let openDelim = '';
      let closeDelim = '';
      if (firstLine.startsWith('$$')) {
        openDelim = '$$';
        closeDelim = '$$';
      } else if (firstLine.startsWith('\\[')) {
        openDelim = '\\[';
        closeDelim = '\\]';
      } else {
        return false;
      }

      if (silent) return true;

      // Single-line display math: $$ E = mc^2 $$
      const restOfFirst = firstLine.slice(openDelim.length);
      const inlineCloseIdx = restOfFirst.indexOf(closeDelim);
      if (inlineCloseIdx >= 0 && restOfFirst.slice(inlineCloseIdx + closeDelim.length).trim() === '') {
        const content = restOfFirst.slice(0, inlineCloseIdx);
        const token = state.push('math_block', 'div', 0);
        token.block = true;
        token.content = content;
        token.map = [startLine, startLine + 1];
        state.line = startLine + 1;
        return true;
      }

      // Multi-line display math
      let nextLine = startLine + 1;
      let foundClose = false;
      const bodyLines: string[] = [];
      if (restOfFirst.trim()) bodyLines.push(restOfFirst);

      while (nextLine < endLine) {
        const lPos = state.bMarks[nextLine] + state.tShift[nextLine];
        const lMax = state.eMarks[nextLine];
        const lineText = state.src.slice(lPos, lMax);
        const closeIdx = lineText.indexOf(closeDelim);
        if (closeIdx >= 0 && lineText.slice(closeIdx + closeDelim.length).trim() === '') {
          const before = lineText.slice(0, closeIdx);
          if (before.trim()) bodyLines.push(before);
          foundClose = true;
          nextLine++;
          break;
        }
        bodyLines.push(lineText);
        nextLine++;
      }

      if (!foundClose) return false;

      const token = state.push('math_block', 'div', 0);
      token.block = true;
      token.content = bodyLines.join('\n');
      token.map = [startLine, nextLine];
      state.line = nextLine;
      return true;
    },
    { alt: ['paragraph', 'reference', 'blockquote', 'list'] }
  );

  // Inline math: $...$ and \(...\)
  md.inline.ruler.after('escape', 'math_inline', (state, silent) => {
    const src = state.src;
    const start = state.pos;
    const max = state.posMax;

    // \( ... \)
    if (src.charCodeAt(start) === 0x5c && src.charCodeAt(start + 1) === 0x28) {
      const end = src.indexOf('\\)', start + 2);
      if (end === -1 || end >= max) return false;
      const content = src.slice(start + 2, end);
      if (!content.trim()) return false;
      if (!silent) {
        const token = state.push('math_inline', 'span', 0);
        token.content = content;
      }
      state.pos = end + 2;
      return true;
    }

    // $ ... $
    if (src.charCodeAt(start) !== 0x24) return false;
    // Don't match $$ here (unless inline $$...$$)
    if (start + 1 < max && src.charCodeAt(start + 1) === 0x24) return false;
    // Previous char must not be backslash or alphanumeric
    if (start > 0 && src.charCodeAt(start - 1) === 0x5c) return false;
    // Opening $ must not be followed by space/newline
    if (start + 1 >= max || /\s/.test(src[start + 1])) return false;

    let pos = start + 1;
    let found = -1;
    while (pos < max) {
      const ch = src.charCodeAt(pos);
      if (ch === 0x5c) {
        pos += 2;
        continue;
      }
      if (ch === 0x0a) break; // inline math stays on same line
      if (ch === 0x24) {
        // Closing $ must not be preceded by whitespace and not followed by digit
        if (!/\s/.test(src[pos - 1]) && (pos + 1 >= max || !/[0-9]/.test(src[pos + 1]))) {
          found = pos;
          break;
        }
      }
      pos++;
    }

    if (found === -1) return false;
    const content = src.slice(start + 1, found);
    if (!content.trim()) return false;
    if (!silent) {
      const token = state.push('math_inline', 'span', 0);
      token.content = content;
    }
    state.pos = found + 1;
    return true;
  });

  md.renderer.rules.math_inline = (tokens, idx) => {
    return renderKatexSafe(tokens[idx].content, false);
  };

  md.renderer.rules.math_block = (tokens, idx) => {
    return `<div class="md-math-block">${renderKatexSafe(tokens[idx].content, true)}</div>`;
  };
}

function createMarkdownRenderer(): MarkdownItInstance {
  const md = new MarkdownIt({
    html: false,
    linkify: true,
    typographer: false,
    breaks: false,
  });
  katexPlugin(md);
  return md;
}

const mdRenderer = createMarkdownRenderer();

function stripHtmlToText(html: string): string {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function enhanceGitHubAlert(html: string): string {
  const m = /^<blockquote>\s*<p>\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?:<br\s*\/?>|\s*\n|\s+)?/i.exec(
    html
  );
  if (!m) return html;
  const kind = m[1].toUpperCase();
  const cls = kind.toLowerCase();
  const rest = html.slice(m[0].length);
  return `<blockquote class="md-alert md-alert-${cls}"><div class="md-alert-title">${kind}</div><p>${rest}`;
}

function sliceLines(allLines: string[], start0: number, end0: number): string {
  const s = Math.max(0, start0);
  const e = Math.max(s + 1, Math.min(allLines.length, end0));
  return allLines.slice(s, e).join('\n');
}

function parseMarkdownBlocks(source: string): ParsedBlock[] {
  if (!source.trim()) return [];
  const allLines = source.split('\n');
  const tokens = mdRenderer.parse(source, {});
  const blocks: ParsedBlock[] = [];

  let i = 0;
  while (i < tokens.length) {
    const tok = tokens[i];

    // Flatten top-level lists into individual list_item blocks for fine-grained diffing
    if (tok.type === 'bullet_list_open' || tok.type === 'ordered_list_open') {
      const listType: 'ul' | 'ol' = tok.type === 'ordered_list_open' ? 'ol' : 'ul';
      const listStartAttr = tok.attrGet('start');
      let orderNum = listStartAttr ? parseInt(String(listStartAttr), 10) || 1 : 1;
      const closeType =
        tok.type === 'bullet_list_open' ? 'bullet_list_close' : 'ordered_list_close';

      let depth = 1;
      i++;
      while (i < tokens.length && depth > 0) {
        const t = tokens[i];
        if (t.type === tok.type) {
          depth++;
          i++;
          continue;
        }
        if (t.type === closeType) {
          depth--;
          i++;
          continue;
        }
        if (t.type === 'list_item_open' && depth === 1) {
          const itemStartIdx = i;
          let itemDepth = 1;
          i++;
          while (i < tokens.length && itemDepth > 0) {
            if (tokens[i].type === 'list_item_open') itemDepth++;
            else if (tokens[i].type === 'list_item_close') itemDepth--;
            i++;
          }
          const itemTokens = tokens.slice(itemStartIdx + 1, i - 1);
          const rendered = mdRenderer.renderer.render(itemTokens, mdRenderer.options, {});
          const map = t.map || [0, 1];
          blocks.push({
            kind: 'list_item',
            tag: `${listType}-li`,
            listType,
            listOrder: listType === 'ol' ? orderNum++ : undefined,
            rawMd: sliceLines(allLines, map[0], map[1]),
            plainText: stripHtmlToText(rendered),
            html: rendered,
            startLine: map[0] + 1,
            endLine: Math.max(map[0] + 1, map[1]),
          });
          continue;
        }
        i++;
      }
      continue;
    }

    // Self-contained single tokens (fence, code_block, hr, math_block)
    if (tok.nesting === 0) {
      const map = tok.map || [0, 1];
      const fenceLang =
        tok.type === 'fence' ? (tok.info || '').trim().toLowerCase().split(/\s+/)[0] : '';

      if (tok.type === 'fence' && fenceLang === 'mermaid') {
        const src = tok.content || '';
        const mermaidHtml = `<div class="md-mermaid-box" data-mermaid="${escapeHtml(src)}"><pre class="md-mermaid-fallback"><code>${escapeHtml(src)}</code></pre></div>`;
        blocks.push({
          kind: 'mermaid',
          tag: 'mermaid',
          rawMd: sliceLines(allLines, map[0], map[1]),
          plainText: src,
          html: mermaidHtml,
          startLine: map[0] + 1,
          endLine: Math.max(map[0] + 1, map[1]),
        });
        i++;
        continue;
      }

      const rendered = mdRenderer.renderer.render([tok], mdRenderer.options, {});
      let kind: PreviewBlock['kind'] = 'paragraph';
      if (tok.type === 'fence' || tok.type === 'code_block') kind = 'code';
      else if (tok.type === 'hr') kind = 'hr';
      else if (tok.type === 'math_block') kind = 'math_block';

      blocks.push({
        kind,
        tag: tok.tag || tok.type,
        rawMd: sliceLines(allLines, map[0], map[1]),
        plainText: tok.content || stripHtmlToText(rendered),
        html: rendered,
        startLine: map[0] + 1,
        endLine: Math.max(map[0] + 1, map[1]),
      });
      i++;
      continue;
    }

    // Paired container block (heading, paragraph, blockquote, table)
    if (tok.nesting === 1) {
      const startIdx = i;
      const openType = tok.type;
      const closeType = openType.replace(/_open$/, '_close');
      let depth = 1;
      i++;
      while (i < tokens.length && depth > 0) {
        if (tokens[i].type === openType) depth++;
        else if (tokens[i].type === closeType) depth--;
        i++;
      }
      const slice = tokens.slice(startIdx, i);
      let rendered = mdRenderer.renderer.render(slice, mdRenderer.options, {});
      const map = tok.map || [0, 1];

      let kind: PreviewBlock['kind'] = 'paragraph';
      if (openType === 'heading_open') kind = 'heading';
      else if (openType === 'blockquote_open') {
        kind = 'blockquote';
        rendered = enhanceGitHubAlert(rendered);
      } else if (openType === 'table_open') {
        kind = 'table';
      }

      blocks.push({
        kind,
        tag: tok.tag || openType,
        rawMd: sliceLines(allLines, map[0], map[1]),
        plainText: stripHtmlToText(rendered),
        html: rendered,
        startLine: map[0] + 1,
        endLine: Math.max(map[0] + 1, map[1]),
      });
      continue;
    }

    i++;
  }

  return blocks;
}

// Bigram Dice similarity for pairing modified paragraphs/items
function textSimilarity(a: string, b: string): number {
  const sa = a.trim().toLowerCase();
  const sb = b.trim().toLowerCase();
  if (!sa && !sb) return 1;
  if (!sa || !sb) return 0;
  if (sa === sb) return 1;
  if (sa.length < 2 || sb.length < 2) return sa === sb ? 1 : 0;

  const bigrams = new Map<string, number>();
  for (let i = 0; i < sa.length - 1; i++) {
    const bg = sa.slice(i, i + 2);
    bigrams.set(bg, (bigrams.get(bg) || 0) + 1);
  }
  let overlap = 0;
  for (let i = 0; i < sb.length - 1; i++) {
    const bg = sb.slice(i, i + 2);
    const cnt = bigrams.get(bg) || 0;
    if (cnt > 0) {
      overlap++;
      bigrams.set(bg, cnt - 1);
    }
  }
  return (2 * overlap) / (sa.length - 1 + sb.length - 1);
}

// --- HTML-aware CJK + English word-level inline diff ---
type HtmlUnit =
  | { kind: 'tag'; raw: string }
  | { kind: 'text'; raw: string; key: string }
  | { kind: 'atomic'; raw: string; key: string };

const zhSegmenter =
  typeof Intl !== 'undefined' && 'Segmenter' in Intl
    ? new Intl.Segmenter('zh', { granularity: 'word' })
    : null;

function splitWordsCjk(text: string): string[] {
  if (!text) return [];
  if (zhSegmenter) {
    const out: string[] = [];
    for (const seg of zhSegmenter.segment(text)) {
      if (seg.segment) out.push(seg.segment);
    }
    return out;
  }
  return text.match(/[\u4e00-\u9fff]|[A-Za-z0-9_]+|\s+|[^\s]/g) || [text];
}

// Tokenize HTML while treating <span class="katex">...</span> as a single atomic unit
function tokenizeHtmlPreservingKatex(html: string): HtmlUnit[] {
  const units: HtmlUnit[] = [];
  let i = 0;
  const len = html.length;

  while (i < len) {
    const lt = html.indexOf('<', i);
    if (lt === -1) {
      const text = html.slice(i);
      for (const w of splitWordsCjk(text)) {
        units.push({ kind: 'text', raw: w, key: w });
      }
      break;
    }

    if (lt > i) {
      const text = html.slice(i, lt);
      for (const w of splitWordsCjk(text)) {
        units.push({ kind: 'text', raw: w, key: w });
      }
    }

    const gt = html.indexOf('>', lt);
    if (gt === -1) {
      units.push({ kind: 'text', raw: html.slice(lt), key: html.slice(lt) });
      break;
    }

    const tag = html.slice(lt, gt + 1);
    // Keep entire KaTeX span atomic so diffing never corrupts math DOM
    if (/^<span\b[^>]*\bclass="katex"/.test(tag)) {
      let depth = 1;
      let cursor = gt + 1;
      while (cursor < len && depth > 0) {
        const nextSpanOpen = html.indexOf('<span', cursor);
        const nextSpanClose = html.indexOf('</span>', cursor);
        if (nextSpanClose === -1) {
          cursor = len;
          break;
        }
        if (nextSpanOpen !== -1 && nextSpanOpen < nextSpanClose) {
          depth++;
          cursor = nextSpanOpen + 5;
        } else {
          depth--;
          cursor = nextSpanClose + 7;
        }
      }
      const rawKatex = html.slice(lt, cursor);
      units.push({ kind: 'atomic', raw: rawKatex, key: `KATEX:${rawKatex}` });
      i = cursor;
      continue;
    }

    units.push({ kind: 'tag', raw: tag });
    i = gt + 1;
  }

  return units;
}

// Diff two HTML fragments by keeping newHtml's tag skeleton intact and marking text/katex deltas
function diffInlineHtml(oldHtml: string, newHtml: string): string {
  const oldUnits = tokenizeHtmlPreservingKatex(oldHtml);
  const newUnits = tokenizeHtmlPreservingKatex(newHtml);

  const oldContent = oldUnits.filter((u): u is Extract<HtmlUnit, { kind: 'text' | 'atomic' }> => u.kind !== 'tag');
  const newContent = newUnits.filter((u): u is Extract<HtmlUnit, { kind: 'text' | 'atomic' }> => u.kind !== 'tag');

  const parts = diffArrays(oldContent, newContent, {
    comparator: (a, b) => a.key === b.key,
  });

  // Map each newContent index to: deleted HTML to insert immediately BEFORE it, plus whether it is added
  const delBeforeNew = new Map<number, string[]>();
  const addedNewIdx = new Set<number>();
  let newCursor = 0;

  for (const part of parts) {
    if (part.removed) {
      const arr = delBeforeNew.get(newCursor) || [];
      arr.push(part.value.map((u) => u.raw).join(''));
      delBeforeNew.set(newCursor, arr);
    } else if (part.added) {
      for (let k = 0; k < part.value.length; k++) {
        addedNewIdx.add(newCursor + k);
      }
      newCursor += part.value.length;
    } else {
      newCursor += part.value.length;
    }
  }

  // Reconstruct using newUnits so every opening/closing tag stays 100% balanced!
  let out = '';
  let ci = 0;
  let inIns = false;

  const flushInsClose = () => {
    if (inIns) {
      out += '</ins>';
      inIns = false;
    }
  };

  for (const u of newUnits) {
    if (u.kind === 'tag') {
      flushInsClose();
      out += u.raw;
      continue;
    }

    const dels = delBeforeNew.get(ci);
    if (dels && dels.length > 0) {
      flushInsClose();
      const joined = dels.join('');
      if (joined.trim()) {
        out += `<del class="md-del">${joined}</del>`;
      }
    }

    const isAdded = addedNewIdx.has(ci);
    if (isAdded) {
      if (!inIns) {
        out += '<ins class="md-ins">';
        inIns = true;
      }
      out += u.raw;
    } else {
      flushInsClose();
      out += u.raw;
    }
    ci++;
  }

  flushInsClose();

  // Any deletions after the final newContent unit: insert before the final closing block tag if present
  const trailingDels = delBeforeNew.get(ci);
  if (trailingDels && trailingDels.length > 0) {
    const joined = trailingDels.join('');
    if (joined.trim()) {
      const delTag = `<del class="md-del">${joined}</del>`;
      const closeMatch = /(<\/(?:p|h[1-6]|blockquote|li|td|th|div)>\s*)$/i.exec(out);
      if (closeMatch) {
        out = out.slice(0, closeMatch.index) + delTag + closeMatch[1];
      } else {
        out += delTag;
      }
    }
  }

  return out;
}

// Line-level diff for modified fenced code blocks
function diffCodeBlocks(oldMd: string, newMd: string): string {
  const stripFence = (raw: string) => {
    const lines = raw.split('\n');
    if (lines.length >= 2 && /^(```|~~~)/.test(lines[0].trim())) {
      const end = /^(```|~~~)/.test(lines[lines.length - 1].trim()) ? lines.length - 1 : lines.length;
      return lines.slice(1, end).join('\n');
    }
    return raw;
  };
  const oldCode = stripFence(oldMd);
  const newCode = stripFence(newMd);
  const parts = diffLines(oldCode, newCode);
  const htmlLines: string[] = [];

  for (const part of parts) {
    const lines = part.value.replace(/\n$/, '').split('\n');
    for (const l of lines) {
      if (part.added) {
        htmlLines.push(`<span class="md-code-line md-code-add">+ ${escapeHtml(l)}</span>`);
      } else if (part.removed) {
        htmlLines.push(`<span class="md-code-line md-code-del">- ${escapeHtml(l)}</span>`);
      } else {
        htmlLines.push(`<span class="md-code-line">  ${escapeHtml(l)}</span>`);
      }
    }
  }
  return `<pre class="md-code-diff"><code>${htmlLines.join('\n')}</code></pre>`;
}

// Row-level diff for modified Markdown tables so <table> structure never breaks
function diffTableHtml(oldTableHtml: string, newTableHtml: string): string {
  const extractRows = (html: string) => html.match(/<tr\b[\s\S]*?<\/tr>/gi) || [];
  const oldRows = extractRows(oldTableHtml);
  const newRows = extractRows(newTableHtml);
  if (oldRows.length === 0 || newRows.length === 0) {
    return newTableHtml;
  }

  const parts = diffArrays(oldRows, newRows);
  const outRows: string[] = [];

  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (p.removed && i + 1 < parts.length && parts[i + 1].added) {
      const rem = p.value;
      const add = parts[i + 1].value;
      const pairs = Math.min(rem.length, add.length);
      for (let k = 0; k < pairs; k++) {
        const oldCells = rem[k].match(/<(?:td|th)\b[\s\S]*?<\/(?:td|th)>/gi) || [];
        const newCells = add[k].match(/<(?:td|th)\b[\s\S]*?<\/(?:td|th)>/gi) || [];
        if (oldCells.length === newCells.length && oldCells.length > 0) {
          const diffedCells = newCells.map((nc, idx) =>
            oldCells[idx] === nc ? nc : diffInlineHtml(oldCells[idx], nc)
          );
          outRows.push(`<tr class="md-tr-mod">${diffedCells.join('')}</tr>`);
        } else {
          outRows.push(rem[k].replace(/^<tr\b/i, '<tr class="md-tr-del"'));
          outRows.push(add[k].replace(/^<tr\b/i, '<tr class="md-tr-add"'));
        }
      }
      for (let k = pairs; k < rem.length; k++) {
        outRows.push(rem[k].replace(/^<tr\b/i, '<tr class="md-tr-del"'));
      }
      for (let k = pairs; k < add.length; k++) {
        outRows.push(add[k].replace(/^<tr\b/i, '<tr class="md-tr-add"'));
      }
      i++;
    } else if (p.removed) {
      for (const r of p.value) {
        outRows.push(r.replace(/^<tr\b/i, '<tr class="md-tr-del"'));
      }
    } else if (p.added) {
      for (const r of p.value) {
        outRows.push(r.replace(/^<tr\b/i, '<tr class="md-tr-add"'));
      }
    } else {
      outRows.push(...p.value);
    }
  }

  return `<table class="md-table-diff"><tbody>${outRows.join('')}</tbody></table>`;
}

function buildModifiedBlockHtml(oldB: ParsedBlock, newB: ParsedBlock): string {
  if (newB.kind === 'mermaid') {
    return `<div class="md-mermaid-diff"><div class="md-mermaid-diff-pane md-mermaid-old"><div class="md-mermaid-diff-label">Before</div>${oldB.html}</div><div class="md-mermaid-diff-pane md-mermaid-new"><div class="md-mermaid-diff-label">After</div>${newB.html}</div></div>`;
  }
  if (newB.kind === 'code') {
    return diffCodeBlocks(oldB.rawMd, newB.rawMd);
  }
  if (newB.kind === 'table') {
    return diffTableHtml(oldB.html, newB.html);
  }
  if (newB.kind === 'math_block') {
    return `<div class="md-math-diff"><div class="md-math-old">${oldB.html}</div><div class="md-math-new">${newB.html}</div></div>`;
  }
  return diffInlineHtml(oldB.html, newB.html);
}

export function buildMarkdownRichDiff(
  filePath: string,
  absPath: string,
  oldMarkdown: string,
  newMarkdown: string
): MarkdownPreviewResult {
  const oldBlocks = parseMarkdownBlocks(oldMarkdown);
  const newBlocks = parseMarkdownBlocks(newMarkdown);

  const parts = diffArrays(oldBlocks, newBlocks, {
    comparator: (a, b) => a.kind === b.kind && a.tag === b.tag && a.rawMd === b.rawMd,
  });

  const blocks: PreviewBlock[] = [];
  let seq = 0;
  const counts = { added: 0, deleted: 0, modified: 0 };

  const pushAdded = (b: ParsedBlock) => {
    counts.added++;
    blocks.push({
      id: `mdb-${seq++}`,
      status: 'added',
      kind: b.kind,
      listType: b.listType,
      listOrder: b.listOrder,
      html: b.html,
      newHtml: b.html,
      newStartLine: b.startLine,
      newEndLine: b.endLine,
      rawSnippet: b.rawMd,
    });
  };

  const pushDeleted = (b: ParsedBlock) => {
    counts.deleted++;
    blocks.push({
      id: `mdb-${seq++}`,
      status: 'deleted',
      kind: b.kind,
      listType: b.listType,
      listOrder: b.listOrder,
      html: b.html,
      oldHtml: b.html,
      oldStartLine: b.startLine,
      oldEndLine: b.endLine,
      rawSnippet: b.rawMd,
    });
  };

  const pushModified = (oldB: ParsedBlock, newB: ParsedBlock) => {
    counts.modified++;
    blocks.push({
      id: `mdb-${seq++}`,
      status: 'modified',
      kind: newB.kind,
      listType: newB.listType,
      listOrder: newB.listOrder,
      html: buildModifiedBlockHtml(oldB, newB),
      oldHtml: oldB.html,
      newHtml: newB.html,
      oldStartLine: oldB.startLine,
      oldEndLine: oldB.endLine,
      newStartLine: newB.startLine,
      newEndLine: newB.endLine,
      rawSnippet: newB.rawMd,
    });
  };

  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (p.removed && i + 1 < parts.length && parts[i + 1].added) {
      // Pair similar old & new blocks within this change hunk
      const rem = p.value;
      const add = parts[i + 1].value;
      const pairs: { oldIdx: number; newIdx: number }[] = [];
      let lastNewMatched = -1;

      for (let oi = 0; oi < rem.length; oi++) {
        let bestNi = -1;
        let bestScore = 0.28;
        for (let ni = lastNewMatched + 1; ni < add.length; ni++) {
          if (rem[oi].kind !== add[ni].kind) continue;
          const score = textSimilarity(rem[oi].plainText, add[ni].plainText);
          if (score > bestScore) {
            bestScore = score;
            bestNi = ni;
          }
        }
        if (bestNi >= 0) {
          pairs.push({ oldIdx: oi, newIdx: bestNi });
          lastNewMatched = bestNi;
        }
      }

      let oi = 0;
      let ni = 0;
      for (const pair of pairs) {
        while (oi < pair.oldIdx) pushDeleted(rem[oi++]);
        while (ni < pair.newIdx) pushAdded(add[ni++]);
        pushModified(rem[oi++], add[ni++]);
      }
      while (oi < rem.length) pushDeleted(rem[oi++]);
      while (ni < add.length) pushAdded(add[ni++]);
      i++;
    } else if (p.removed) {
      for (const b of p.value) pushDeleted(b);
    } else if (p.added) {
      for (const b of p.value) pushAdded(b);
    } else {
      for (const b of p.value) {
        blocks.push({
          id: `mdb-${seq++}`,
          status: 'unchanged',
          kind: b.kind,
          listType: b.listType,
          listOrder: b.listOrder,
          html: b.html,
          newStartLine: b.startLine,
          newEndLine: b.endLine,
          rawSnippet: b.rawMd,
        });
      }
    }
  }

  return { filePath, absPath, counts, blocks };
}
