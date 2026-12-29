import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';
import { z } from 'zod';

const WORKING_REF = '__WORKING__';

interface RepoInfo {
  path: string;
  name: string;
  parentLabel: string;
  repoGroupId?: string;
  repoGroup?: string;
  worktreeLabel?: string;
  isMainWorktree?: boolean;
  branch: string;
  dirtyCount: number;
  mtimeMs: number;
  isProjectRepo?: boolean;
}

interface RepoGroup {
  groupId: string;
  name: string;
  items: RepoInfo[];
}

interface RefItem {
  name: string;
  sha: string;
  date: string;
}

type DiffMode =
  | 'three-dot'
  | 'two-dot'
  | 'working'
  | 'uncommitted'
  | 'staged'
  | 'unstaged'
  | 'commit';

interface CommitInfo {
  sha: string;
  shortSha: string;
  subject: string;
  author: string;
  relativeDate: string;
}

interface WorkingCounts {
  uncommitted: number;
  staged: number;
  unstaged: number;
}

interface RefsData {
  repoPath: string;
  currentBranch: string;
  defaultOriginBranch: string;
  localBranches: RefItem[];
  remoteBranches: RefItem[];
  tags: RefItem[];
  suggestedBase: string;
  suggestedHead: string;
  suggestedMode: DiffMode;
  suggestedCommitSha?: string;
}

interface FileSummary {
  filePath: string;
  oldPath?: string;
  status: 'M' | 'A' | 'D' | 'R' | 'C' | 'U' | 'T';
  additions: number;
  deletions: number;
  isBinary: boolean;
}

interface DiffSummary {
  repoPath: string;
  baseRef: string;
  headRef: string;
  diffMode: DiffMode;
  commitSha?: string;
  mergeBase: string;
  commits: CommitInfo[];
  workingCounts?: WorkingCounts;
  totalFiles: number;
  totalAdditions: number;
  totalDeletions: number;
  files: FileSummary[];
  viewedFiles: string[];
}

interface DiffLine {
  type: 'context' | 'add' | 'del';
  oldLine: number | null;
  newLine: number | null;
  content: string;
}

interface DiffHunk {
  header: string;
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: DiffLine[];
}

interface FileDiff {
  filePath: string;
  oldPath?: string;
  absPath: string;
  status: string;
  isBinary: boolean;
  tooLarge?: boolean;
  truncated?: boolean;
  error?: string;
  totalNewLines: number;
  hunks: DiffHunk[];
}

interface ReviewComment {
  id: string;
  repoPath: string;
  baseRef: string;
  headRef: string;
  diffMode: string;
  filePath: string;
  side: 'new' | 'old';
  startLine: number;
  endLine: number;
  codeSnippet: string;
  body: string;
  status: 'open' | 'sent';
  createdAt: string;
  updatedAt: string;
}

interface DraftAnchor {
  filePath: string;
  side: 'new' | 'old';
  startLine: number;
  endLine: number;
  editingId?: string;
  initialBody?: string;
  overrideSnippet?: string;
  mdBlockId?: string;
}

interface PreviewBlock {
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

interface MarkdownPreviewResult {
  filePath: string;
  absPath: string;
  error?: string;
  counts: {
    added: number;
    deleted: number;
    modified: number;
  };
  blocks: PreviewBlock[];
}

interface SearchMatch {
  filePath: string;
  lineType: 'add' | 'del' | 'context';
  oldLine: number | null;
  newLine: number | null;
  content: string;
}

// Application state
const state = {
  repos: [] as RepoInfo[],
  scopedRepoPaths: [] as string[],
  scopeKey: '' as string,
  conversationId: '' as string,
  lastWorktreeByGroup: {} as Record<string, string>,
  hasMoreSavedRepos: false,
  selectedRepo: '' as string,
  refs: null as RefsData | null,
  baseRef: '',
  headRef: '',
  diffMode: 'three-dot' as DiffMode,
  commitSha: '' as string,
  summary: null as DiffSummary | null,
  selectedFile: '' as string,
  fileDiffCache: new Map<string, FileDiff>(),
  mdPreviewCache: new Map<string, MarkdownPreviewResult>(),
  loadingSummary: false,
  loadingFile: false,
  loadingMdPreview: false,
  mdViewMode: 'source' as 'source' | 'preview',
  mdFilters: { added: true, deleted: true, modified: true },
  mdBeforeBlockIds: new Set<string>(),
  mdChangeCursor: -1,
  error: '' as string,
  comments: [] as ReviewComment[],
  viewedFiles: new Set<string>(),
  viewMode: 'unified' as 'unified' | 'split',
  fileViewMode: 'tree' as 'tree' | 'list',
  collapsedDirs: new Set<string>(),
  expandedFullFiles: new Set<string>(),
  ignoreWhitespace: false,
  contextLines: 10,
  autoSync: true,
  lastSyncFingerprint: '',
  syncInFlight: false,
  searchOpen: false,
  searchScope: 'file' as 'file' | 'all',
  searchQuery: '',
  searchCaseSensitive: false,
  searchHitIndex: 0,
  searchHitCount: 0,
  globalSearchLoading: false,
  globalSearchResults: [] as SearchMatch[],
  globalSearchTruncated: false,
  globalSearchError: '',
  globalSearchRanQuery: '',
  pendingJump: null as { filePath: string; side: 'new' | 'old'; line: number } | null,
  sidebarOpen: true,
  sidebarWidth: 245,
  fileFilter: '',
  customPathOpen: false,
  openPicker: null as 'repo' | 'worktree' | 'base' | 'head' | 'mode' | 'ctx' | null,
  modePopoverView: 'menu' as 'menu' | 'commits',
  pickerQuery: '',
  commitQuery: '',
  drawerOpen: false,
  draft: null as DraftAnchor | null,
  attachedToChat: false,
  toast: '',
  canMessage: false,
  canUpdateContext: false,
  initializedFromTool: false,
  theme: 'light' as 'light' | 'dark',
  isZh: (typeof navigator !== 'undefined' && navigator.language.toLowerCase().startsWith('zh')) || false,
};

let toastTimer: number | null = null;
function showToast(msg: string) {
  state.toast = msg;
  renderReviewBar();
  if (toastTimer) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    state.toast = '';
    renderReviewBar();
  }, 3200);
}

// HTML escaping
function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// Lightweight syntax highlighting
const KW_REGEX_BY_EXT: Record<string, RegExp> = {
  py: /\b(def|class|return|import|from|as|if|elif|else|for|while|with|try|except|finally|raise|yield|async|await|lambda|pass|break|continue|True|False|None|and|or|not|in|is|assert|global|nonlocal)\b/g,
  js: /\b(function|const|let|var|return|import|export|from|default|if|else|for|while|switch|case|break|continue|try|catch|finally|throw|new|class|extends|async|await|typeof|instanceof|true|false|null|undefined|interface|type|enum|public|private|readonly)\b/g,
  c: /\b(int|float|double|char|void|bool|auto|const|static|struct|class|namespace|template|typename|return|if|else|for|while|switch|case|break|continue|include|define|nullptr|true|false|public|private|protected|virtual|override|__global__|__device__|__shared__)\b/g,
  sh: /\b(if|then|else|elif|fi|for|do|done|while|case|esac|function|local|export|return|exit|echo)\b/g,
};

function langGroup(filePath: string): 'py' | 'js' | 'c' | 'sh' | 'plain' {
  const ext = filePath.split('.').pop()?.toLowerCase() || '';
  if (ext === 'py' || ext === 'pyi') return 'py';
  if (['ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs'].includes(ext)) return 'js';
  if (['c', 'cc', 'cpp', 'cxx', 'h', 'hpp', 'cu', 'cuh', 'rs', 'go', 'java'].includes(ext))
    return 'c';
  if (['sh', 'bash', 'zsh'].includes(ext)) return 'sh';
  return 'plain';
}

function highlightCode(text: string, filePath: string): string {
  const lang = langGroup(filePath);
  if (lang === 'plain' || text.length > 600) return esc(text);

  // Split out comments and strings safely in one pass
  const tokenRe =
    lang === 'py' || lang === 'sh'
      ? /(#.*$|"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')/gm
      : /(\/\/.*$|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)/gm;

  const kwRe = KW_REGEX_BY_EXT[lang];
  let out = '';
  let lastIdx = 0;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(text)) !== null) {
    if (m.index > lastIdx) {
      out += highlightSegment(text.slice(lastIdx, m.index), kwRe);
    }
    const tok = m[0];
    const isComment = tok.startsWith('#') || tok.startsWith('//');
    out += `<span class="${isComment ? 'tok-cmt' : 'tok-str'}">${esc(tok)}</span>`;
    lastIdx = m.index + tok.length;
  }
  if (lastIdx < text.length) {
    out += highlightSegment(text.slice(lastIdx), kwRe);
  }
  return out;
}

function highlightSegment(seg: string, kwRe: RegExp): string {
  const escaped = esc(seg);
  return escaped
    .replace(kwRe, '<span class="tok-kw">$1</span>')
    .replace(/\b(\d+(?:\.\d+)?)\b/g, '<span class="tok-num">$1</span>');
}

// Intra-line word diff for paired del/add lines
function computeWordHighlight(
  oldText: string,
  newText: string
): { oldHtml: string; newHtml: string } | null {
  if (oldText.length > 400 || newText.length > 400) return null;
  let prefix = 0;
  const minLen = Math.min(oldText.length, newText.length);
  while (prefix < minLen && oldText[prefix] === newText[prefix]) prefix++;
  let suffix = 0;
  while (
    suffix < minLen - prefix &&
    oldText[oldText.length - 1 - suffix] === newText[newText.length - 1 - suffix]
  ) {
    suffix++;
  }
  if (prefix === 0 && suffix === 0) return null;
  const oldMid = oldText.slice(prefix, oldText.length - suffix);
  const newMid = newText.slice(prefix, newText.length - suffix);
  const oldHtml =
    esc(oldText.slice(0, prefix)) +
    (oldMid ? `<span class="word-del">${esc(oldMid)}</span>` : '') +
    esc(oldText.slice(oldText.length - suffix));
  const newHtml =
    esc(newText.slice(0, prefix)) +
    (newMid ? `<span class="word-add">${esc(newMid)}</span>` : '') +
    esc(newText.slice(newText.length - suffix));
  return { oldHtml, newHtml };
}

function describeActiveScope(): string {
  if (state.diffMode === 'uncommitted') return 'Uncommitted (HEAD -> Working Tree)';
  if (state.diffMode === 'staged') return 'Staged (HEAD -> Index)';
  if (state.diffMode === 'unstaged') return 'Unstaged (Index -> Working Tree)';
  if (state.diffMode === 'commit' && state.commitSha) {
    const c = state.summary?.commits.find((x) => x.sha === state.commitSha);
    return c
      ? `Commit ${c.shortSha} ("${c.subject}") on ${state.headRef}`
      : `Commit ${state.commitSha.slice(0, 7)} on ${state.headRef}`;
  }
  const headLabel = state.headRef === WORKING_REF ? 'Working Tree' : state.headRef;
  const sep = state.diffMode === 'two-dot' ? '..' : '...';
  return `${state.baseRef}${sep}${headLabel}`;
}

function formatCommentsForAgent(comments: ReviewComment[]): string {
  const open = comments.filter((c) => c.status !== 'sent');
  const list = open.length > 0 ? open : comments;
  const lines: string[] = [
    `## Branch Review Feedback`,
    `- **Repository / Worktree**: \`${state.selectedRepo}\``,
    `- **Diff**: \`${describeActiveScope()}\``,
    `- **Comments**: ${list.length}`,
    '',
  ];

  const byFile = new Map<string, ReviewComment[]>();
  for (const c of list) {
    const arr = byFile.get(c.filePath) || [];
    arr.push(c);
    byFile.set(c.filePath, arr);
  }

  for (const [fp, fileCmts] of byFile.entries()) {
    fileCmts.sort((a, b) => a.startLine - b.startLine);
    lines.push(`### \`${fp}\``);
    for (const c of fileCmts) {
      const range =
        c.startLine === c.endLine ? `L${c.startLine}` : `L${c.startLine}-L${c.endLine}`;
      const sideTag = c.side === 'old' ? ' (base/deleted side)' : '';
      lines.push(`- **${fp}:${range}${sideTag}**`);
      if (c.codeSnippet.trim()) {
        const snippetLines = c.codeSnippet.split('\n').slice(0, 12);
        lines.push('  ```');
        for (const sl of snippetLines) lines.push(`  ${sl}`);
        lines.push('  ```');
      }
      lines.push(`  **Comment**: ${c.body.replace(/\n/g, '\n  ')}`);
      lines.push('');
    }
  }

  lines.push('Please review and address the inline feedback above in the specified repository/worktree.');
  return lines.join('\n');
}

// Create MCP App instance
const app = new App({ name: 'Branch Review', version: '1.0.0' }, {}, { autoResize: false });

async function callTool<T = Record<string, unknown>>(
  name: string,
  args: Record<string, unknown> = {}
): Promise<T> {
  const res = await app.callServerTool({ name, arguments: args });
  if (res.isError) {
    const errText =
      (res.structuredContent as { error?: string } | undefined)?.error ||
      res.content?.map((c) => ('text' in c ? c.text : '')).join('\n') ||
      'Tool error';
    throw new Error(errText);
  }
  return (res.structuredContent || {}) as T;
}

function isMarkdownFile(filePath: string): boolean {
  return /\.(md|markdown|mdx)$/i.test(filePath);
}

function mdPreviewCacheKey(filePath: string): string {
  return `${state.selectedRepo}::${state.baseRef}::${state.headRef}::${state.diffMode}::${state.commitSha}::${filePath}`;
}

function effectiveContextForFile(filePath: string): number {
  return state.expandedFullFiles.has(filePath) ? 99999 : state.contextLines;
}

function diffCacheKey(filePath: string): string {
  return `${state.selectedRepo}::${state.baseRef}::${state.headRef}::${state.diffMode}::${state.commitSha}::${state.ignoreWhitespace}::${effectiveContextForFile(filePath)}::${filePath}`;
}

function extractCodeSnippet(filePath: string, side: 'new' | 'old', startLine: number, endLine: number): string {
  const diff = state.fileDiffCache.get(diffCacheKey(filePath));
  if (!diff) return '';
  const picked: string[] = [];
  for (const h of diff.hunks) {
    for (const ln of h.lines) {
      const num = side === 'old' ? ln.oldLine : ln.newLine;
      if (num !== null && num >= startLine && num <= endLine) {
        const prefix = ln.type === 'add' ? '+' : ln.type === 'del' ? '-' : ' ';
        picked.push(`${num}: ${prefix}${ln.content}`);
      }
    }
  }
  return picked.join('\n');
}

// Data loading functions
async function applyInitialPayload(payload: Record<string, unknown>) {
  state.initializedFromTool = true;
  if (Array.isArray(payload.repos)) state.repos = payload.repos as RepoInfo[];
  state.scopedRepoPaths = Array.isArray(payload.scopedRepoPaths)
    ? (payload.scopedRepoPaths as string[])
    : [];
  state.scopeKey = typeof payload.scopeKey === 'string' ? payload.scopeKey : '';
  if (typeof payload.conversationId === 'string' && payload.conversationId) {
    state.conversationId = payload.conversationId;
  }
  if (payload.lastWorktreeByGroup && typeof payload.lastWorktreeByGroup === 'object') {
    state.lastWorktreeByGroup = {
      ...(payload.lastWorktreeByGroup as Record<string, string>),
    };
  }
  state.hasMoreSavedRepos = Boolean(payload.hasMoreSavedRepos);
  if (typeof payload.selectedRepo === 'string') {
    state.selectedRepo = payload.selectedRepo;
    const active = state.repos.find((r) => r.path === state.selectedRepo);
    if (active) {
      const gid = active.repoGroupId || active.repoGroup || active.name;
      state.lastWorktreeByGroup[gid] = active.path;
    }
  }
  if (payload.refs) {
    state.refs = payload.refs as RefsData;
    state.baseRef = state.refs.suggestedBase;
    state.headRef = state.refs.suggestedHead;
    state.diffMode = state.refs.suggestedMode;
    state.commitSha = state.refs.suggestedCommitSha || '';
  }
  if (payload.summary) {
    const sum = payload.summary as DiffSummary;
    state.summary = sum;
    state.baseRef = sum.baseRef;
    state.headRef = sum.headRef;
    state.diffMode = sum.diffMode;
    state.commitSha = sum.commitSha || '';
    state.viewedFiles = new Set(sum.viewedFiles || []);
  }
  if (Array.isArray(payload.comments)) {
    state.comments = payload.comments as ReviewComment[];
  }
  const prefs = payload.prefs as
    | { contextLines?: number; sidebarWidth?: number; autoSync?: boolean }
    | undefined;
  if (typeof prefs?.contextLines === 'number') {
    state.contextLines = prefs.contextLines;
  }
  if (typeof prefs?.sidebarWidth === 'number') {
    state.sidebarWidth = prefs.sidebarWidth;
  }
  if (typeof prefs?.autoSync === 'boolean') {
    state.autoSync = prefs.autoSync;
  }
  state.lastSyncFingerprint = '';
  state.error = typeof payload.error === 'string' ? payload.error : '';
  state.fileDiffCache.clear();
  state.mdPreviewCache.clear();
  state.mdBeforeBlockIds.clear();
  state.mdChangeCursor = -1;
  state.draft = null;

  if (state.summary && state.summary.files.length > 0) {
    const keep = state.summary.files.some((f) => f.filePath === state.selectedFile);
    state.selectedFile = keep ? state.selectedFile : state.summary.files[0].filePath;
    renderAll();
    await loadActiveFileView(state.selectedFile);
  } else {
    state.selectedFile = '';
    renderAll();
  }
  captureCurrentFingerprint();
}

async function selectRepo(repoPath: string) {
  state.selectedRepo = repoPath;
  const active = state.repos.find((r) => r.path === repoPath);
  if (active) {
    const gid = active.repoGroupId || active.repoGroup || active.name;
    state.lastWorktreeByGroup[gid] = repoPath;
  }
  state.error = '';
  state.loadingSummary = true;
  state.fileDiffCache.clear();
  state.draft = null;
  renderAll();
  try {
    const refs = await callTool<RefsData>('app_list_refs', { repoPath });
    state.refs = refs;
    state.baseRef = refs.suggestedBase;
    state.headRef = refs.suggestedHead;
    state.diffMode = refs.suggestedMode;
    state.commitSha = refs.suggestedCommitSha || '';
    await refreshDiff();
  } catch (e) {
    state.loadingSummary = false;
    state.error = e instanceof Error ? e.message : String(e);
    renderAll();
  }
}

async function refreshDiff() {
  if (!state.selectedRepo || !state.baseRef || !state.headRef) return;
  state.loadingSummary = true;
  state.error = '';
  state.fileDiffCache.clear();
  state.mdPreviewCache.clear();
  state.mdBeforeBlockIds.clear();
  state.mdChangeCursor = -1;
  state.expandedFullFiles.clear();
  state.globalSearchResults = [];
  state.globalSearchRanQuery = '';
  state.globalSearchError = '';
  state.draft = null;
  renderAll();
  try {
    const res = await callTool<{ summary: DiffSummary; comments: ReviewComment[] }>(
      'app_get_diff_summary',
      {
        repoPath: state.selectedRepo,
        baseRef: state.baseRef,
        headRef: state.headRef,
        diffMode: state.diffMode,
        commitSha: state.diffMode === 'commit' ? state.commitSha || undefined : undefined,
        conversationId: state.conversationId || undefined,
        scopeKey: state.scopeKey || undefined,
      }
    );
    state.summary = res.summary;
    state.commitSha = res.summary.commitSha || '';
    state.comments = res.comments || [];
    state.viewedFiles = new Set(res.summary.viewedFiles || []);
    state.loadingSummary = false;
    state.lastSyncFingerprint = '';
    if (res.summary.files.length > 0) {
      const keep = res.summary.files.some((f) => f.filePath === state.selectedFile);
      state.selectedFile = keep ? state.selectedFile : res.summary.files[0].filePath;
      renderAll();
      await loadActiveFileView(state.selectedFile);
    } else {
      state.selectedFile = '';
      renderAll();
    }
    captureCurrentFingerprint();
  } catch (e) {
    state.loadingSummary = false;
    state.error = e instanceof Error ? e.message : String(e);
    renderAll();
  }
}

async function captureCurrentFingerprint() {
  if (!state.selectedRepo || !state.baseRef || !state.headRef) return;
  try {
    const res = await callTool<{ fingerprint?: string }>('app_check_sync', {
      repoPath: state.selectedRepo,
      baseRef: state.baseRef,
      headRef: state.headRef,
      diffMode: state.diffMode,
      commitSha: state.diffMode === 'commit' ? state.commitSha || undefined : undefined,
    });
    if (res.fingerprint) state.lastSyncFingerprint = res.fingerprint;
  } catch {
    // ignore
  }
}

async function silentRefreshDiff(newFingerprint: string) {
  if (!state.selectedRepo || !state.baseRef || !state.headRef) return;
  try {
    const res = await callTool<{ summary: DiffSummary; comments: ReviewComment[] }>(
      'app_get_diff_summary',
      {
        repoPath: state.selectedRepo,
        baseRef: state.baseRef,
        headRef: state.headRef,
        diffMode: state.diffMode,
        commitSha: state.diffMode === 'commit' ? state.commitSha || undefined : undefined,
        conversationId: state.conversationId || undefined,
        scopeKey: state.scopeKey || undefined,
      }
    );

    // Abort applying if user started typing a comment or opened a picker while we fetched
    if (state.draft !== null || state.openPicker !== null) return;

    state.lastSyncFingerprint = newFingerprint;
    state.summary = res.summary;
    state.commitSha = res.summary.commitSha || '';
    state.comments = res.comments || [];
    state.viewedFiles = new Set(res.summary.viewedFiles || []);
    state.fileDiffCache.clear();
    state.mdPreviewCache.clear();

    const prevFile = state.selectedFile;
    if (res.summary.files.length > 0) {
      const keep = res.summary.files.some((f) => f.filePath === prevFile);
      state.selectedFile = keep ? prevFile : res.summary.files[0].filePath;
      const fp = state.selectedFile;
      const fileInfo = res.summary.files.find((f) => f.filePath === fp);

      // Prefetch active file silently before re-rendering so there is zero blank flash
      if (isMarkdownFile(fp) && state.mdViewMode === 'preview') {
        const preview = await callTool<MarkdownPreviewResult>('app_get_markdown_preview', {
          repoPath: state.selectedRepo,
          baseRef: state.baseRef,
          headRef: state.headRef,
          diffMode: state.diffMode,
          commitSha: state.diffMode === 'commit' ? state.commitSha || undefined : undefined,
          filePath: fp,
          oldPath: fileInfo?.oldPath,
          status: fileInfo?.status,
        });
        state.mdPreviewCache.set(mdPreviewCacheKey(fp), preview);
      } else {
        const diff = await callTool<FileDiff>('app_get_file_diff', {
          repoPath: state.selectedRepo,
          baseRef: state.baseRef,
          headRef: state.headRef,
          diffMode: state.diffMode,
          commitSha: state.diffMode === 'commit' ? state.commitSha || undefined : undefined,
          filePath: fp,
          oldPath: fileInfo?.oldPath,
          status: fileInfo?.status,
          contextLines: effectiveContextForFile(fp),
          ignoreWhitespace: state.ignoreWhitespace,
        });
        state.fileDiffCache.set(diffCacheKey(fp), diff);
      }
    } else {
      state.selectedFile = '';
    }

    if (state.draft !== null || state.openPicker !== null) return;
    renderHeader();
    renderSidebar();
    renderDiffPane();
    renderReviewBar();
    showToast(state.isZh ? '已自动同步最新修改' : 'Synced latest changes');
  } catch {
    // Ignore transient git lock errors while an agent is mid-write; next tick will retry
  }
}

async function pollForRepoChanges() {
  if (
    !state.autoSync ||
    state.syncInFlight ||
    document.hidden ||
    !state.selectedRepo ||
    !state.baseRef ||
    !state.headRef ||
    state.loadingSummary ||
    state.loadingFile ||
    state.loadingMdPreview ||
    state.draft !== null ||
    state.openPicker !== null ||
    state.customPathOpen
  ) {
    return;
  }

  state.syncInFlight = true;
  try {
    const res = await callTool<{ fingerprint?: string }>('app_check_sync', {
      repoPath: state.selectedRepo,
      baseRef: state.baseRef,
      headRef: state.headRef,
      diffMode: state.diffMode,
      commitSha: state.diffMode === 'commit' ? state.commitSha || undefined : undefined,
    });
    const fp = res.fingerprint || '';
    if (!fp) return;
    if (!state.lastSyncFingerprint) {
      state.lastSyncFingerprint = fp;
      return;
    }
    if (fp !== state.lastSyncFingerprint) {
      await silentRefreshDiff(fp);
    }
  } catch {
    // Ignore transient errors
  } finally {
    state.syncInFlight = false;
  }
}

async function loadMarkdownPreview(filePath: string) {
  if (!filePath || !state.summary) return;
  const key = mdPreviewCacheKey(filePath);
  if (state.mdPreviewCache.has(key)) {
    renderDiffPane();
    return;
  }
  const fileInfo = state.summary.files.find((f) => f.filePath === filePath);
  state.loadingMdPreview = true;
  renderDiffPane();
  try {
    const preview = await callTool<MarkdownPreviewResult>('app_get_markdown_preview', {
      repoPath: state.selectedRepo,
      baseRef: state.baseRef,
      headRef: state.headRef,
      diffMode: state.diffMode,
      commitSha: state.diffMode === 'commit' ? state.commitSha || undefined : undefined,
      filePath,
      oldPath: fileInfo?.oldPath,
      status: fileInfo?.status,
    });
    state.mdPreviewCache.set(key, preview);
  } catch (e) {
    state.mdPreviewCache.set(key, {
      filePath,
      absPath: `${state.selectedRepo}/${filePath}`,
      error: e instanceof Error ? e.message : String(e),
      counts: { added: 0, deleted: 0, modified: 0 },
      blocks: [],
    });
  } finally {
    state.loadingMdPreview = false;
    renderDiffPane();
  }
}

async function loadActiveFileView(filePath: string) {
  if (!filePath) return;
  if (isMarkdownFile(filePath) && state.mdViewMode === 'preview') {
    await loadMarkdownPreview(filePath);
  } else {
    await loadFileDiff(filePath);
  }
}

async function loadFileDiff(filePath: string) {
  if (!filePath || !state.summary) return;
  const key = diffCacheKey(filePath);
  if (state.fileDiffCache.has(key)) {
    renderDiffPane();
    return;
  }
  const fileInfo = state.summary.files.find((f) => f.filePath === filePath);
  state.loadingFile = true;
  renderDiffPane();
  try {
    const diff = await callTool<FileDiff>('app_get_file_diff', {
      repoPath: state.selectedRepo,
      baseRef: state.baseRef,
      headRef: state.headRef,
      diffMode: state.diffMode,
      commitSha: state.diffMode === 'commit' ? state.commitSha || undefined : undefined,
      filePath,
      oldPath: fileInfo?.oldPath,
      status: fileInfo?.status,
      contextLines: effectiveContextForFile(filePath),
      ignoreWhitespace: state.ignoreWhitespace,
    });
    state.fileDiffCache.set(key, diff);
  } catch (e) {
    state.fileDiffCache.set(key, {
      filePath,
      absPath: `${state.selectedRepo}/${filePath}`,
      status: fileInfo?.status || 'M',
      isBinary: false,
      error: e instanceof Error ? e.message : String(e),
      totalNewLines: 0,
      hunks: [],
    });
  } finally {
    state.loadingFile = false;
    renderDiffPane();
  }
}

async function expandGap(
  filePath: string,
  hunkIndex: number,
  direction: 'before' | 'after',
  count: number
) {
  const key = diffCacheKey(filePath);
  const diff = state.fileDiffCache.get(key);
  if (!diff) return;

  let startNewLine = 1;
  let endNewLine = 1;
  let oldLineOffset = 0;

  if (direction === 'before') {
    const hunk = diff.hunks[hunkIndex];
    const prevHunk = hunkIndex > 0 ? diff.hunks[hunkIndex - 1] : null;
    const minNew = prevHunk ? prevHunk.newStart + prevHunk.newLines : 1;
    endNewLine = hunk.newStart - 1;
    startNewLine = Math.max(minNew, endNewLine - count + 1);
    oldLineOffset = hunk.oldStart - hunk.newStart;
    if (startNewLine > endNewLine) return;

    const res = await callTool<{ lines: DiffLine[] }>('app_expand_context', {
      repoPath: state.selectedRepo,
      headRef: state.headRef,
      diffMode: state.diffMode,
      commitSha: state.diffMode === 'commit' ? state.commitSha || undefined : undefined,
      filePath,
      startNewLine,
      endNewLine,
      oldLineOffset,
    });
    if (res.lines.length > 0) {
      hunk.lines = [...res.lines, ...hunk.lines];
      hunk.newStart = startNewLine;
      hunk.newLines += res.lines.length;
      hunk.oldStart = Math.max(1, hunk.oldStart - res.lines.length);
      hunk.oldLines += res.lines.length;
      renderDiffPane();
    }
  } else {
    const hunk = diff.hunks[hunkIndex];
    startNewLine = hunk.newStart + hunk.newLines;
    endNewLine = Math.min(diff.totalNewLines, startNewLine + count - 1);
    const lastLine = hunk.lines[hunk.lines.length - 1];
    oldLineOffset =
      lastLine && lastLine.oldLine !== null && lastLine.newLine !== null
        ? lastLine.oldLine - lastLine.newLine
        : hunk.oldStart + hunk.oldLines - (hunk.newStart + hunk.newLines);
    if (startNewLine > endNewLine) return;

    const res = await callTool<{ lines: DiffLine[] }>('app_expand_context', {
      repoPath: state.selectedRepo,
      headRef: state.headRef,
      diffMode: state.diffMode,
      commitSha: state.diffMode === 'commit' ? state.commitSha || undefined : undefined,
      filePath,
      startNewLine,
      endNewLine,
      oldLineOffset,
    });
    if (res.lines.length > 0) {
      hunk.lines = [...hunk.lines, ...res.lines];
      hunk.newLines += res.lines.length;
      hunk.oldLines += res.lines.length;
      renderDiffPane();
    }
  }
}

async function syncContextIfAttached() {
  if (!state.attachedToChat || !state.canUpdateContext) return;
  const openComments = state.comments.filter((c) => c.status !== 'sent');
  if (openComments.length === 0) {
    await app.updateModelContext({ content: [] });
    state.attachedToChat = false;
  } else {
    const text = formatCommentsForAgent(openComments);
    await app.updateModelContext({ content: [{ type: 'text', text }] });
  }
  renderReviewBar();
}

async function saveDraftComment(body: string) {
  if (!state.draft || !body.trim()) return;
  const d = state.draft;
  const snippet =
    d.overrideSnippet ?? extractCodeSnippet(d.filePath, d.side, d.startLine, d.endLine);
  const res = await callTool<{ comments: ReviewComment[] }>('app_save_comment', {
    id: d.editingId,
    repoPath: state.selectedRepo,
    baseRef: state.baseRef,
    headRef: state.headRef,
    diffMode: state.diffMode,
    commitSha: state.diffMode === 'commit' ? state.commitSha || undefined : undefined,
    filePath: d.filePath,
    side: d.side,
    startLine: d.startLine,
    endLine: d.endLine,
    codeSnippet: snippet,
    body: body.trim(),
  });
  state.comments = res.comments || [];
  state.draft = null;
  renderSidebar();
  renderDiffPane();
  renderReviewBar();
  renderDrawer();
  await syncContextIfAttached();
  showToast('Comment saved');
}

async function deleteCommentById(id: string) {
  const res = await callTool<{ comments: ReviewComment[] }>('app_delete_comment', {
    repoPath: state.selectedRepo,
    baseRef: state.baseRef,
    headRef: state.headRef,
    diffMode: state.diffMode,
    commitSha: state.diffMode === 'commit' ? state.commitSha || undefined : undefined,
    id,
    action: 'delete_one',
  });
  state.comments = res.comments || [];
  renderSidebar();
  renderDiffPane();
  renderReviewBar();
  renderDrawer();
  await syncContextIfAttached();
}

async function clearAllScopeComments() {
  const res = await callTool<{ comments: ReviewComment[] }>('app_delete_comment', {
    repoPath: state.selectedRepo,
    baseRef: state.baseRef,
    headRef: state.headRef,
    diffMode: state.diffMode,
    commitSha: state.diffMode === 'commit' ? state.commitSha || undefined : undefined,
    action: 'clear_scope',
  });
  state.comments = res.comments || [];
  if (state.attachedToChat && state.canUpdateContext) {
    await app.updateModelContext({ content: [] });
    state.attachedToChat = false;
  }
  renderSidebar();
  renderDiffPane();
  renderReviewBar();
  renderDrawer();
  showToast('Cleared comments');
}

async function attachCommentsToChat() {
  const openComments = state.comments.filter((c) => c.status !== 'sent');
  const list = openComments.length > 0 ? openComments : state.comments;
  if (list.length === 0) return;
  if (!state.canUpdateContext) {
    showToast('Attach unavailable in this surface');
    return;
  }
  if (state.attachedToChat) {
    await app.updateModelContext({ content: [] });
    state.attachedToChat = false;
    renderReviewBar();
    showToast('Detached from chat');
    return;
  }
  const text = formatCommentsForAgent(list);
  await app.updateModelContext({ content: [{ type: 'text', text }] });
  state.attachedToChat = true;
  renderReviewBar();
  showToast(`Attached ${list.length} comment(s) to next message`);
}

async function sendCommentsToAgent() {
  const openComments = state.comments.filter((c) => c.status !== 'sent');
  const list = openComments.length > 0 ? openComments : state.comments;
  if (list.length === 0) return;
  if (!state.canMessage) {
    showToast('Send unavailable in this surface');
    return;
  }
  const text = formatCommentsForAgent(list);
  try {
    const res = await app.sendMessage({
      role: 'user',
      content: [{ type: 'text', text }],
    });
    if (res?.isError) {
      showToast('Host rejected message');
      return;
    }
    if (state.attachedToChat && state.canUpdateContext) {
      await app.updateModelContext({ content: [] });
      state.attachedToChat = false;
    }
    const upd = await callTool<{ comments: ReviewComment[] }>('app_delete_comment', {
      repoPath: state.selectedRepo,
      baseRef: state.baseRef,
      headRef: state.headRef,
      diffMode: state.diffMode,
      commitSha: state.diffMode === 'commit' ? state.commitSha || undefined : undefined,
      action: 'mark_sent',
    });
    state.comments = upd.comments || [];
    state.drawerOpen = false;
    renderSidebar();
    renderDiffPane();
    renderReviewBar();
    renderDrawer();
    showToast(`Sent ${list.length} comment(s) to conversation`);
  } catch (e) {
    showToast(`Send failed: ${e instanceof Error ? e.message : String(e)}`);
  }
}

async function copyCommentsToClipboard() {
  const openComments = state.comments.filter((c) => c.status !== 'sent');
  const list = openComments.length > 0 ? openComments : state.comments;
  if (list.length === 0) return;
  const text = formatCommentsForAgent(list);
  try {
    await navigator.clipboard.writeText(text);
    showToast('Copied Markdown prompt');
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    showToast('Copied Markdown prompt');
  }
}

function toFileUri(absPath: string): string {
  const normalized = absPath.replace(/\\/g, '/');
  const encoded = encodeURI(normalized).replace(/#/g, '%23').replace(/\?/g, '%3F');
  return encoded.startsWith('/') ? `file://${encoded}` : `file:///${encoded}`;
}

async function openFileInAntigravity(absPath: string) {
  try {
    const res = await app.request(
      {
        method: 'com.google.antigravity/toggle-aux-pane',
        params: { tabType: 'fileView', uri: toFileUri(absPath) },
      },
      z.object({ isError: z.boolean().optional() }).passthrough()
    );
    if (res?.isError) showToast('Could not open file tab');
  } catch {
    showToast('File view action unsupported here');
  }
}

async function toggleFileViewed(filePath: string) {
  const next = !state.viewedFiles.has(filePath);
  if (next) state.viewedFiles.add(filePath);
  else state.viewedFiles.delete(filePath);
  renderSidebar();
  renderDiffPane();
  try {
    await callTool('app_toggle_viewed', {
      repoPath: state.selectedRepo,
      baseRef: state.baseRef,
      headRef: state.headRef,
      diffMode: state.diffMode,
      commitSha: state.diffMode === 'commit' ? state.commitSha || undefined : undefined,
      filePath,
      viewed: next,
    });
  } catch {
    // ignore
  }
}

function applySidebarWidth() {
  const sidebar = document.getElementById('sidebar');
  const resizer = document.getElementById('sidebar-resizer');
  if (sidebar) {
    sidebar.style.width = `${state.sidebarWidth}px`;
  }
  if (resizer) {
    resizer.classList.toggle('collapsed', !state.sidebarOpen);
  }
}

function setupSidebarResizer() {
  const resizer = document.getElementById('sidebar-resizer');
  const sidebar = document.getElementById('sidebar');
  if (!resizer || !sidebar) return;

  let dragging = false;
  let startX = 0;
  let startWidth = state.sidebarWidth;

  const clampWidth = (w: number) => {
    const maxW = Math.max(260, Math.min(680, Math.floor(window.innerWidth * 0.65)));
    return Math.max(170, Math.min(maxW, Math.round(w)));
  };

  resizer.addEventListener('pointerdown', (ev) => {
    if (ev.button !== 0) return;
    ev.preventDefault();
    dragging = true;
    startX = ev.clientX;
    startWidth = sidebar.getBoundingClientRect().width || state.sidebarWidth;
    resizer.classList.add('dragging');
    document.body.classList.add('resizing');
    resizer.setPointerCapture(ev.pointerId);
  });

  resizer.addEventListener('pointermove', (ev) => {
    if (!dragging) return;
    const nextW = clampWidth(startWidth + (ev.clientX - startX));
    state.sidebarWidth = nextW;
    sidebar.style.width = `${nextW}px`;
  });

  const finishDrag = (ev: PointerEvent) => {
    if (!dragging) return;
    dragging = false;
    resizer.classList.remove('dragging');
    document.body.classList.remove('resizing');
    try {
      resizer.releasePointerCapture(ev.pointerId);
    } catch {
      // ignore
    }
    callTool('app_save_prefs', { sidebarWidth: state.sidebarWidth }).catch(() => {});
  };

  resizer.addEventListener('pointerup', finishDrag);
  resizer.addEventListener('pointercancel', finishDrag);

  resizer.addEventListener('dblclick', () => {
    state.sidebarWidth = 245;
    applySidebarWidth();
    callTool('app_save_prefs', { sidebarWidth: state.sidebarWidth }).catch(() => {});
  });
}

// Rendering
function renderShell() {
  const root = document.getElementById('app')!;
  root.innerHTML = `
    <div class="header" id="header"></div>
    <div class="workspace">
      <aside class="sidebar" id="sidebar"></aside>
      <div class="sidebar-resizer" id="sidebar-resizer" title="Drag to resize · Double-click to reset"></div>
      <div class="diff-pane">
        <div id="search-host"></div>
        <main class="diff-pane" id="diff-pane"></main>
      </div>
    </div>
    <div class="review-bar" id="review-bar"></div>
    <div class="drawer-backdrop" id="drawer-backdrop">
      <div class="drawer" id="drawer"></div>
    </div>
  `;
  applySidebarWidth();
  setupSidebarResizer();
}

// --- In-file & Global Diff Search ---
function clearInFileHighlights(container: Element) {
  const marks = container.querySelectorAll('mark.search-hit');
  marks.forEach((m) => {
    const parent = m.parentNode;
    if (!parent) return;
    parent.replaceChild(document.createTextNode(m.textContent || ''), m);
    parent.normalize();
  });
}

function updateSearchCountBadge() {
  const el = document.getElementById('search-count');
  if (!el) return;
  if (!state.searchQuery.trim()) {
    el.textContent = '';
    return;
  }
  if (state.searchScope === 'file') {
    el.textContent =
      state.searchHitCount > 0
        ? `${state.searchHitIndex + 1} / ${state.searchHitCount}`
        : '0 / 0';
  } else {
    el.textContent = state.globalSearchLoading
      ? '...'
      : `${state.globalSearchResults.length}${state.globalSearchTruncated ? '+' : ''} hits`;
  }
}

function applyInFileSearchHighlights(scrollToActive: boolean) {
  const container = document.getElementById('diff-scroll');
  if (!container) return;
  clearInFileHighlights(container);

  const rawQuery = state.searchQuery;
  if (!state.searchOpen || !rawQuery) {
    state.searchHitCount = 0;
    state.searchHitIndex = 0;
    updateSearchCountBadge();
    return;
  }

  const needle = state.searchCaseSensitive ? rawQuery : rawQuery.toLowerCase();
  const qLen = rawQuery.length;
  const cells = container.querySelectorAll('.code-cell, .md-block-content');
  const hitGroups: HTMLElement[][] = [];

  cells.forEach((cell) => {
    const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
    const segments: { node: Text; start: number; end: number; text: string }[] = [];
    let fullText = '';
    let cur = walker.nextNode();
    while (cur) {
      const parentEl = cur.parentElement;
      if (
        !parentEl?.classList.contains('diff-sign') &&
        !parentEl?.closest('.katex') &&
        !parentEl?.closest('.md-mermaid-box') &&
        cur.nodeValue
      ) {
        const text = cur.nodeValue;
        const start = fullText.length;
        fullText += text;
        segments.push({ node: cur as Text, start, end: fullText.length, text });
      }
      cur = walker.nextNode();
    }

    if (segments.length === 0) return;

    // Find all match ranges across the concatenated cell text (handles spans like .word-add / .tok-kw)
    const hay = state.searchCaseSensitive ? fullText : fullText.toLowerCase();
    const ranges: { start: number; end: number; groupIdx: number }[] = [];
    let idx = hay.indexOf(needle);
    while (idx !== -1) {
      const groupIdx = hitGroups.length;
      hitGroups.push([]);
      ranges.push({ start: idx, end: idx + qLen, groupIdx });
      idx = hay.indexOf(needle, idx + qLen);
    }

    if (ranges.length === 0) return;

    // Map each match range back onto the overlapping Text nodes
    let rIdx = 0;
    for (const seg of segments) {
      while (rIdx < ranges.length && ranges[rIdx].end <= seg.start) rIdx++;
      if (rIdx >= ranges.length || ranges[rIdx].start >= seg.end) continue;

      const frag = document.createDocumentFragment();
      let cursor = seg.start;
      let k = rIdx;
      while (k < ranges.length && ranges[k].start < seg.end) {
        const r = ranges[k];
        const mStart = Math.max(seg.start, r.start);
        const mEnd = Math.min(seg.end, r.end);
        if (mStart > cursor) {
          frag.appendChild(document.createTextNode(seg.text.slice(cursor - seg.start, mStart - seg.start)));
        }
        if (mEnd > mStart) {
          const mark = document.createElement('mark');
          mark.className = 'search-hit';
          mark.setAttribute('data-hit-idx', String(r.groupIdx));
          mark.textContent = seg.text.slice(mStart - seg.start, mEnd - seg.start);
          frag.appendChild(mark);
          hitGroups[r.groupIdx].push(mark);
        }
        cursor = mEnd;
        if (r.end <= seg.end) k++;
        else break;
      }
      if (cursor < seg.end) {
        frag.appendChild(document.createTextNode(seg.text.slice(cursor - seg.start)));
      }
      seg.node.parentNode?.replaceChild(frag, seg.node);
    }
  });

  state.searchHitCount = hitGroups.length;
  if (hitGroups.length > 0) {
    if (state.searchHitIndex >= hitGroups.length) state.searchHitIndex = 0;
    if (state.searchHitIndex < 0) state.searchHitIndex = hitGroups.length - 1;
    const activeGroup = hitGroups[state.searchHitIndex];
    for (const m of activeGroup) m.classList.add('active');
    if (scrollToActive && activeGroup[0]) {
      activeGroup[0].scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  } else {
    state.searchHitIndex = 0;
  }
  updateSearchCountBadge();
}

function stepInFileSearch(delta: number) {
  const container = document.getElementById('diff-scroll');
  if (!container || state.searchHitCount === 0) return;
  container
    .querySelectorAll(`mark.search-hit[data-hit-idx="${state.searchHitIndex}"]`)
    .forEach((m) => m.classList.remove('active'));
  state.searchHitIndex = (state.searchHitIndex + delta + state.searchHitCount) % state.searchHitCount;
  const activeMarks = Array.from(
    container.querySelectorAll(`mark.search-hit[data-hit-idx="${state.searchHitIndex}"]`)
  ) as HTMLElement[];
  for (const m of activeMarks) m.classList.add('active');
  activeMarks[0]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  updateSearchCountBadge();
}

async function runGlobalSearch() {
  const q = state.searchQuery.trim();
  if (!q || !state.selectedRepo || !state.baseRef || !state.headRef) {
    state.globalSearchResults = [];
    state.globalSearchTruncated = false;
    state.globalSearchError = '';
    state.globalSearchRanQuery = '';
    renderGlobalResultsOnly();
    updateSearchCountBadge();
    return;
  }
  state.globalSearchLoading = true;
  state.globalSearchError = '';
  renderGlobalResultsOnly();
  updateSearchCountBadge();
  try {
    const res = await callTool<{ matches: SearchMatch[]; truncated: boolean }>('app_search_diff', {
      repoPath: state.selectedRepo,
      baseRef: state.baseRef,
      headRef: state.headRef,
      diffMode: state.diffMode,
      commitSha: state.diffMode === 'commit' ? state.commitSha || undefined : undefined,
      query: q,
      caseSensitive: state.searchCaseSensitive,
      maxResults: 200,
    });
    state.globalSearchResults = res.matches || [];
    state.globalSearchTruncated = Boolean(res.truncated);
    state.globalSearchRanQuery = q;
  } catch (e) {
    state.globalSearchError = e instanceof Error ? e.message : String(e);
    state.globalSearchResults = [];
  } finally {
    state.globalSearchLoading = false;
    renderGlobalResultsOnly();
    updateSearchCountBadge();
  }
}

function highlightSnippetHtml(content: string, query: string, caseSensitive: boolean): string {
  if (!query) return esc(content);
  const hay = caseSensitive ? content : content.toLowerCase();
  const needle = caseSensitive ? query : query.toLowerCase();
  const idx = hay.indexOf(needle);
  if (idx === -1) return esc(content);
  return (
    esc(content.slice(0, idx)) +
    `<mark class="search-hit">${esc(content.slice(idx, idx + query.length))}</mark>` +
    esc(content.slice(idx + query.length))
  );
}

function renderGlobalResultsOnly() {
  const box = document.getElementById('global-results-host');
  if (!box) return;
  if (!state.searchOpen || state.searchScope !== 'all') {
    box.innerHTML = '';
    return;
  }
  if (state.globalSearchLoading) {
    box.innerHTML = `<div class="global-results"><div class="global-results-meta">${
      state.isZh ? '正在搜索全部变更文件…' : 'Searching across all changed files…'
    }</div></div>`;
    return;
  }
  if (state.globalSearchError) {
    box.innerHTML = `<div class="global-results"><div class="global-results-meta" style="color:var(--danger-text)">${esc(
      state.globalSearchError
    )}</div></div>`;
    return;
  }
  if (!state.globalSearchRanQuery) {
    box.innerHTML = '';
    return;
  }
  if (state.globalSearchResults.length === 0) {
    box.innerHTML = `<div class="global-results"><div class="global-results-meta">${
      state.isZh
        ? `在全部变更文件中未找到 "${esc(state.globalSearchRanQuery)}"`
        : `No matches for "${esc(state.globalSearchRanQuery)}" across changed files`
    }</div></div>`;
    return;
  }

  const byFile = new Map<string, SearchMatch[]>();
  for (const m of state.globalSearchResults) {
    const arr = byFile.get(m.filePath) || [];
    arr.push(m);
    byFile.set(m.filePath, arr);
  }

  const parts: string[] = [
    `<div class="global-results-meta">${state.globalSearchResults.length}${
      state.globalSearchTruncated ? '+' : ''
    } ${state.isZh ? '处命中，分布在' : 'matches across'} ${byFile.size} ${
      state.isZh ? '个文件（点击跳转）' : 'file(s) — click to jump'
    }</div>`,
  ];

  for (const [fp, hits] of byFile.entries()) {
    parts.push(`<div class="global-file-group">${esc(fp)} (${hits.length})</div>`);
    for (const h of hits) {
      const side: 'new' | 'old' = h.lineType === 'del' ? 'old' : 'new';
      const lineNum = side === 'old' ? h.oldLine : h.newLine;
      const sign = h.lineType === 'add' ? '+' : h.lineType === 'del' ? '-' : ' ';
      parts.push(`
        <div class="global-hit-row" data-jump-file="${esc(fp)}" data-jump-side="${side}" data-jump-line="${
          lineNum ?? ''
        }">
          <span class="global-hit-line">${lineNum ?? ''}</span>
          <span class="global-hit-type t-${h.lineType}">${sign}</span>
          <span class="global-hit-code">${highlightSnippetHtml(
            h.content,
            state.globalSearchRanQuery,
            state.searchCaseSensitive
          )}</span>
        </div>
      `);
    }
  }

  box.innerHTML = `<div class="global-results">${parts.join('')}</div>`;
  box.querySelectorAll('.global-hit-row').forEach((row) => {
    row.addEventListener('click', async () => {
      const fp = row.getAttribute('data-jump-file');
      const side = (row.getAttribute('data-jump-side') as 'new' | 'old') || 'new';
      const ln = parseInt(row.getAttribute('data-jump-line') || '', 10);
      if (!fp) return;
      if (!Number.isNaN(ln)) {
        state.pendingJump = { filePath: fp, side, line: ln };
      }
      state.selectedFile = fp;
      state.draft = null;
      renderSidebar();
      await loadFileDiff(fp);
    });
  });
}

function renderSearchBar() {
  const host = document.getElementById('search-host');
  if (!host) return;
  if (!state.searchOpen) {
    host.innerHTML = '';
    const scrollEl = document.getElementById('diff-scroll');
    if (scrollEl) clearInFileHighlights(scrollEl);
    return;
  }

  const placeholder =
    state.searchScope === 'file'
      ? state.isZh
        ? '在当前文件 Diff 中搜索… (Enter 下一个, Shift+Enter 上一个)'
        : 'Find in this file diff… (Enter next, Shift+Enter prev)'
      : state.isZh
        ? '搜索全部变更文件 Diff… (回车执行搜索)'
        : 'Search across all changed files… (press Enter)';

  host.innerHTML = `
    <div class="search-bar">
      <div class="search-bar-row">
        <div class="view-seg" title="Search scope">
          <button id="btn-scope-file" class="${state.searchScope === 'file' ? 'active' : ''}">${
            state.isZh ? '当前文件' : 'This File'
          }</button>
          <button id="btn-scope-all" class="${state.searchScope === 'all' ? 'active' : ''}">${
            state.isZh ? '全部变更' : 'All Files'
          }</button>
        </div>
        <div class="search-input-wrap">
          <input type="text" id="search-input" value="${esc(state.searchQuery)}" placeholder="${esc(
            placeholder
          )}" />
        </div>
        <button class="btn btn-icon ${state.searchCaseSensitive ? 'btn-active' : ''}" id="btn-search-case" title="Match case">Aa</button>
        ${
          state.searchScope === 'file'
            ? `<span class="search-count" id="search-count"></span>
               <button class="btn btn-icon" id="btn-search-prev" title="Previous match (Shift+Enter)">↑</button>
               <button class="btn btn-icon" id="btn-search-next" title="Next match (Enter)">↓</button>`
            : `<button class="btn btn-primary" id="btn-search-run">${
                state.isZh ? '搜索' : 'Search'
              }</button>
               <span class="search-count" id="search-count"></span>`
        }
        <button class="btn btn-icon" id="btn-search-close" title="Close search (Esc)">×</button>
      </div>
      <div id="global-results-host"></div>
    </div>
  `;

  const input = host.querySelector('#search-input') as HTMLInputElement | null;
  input?.addEventListener('input', () => {
    state.searchQuery = input.value;
    state.searchHitIndex = 0;
    if (state.searchScope === 'file') {
      applyInFileSearchHighlights(true);
    }
  });
  input?.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') {
      state.searchOpen = false;
      renderSearchBar();
      renderHeader();
    } else if (ev.key === 'Enter') {
      ev.preventDefault();
      if (state.searchScope === 'file') {
        stepInFileSearch(ev.shiftKey ? -1 : 1);
      } else {
        runGlobalSearch();
      }
    }
  });

  host.querySelector('#btn-scope-file')?.addEventListener('click', () => {
    state.searchScope = 'file';
    renderSearchBar();
    applyInFileSearchHighlights(true);
    (document.getElementById('search-input') as HTMLInputElement | null)?.focus();
  });

  host.querySelector('#btn-scope-all')?.addEventListener('click', () => {
    state.searchScope = 'all';
    renderSearchBar();
    if (state.searchQuery.trim() && state.globalSearchRanQuery !== state.searchQuery.trim()) {
      runGlobalSearch();
    }
    (document.getElementById('search-input') as HTMLInputElement | null)?.focus();
  });

  host.querySelector('#btn-search-case')?.addEventListener('click', () => {
    state.searchCaseSensitive = !state.searchCaseSensitive;
    renderSearchBar();
    if (state.searchScope === 'file') {
      applyInFileSearchHighlights(true);
    } else if (state.searchQuery.trim()) {
      runGlobalSearch();
    }
    (document.getElementById('search-input') as HTMLInputElement | null)?.focus();
  });

  host.querySelector('#btn-search-prev')?.addEventListener('click', () => stepInFileSearch(-1));
  host.querySelector('#btn-search-next')?.addEventListener('click', () => stepInFileSearch(1));
  host.querySelector('#btn-search-run')?.addEventListener('click', () => runGlobalSearch());
  host.querySelector('#btn-search-close')?.addEventListener('click', () => {
    state.searchOpen = false;
    renderSearchBar();
    renderHeader();
  });

  renderGlobalResultsOnly();
  updateSearchCountBadge();
}

function openSearch(scope?: 'file' | 'all') {
  state.searchOpen = true;
  if (scope) state.searchScope = scope;
  renderSearchBar();
  renderHeader();
  const inp = document.getElementById('search-input') as HTMLInputElement | null;
  if (inp) {
    inp.focus();
    inp.select();
  }
  if (state.searchScope === 'file' && state.searchQuery) {
    applyInFileSearchHighlights(true);
  }
}

function applyPendingJump() {
  const target = state.pendingJump;
  if (!target || target.filePath !== state.selectedFile) return;
  const container = document.getElementById('diff-scroll');
  if (!container) return;
  const cell = container.querySelector(
    `.num-cell[data-side="${target.side}"][data-line="${target.line}"]`
  );
  const row = cell?.closest('tr.diff-row') as HTMLElement | null;
  if (row) {
    state.pendingJump = null;
    row.scrollIntoView({ behavior: 'smooth', block: 'center' });
    row.classList.remove('jump-flash');
    void row.offsetWidth;
    row.classList.add('jump-flash');
  }
}

function renderRefPopoverHtml(which: 'base' | 'head'): string {
  if (state.openPicker !== which) return '';
  const q = state.pickerQuery.trim().toLowerCase();
  const currentVal = which === 'base' ? state.baseRef : state.headRef;

  const filterList = (items: RefItem[]) =>
    q ? items.filter((i) => i.name.toLowerCase().includes(q) || i.sha.toLowerCase().includes(q)) : items;

  const locals = filterList(state.refs?.localBranches || []);
  const remotes = filterList(state.refs?.remoteBranches || []);
  const tags = filterList(state.refs?.tags || []);

  const sections: string[] = [];

  if (which === 'head' && (!q || 'working tree'.includes(q))) {
    const active = state.diffMode === 'working' || currentVal === WORKING_REF ? 'active' : '';
    sections.push(`
      <div class="ref-group-label">Working Tree</div>
      <div class="ref-option ${active}" data-pick-which="head" data-pick-val="${WORKING_REF}">
        <span class="ref-option-name">Working Tree</span>
        <span class="ref-option-meta">uncommitted</span>
      </div>
    `);
  }

  if (locals.length > 0) {
    sections.push(`<div class="ref-group-label">Local Branches</div>`);
    for (const b of locals.slice(0, 40)) {
      const active = b.name === currentVal ? 'active' : '';
      sections.push(`
        <div class="ref-option ${active}" data-pick-which="${which}" data-pick-val="${esc(b.name)}">
          <span class="ref-option-name" title="${esc(b.name)}">${esc(b.name)}</span>
          <span class="ref-option-meta">${esc(b.sha)}</span>
        </div>
      `);
    }
  }

  if (remotes.length > 0) {
    sections.push(`<div class="ref-group-label">Remote Branches</div>`);
    for (const b of remotes.slice(0, 40)) {
      const active = b.name === currentVal ? 'active' : '';
      sections.push(`
        <div class="ref-option ${active}" data-pick-which="${which}" data-pick-val="${esc(b.name)}">
          <span class="ref-option-name" title="${esc(b.name)}">${esc(b.name)}</span>
          <span class="ref-option-meta">${esc(b.sha)}</span>
        </div>
      `);
    }
  }

  if (tags.length > 0) {
    sections.push(`<div class="ref-group-label">Tags</div>`);
    for (const t of tags.slice(0, 15)) {
      const active = t.name === currentVal ? 'active' : '';
      sections.push(`
        <div class="ref-option ${active}" data-pick-which="${which}" data-pick-val="${esc(t.name)}">
          <span class="ref-option-name" title="${esc(t.name)}">${esc(t.name)}</span>
          <span class="ref-option-meta">${esc(t.sha)}</span>
        </div>
      `);
    }
  }

  const trimmed = state.pickerQuery.trim();
  const exactMatch =
    locals.some((b) => b.name === trimmed) ||
    remotes.some((b) => b.name === trimmed) ||
    tags.some((t) => t.name === trimmed);

  if (trimmed && !exactMatch) {
    sections.unshift(`
      <div class="ref-group-label">Custom Ref / Commit</div>
      <div class="ref-option" data-pick-which="${which}" data-pick-val="${esc(trimmed)}">
        <span class="ref-option-name">Use "${esc(trimmed)}"</span>
        <span class="ref-option-meta">Enter</span>
      </div>
    `);
  }

  return `
    <div class="ref-popover" id="ref-popover">
      <div class="ref-popover-head">
        <input type="text" class="ref-popover-search" id="ref-popover-search" value="${esc(state.pickerQuery)}" placeholder="Filter branches or enter SHA..." />
      </div>
      <div class="ref-popover-list">
        ${sections.join('') || '<div class="empty-state" style="padding:14px">No matching refs</div>'}
      </div>
    </div>
  `;
}

const BRANCH_MODE_OPTIONS: {
  value: 'three-dot' | 'two-dot' | 'working';
  label: string;
  gitSyntax: string;
  descEn: string;
  descZh: string;
}[] = [
  {
    value: 'three-dot',
    label: 'PR Diff',
    gitSyntax: 'base...head',
    descEn: 'Changes introduced on Head since branching from Base (GitHub PR style)',
    descZh: '仅对比 Head 相对共同祖先的新增改动（等同 GitHub PR）',
  },
  {
    value: 'two-dot',
    label: 'Direct Diff',
    gitSyntax: 'base..head',
    descEn: 'Direct tree comparison between the latest Base and Head snapshots',
    descZh: '直接对比 Base 与 Head 两个分支最新快照的差异',
  },
  {
    value: 'working',
    label: 'Branch + Working',
    gitSyntax: 'base → working',
    descEn: 'Compare Base against working tree (branch commits + uncommitted files)',
    descZh: '对比 Base 到当前工作区（含分支提交与未提交改动）',
  },
];

const WORKING_MODE_OPTIONS: {
  value: 'uncommitted' | 'staged' | 'unstaged';
  label: string;
  labelZh: string;
  gitSyntax: string;
  countKey: keyof WorkingCounts;
}[] = [
  {
    value: 'uncommitted',
    label: 'Uncommitted',
    labelZh: '未提交 (全部)',
    gitSyntax: 'HEAD → wt',
    countKey: 'uncommitted',
  },
  {
    value: 'unstaged',
    label: 'Unstaged',
    labelZh: '未暂存',
    gitSyntax: 'idx → wt',
    countKey: 'unstaged',
  },
  {
    value: 'staged',
    label: 'Staged',
    labelZh: '已暂存',
    gitSyntax: 'HEAD → idx',
    countKey: 'staged',
  },
];

function getActiveModeLabel(): string {
  if (state.diffMode === 'uncommitted') return 'Uncommitted';
  if (state.diffMode === 'staged') return 'Staged';
  if (state.diffMode === 'unstaged') return 'Unstaged';
  if (state.diffMode === 'commit') {
    const short = state.commitSha ? state.commitSha.slice(0, 7) : 'HEAD';
    return `Commit ${short}`;
  }
  const found = BRANCH_MODE_OPTIONS.find((o) => o.value === state.diffMode);
  return found ? found.label : 'PR Diff';
}

const CONTEXT_PRESETS: { value: number; label: string; hint: string }[] = [
  { value: 3, label: '3 lines', hint: 'Git default' },
  { value: 10, label: '10 lines', hint: 'Default+' },
  { value: 20, label: '20 lines', hint: 'Wide' },
  { value: 50, label: '50 lines', hint: 'Extra wide' },
  { value: 99999, label: 'Full file', hint: 'No folding' },
];

function renderCtxPopoverHtml(): string {
  if (state.openPicker !== 'ctx') return '';
  const items = CONTEXT_PRESETS.map((p) => {
    const active = state.contextLines === p.value ? 'active' : '';
    const check = state.contextLines === p.value ? '✓ ' : '';
    return `
      <div class="ref-option ${active}" data-pick-ctx="${p.value}">
        <span class="ref-option-name">${check}${esc(p.label)}</span>
        <span class="ref-option-meta">${esc(p.hint)}</span>
      </div>
    `;
  }).join('');

  const customVal = state.contextLines >= 99999 ? '' : String(state.contextLines);
  return `
    <div class="ref-popover ref-popover-right ctx-popover" id="ctx-popover">
      <div class="ref-popover-list" style="padding:4px;">
        <div class="ref-group-label">Default Context Lines</div>
        ${items}
      </div>
      <div class="ctx-custom-row">
        <span class="field-label">Custom:</span>
        <input type="text" id="ctx-custom-input" value="${esc(customVal)}" placeholder="e.g. 15" />
        <button class="btn btn-primary" id="btn-ctx-apply">OK</button>
      </div>
    </div>
  `;
}

function renderModePopoverHtml(): string {
  if (state.openPicker !== 'mode') return '';

  const commits = state.summary?.commits || [];
  const counts = state.summary?.workingCounts || { uncommitted: 0, staged: 0, unstaged: 0 };

  if (state.modePopoverView === 'commits') {
    const q = state.commitQuery.trim().toLowerCase();
    const filtered = q
      ? commits.filter(
          (c) =>
            c.subject.toLowerCase().includes(q) ||
            c.shortSha.toLowerCase().includes(q) ||
            c.author.toLowerCase().includes(q)
        )
      : commits;

    const listHtml = filtered
      .map((c) => {
        const active = state.diffMode === 'commit' && state.commitSha === c.sha ? 'active' : '';
        return `
          <div class="commit-item ${active}" data-pick-commit="${esc(c.sha)}" title="${esc(
            `${c.shortSha} · ${c.subject} (${c.author}, ${c.relativeDate})`
          )}">
            <div class="commit-item-main">
              <span class="commit-item-subject">${esc(c.subject || '(no message)')}</span>
              <span class="commit-item-sub">${esc(c.shortSha)} · ${esc(c.author)}</span>
            </div>
            <span class="commit-item-date">${esc(c.relativeDate)}</span>
          </div>
        `;
      })
      .join('');

    return `
      <div class="ref-popover mode-popover commits-view" id="mode-popover">
        <div class="commit-pop-head">
          <button class="btn" id="btn-commits-back" style="height:26px;padding:0 7px;">←</button>
          <input type="text" id="commit-search-input" value="${esc(state.commitQuery)}" placeholder="${
            state.isZh
              ? `筛选分支提交 (${commits.length})…`
              : `Filter branch commits (${commits.length})…`
          }" />
        </div>
        <div class="ref-popover-list" style="max-height:320px;padding:4px;">
          ${
            listHtml ||
            `<div class="empty-state" style="padding:18px">${
              commits.length === 0
                ? state.isZh
                  ? `${esc(state.baseRef)}..${esc(state.headRef)} 之间没有独立提交`
                  : `No commits between ${esc(state.baseRef)} and ${esc(state.headRef)}`
                : state.isZh
                  ? '没有匹配的提交'
                  : 'No matching commits'
            }</div>`
          }
        </div>
      </div>
    `;
  }

  const workingRows = WORKING_MODE_OPTIONS.map((opt) => {
    const active = state.diffMode === opt.value ? 'active' : '';
    const check = state.diffMode === opt.value ? '✓ ' : '';
    const cnt = counts[opt.countKey] || 0;
    return `
      <div class="mode-row-item ${active}" data-pick-mode="${opt.value}">
        <span class="mode-row-left">${check}${esc(opt.label)}</span>
        <span class="mode-row-right">
          <span class="mode-option-git">${esc(opt.gitSyntax)}</span>
          <span class="count-pill ${cnt > 0 ? 'nonzero' : ''}">${cnt}</span>
        </span>
      </div>
    `;
  }).join('');

  const branchRows = BRANCH_MODE_OPTIONS.map((opt) => {
    const active = state.diffMode === opt.value ? 'active' : '';
    const check = state.diffMode === opt.value ? '✓ ' : '';
    const desc = state.isZh ? opt.descZh : opt.descEn;
    return `
      <div class="mode-option ${active}" data-pick-mode="${opt.value}">
        <div class="mode-option-top">
          <span class="mode-option-title">${check}${esc(opt.label)}</span>
          <span class="mode-option-git">${esc(opt.gitSyntax)}</span>
        </div>
        <div class="mode-option-desc">${esc(desc)}</div>
      </div>
    `;
  }).join('');

  const committedActive = state.diffMode === 'commit' ? 'active' : '';
  const committedCheck = state.diffMode === 'commit' ? '✓ ' : '';

  return `
    <div class="ref-popover mode-popover" id="mode-popover">
      <div class="ref-popover-list" style="max-height:380px;padding:5px;">
        <div class="ref-group-label">${state.isZh ? '未提交改动 (对比 HEAD)' : 'Working Tree (vs HEAD)'}</div>
        ${workingRows}
        <div class="popover-divider"></div>
        <div class="mode-row-item ${committedActive}" id="btn-open-commits">
          <span class="mode-row-left">${committedCheck}${state.isZh ? 'Committed (按历史提交查看)' : 'Committed (per commit)'}</span>
          <span class="mode-row-right">
            <span class="count-pill ${commits.length > 0 ? 'nonzero' : ''}">${commits.length}</span>
            <span>▸</span>
          </span>
        </div>
        <div class="popover-divider"></div>
        <div class="ref-group-label">${state.isZh ? '分支整体对比' : 'Branch Comparison'}</div>
        ${branchRows}
      </div>
    </div>
  `;
}

function renderCommitBannerHtml(): string {
  if (state.diffMode !== 'commit' || !state.summary) return '';
  const commits = state.summary.commits || [];
  const idx = commits.findIndex((c) => c.sha === state.commitSha);
  const cur = idx >= 0 ? commits[idx] : null;
  const hasOlder = idx >= 0 && idx < commits.length - 1;
  const hasNewer = idx > 0;
  const posLabel = idx >= 0 ? `${idx + 1} / ${commits.length}` : 'Commit';
  const shortSha = cur?.shortSha || (state.commitSha ? state.commitSha.slice(0, 7) : 'HEAD');
  const subject = cur?.subject || '';
  const meta = cur ? `${cur.author} · ${cur.relativeDate}` : '';

  return `
    <div class="commit-banner">
      <button class="btn" id="btn-banner-commits" title="${
        state.isZh ? '切换分支中的其他提交' : 'Switch to another commit'
      }">Commit ${esc(posLabel)} ▾</button>
      <span class="commit-banner-sha">${esc(shortSha)}</span>
      <span class="commit-banner-subject" title="${esc(subject)}">${esc(subject)}</span>
      ${meta ? `<span class="commit-banner-meta">${esc(meta)}</span>` : ''}
      <button class="btn" id="btn-commit-older" ${hasOlder ? '' : 'disabled'} title="${
        state.isZh ? '查看更早的一个提交' : 'Older commit'
      }">‹ ${state.isZh ? '更早' : 'Older'}</button>
      <button class="btn" id="btn-commit-newer" ${hasNewer ? '' : 'disabled'} title="${
        state.isZh ? '查看更新的一个提交' : 'Newer commit'
      }">${state.isZh ? '更新' : 'Newer'} ›</button>
      <button class="btn" id="btn-commit-back-branch">${
        state.isZh ? '回到分支全量' : 'All Branch'
      }</button>
    </div>
  `;
}

function getRepoGroups(): RepoGroup[] {
  const map = new Map<string, RepoGroup>();
  for (const r of state.repos) {
    const groupId = r.repoGroupId || r.repoGroup || r.name;
    const name = r.repoGroup || r.name;
    const existing = map.get(groupId);
    if (existing) {
      existing.items.push(r);
    } else {
      map.set(groupId, { groupId, name, items: [r] });
    }
  }
  return Array.from(map.values());
}

function getWorktreeDisplayName(r: RepoInfo): string {
  return r.worktreeLabel || r.parentLabel || r.name;
}

function renderRepoPopoverHtml(groups: RepoGroup[], activeGroupId: string): string {
  if (state.openPicker !== 'repo') return '';
  const q = state.pickerQuery.trim().toLowerCase();
  const filtered = q
    ? groups.filter(
        (g) =>
          g.name.toLowerCase().includes(q) ||
          g.items.some(
            (r) =>
              getWorktreeDisplayName(r).toLowerCase().includes(q) ||
              r.branch.toLowerCase().includes(q) ||
              r.path.toLowerCase().includes(q)
          )
      )
    : groups;

  const rows = filtered
    .map((g) => {
      const active = g.groupId === activeGroupId ? 'active' : '';
      const isProjectGroup = g.items.some((r) => r.isProjectRepo === true);
      const canRemoveRow = !isProjectGroup;
      const rememberedPath = state.lastWorktreeByGroup[g.groupId];
      const preview =
        g.items.find((r) => r.path === state.selectedRepo) ||
        g.items.find((r) => r.path === rememberedPath) ||
        g.items[0];
      const wtCountLabel =
        g.items.length > 1
          ? state.isZh
            ? `${g.items.length} 个 worktree`
            : `${g.items.length} worktrees`
          : preview?.branch || '';
      const subLine =
        g.items.length > 1 && preview
          ? `${getWorktreeDisplayName(preview)} · ${preview.branch}`
          : preview?.path || '';
      return `
        <div class="ref-option repo-group-option ${active}" data-pick-repo-group="${esc(g.groupId)}" title="${esc(preview?.path || g.name)}">
          <div class="repo-option-main">
            <div class="repo-option-top">
              <span class="ref-option-name">${esc(g.name)}</span>
              <span class="repo-wt-count">${esc(wtCountLabel)}</span>
            </div>
            <span class="repo-option-branch">${esc(subLine)}</span>
          </div>
          <div class="repo-option-actions">
            ${active ? '<span class="ref-option-meta">✓</span>' : ''}
            ${
              canRemoveRow
                ? `<button class="repo-remove-btn" data-remove-repo-group="${esc(g.groupId)}" title="${
                    state.isZh ? '从列表中移除该仓库' : 'Remove repository from list'
                  }">×</button>`
                : ''
            }
          </div>
        </div>
      `;
    })
    .join('');

  const footerActions: string[] = [
    `<button class="btn repo-popover-foot-btn" id="btn-repo-pop-add">+ ${
      state.isZh ? '添加仓库路径' : 'Add repository'
    }</button>`,
  ];
  if (state.hasMoreSavedRepos) {
    footerActions.push(
      `<button class="btn repo-popover-foot-btn" id="btn-repo-pop-all">${
        state.isZh ? '显示全部历史仓库' : 'Show all saved'
      }</button>`
    );
  }

  return `
    <div class="ref-popover repo-popover" id="repo-popover">
      ${
        groups.length > 3 || state.pickerQuery
          ? `<div class="ref-popover-head">
               <input type="text" class="ref-popover-search" id="repo-popover-search" value="${esc(state.pickerQuery)}" placeholder="${
                 state.isZh ? '搜索仓库…' : 'Filter repositories…'
               }" />
             </div>`
          : ''
      }
      <div class="ref-popover-list" style="max-height:280px;">
        <div class="ref-group-label">${
          state.isZh
            ? `仓库 (${filtered.length})`
            : `Repositories (${filtered.length})`
        }</div>
        ${
          rows ||
          `<div class="empty-state" style="padding:14px">${
            state.isZh ? '没有匹配的仓库' : 'No matching repositories'
          }</div>`
        }
      </div>
      <div class="repo-popover-footer">
        ${footerActions.join('')}
      </div>
    </div>
  `;
}

function renderWorktreePopoverHtml(activeGroup: RepoGroup | undefined): string {
  if (state.openPicker !== 'worktree' || !activeGroup) return '';
  const q = state.pickerQuery.trim().toLowerCase();
  const filtered = q
    ? activeGroup.items.filter(
        (r) =>
          getWorktreeDisplayName(r).toLowerCase().includes(q) ||
          r.parentLabel.toLowerCase().includes(q) ||
          r.branch.toLowerCase().includes(q) ||
          r.path.toLowerCase().includes(q)
      )
    : activeGroup.items;

  const rows = filtered
    .map((r) => {
      const active = r.path === state.selectedRepo ? 'active' : '';
      const dirty = r.dirtyCount > 0 ? ` *${r.dirtyCount}` : '';
      const mainPill = r.isMainWorktree
        ? `<span class="wt-main-pill">main</span>`
        : '';
      return `
        <div class="ref-option worktree-option ${active}" data-pick-worktree="${esc(r.path)}" title="${esc(r.path)}">
          <div class="repo-option-main">
            <div class="repo-option-top">
              <span class="ref-option-name">${esc(getWorktreeDisplayName(r))}</span>
              ${mainPill}
            </div>
            <span class="repo-option-branch">${esc(r.branch)}${dirty}</span>
          </div>
          ${active ? '<span class="ref-option-meta">✓</span>' : ''}
        </div>
      `;
    })
    .join('');

  return `
    <div class="ref-popover worktree-popover" id="worktree-popover">
      <div class="ref-popover-head">
        <input type="text" class="ref-popover-search" id="worktree-popover-search" value="${esc(state.pickerQuery)}" placeholder="${
          state.isZh
            ? `筛选 ${activeGroup.name} 的 worktree 或分支 (${activeGroup.items.length})…`
            : `Filter ${activeGroup.name} worktrees or branches (${activeGroup.items.length})…`
        }" />
      </div>
      <div class="ref-popover-list" style="max-height:340px;">
        <div class="ref-group-label">${esc(activeGroup.name)} · ${
          state.isZh ? `${filtered.length} 个 worktree` : `${filtered.length} worktrees`
        }</div>
        ${
          rows ||
          `<div class="empty-state" style="padding:14px">${
            state.isZh ? '没有匹配的 worktree' : 'No matching worktrees'
          }</div>`
        }
      </div>
    </div>
  `;
}

function renderHeader() {
  const el = document.getElementById('header');
  if (!el) return;

  const repoGroups = getRepoGroups();
  const activeRepo = state.repos.find((r) => r.path === state.selectedRepo) || state.repos[0];
  const activeGroupId = activeRepo
    ? activeRepo.repoGroupId || activeRepo.repoGroup || activeRepo.name
    : '';
  const activeGroup = repoGroups.find((g) => g.groupId === activeGroupId);
  const hasMultipleWorktrees = Boolean(activeGroup && activeGroup.items.length > 1);

  const repoCountBadge =
    repoGroups.length > 1
      ? `<span class="repo-count-badge" title="${
          state.isZh
            ? `共 ${repoGroups.length} 个仓库，点击切换仓库`
            : `${repoGroups.length} repositories — click to switch`
        }">${repoGroups.length}</span>`
      : '';

  const repoTriggerLabel = activeGroup
    ? hasMultipleWorktrees
      ? activeGroup.name
      : `${activeGroup.name}${activeRepo ? ` (${activeRepo.branch})` : ''}`
    : state.repos.length === 0
      ? 'No Git repo detected'
      : 'Select repository';

  const wtTriggerLabel = activeRepo
    ? `${getWorktreeDisplayName(activeRepo)}${
        activeRepo.branch && activeRepo.branch !== getWorktreeDisplayName(activeRepo)
          ? ` · ${activeRepo.branch}`
          : ''
      }`
    : '';

  const worktreePickerHtml = hasMultipleWorktrees
    ? `<div class="worktree-picker-wrap">
         <button class="ref-trigger worktree-trigger" id="btn-pick-worktree" title="${esc(
           activeRepo?.path || ''
         )}">
           <span class="ref-trigger-prefix">wt:</span>
           <span class="ref-trigger-val">${esc(wtTriggerLabel)}</span>
           <span class="repo-count-badge wt-count-badge">${activeGroup!.items.length}</span>
           <span class="ref-trigger-caret">▾</span>
         </button>
         ${renderWorktreePopoverHtml(activeGroup)}
       </div>`
    : '';

  const headDisplay =
    state.diffMode === 'working' || state.headRef === WORKING_REF ? 'Working Tree' : state.headRef;
  const isWorkingOnly =
    state.diffMode === 'uncommitted' ||
    state.diffMode === 'staged' ||
    state.diffMode === 'unstaged';
  const commitsCount = state.summary?.commits?.length || 0;
  const statsHtml = state.summary
    ? `<span class="stats-pill">
         <span>${state.summary.totalFiles} files</span>
         <span class="stat-add">+${state.summary.totalAdditions}</span>
         <span class="stat-del">-${state.summary.totalDeletions}</span>
       </span>`
    : '';

  el.innerHTML = `
    <div class="toolbar-row">
      <button class="btn btn-icon ${state.sidebarOpen ? 'btn-active' : ''}" id="btn-sidebar" title="Toggle file sidebar">☰</button>
      <div class="repo-picker-wrap ${hasMultipleWorktrees ? 'compact' : ''}">
        <button class="ref-trigger repo-trigger" id="btn-pick-repo" title="${esc(
          activeGroup
            ? `${activeGroup.name}${state.selectedRepo ? ` — ${state.selectedRepo}` : ''}`
            : 'Switch repository'
        )}">
          <span class="ref-trigger-prefix">repo:</span>
          <span class="ref-trigger-val">${esc(repoTriggerLabel)}</span>
          ${repoCountBadge}
          <span class="ref-trigger-caret">▾</span>
        </button>
        ${renderRepoPopoverHtml(repoGroups, activeGroupId)}
      </div>
      ${worktreePickerHtml}
      <button class="btn btn-icon" id="btn-custom-path" title="Add repository / worktree path">+</button>
      <button class="btn btn-icon" id="btn-refresh" title="Refresh diff now">↻</button>
      <button class="btn ${state.autoSync ? 'btn-active' : ''}" id="btn-auto-sync" title="${
        state.isZh
          ? '自动同步最新文件与 Git 变更（每 2.5 秒及切回窗口时检测）'
          : 'Auto-sync latest file & Git changes (checks every 2.5s and on window focus)'
      }"><span class="auto-dot"></span>Auto</button>
      <div class="spacer"></div>
      <button class="btn ${state.viewMode === 'unified' ? 'btn-active' : ''}" id="btn-unified">Unified</button>
      <button class="btn ${state.viewMode === 'split' ? 'btn-active' : ''}" id="btn-split">Split</button>
      <button class="btn ${state.ignoreWhitespace ? 'btn-active' : ''}" id="btn-ws" title="Ignore whitespace changes">-w</button>
      <div class="ref-picker-wrap">
        <button class="ref-trigger" id="btn-pick-ctx" title="Default unchanged context lines shown around changes">
          <span class="ref-trigger-prefix">Ctx:</span>
          <span class="ref-trigger-val">${state.contextLines >= 99999 ? 'Full' : state.contextLines}</span>
          <span class="ref-trigger-caret">▾</span>
        </button>
        ${renderCtxPopoverHtml()}
      </div>
      <button class="btn btn-icon ${state.searchOpen ? 'btn-active' : ''}" id="btn-toggle-search" title="Search diff (⌘/Ctrl+F: file, ⌘/Ctrl+Shift+F: all files)">⌕</button>
    </div>
    <div class="toolbar-row">
      <div class="ref-picker-wrap">
        <button class="ref-trigger" id="btn-pick-base" title="Base ref: ${esc(state.baseRef)}" ${isWorkingOnly ? 'style="opacity:0.55"' : ''}>
          <span class="ref-trigger-prefix">base:</span>
          <span class="ref-trigger-val">${esc(state.baseRef || 'select')}</span>
          <span class="ref-trigger-caret">▾</span>
        </button>
        ${renderRefPopoverHtml('base')}
      </div>
      <div class="ref-picker-wrap">
        <button class="ref-trigger ${isWorkingOnly || state.diffMode === 'commit' ? 'btn-active' : ''}" id="btn-pick-mode" title="${esc(describeActiveScope())}">
          <span class="ref-trigger-val">${esc(getActiveModeLabel())}</span>
          <span class="ref-trigger-caret">▾</span>
        </button>
        ${renderModePopoverHtml()}
      </div>
      <div class="ref-picker-wrap">
        <button class="ref-trigger" id="btn-pick-head" title="Head ref: ${esc(headDisplay)}" ${isWorkingOnly ? 'style="opacity:0.55"' : ''}>
          <span class="ref-trigger-prefix">head:</span>
          <span class="ref-trigger-val">${esc(headDisplay || 'select')}</span>
          <span class="ref-trigger-caret">▾</span>
        </button>
        ${renderRefPopoverHtml('head')}
      </div>
      <button class="btn btn-icon" id="btn-swap" title="Swap Base and Head" ${
        state.diffMode === 'working' || isWorkingOnly ? 'disabled' : ''
      }>⇄</button>
      ${
        commitsCount > 0 && state.diffMode !== 'commit'
          ? `<button class="btn" id="btn-quick-commits" title="${
              state.isZh ? '按提交逐个查看当前分支历史' : 'Inspect branch commits one by one'
            }">Commits (${commitsCount}) ▾</button>`
          : ''
      }
      <div class="spacer"></div>
      ${statsHtml}
    </div>
    ${renderCommitBannerHtml()}
    <div class="custom-path-bar ${state.customPathOpen ? 'open' : ''}" id="custom-path-bar">
      <input type="text" id="custom-path-input" placeholder="/path/to/your/repo-or-worktree" />
      <button class="btn btn-primary" id="btn-add-path">Open</button>
      <button class="btn" id="btn-cancel-path">Cancel</button>
    </div>
  `;

  el.querySelector('#btn-sidebar')?.addEventListener('click', () => {
    state.sidebarOpen = !state.sidebarOpen;
    renderHeader();
    renderSidebar();
  });

  const selectRepoGroupById = (groupId: string) => {
    const group = repoGroups.find((g) => g.groupId === groupId);
    if (!group || group.items.length === 0) return;
    if (group.groupId === activeGroupId) {
      state.openPicker = null;
      renderHeader();
      return;
    }
    const remembered = state.lastWorktreeByGroup[groupId];
    const target =
      group.items.find((r) => r.path === remembered)?.path || group.items[0].path;
    state.openPicker = null;
    selectRepo(target);
  };

  el.querySelector('#btn-pick-repo')?.addEventListener('click', (ev) => {
    ev.stopPropagation();
    state.openPicker = state.openPicker === 'repo' ? null : 'repo';
    state.pickerQuery = '';
    renderHeader();
    if (state.openPicker === 'repo') {
      (document.getElementById('repo-popover-search') as HTMLInputElement | null)?.focus();
    }
  });

  el.querySelector('#btn-pick-worktree')?.addEventListener('click', (ev) => {
    ev.stopPropagation();
    state.openPicker = state.openPicker === 'worktree' ? null : 'worktree';
    state.pickerQuery = '';
    renderHeader();
    if (state.openPicker === 'worktree') {
      (document.getElementById('worktree-popover-search') as HTMLInputElement | null)?.focus();
    }
  });

  const repoSearch = el.querySelector('#repo-popover-search') as HTMLInputElement | null;
  repoSearch?.addEventListener('click', (ev) => ev.stopPropagation());
  repoSearch?.addEventListener('input', () => {
    state.pickerQuery = repoSearch.value;
    const pos = repoSearch.selectionStart;
    renderHeader();
    const nextInp = document.getElementById('repo-popover-search') as HTMLInputElement | null;
    if (nextInp) {
      nextInp.focus();
      if (pos !== null) nextInp.setSelectionRange(pos, pos);
    }
  });
  repoSearch?.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') {
      state.openPicker = null;
      renderHeader();
    } else if (ev.key === 'Enter') {
      const firstOpt = el.querySelector('.repo-group-option');
      const gid = firstOpt?.getAttribute('data-pick-repo-group');
      if (gid) selectRepoGroupById(gid);
    }
  });

  el.querySelectorAll('.repo-group-option').forEach((opt) => {
    opt.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const gid = opt.getAttribute('data-pick-repo-group');
      if (gid) selectRepoGroupById(gid);
    });
  });

  el.querySelectorAll('.repo-remove-btn').forEach((btn) => {
    btn.addEventListener('click', async (ev) => {
      ev.stopPropagation();
      const gid = btn.getAttribute('data-remove-repo-group');
      if (!gid) return;
      try {
        const res = await callTool<{
          repos: RepoInfo[];
          scopedRepoPaths?: string[];
          scopeKey?: string | null;
          conversationId?: string;
          lastWorktreeByGroup?: Record<string, string>;
          hasMoreSavedRepos?: boolean;
        }>('app_list_repos', {
          removeRepoGroupId: gid,
          scopedRepoPaths: state.scopedRepoPaths.length > 0 ? state.scopedRepoPaths : undefined,
          scopeKey: state.scopeKey || undefined,
          conversationId: state.conversationId || undefined,
        });
        state.repos = res.repos || [];
        state.scopedRepoPaths = res.scopedRepoPaths || [];
        state.scopeKey = typeof res.scopeKey === 'string' ? res.scopeKey : '';
        if (res.conversationId) state.conversationId = res.conversationId;
        if (res.lastWorktreeByGroup) state.lastWorktreeByGroup = res.lastWorktreeByGroup;
        state.hasMoreSavedRepos = Boolean(res.hasMoreSavedRepos);
        if (!state.repos.some((r) => r.path === state.selectedRepo)) {
          state.openPicker = null;
          if (state.repos.length > 0) {
            await selectRepo(state.repos[0].path);
            return;
          }
          state.selectedRepo = '';
          state.summary = null;
        }
        renderAll();
      } catch (e) {
        showToast(e instanceof Error ? e.message : String(e));
      }
    });
  });

  el.querySelector('#btn-repo-pop-add')?.addEventListener('click', (ev) => {
    ev.stopPropagation();
    state.openPicker = null;
    state.customPathOpen = true;
    renderHeader();
    (document.getElementById('custom-path-input') as HTMLInputElement | null)?.focus();
  });

  el.querySelector('#btn-repo-pop-all')?.addEventListener('click', async (ev) => {
    ev.stopPropagation();
    try {
      const res = await callTool<{
        repos: RepoInfo[];
        scopedRepoPaths?: string[];
        scopeKey?: string | null;
        conversationId?: string;
        lastWorktreeByGroup?: Record<string, string>;
        hasMoreSavedRepos?: boolean;
      }>('app_list_repos', {
        includeAllSaved: true,
        conversationId: state.conversationId || undefined,
      });
      state.repos = res.repos || [];
      state.scopedRepoPaths = [];
      state.scopeKey = '';
      if (res.conversationId) state.conversationId = res.conversationId;
      if (res.lastWorktreeByGroup) state.lastWorktreeByGroup = res.lastWorktreeByGroup;
      state.hasMoreSavedRepos = false;
      renderHeader();
      (document.getElementById('repo-popover-search') as HTMLInputElement | null)?.focus();
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e));
    }
  });

  const wtSearch = el.querySelector('#worktree-popover-search') as HTMLInputElement | null;
  wtSearch?.addEventListener('click', (ev) => ev.stopPropagation());
  wtSearch?.addEventListener('input', () => {
    state.pickerQuery = wtSearch.value;
    const pos = wtSearch.selectionStart;
    renderHeader();
    const nextInp = document.getElementById('worktree-popover-search') as HTMLInputElement | null;
    if (nextInp) {
      nextInp.focus();
      if (pos !== null) nextInp.setSelectionRange(pos, pos);
    }
  });
  wtSearch?.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') {
      state.openPicker = null;
      renderHeader();
    } else if (ev.key === 'Enter') {
      const firstOpt = el.querySelector('.worktree-option');
      const val = firstOpt?.getAttribute('data-pick-worktree');
      if (val) {
        state.openPicker = null;
        selectRepo(val);
      }
    }
  });

  el.querySelectorAll('.worktree-option').forEach((opt) => {
    opt.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const val = opt.getAttribute('data-pick-worktree');
      state.openPicker = null;
      if (val && val !== state.selectedRepo) {
        selectRepo(val);
      } else {
        renderHeader();
      }
    });
  });

  el.querySelector('#btn-custom-path')?.addEventListener('click', () => {
    state.customPathOpen = !state.customPathOpen;
    state.openPicker = null;
    renderHeader();
    if (state.customPathOpen) {
      (document.getElementById('custom-path-input') as HTMLInputElement | null)?.focus();
    }
  });

  el.querySelector('#btn-cancel-path')?.addEventListener('click', () => {
    state.customPathOpen = false;
    renderHeader();
  });

  const submitCustomPath = async () => {
    const input = document.getElementById('custom-path-input') as HTMLInputElement | null;
    const raw = input?.value.trim();
    if (!raw) return;
    try {
      const res = await callTool<{
        repos: RepoInfo[];
        scopedRepoPaths?: string[];
        scopeKey?: string | null;
        conversationId?: string;
        lastWorktreeByGroup?: Record<string, string>;
        hasMoreSavedRepos?: boolean;
        addedPath?: string;
        error?: string;
      }>('app_list_repos', {
        extraPath: raw,
        scopedRepoPaths: state.scopedRepoPaths.length > 0 ? state.scopedRepoPaths : undefined,
        scopeKey: state.scopeKey || undefined,
        conversationId: state.conversationId || undefined,
      });
      if (res.error) {
        state.error = res.error;
        renderDiffPane();
        return;
      }
      state.repos = res.repos;
      if (Array.isArray(res.scopedRepoPaths)) state.scopedRepoPaths = res.scopedRepoPaths;
      if (typeof res.scopeKey === 'string') state.scopeKey = res.scopeKey;
      if (res.conversationId) state.conversationId = res.conversationId;
      if (res.lastWorktreeByGroup) state.lastWorktreeByGroup = res.lastWorktreeByGroup;
      state.hasMoreSavedRepos = Boolean(res.hasMoreSavedRepos);
      state.customPathOpen = false;
      if (res.addedPath) {
        await selectRepo(res.addedPath);
      } else {
        renderHeader();
      }
    } catch (e) {
      state.error = e instanceof Error ? e.message : String(e);
      renderDiffPane();
    }
  };

  el.querySelector('#btn-add-path')?.addEventListener('click', submitCustomPath);
  el.querySelector('#custom-path-input')?.addEventListener('keydown', (ev) => {
    if ((ev as KeyboardEvent).key === 'Enter') submitCustomPath();
  });

  el.querySelector('#btn-refresh')?.addEventListener('click', async () => {
    try {
      const res = await callTool<{
        repos: RepoInfo[];
        scopedRepoPaths?: string[];
        scopeKey?: string | null;
        conversationId?: string;
        lastWorktreeByGroup?: Record<string, string>;
        hasMoreSavedRepos?: boolean;
      }>('app_list_repos', {
        resyncWorkspace: true,
        conversationId: state.conversationId || undefined,
      });
      if (Array.isArray(res.repos) && res.repos.length > 0) {
        state.repos = res.repos;
        if (Array.isArray(res.scopedRepoPaths)) state.scopedRepoPaths = res.scopedRepoPaths;
        state.scopeKey = typeof res.scopeKey === 'string' ? res.scopeKey : '';
        if (res.conversationId) state.conversationId = res.conversationId;
        if (res.lastWorktreeByGroup) state.lastWorktreeByGroup = res.lastWorktreeByGroup;
        state.hasMoreSavedRepos = Boolean(res.hasMoreSavedRepos);
        if (!state.repos.some((r) => r.path === state.selectedRepo)) {
          await selectRepo(state.repos[0].path);
          return;
        }
      }
    } catch {
      // ignore repo list refresh failure and still refresh current diff
    }
    refreshDiff();
  });

  el.querySelector('#btn-auto-sync')?.addEventListener('click', () => {
    state.autoSync = !state.autoSync;
    renderHeader();
    callTool('app_save_prefs', { autoSync: state.autoSync }).catch(() => {});
    if (state.autoSync) {
      pollForRepoChanges();
      showToast(state.isZh ? '已开启自动同步' : 'Auto-sync enabled');
    } else {
      showToast(state.isZh ? '已暂停自动同步' : 'Auto-sync paused');
    }
  });

  el.querySelector('#btn-unified')?.addEventListener('click', () => {
    state.viewMode = 'unified';
    renderHeader();
    renderDiffPane();
  });

  el.querySelector('#btn-split')?.addEventListener('click', () => {
    state.viewMode = 'split';
    renderHeader();
    renderDiffPane();
  });

  el.querySelector('#btn-ws')?.addEventListener('click', () => {
    state.ignoreWhitespace = !state.ignoreWhitespace;
    state.fileDiffCache.clear();
    renderHeader();
    if (state.selectedFile) loadFileDiff(state.selectedFile);
  });

  el.querySelector('#btn-toggle-search')?.addEventListener('click', () => {
    if (state.searchOpen) {
      state.searchOpen = false;
      renderSearchBar();
      renderHeader();
    } else {
      openSearch('file');
    }
  });

  const togglePicker = (which: 'base' | 'head' | 'mode' | 'ctx', ev: Event) => {
    ev.stopPropagation();
    state.openPicker = state.openPicker === which ? null : which;
    state.pickerQuery = '';
    if (which === 'mode') {
      state.modePopoverView = 'menu';
      state.commitQuery = '';
    }
    renderHeader();
    if (state.openPicker === 'base' || state.openPicker === 'head') {
      const inp = document.getElementById('ref-popover-search') as HTMLInputElement | null;
      inp?.focus();
    }
  };

  el.querySelector('#btn-pick-base')?.addEventListener('click', (ev) => togglePicker('base', ev));
  el.querySelector('#btn-pick-mode')?.addEventListener('click', (ev) => togglePicker('mode', ev));
  el.querySelector('#btn-pick-head')?.addEventListener('click', (ev) => togglePicker('head', ev));
  el.querySelector('#btn-pick-ctx')?.addEventListener('click', (ev) => togglePicker('ctx', ev));

  const openCommitsPopover = (ev: Event) => {
    ev.stopPropagation();
    state.openPicker = 'mode';
    state.modePopoverView = 'commits';
    state.commitQuery = '';
    renderHeader();
    (document.getElementById('commit-search-input') as HTMLInputElement | null)?.focus();
  };

  el.querySelector('#btn-quick-commits')?.addEventListener('click', openCommitsPopover);
  el.querySelector('#btn-banner-commits')?.addEventListener('click', openCommitsPopover);
  el.querySelector('#btn-open-commits')?.addEventListener('click', openCommitsPopover);

  el.querySelector('#btn-commits-back')?.addEventListener('click', (ev) => {
    ev.stopPropagation();
    state.modePopoverView = 'menu';
    renderHeader();
  });

  el.querySelector('#mode-popover')?.addEventListener('click', (ev) => ev.stopPropagation());

  const commitSearch = el.querySelector('#commit-search-input') as HTMLInputElement | null;
  commitSearch?.addEventListener('click', (ev) => ev.stopPropagation());
  commitSearch?.addEventListener('input', () => {
    state.commitQuery = commitSearch.value;
    const pos = commitSearch.selectionStart;
    renderHeader();
    const nextInp = document.getElementById('commit-search-input') as HTMLInputElement | null;
    if (nextInp) {
      nextInp.focus();
      if (pos !== null) nextInp.setSelectionRange(pos, pos);
    }
  });
  commitSearch?.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') {
      state.openPicker = null;
      renderHeader();
    }
  });

  el.querySelectorAll('[data-pick-commit]').forEach((item) => {
    item.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const sha = item.getAttribute('data-pick-commit');
      if (!sha) return;
      state.openPicker = null;
      state.diffMode = 'commit';
      state.commitSha = sha;
      refreshDiff();
    });
  });

  const stepCommit = (delta: number) => {
    const commits = state.summary?.commits || [];
    const idx = commits.findIndex((c) => c.sha === state.commitSha);
    const next = idx + delta;
    if (idx < 0 || next < 0 || next >= commits.length) return;
    state.commitSha = commits[next].sha;
    refreshDiff();
  };

  el.querySelector('#btn-commit-older')?.addEventListener('click', () => stepCommit(1));
  el.querySelector('#btn-commit-newer')?.addEventListener('click', () => stepCommit(-1));
  el.querySelector('#btn-commit-back-branch')?.addEventListener('click', () => {
    state.diffMode = 'three-dot';
    state.commitSha = '';
    refreshDiff();
  });

  const applyContextLines = async (val: number) => {
    const clamped = Math.max(0, Math.min(99999, Math.floor(val)));
    state.contextLines = clamped;
    state.openPicker = null;
    state.fileDiffCache.clear();
    renderHeader();
    callTool('app_save_prefs', { contextLines: clamped }).catch(() => {});
    if (state.selectedFile) await loadFileDiff(state.selectedFile);
    showToast(clamped >= 99999 ? 'Context: Full file' : `Context: ${clamped} lines`);
  };

  el.querySelectorAll('[data-pick-ctx]').forEach((opt) => {
    opt.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const raw = parseInt(opt.getAttribute('data-pick-ctx') || '', 10);
      if (!Number.isNaN(raw)) applyContextLines(raw);
    });
  });

  const ctxCustomInput = el.querySelector('#ctx-custom-input') as HTMLInputElement | null;
  ctxCustomInput?.addEventListener('click', (ev) => ev.stopPropagation());
  el.querySelector('#ctx-popover')?.addEventListener('click', (ev) => ev.stopPropagation());
  const submitCustomCtx = () => {
    if (!ctxCustomInput) return;
    const v = parseInt(ctxCustomInput.value.trim(), 10);
    if (!Number.isNaN(v) && v >= 0) applyContextLines(v);
  };
  el.querySelector('#btn-ctx-apply')?.addEventListener('click', (ev) => {
    ev.stopPropagation();
    submitCustomCtx();
  });
  ctxCustomInput?.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') submitCustomCtx();
    if (ev.key === 'Escape') {
      state.openPicker = null;
      renderHeader();
    }
  });

  el.querySelectorAll('[data-pick-mode]').forEach((opt) => {
    opt.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const val = opt.getAttribute('data-pick-mode') as DiffMode | null;
      if (!val) return;
      state.openPicker = null;
      state.diffMode = val;
      if (val !== 'commit') state.commitSha = '';
      if (val === 'working') {
        // Keep headRef as branch name so commits list stays valid; server handles working tree
      } else if (state.headRef === WORKING_REF) {
        state.headRef = state.refs?.currentBranch || 'HEAD';
      }
      refreshDiff();
    });
  });

  const applyPick = (which: 'base' | 'head', val: string) => {
    state.openPicker = null;
    state.pickerQuery = '';
    if (which === 'base') {
      state.baseRef = val;
      if (
        state.diffMode === 'uncommitted' ||
        state.diffMode === 'staged' ||
        state.diffMode === 'unstaged' ||
        state.diffMode === 'commit'
      ) {
        state.diffMode = 'three-dot';
        state.commitSha = '';
      }
    } else {
      state.headRef = val;
      if (val === WORKING_REF) {
        state.diffMode = 'working';
        state.commitSha = '';
      } else if (
        state.diffMode === 'working' ||
        state.diffMode === 'uncommitted' ||
        state.diffMode === 'staged' ||
        state.diffMode === 'unstaged' ||
        state.diffMode === 'commit'
      ) {
        state.diffMode = 'three-dot';
        state.commitSha = '';
      }
    }
    refreshDiff();
  };

  const popSearch = el.querySelector('#ref-popover-search') as HTMLInputElement | null;
  popSearch?.addEventListener('click', (ev) => ev.stopPropagation());
  popSearch?.addEventListener('input', () => {
    state.pickerQuery = popSearch.value;
    const pos = popSearch.selectionStart;
    renderHeader();
    const nextInp = document.getElementById('ref-popover-search') as HTMLInputElement | null;
    if (nextInp) {
      nextInp.focus();
      if (pos !== null) nextInp.setSelectionRange(pos, pos);
    }
  });
  popSearch?.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') {
      state.openPicker = null;
      renderHeader();
    } else if (ev.key === 'Enter' && (state.openPicker === 'base' || state.openPicker === 'head')) {
      const firstOpt = el.querySelector('.ref-option');
      const val = firstOpt?.getAttribute('data-pick-val') || popSearch.value.trim();
      if (val) applyPick(state.openPicker, val);
    }
  });

  el.querySelectorAll('.ref-option').forEach((opt) => {
    opt.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const which = opt.getAttribute('data-pick-which') as 'base' | 'head';
      const val = opt.getAttribute('data-pick-val');
      if (which && val) applyPick(which, val);
    });
  });

  el.querySelector('#btn-swap')?.addEventListener('click', () => {
    if (state.diffMode === 'working') return;
    const tmp = state.baseRef;
    state.baseRef = state.headRef;
    state.headRef = tmp;
    refreshDiff();
  });
}

interface TreeNode {
  name: string;
  fullPath: string;
  dirs: Map<string, TreeNode>;
  files: FileSummary[];
}

function buildFileTree(files: FileSummary[]): TreeNode {
  const root: TreeNode = { name: '', fullPath: '', dirs: new Map(), files: [] };
  for (const f of files) {
    const parts = f.filePath.split('/');
    let cur = root;
    for (let i = 0; i < parts.length - 1; i++) {
      const seg = parts[i];
      let next = cur.dirs.get(seg);
      if (!next) {
        next = {
          name: seg,
          fullPath: cur.fullPath ? `${cur.fullPath}/${seg}` : seg,
          dirs: new Map(),
          files: [],
        };
        cur.dirs.set(seg, next);
      }
      cur = next;
    }
    cur.files.push(f);
  }
  return root;
}

// Compact single-child directory chains (VS Code / GitHub PR style)
function compactTreeNode(node: TreeNode): TreeNode {
  const compactedDirs = new Map<string, TreeNode>();
  for (const [, child] of node.dirs.entries()) {
    let cur = child;
    let label = cur.name;
    while (cur.files.length === 0 && cur.dirs.size === 1) {
      const onlyChild = Array.from(cur.dirs.values())[0];
      label = `${label}/${onlyChild.name}`;
      cur = onlyChild;
    }
    const sub = compactTreeNode(cur);
    sub.name = label;
    compactedDirs.set(sub.fullPath, sub);
  }
  return {
    name: node.name,
    fullPath: node.fullPath,
    dirs: compactedDirs,
    files: node.files,
  };
}

function collectAllDirPaths(node: TreeNode, out: string[] = []): string[] {
  for (const dir of node.dirs.values()) {
    out.push(dir.fullPath);
    collectAllDirPaths(dir, out);
  }
  return out;
}

function countTreeComments(node: TreeNode, cmtCounts: Map<string, number>): number {
  let total = 0;
  for (const f of node.files) total += cmtCounts.get(f.filePath) || 0;
  for (const d of node.dirs.values()) total += countTreeComments(d, cmtCounts);
  return total;
}

function renderFileRowHtml(
  f: FileSummary,
  cmtCounts: Map<string, number>,
  options: { showDir: boolean; indentPx?: number }
): string {
  const idx = f.filePath.lastIndexOf('/');
  const name = idx >= 0 ? f.filePath.slice(idx + 1) : f.filePath;
  const dir = idx >= 0 ? f.filePath.slice(0, idx) : '';
  const active = f.filePath === state.selectedFile ? 'active' : '';
  const viewed = state.viewedFiles.has(f.filePath) ? 'viewed' : '';
  const cnt = cmtCounts.get(f.filePath) || 0;
  const badge = cnt > 0 ? `<span class="comment-badge">${cnt}</span>` : '';
  const statText = f.isBinary
    ? `<span style="color:var(--text-tertiary)">bin</span>`
    : `${f.additions > 0 ? `<span class="stat-add">+${f.additions}</span>` : ''}${
        f.deletions > 0 ? `<span class="stat-del">-${f.deletions}</span>` : ''
      }`;
  const padStyle = options.indentPx ? `style="padding-left:${options.indentPx}px"` : '';
  const extraCls = options.showDir ? '' : 'tree-file-item';

  return `
    <div class="file-item ${extraCls} ${active} ${viewed}" ${padStyle} data-file="${esc(f.filePath)}" title="${esc(f.filePath)}">
      <span class="status-badge status-${f.status}">${f.status}</span>
      <div class="file-name-wrap">
        <span class="file-name">${esc(name)}</span>
        ${options.showDir && dir ? `<span class="file-dir">${esc(dir)}</span>` : ''}
      </div>
      <div class="file-item-right">
        ${badge}
        ${statText}
      </div>
    </div>
  `;
}

function renderTreeNodesHtml(
  node: TreeNode,
  depth: number,
  cmtCounts: Map<string, number>,
  forceExpand: boolean
): string {
  let html = '';
  const sortedDirs = Array.from(node.dirs.values()).sort((a, b) => a.name.localeCompare(b.name));
  const sortedFiles = [...node.files].sort((a, b) => a.filePath.localeCompare(b.filePath));

  for (const dir of sortedDirs) {
    const collapsed = !forceExpand && state.collapsedDirs.has(dir.fullPath);
    const indentPx = 6 + depth * 12;
    const dirComments = collapsed ? countTreeComments(dir, cmtCounts) : 0;
    const badge = dirComments > 0 ? `<span class="comment-badge">${dirComments}</span>` : '';
    html += `
      <div class="tree-folder" style="padding-left:${indentPx}px" data-dir="${esc(dir.fullPath)}" title="${esc(dir.fullPath)}">
        <span class="tree-chevron">${collapsed ? '▸' : '▾'}</span>
        <span class="tree-folder-icon">📁</span>
        <span class="tree-folder-name">${esc(dir.name)}</span>
        ${badge}
      </div>
    `;
    if (!collapsed) {
      html += renderTreeNodesHtml(dir, depth + 1, cmtCounts, forceExpand);
    }
  }

  const fileIndentPx = 7 + depth * 12;
  for (const f of sortedFiles) {
    html += renderFileRowHtml(f, cmtCounts, { showDir: false, indentPx: fileIndentPx });
  }
  return html;
}

function renderSidebar() {
  const el = document.getElementById('sidebar');
  if (!el) return;
  el.classList.toggle('collapsed', !state.sidebarOpen);
  applySidebarWidth();
  if (!state.sidebarOpen) return;

  const files = state.summary?.files || [];
  const q = state.fileFilter.trim().toLowerCase();
  const filtered = q ? files.filter((f) => f.filePath.toLowerCase().includes(q)) : files;

  const cmtCounts = new Map<string, number>();
  for (const c of state.comments) {
    if (c.status !== 'sent') {
      cmtCounts.set(c.filePath, (cmtCounts.get(c.filePath) || 0) + 1);
    }
  }

  const viewedCount = files.filter((f) => state.viewedFiles.has(f.filePath)).length;

  let itemsHtml = '';
  let allDirPaths: string[] = [];
  if (filtered.length > 0) {
    if (state.fileViewMode === 'tree') {
      const tree = compactTreeNode(buildFileTree(filtered));
      allDirPaths = collectAllDirPaths(tree);
      itemsHtml = renderTreeNodesHtml(tree, 0, cmtCounts, q.length > 0);
    } else {
      itemsHtml = filtered
        .map((f) => renderFileRowHtml(f, cmtCounts, { showDir: true }))
        .join('');
    }
  }

  const allCollapsed =
    allDirPaths.length > 0 && allDirPaths.every((p) => state.collapsedDirs.has(p));

  el.innerHTML = `
    <div class="sidebar-top">
      <div class="sidebar-search-row">
        <input type="text" class="sidebar-search" id="file-filter" value="${esc(state.fileFilter)}" placeholder="Filter files (${files.length})..." />
        <div class="view-seg" title="Switch file list layout">
          <button id="btn-files-tree" class="${state.fileViewMode === 'tree' ? 'active' : ''}" title="Directory tree view">Tree</button>
          <button id="btn-files-list" class="${state.fileViewMode === 'list' ? 'active' : ''}" title="Flat list view">List</button>
        </div>
      </div>
      <div class="sidebar-meta">
        <span>${filtered.length} / ${files.length} files</span>
        <span>
          ${
            state.fileViewMode === 'tree' && allDirPaths.length > 0
              ? `<button class="link-btn" id="btn-toggle-all-dirs">${allCollapsed ? 'Expand all' : 'Collapse all'}</button> · `
              : ''
          }${viewedCount} viewed
        </span>
      </div>
    </div>
    <div class="file-list" id="file-list">
      ${itemsHtml || '<div class="empty-state">No matching files</div>'}
    </div>
  `;

  const filterInput = el.querySelector('#file-filter') as HTMLInputElement | null;
  filterInput?.addEventListener('input', () => {
    state.fileFilter = filterInput.value;
    const pos = filterInput.selectionStart;
    renderSidebar();
    const nextInput = document.getElementById('file-filter') as HTMLInputElement | null;
    if (nextInput) {
      nextInput.focus();
      if (pos !== null) nextInput.setSelectionRange(pos, pos);
    }
  });

  el.querySelector('#btn-files-tree')?.addEventListener('click', () => {
    state.fileViewMode = 'tree';
    renderSidebar();
  });

  el.querySelector('#btn-files-list')?.addEventListener('click', () => {
    state.fileViewMode = 'list';
    renderSidebar();
  });

  el.querySelector('#btn-toggle-all-dirs')?.addEventListener('click', () => {
    if (allCollapsed) {
      state.collapsedDirs.clear();
    } else {
      for (const p of allDirPaths) state.collapsedDirs.add(p);
    }
    renderSidebar();
  });

  el.querySelectorAll('.tree-folder').forEach((node) => {
    node.addEventListener('click', () => {
      const dirPath = node.getAttribute('data-dir');
      if (!dirPath) return;
      if (state.collapsedDirs.has(dirPath)) state.collapsedDirs.delete(dirPath);
      else state.collapsedDirs.add(dirPath);
      renderSidebar();
    });
  });

  el.querySelectorAll('.file-item').forEach((node) => {
    node.addEventListener('click', () => {
      const fp = node.getAttribute('data-file');
      if (!fp) return;
      state.selectedFile = fp;
      state.draft = null;
      state.mdBeforeBlockIds.clear();
      state.mdChangeCursor = -1;
      if (window.innerWidth <= 620) {
        state.sidebarOpen = false;
        renderHeader();
      }
      renderSidebar();
      loadActiveFileView(fp);
    });
  });
}

function isLineInDraft(filePath: string, side: 'new' | 'old', lineNum: number | null): boolean {
  if (!state.draft || lineNum === null) return false;
  return (
    state.draft.filePath === filePath &&
    state.draft.side === side &&
    lineNum >= state.draft.startLine &&
    lineNum <= state.draft.endLine
  );
}

function renderInlineCommentsHtml(
  filePath: string,
  side: 'new' | 'old',
  lineNum: number | null,
  colSpan: number
): string {
  if (lineNum === null) return '';
  const matching = state.comments.filter(
    (c) => c.filePath === filePath && c.side === side && c.endLine === lineNum
  );
  const showDraft =
    state.draft &&
    state.draft.filePath === filePath &&
    state.draft.side === side &&
    state.draft.endLine === lineNum;

  if (matching.length === 0 && !showDraft) return '';

  let html = '';
  for (const c of matching) {
    if (state.draft?.editingId === c.id) continue;
    const range = c.startLine === c.endLine ? `L${c.startLine}` : `L${c.startLine}-L${c.endLine}`;
    const sideLabel = c.side === 'old' ? ' (base)' : '';
    html += `
      <tr class="comment-row" data-comment-id="${esc(c.id)}">
        <td colspan="${colSpan}">
          <div class="comment-card ${c.status === 'sent' ? 'sent' : ''}">
            <div class="comment-card-header">
              <span class="comment-line-tag">${range}${sideLabel}</span>
              ${c.status === 'sent' ? '<span class="sent-tag">Sent</span>' : ''}
              <div class="spacer"></div>
              <button class="btn btn-edit-cmt" data-id="${esc(c.id)}">Edit</button>
              <button class="btn btn-danger btn-del-cmt" data-id="${esc(c.id)}">Delete</button>
            </div>
            <div class="comment-body">${esc(c.body)}</div>
          </div>
        </td>
      </tr>
    `;
  }

  if (showDraft && state.draft) {
    const d = state.draft;
    const range = d.startLine === d.endLine ? `L${d.startLine}` : `L${d.startLine}-L${d.endLine}`;
    const sideLabel = d.side === 'old' ? ' (base/deleted)' : '';
    html += `
      <tr class="comment-row">
        <td colspan="${colSpan}">
          <div class="comment-card comment-editor">
            <div class="comment-card-header">
              <span class="comment-line-tag">${range}${sideLabel}</span>
              <span class="hint-text">Shift+click another line number to expand range</span>
            </div>
            <textarea id="draft-textarea" placeholder="Write your review comment or change request...">${esc(
              d.initialBody || ''
            )}</textarea>
            <div class="comment-editor-actions">
              <span class="hint-text">⌘/Ctrl + Enter to save · Esc to cancel</span>
              <div style="display:flex;gap:6px;">
                <button class="btn" id="btn-cancel-draft">Cancel</button>
                <button class="btn btn-primary" id="btn-save-draft">${
                  d.editingId ? 'Update' : 'Add Comment'
                }</button>
              </div>
            </div>
          </div>
        </td>
      </tr>
    `;
  }

  return html;
}

function buildHunkSeparatorRow(
  diff: FileDiff,
  hIdx: number,
  colSpan: number
): string {
  const hunk = diff.hunks[hIdx];
  const prev = hIdx > 0 ? diff.hunks[hIdx - 1] : null;
  const hiddenBefore =
    diff.status === 'D'
      ? hunk.oldStart - 1 - (prev ? prev.oldStart + prev.oldLines - 1 : 0)
      : hunk.newStart - 1 - (prev ? prev.newStart + prev.newLines - 1 : 0);

  // If no hidden lines exist above this hunk (adjacent hunks merged or starts at line 1), omit header completely
  if (hiddenBefore <= 0) return '';

  const actions: string[] = [];
  if (diff.status !== 'D') {
    if (hiddenBefore > 20) {
      actions.push(
        `<button class="expand-btn" data-expand="before" data-hidx="${hIdx}" data-count="20">↑ +20 lines</button>`
      );
    }
    actions.push(
      `<button class="expand-btn" data-expand="before" data-hidx="${hIdx}" data-count="${hiddenBefore}">Expand all (${hiddenBefore})</button>`
    );
  }

  return `
    <tr class="hunk-row">
      <td colspan="${colSpan}">
        <div class="hunk-bar">
          <span>${esc(hunk.header)}</span>
          <div class="hunk-actions">${actions.join('')}</div>
        </div>
      </td>
    </tr>
  `;
}

function buildTrailingExpandRow(diff: FileDiff, colSpan: number): string {
  if (diff.hunks.length === 0 || diff.totalNewLines <= 0 || diff.status === 'D') return '';
  const last = diff.hunks[diff.hunks.length - 1];
  const hiddenAfter = diff.totalNewLines - (last.newStart + last.newLines - 1);
  if (hiddenAfter <= 0) return '';

  const hIdx = diff.hunks.length - 1;
  const actions: string[] = [];
  if (hiddenAfter > 20) {
    actions.push(
      `<button class="expand-btn" data-expand="after" data-hidx="${hIdx}" data-count="20">↓ +20 lines</button>`
    );
  }
  actions.push(
    `<button class="expand-btn" data-expand="after" data-hidx="${hIdx}" data-count="${hiddenAfter}">Expand all (${hiddenAfter})</button>`
  );

  return `
    <tr class="hunk-row">
      <td colspan="${colSpan}">
        <div class="hunk-bar">
          <span>${hiddenAfter} hidden lines below</span>
          <div class="hunk-actions">${actions.join('')}</div>
        </div>
      </td>
    </tr>
  `;
}

function buildUnifiedRows(diff: FileDiff): string {
  const rows: string[] = [];

  for (let hIdx = 0; hIdx < diff.hunks.length; hIdx++) {
    const hunk = diff.hunks[hIdx];
    const sepRow = buildHunkSeparatorRow(diff, hIdx, 4);
    if (sepRow) rows.push(sepRow);

    // Precompute intra-line word diff for paired 1-to-1 del/add lines
    const wordHtmlMap = new Map<number, string>();
    for (let i = 0; i < hunk.lines.length; i++) {
      if (hunk.lines[i].type === 'del') {
        let dEnd = i;
        while (dEnd < hunk.lines.length && hunk.lines[dEnd].type === 'del') dEnd++;
        let aEnd = dEnd;
        while (aEnd < hunk.lines.length && hunk.lines[aEnd].type === 'add') aEnd++;
        const dCount = dEnd - i;
        const aCount = aEnd - dEnd;
        const pairs = Math.min(dCount, aCount);
        for (let k = 0; k < pairs; k++) {
          const wh = computeWordHighlight(hunk.lines[i + k].content, hunk.lines[dEnd + k].content);
          if (wh) {
            wordHtmlMap.set(i + k, wh.oldHtml);
            wordHtmlMap.set(dEnd + k, wh.newHtml);
          }
        }
        i = aEnd - 1;
      }
    }

    for (let i = 0; i < hunk.lines.length; i++) {
      const ln = hunk.lines[i];
      const cls = ln.type === 'add' ? 'line-add' : ln.type === 'del' ? 'line-del' : '';
      const sign = ln.type === 'add' ? '+' : ln.type === 'del' ? '-' : ' ';
      const side: 'new' | 'old' = ln.type === 'del' ? 'old' : 'new';
      const targetLine = side === 'old' ? ln.oldLine : ln.newLine;
      const selected = isLineInDraft(diff.filePath, side, targetLine) ? 'selected' : '';
      const codeHtml = wordHtmlMap.get(i) ?? highlightCode(ln.content, diff.filePath);

      rows.push(`
        <tr class="diff-row ${cls} ${selected}" data-side="${side}" data-line="${targetLine ?? ''}">
          <td class="num-cell" data-side="old" data-line="${ln.oldLine ?? ''}">${ln.oldLine ?? ''}</td>
          <td class="num-cell" data-side="new" data-line="${ln.newLine ?? ''}">${ln.newLine ?? ''}</td>
          <td class="act-cell">
            ${
              targetLine !== null
                ? `<button class="add-cmt-btn" data-side="${side}" data-line="${targetLine}" title="Add comment on L${targetLine}">+</button>`
                : ''
            }
          </td>
          <td class="code-cell"><span class="diff-sign">${sign}</span>${codeHtml}</td>
        </tr>
      `);

      // Render comments attached to this line
      if (ln.newLine !== null) {
        rows.push(renderInlineCommentsHtml(diff.filePath, 'new', ln.newLine, 4));
      }
      if (ln.type === 'del' && ln.oldLine !== null) {
        rows.push(renderInlineCommentsHtml(diff.filePath, 'old', ln.oldLine, 4));
      }
    }
  }

  const trailRow = buildTrailingExpandRow(diff, 4);
  if (trailRow) rows.push(trailRow);

  return `
    <table class="diff-table unified">
      <colgroup>
        <col class="col-num" />
        <col class="col-num" />
        <col class="col-act" />
        <col class="col-code" />
      </colgroup>
      <tbody>${rows.join('')}</tbody>
    </table>
  `;
}

function buildSplitRows(diff: FileDiff): string {
  const rows: string[] = [];

  for (let hIdx = 0; hIdx < diff.hunks.length; hIdx++) {
    const hunk = diff.hunks[hIdx];
    const sepRow = buildHunkSeparatorRow(diff, hIdx, 6);
    if (sepRow) rows.push(sepRow);

    for (let i = 0; i < hunk.lines.length; ) {
      const cur = hunk.lines[i];
      if (cur.type === 'context') {
        const selNew = isLineInDraft(diff.filePath, 'new', cur.newLine);
        const selOld = isLineInDraft(diff.filePath, 'old', cur.oldLine);
        const codeHtml = highlightCode(cur.content, diff.filePath);
        rows.push(`
          <tr class="diff-row">
            <td class="num-cell ${selOld ? 'cell-selected' : ''}" data-side="old" data-line="${cur.oldLine ?? ''}">${cur.oldLine ?? ''}</td>
            <td class="act-cell ${selOld ? 'cell-selected' : ''}">
              ${cur.oldLine !== null ? `<button class="add-cmt-btn" data-side="old" data-line="${cur.oldLine}">+</button>` : ''}
            </td>
            <td class="code-cell split-divider ${selOld ? 'cell-selected' : ''}">${codeHtml}</td>
            <td class="num-cell ${selNew ? 'cell-selected' : ''}" data-side="new" data-line="${cur.newLine ?? ''}">${cur.newLine ?? ''}</td>
            <td class="act-cell ${selNew ? 'cell-selected' : ''}">
              ${cur.newLine !== null ? `<button class="add-cmt-btn" data-side="new" data-line="${cur.newLine}">+</button>` : ''}
            </td>
            <td class="code-cell ${selNew ? 'cell-selected' : ''}">${codeHtml}</td>
          </tr>
        `);
        if (cur.oldLine !== null) rows.push(renderInlineCommentsHtml(diff.filePath, 'old', cur.oldLine, 6));
        if (cur.newLine !== null) rows.push(renderInlineCommentsHtml(diff.filePath, 'new', cur.newLine, 6));
        i++;
      } else {
        const dels: DiffLine[] = [];
        const adds: DiffLine[] = [];
        while (i < hunk.lines.length && hunk.lines[i].type === 'del') dels.push(hunk.lines[i++]);
        while (i < hunk.lines.length && hunk.lines[i].type === 'add') adds.push(hunk.lines[i++]);
        const maxLen = Math.max(dels.length, adds.length);
        for (let k = 0; k < maxLen; k++) {
          const d = dels[k] || null;
          const a = adds[k] || null;
          const wh = d && a ? computeWordHighlight(d.content, a.content) : null;
          const leftHtml = d ? (wh ? wh.oldHtml : highlightCode(d.content, diff.filePath)) : '';
          const rightHtml = a ? (wh ? wh.newHtml : highlightCode(a.content, diff.filePath)) : '';
          const selOld = d ? isLineInDraft(diff.filePath, 'old', d.oldLine) : false;
          const selNew = a ? isLineInDraft(diff.filePath, 'new', a.newLine) : false;

          rows.push(`
            <tr class="diff-row">
              <td class="num-cell ${d ? 'num-del' : ''} ${selOld ? 'cell-selected' : ''}" data-side="old" data-line="${d?.oldLine ?? ''}">${d?.oldLine ?? ''}</td>
              <td class="act-cell ${d ? 'cell-del' : ''} ${selOld ? 'cell-selected' : ''}">
                ${d && d.oldLine !== null ? `<button class="add-cmt-btn" data-side="old" data-line="${d.oldLine}">+</button>` : ''}
              </td>
              <td class="code-cell split-divider ${d ? 'cell-del' : ''} ${selOld ? 'cell-selected' : ''}">${leftHtml}</td>
              <td class="num-cell ${a ? 'num-add' : ''} ${selNew ? 'cell-selected' : ''}" data-side="new" data-line="${a?.newLine ?? ''}">${a?.newLine ?? ''}</td>
              <td class="act-cell ${a ? 'cell-add' : ''} ${selNew ? 'cell-selected' : ''}">
                ${a && a.newLine !== null ? `<button class="add-cmt-btn" data-side="new" data-line="${a.newLine}">+</button>` : ''}
              </td>
              <td class="code-cell ${a ? 'cell-add' : ''} ${selNew ? 'cell-selected' : ''}">${rightHtml}</td>
            </tr>
          `);
          if (d?.oldLine != null) rows.push(renderInlineCommentsHtml(diff.filePath, 'old', d.oldLine, 6));
          if (a?.newLine != null) rows.push(renderInlineCommentsHtml(diff.filePath, 'new', a.newLine, 6));
        }
      }
    }
  }

  const trailRow = buildTrailingExpandRow(diff, 6);
  if (trailRow) rows.push(trailRow);

  return `
    <table class="diff-table split">
      <colgroup>
        <col class="col-num" />
        <col class="col-act" />
        <col class="col-code" />
        <col class="col-num" />
        <col class="col-act" />
        <col class="col-code" />
      </colgroup>
      <tbody>${rows.join('')}</tbody>
    </table>
  `;
}

// --- Mermaid SVG rendering with theme-aware cache ---
interface MermaidApi {
  initialize: (config: Record<string, unknown>) => void;
  render: (id: string, text: string) => Promise<{ svg: string }>;
}

const mermaidSvgCache = new Map<string, string>();
let mermaidInitializedTheme: string | null = null;
let mermaidSeq = 0;

function getMermaidApi(): MermaidApi | null {
  const m = (window as unknown as { mermaid?: MermaidApi }).mermaid;
  return m && typeof m.render === 'function' ? m : null;
}

async function renderMermaidDiagrams() {
  const api = getMermaidApi();
  if (!api) return;
  const container = document.getElementById('diff-scroll');
  if (!container) return;

  const boxes = Array.from(
    container.querySelectorAll('.md-mermaid-box[data-mermaid]')
  ) as HTMLElement[];
  if (boxes.length === 0) return;

  const targetTheme = state.theme === 'dark' ? 'dark' : 'default';
  if (mermaidInitializedTheme !== targetTheme) {
    api.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      theme: targetTheme,
    });
    mermaidInitializedTheme = targetTheme;
  }

  for (const box of boxes) {
    const src = box.getAttribute('data-mermaid') || '';
    if (!src.trim()) continue;
    const cacheKey = `${targetTheme}::${src}`;
    const cached = mermaidSvgCache.get(cacheKey);
    if (cached) {
      box.innerHTML = cached;
      continue;
    }

    const renderId = `br-mermaid-${++mermaidSeq}`;
    try {
      const { svg } = await api.render(renderId, src);
      mermaidSvgCache.set(cacheKey, svg);
      if (box.isConnected) {
        box.innerHTML = svg;
      }
    } catch (err) {
      // Remove any temporary error element Mermaid may have attached to body
      document.getElementById(`d${renderId}`)?.remove();
      document.getElementById(renderId)?.remove();
      if (box.isConnected && !box.querySelector('.md-mermaid-error')) {
        const note = document.createElement('div');
        note.className = 'md-mermaid-error';
        note.textContent = `Mermaid render error: ${err instanceof Error ? err.message : String(err)}`;
        box.appendChild(note);
      }
    }
  }
}

function buildMarkdownPreviewHtml(preview: MarkdownPreviewResult): string {
  const { added, deleted, modified } = preview.counts;
  const totalChanges = added + deleted + modified;
  const lblAdd = state.isZh ? `段落新增 (${added})` : `Added (${added})`;
  const lblDel = state.isZh ? `段落删除 (${deleted})` : `Deleted (${deleted})`;
  const lblMod = state.isZh ? `段落有修改 (${modified})` : `Modified (${modified})`;

  const filterBar = `
    <div class="md-filter-bar">
      <label class="md-filter-chip md-chip-add">
        <input type="checkbox" id="chk-md-add" ${state.mdFilters.added ? 'checked' : ''} />
        <span class="md-dot md-dot-add"></span>
        <span>${lblAdd}</span>
      </label>
      <label class="md-filter-chip md-chip-del">
        <input type="checkbox" id="chk-md-del" ${state.mdFilters.deleted ? 'checked' : ''} />
        <span class="md-dot md-dot-del"></span>
        <span>${lblDel}</span>
      </label>
      <label class="md-filter-chip md-chip-mod">
        <input type="checkbox" id="chk-md-mod" ${state.mdFilters.modified ? 'checked' : ''} />
        <span class="md-dot md-dot-mod"></span>
        <span>${lblMod}</span>
      </label>
      <div class="spacer"></div>
      <button class="btn" id="btn-md-prev-chg" ${totalChanges === 0 ? 'disabled' : ''}>↑ ${
        state.isZh ? '上一处' : 'Prev'
      }</button>
      <button class="btn" id="btn-md-next-chg" ${totalChanges === 0 ? 'disabled' : ''}>↓ ${
        state.isZh ? '下一处' : 'Next'
      }</button>
    </div>
  `;

  const fileComments = state.comments.filter((c) => c.filePath === preview.filePath);
  const renderedCommentIds = new Set<string>();

  const blocksHtml = preview.blocks
    .map((b) => {
      if (b.status === 'deleted' && !state.mdFilters.deleted) {
        return '';
      }

      const hlOn =
        (b.status === 'added' && state.mdFilters.added) ||
        (b.status === 'modified' && state.mdFilters.modified) ||
        b.status === 'deleted';
      const showBefore = b.status === 'modified' && state.mdBeforeBlockIds.has(b.id);

      let iconHtml = '';
      if (b.status === 'added' && state.mdFilters.added) {
        iconHtml = `<span class="md-status-icon md-icon-added" title="${
          state.isZh ? '新增段落' : 'Added block'
        }">+</span>`;
      } else if (b.status === 'deleted') {
        iconHtml = `<span class="md-status-icon md-icon-deleted" title="${
          state.isZh ? '已删除段落' : 'Deleted block'
        }">−</span>`;
      } else if (b.status === 'modified' && state.mdFilters.modified) {
        iconHtml = `<span class="md-status-icon md-icon-modified" title="${
          state.isZh ? '修改段落' : 'Modified block'
        }">✎</span>`;
      }

      let innerHtml = b.html;
      if (b.status === 'modified') {
        if (showBefore && b.oldHtml) {
          innerHtml = `<span class="md-before-pill">${
            state.isZh ? '修改前 (Base)' : 'Before (Base)'
          }</span>${b.oldHtml}`;
        } else if (!state.mdFilters.modified && b.newHtml) {
          innerHtml = b.newHtml;
        }
      }

      if (b.kind === 'list_item') {
        const marker = b.listType === 'ol' ? `${b.listOrder ?? 1}.` : '•';
        innerHtml = `<div class="md-list-bullet"><span class="md-list-marker">${marker}</span><div class="md-list-body">${innerHtml}</div></div>`;
      }

      const targetSide: 'new' | 'old' = b.status === 'deleted' ? 'old' : 'new';
      const startLine = targetSide === 'old' ? b.oldStartLine || 1 : b.newStartLine || 1;
      const endLine = targetSide === 'old' ? b.oldEndLine || startLine : b.newEndLine || startLine;
      const lineTag = startLine === endLine ? `L${startLine}` : `L${startLine}-${endLine}`;

      const beforeToggleBtn =
        b.status === 'modified' && b.oldHtml
          ? `<button class="btn ${showBefore ? 'btn-active' : ''}" data-md-before="${esc(b.id)}">${
              showBefore
                ? state.isZh
                  ? '看 Diff'
                  : 'Diff'
                : state.isZh
                  ? '修改前'
                  : 'Before'
            }</button>`
          : '';

      const actionsHtml = `
        <div class="md-block-actions">
          ${beforeToggleBtn}
          <button class="btn" data-md-source-side="${targetSide}" data-md-source-line="${startLine}" title="${
            state.isZh ? '跳转到源码 Diff 对应行' : 'Jump to line in Source Diff'
          }">&lt;&gt; ${lineTag}</button>
          <button class="btn btn-primary" data-md-comment-block="${esc(b.id)}" title="${
            state.isZh ? '针对该段落添加评论' : 'Comment on this block'
          }">+ Comment</button>
        </div>
      `;

      // Match existing comments falling inside this block's source line range
      const matchedComments = fileComments.filter((c) => {
        if (renderedCommentIds.has(c.id)) return false;
        if (c.side !== targetSide) return false;
        if (c.endLine >= startLine && c.startLine <= endLine) {
          renderedCommentIds.add(c.id);
          return true;
        }
        return false;
      });

      const showDraft =
        state.draft &&
        state.draft.filePath === preview.filePath &&
        (state.draft.mdBlockId === b.id ||
          (!state.draft.mdBlockId &&
            state.draft.side === targetSide &&
            state.draft.endLine >= startLine &&
            state.draft.startLine <= endLine));

      let commentsSection = '';
      if (matchedComments.length > 0 || showDraft) {
        const cards: string[] = [];
        for (const c of matchedComments) {
          if (state.draft?.editingId === c.id) continue;
          const range =
            c.startLine === c.endLine ? `L${c.startLine}` : `L${c.startLine}-L${c.endLine}`;
          const sideLabel = c.side === 'old' ? ' (base)' : '';
          cards.push(`
            <div class="comment-card ${c.status === 'sent' ? 'sent' : ''}" data-comment-id="${esc(c.id)}">
              <div class="comment-card-header">
                <span class="comment-line-tag">${range}${sideLabel}</span>
                ${c.status === 'sent' ? '<span class="sent-tag">Sent</span>' : ''}
                <div class="spacer"></div>
                <button class="btn btn-edit-cmt" data-id="${esc(c.id)}">Edit</button>
                <button class="btn btn-danger btn-del-cmt" data-id="${esc(c.id)}">Delete</button>
              </div>
              <div class="comment-body">${esc(c.body)}</div>
            </div>
          `);
        }
        if (showDraft && state.draft) {
          const d = state.draft;
          const range =
            d.startLine === d.endLine ? `L${d.startLine}` : `L${d.startLine}-L${d.endLine}`;
          cards.push(`
            <div class="comment-card comment-editor">
              <div class="comment-card-header">
                <span class="comment-line-tag">${range}${d.side === 'old' ? ' (base/deleted)' : ''}</span>
              </div>
              <textarea id="draft-textarea" placeholder="Write your review comment or change request...">${esc(
                d.initialBody || ''
              )}</textarea>
              <div class="comment-editor-actions">
                <span class="hint-text">⌘/Ctrl + Enter to save · Esc to cancel</span>
                <div style="display:flex;gap:6px;">
                  <button class="btn" id="btn-cancel-draft">Cancel</button>
                  <button class="btn btn-primary" id="btn-save-draft">${
                    d.editingId ? 'Update' : 'Add Comment'
                  }</button>
                </div>
              </div>
            </div>
          `);
        }
        if (cards.length > 0) {
          commentsSection = `<div class="md-block-comments">${cards.join('')}</div>`;
        }
      }

      const isChangedAttr = b.status !== 'unchanged' ? 'data-md-changed="1"' : '';
      return `
        <div class="md-block md-status-${b.status} ${hlOn ? 'md-hl-on' : ''} ${
          showBefore ? 'md-show-before' : ''
        }" data-md-block-id="${esc(b.id)}" ${isChangedAttr}>
          <div class="md-block-gutter">${iconHtml}</div>
          <div class="md-block-content">${innerHtml}</div>
          ${actionsHtml}
        </div>
        ${commentsSection}
      `;
    })
    .join('');

  return `
    <div class="md-preview-wrap">
      ${filterBar}
      ${blocksHtml || '<div class="empty-state"><p>Empty Markdown document.</p></div>'}
    </div>
  `;
}

function renderDiffPane() {
  const el = document.getElementById('diff-pane');
  if (!el) return;

  if (state.error) {
    el.innerHTML = `<div class="error-banner">${esc(state.error)}</div>`;
    return;
  }

  if (state.loadingSummary) {
    el.innerHTML = `<div class="empty-state"><h3>Loading branch diff...</h3><p>Running git diff for ${esc(state.baseRef)} → ${esc(state.headRef)}</p></div>`;
    return;
  }

  if (!state.summary) {
    el.innerHTML = `<div class="empty-state"><h3>Select a repository and branches to compare</h3><p>Pick any worktree and base/head ref above.</p></div>`;
    return;
  }

  if (state.summary.files.length === 0) {
    el.innerHTML = `<div class="empty-state"><h3>No differences found</h3><p><code>${esc(describeActiveScope())}</code> has no file changes.</p></div>`;
    return;
  }

  const fileInfo = state.summary.files.find((f) => f.filePath === state.selectedFile);
  if (!fileInfo) {
    el.innerHTML = `<div class="empty-state"><h3>Select a file from the sidebar</h3></div>`;
    return;
  }

  const fileIdx = state.summary.files.findIndex((f) => f.filePath === state.selectedFile);
  const prevFile = fileIdx > 0 ? state.summary.files[fileIdx - 1] : null;
  const nextFile =
    fileIdx >= 0 && fileIdx < state.summary.files.length - 1
      ? state.summary.files[fileIdx + 1]
      : null;

  const isMd = isMarkdownFile(fileInfo.filePath);
  const showingMdPreview = isMd && state.mdViewMode === 'preview';
  const diff = state.fileDiffCache.get(diffCacheKey(fileInfo.filePath));
  const mdPreview = showingMdPreview ? state.mdPreviewCache.get(mdPreviewCacheKey(fileInfo.filePath)) : undefined;
  const viewedChecked = state.viewedFiles.has(fileInfo.filePath) ? 'checked' : '';
  const renameLabel = fileInfo.oldPath ? `${fileInfo.oldPath} → ` : '';
  const isFileFullExpanded = state.expandedFullFiles.has(fileInfo.filePath);
  const canToggleExpand =
    !showingMdPreview &&
    state.contextLines < 99999 &&
    fileInfo.status !== 'D' &&
    !fileInfo.isBinary &&
    !diff?.isBinary &&
    !diff?.tooLarge;
  const expandToggleTitle = isFileFullExpanded
    ? state.isZh
      ? '恢复当前文件的上下文折叠'
      : 'Restore folded context for this file'
    : state.isZh
      ? '一键展开当前文件全部未折叠内容'
      : 'Expand entire file without folding';
  const expandToggleLabel = isFileFullExpanded
    ? state.isZh
      ? '⇕ 恢复折叠'
      : '⇕ Fold'
    : state.isZh
      ? '⇕ 全部展开'
      : '⇕ Expand All';

  let bodyHtml = '';
  if (showingMdPreview) {
    if (state.loadingMdPreview || !mdPreview) {
      bodyHtml = `<div class="empty-state">Rendering Markdown preview for <code>${esc(fileInfo.filePath)}</code>...</div>`;
    } else if (mdPreview.error) {
      bodyHtml = `<div class="error-banner">${esc(mdPreview.error)}</div>`;
    } else {
      bodyHtml = buildMarkdownPreviewHtml(mdPreview);
    }
  } else if (state.loadingFile || !diff) {
    bodyHtml = `<div class="empty-state">Loading diff for <code>${esc(fileInfo.filePath)}</code>...</div>`;
  } else if (diff.error) {
    bodyHtml = `<div class="error-banner">${esc(diff.error)}</div>`;
  } else if (diff.isBinary) {
    bodyHtml = `<div class="empty-state"><h3>Binary file</h3><p>Diff preview is not available for binary files.</p></div>`;
  } else if (diff.tooLarge) {
    bodyHtml = `<div class="empty-state"><h3>File too large</h3><p>Skipped inline preview for files larger than 1.5 MB.</p></div>`;
  } else if (diff.hunks.length === 0) {
    bodyHtml = `<div class="empty-state"><p>No textual changes (mode/rename/whitespace only).</p></div>`;
  } else {
    const diffTable = state.viewMode === 'split' ? buildSplitRows(diff) : buildUnifiedRows(diff);
    const truncBanner = diff.truncated
      ? `<div class="truncated-banner">${
          state.isZh
            ? '单文件 diff 过长，已仅渲染前 8,000 行。可点击右上角 ↗ Open 查看完整文件。'
            : 'Large diff truncated to the first 8,000 lines. Click ↗ Open to inspect the full file.'
        }</div>`
      : '';
    bodyHtml = diffTable + truncBanner;
  }

  const scrollEl = el.querySelector('.diff-scroll');
  const prevScrollTop = scrollEl ? scrollEl.scrollTop : 0;

  const mdToggleHtml = isMd
    ? `<div class="view-seg" title="${
        state.isZh ? '切换源码 Diff / Markdown 富文本预览 Diff' : 'Switch Source Diff / Rich Markdown Preview'
      }">
         <button id="btn-md-source" class="${!showingMdPreview ? 'active' : ''}">&lt;&gt; ${
           state.isZh ? '源码' : 'Source'
         }</button>
         <button id="btn-md-preview" class="${showingMdPreview ? 'active' : ''}">📄 ${
           state.isZh ? '预览' : 'Preview'
         }</button>
       </div>`
    : '';

  const absPathForOpen = diff?.absPath || mdPreview?.absPath || `${state.selectedRepo}/${fileInfo.filePath}`;

  el.innerHTML = `
    <div class="file-header">
      <span class="status-badge status-${fileInfo.status}">${fileInfo.status}</span>
      <span class="file-header-path">${esc(renameLabel + fileInfo.filePath)}</span>
      <span class="stat-add">+${fileInfo.additions}</span>
      <span class="stat-del">-${fileInfo.deletions}</span>
      ${mdToggleHtml}
      <label class="viewed-toggle">
        <input type="checkbox" id="chk-viewed" ${viewedChecked} /> Viewed
      </label>
      ${
        canToggleExpand
          ? `<button class="btn ${isFileFullExpanded ? 'btn-active' : ''}" id="btn-toggle-expand-file" title="${esc(
              expandToggleTitle
            )}">${expandToggleLabel}</button>`
          : ''
      }
      <button class="btn" id="btn-open-file" title="Open file in Antigravity side pane">↗ Open</button>
      <button class="btn btn-icon" id="btn-prev-file" ${prevFile ? '' : 'disabled'} title="Previous file">‹</button>
      <button class="btn btn-icon" id="btn-next-file" ${nextFile ? '' : 'disabled'} title="Next file">›</button>
    </div>
    <div class="diff-scroll" id="diff-scroll">
      ${bodyHtml}
      <div class="file-footer-nav">
        <button class="btn" id="btn-footer-prev" ${prevFile ? '' : 'disabled'}>← ${prevFile ? esc(prevFile.filePath.split('/').pop() || '') : 'Prev'}</button>
        <span class="hint-text">File ${fileIdx + 1} of ${state.summary.files.length} · ${
          showingMdPreview
            ? state.isZh
              ? '悬停任意段落可添加评论、查看修改前或跳转源码行'
              : 'Hover any paragraph to comment, view Before, or jump to Source line'
            : 'Click + or line number to comment (Shift+click for range)'
        }</span>
        <button class="btn btn-primary" id="btn-footer-next" ${nextFile ? '' : 'disabled'}>${nextFile ? `Mark Viewed & Next →` : 'Last File'}</button>
      </div>
    </div>
  `;

  const newScrollEl = el.querySelector('#diff-scroll');
  if (newScrollEl && prevScrollTop > 0 && !state.loadingFile && !state.loadingMdPreview) {
    newScrollEl.scrollTop = prevScrollTop;
  }

  el.querySelector('#btn-md-source')?.addEventListener('click', () => {
    state.mdViewMode = 'source';
    loadFileDiff(fileInfo.filePath);
  });

  el.querySelector('#btn-md-preview')?.addEventListener('click', () => {
    state.mdViewMode = 'preview';
    loadMarkdownPreview(fileInfo.filePath);
  });

  el.querySelector('#chk-viewed')?.addEventListener('change', () => {
    toggleFileViewed(fileInfo.filePath);
  });

  el.querySelector('#btn-toggle-expand-file')?.addEventListener('click', () => {
    if (state.expandedFullFiles.has(fileInfo.filePath)) {
      state.expandedFullFiles.delete(fileInfo.filePath);
    } else {
      state.expandedFullFiles.add(fileInfo.filePath);
    }
    loadFileDiff(fileInfo.filePath);
  });

  el.querySelector('#btn-open-file')?.addEventListener('click', () => {
    if (absPathForOpen) openFileInAntigravity(absPathForOpen);
  });

  const goFile = (fp?: string) => {
    if (!fp) return;
    state.selectedFile = fp;
    state.draft = null;
    state.mdBeforeBlockIds.clear();
    state.mdChangeCursor = -1;
    renderSidebar();
    loadActiveFileView(fp);
  };

  // Markdown Preview controls
  if (showingMdPreview && mdPreview) {
    el.querySelector('#chk-md-add')?.addEventListener('change', (ev) => {
      state.mdFilters.added = (ev.target as HTMLInputElement).checked;
      renderDiffPane();
    });
    el.querySelector('#chk-md-del')?.addEventListener('change', (ev) => {
      state.mdFilters.deleted = (ev.target as HTMLInputElement).checked;
      renderDiffPane();
    });
    el.querySelector('#chk-md-mod')?.addEventListener('change', (ev) => {
      state.mdFilters.modified = (ev.target as HTMLInputElement).checked;
      renderDiffPane();
    });

    const stepMdChange = (delta: number) => {
      const nodes = Array.from(el.querySelectorAll('.md-block[data-md-changed="1"]')) as HTMLElement[];
      if (nodes.length === 0) return;
      state.mdChangeCursor =
        state.mdChangeCursor < 0
          ? delta > 0
            ? 0
            : nodes.length - 1
          : (state.mdChangeCursor + delta + nodes.length) % nodes.length;
      const target = nodes[state.mdChangeCursor];
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      target.classList.remove('md-block-flash');
      void target.offsetWidth;
      target.classList.add('md-block-flash');
    };

    el.querySelector('#btn-md-prev-chg')?.addEventListener('click', () => stepMdChange(-1));
    el.querySelector('#btn-md-next-chg')?.addEventListener('click', () => stepMdChange(1));

    el.querySelectorAll('[data-md-before]').forEach((btn) => {
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const id = btn.getAttribute('data-md-before');
        if (!id) return;
        if (state.mdBeforeBlockIds.has(id)) state.mdBeforeBlockIds.delete(id);
        else state.mdBeforeBlockIds.add(id);
        renderDiffPane();
      });
    });

    el.querySelectorAll('[data-md-source-line]').forEach((btn) => {
      btn.addEventListener('click', async (ev) => {
        ev.stopPropagation();
        const side = (btn.getAttribute('data-md-source-side') as 'new' | 'old') || 'new';
        const line = parseInt(btn.getAttribute('data-md-source-line') || '1', 10);
        state.mdViewMode = 'source';
        state.pendingJump = { filePath: fileInfo.filePath, side, line };
        await loadFileDiff(fileInfo.filePath);
      });
    });

    el.querySelectorAll('[data-md-comment-block]').forEach((btn) => {
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const id = btn.getAttribute('data-md-comment-block');
        const blk = mdPreview.blocks.find((x) => x.id === id);
        if (!blk) return;
        const side: 'new' | 'old' = blk.status === 'deleted' ? 'old' : 'new';
        const startLine = side === 'old' ? blk.oldStartLine || 1 : blk.newStartLine || 1;
        const endLine = side === 'old' ? blk.oldEndLine || startLine : blk.newEndLine || startLine;
        state.draft = {
          filePath: fileInfo.filePath,
          side,
          startLine,
          endLine,
          overrideSnippet: blk.rawSnippet,
          mdBlockId: blk.id,
        };
        renderDiffPane();
        const ta = document.getElementById('draft-textarea') as HTMLTextAreaElement | null;
        if (ta) {
          ta.focus();
          ta.scrollIntoView({ block: 'nearest' });
        }
      });
    });
  }

  el.querySelector('#btn-prev-file')?.addEventListener('click', () => goFile(prevFile?.filePath));
  el.querySelector('#btn-next-file')?.addEventListener('click', () => goFile(nextFile?.filePath));
  el.querySelector('#btn-footer-prev')?.addEventListener('click', () => goFile(prevFile?.filePath));
  el.querySelector('#btn-footer-next')?.addEventListener('click', async () => {
    if (!state.viewedFiles.has(fileInfo.filePath)) {
      await toggleFileViewed(fileInfo.filePath);
    }
    goFile(nextFile?.filePath);
  });

  // Expand context buttons
  el.querySelectorAll('.expand-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const dir = btn.getAttribute('data-expand') as 'before' | 'after';
      const hIdx = parseInt(btn.getAttribute('data-hidx') || '0', 10);
      const cnt = parseInt(btn.getAttribute('data-count') || '20', 10);
      expandGap(fileInfo.filePath, hIdx, dir, cnt);
    });
  });

  // Line / range comment selection
  const openDraftAt = (side: 'new' | 'old', lineNum: number, shiftKey: boolean) => {
    if (
      shiftKey &&
      state.draft &&
      state.draft.filePath === fileInfo.filePath &&
      state.draft.side === side
    ) {
      const start = Math.min(state.draft.startLine, lineNum);
      const end = Math.max(state.draft.endLine, lineNum);
      const existingText =
        (document.getElementById('draft-textarea') as HTMLTextAreaElement | null)?.value ??
        state.draft.initialBody ??
        '';
      state.draft = { ...state.draft, startLine: start, endLine: end, initialBody: existingText };
    } else {
      state.draft = {
        filePath: fileInfo.filePath,
        side,
        startLine: lineNum,
        endLine: lineNum,
      };
    }
    renderDiffPane();
    const ta = document.getElementById('draft-textarea') as HTMLTextAreaElement | null;
    if (ta) {
      ta.focus();
      ta.scrollIntoView({ block: 'nearest' });
    }
  };

  el.querySelectorAll('.add-cmt-btn').forEach((btn) => {
    btn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const side = (btn.getAttribute('data-side') as 'new' | 'old') || 'new';
      const lineNum = parseInt(btn.getAttribute('data-line') || '', 10);
      if (!Number.isNaN(lineNum)) openDraftAt(side, lineNum, (ev as MouseEvent).shiftKey);
    });
  });

  el.querySelectorAll('.num-cell').forEach((cell) => {
    cell.addEventListener('click', (ev) => {
      const lineStr = cell.getAttribute('data-line');
      if (!lineStr) return;
      const lineNum = parseInt(lineStr, 10);
      const side = (cell.getAttribute('data-side') as 'new' | 'old') || 'new';
      if (!Number.isNaN(lineNum)) openDraftAt(side, lineNum, (ev as MouseEvent).shiftKey);
    });
  });

  // Draft editor controls
  const draftTa = el.querySelector('#draft-textarea') as HTMLTextAreaElement | null;
  draftTa?.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') {
      state.draft = null;
      renderDiffPane();
    } else if (ev.key === 'Enter' && (ev.metaKey || ev.ctrlKey)) {
      ev.preventDefault();
      saveDraftComment(draftTa.value);
    }
  });

  el.querySelector('#btn-cancel-draft')?.addEventListener('click', () => {
    state.draft = null;
    renderDiffPane();
  });

  el.querySelector('#btn-save-draft')?.addEventListener('click', () => {
    if (draftTa) saveDraftComment(draftTa.value);
  });

  // Existing comment actions
  el.querySelectorAll('.btn-edit-cmt').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-id');
      const c = state.comments.find((x) => x.id === id);
      if (!c) return;
      state.draft = {
        filePath: c.filePath,
        side: c.side,
        startLine: c.startLine,
        endLine: c.endLine,
        editingId: c.id,
        initialBody: c.body,
      };
      renderDiffPane();
      (document.getElementById('draft-textarea') as HTMLTextAreaElement | null)?.focus();
    });
  });

  el.querySelectorAll('.btn-del-cmt').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-id');
      if (id) deleteCommentById(id);
    });
  });

  // Apply search highlights, Mermaid diagrams & any pending cross-file jump target
  if (showingMdPreview && mdPreview) {
    renderMermaidDiagrams();
  }
  if (state.searchOpen && state.searchQuery) {
    applyInFileSearchHighlights(false);
  }
  applyPendingJump();
}

function renderReviewBar() {
  const el = document.getElementById('review-bar');
  if (!el) return;

  const openCount = state.comments.filter((c) => c.status !== 'sent').length;
  const totalCount = state.comments.length;
  const hasAny = totalCount > 0;

  el.innerHTML = `
    <button class="btn ${openCount > 0 ? 'btn-active' : ''}" id="btn-drawer" ${hasAny ? '' : 'disabled'}>
      💬 ${openCount} open${totalCount > openCount ? ` / ${totalCount} total` : ' comments'}
    </button>
    ${state.toast ? `<span class="toast">${esc(state.toast)}</span>` : ''}
    <div class="spacer"></div>
    <button class="btn" id="btn-copy-cmts" ${hasAny ? '' : 'disabled'} title="Copy formatted review comments as Markdown">Copy</button>
    ${
      state.canUpdateContext
        ? `<button class="btn ${state.attachedToChat ? 'btn-active' : ''}" id="btn-attach" ${
            hasAny ? '' : 'disabled'
          } title="Attach comments as context pill above chat input">
             ${state.attachedToChat ? 'Attached ✓ (Detach)' : 'Attach to Chat'}
           </button>`
        : ''
    }
    ${
      state.canMessage
        ? `<button class="btn btn-primary" id="btn-send" ${
            hasAny ? '' : 'disabled'
          } title="Send all review comments directly to this conversation">
             Send to Agent ↵
           </button>`
        : ''
    }
  `;

  el.querySelector('#btn-drawer')?.addEventListener('click', () => {
    state.drawerOpen = !state.drawerOpen;
    renderDrawer();
  });
  el.querySelector('#btn-copy-cmts')?.addEventListener('click', () => copyCommentsToClipboard());
  el.querySelector('#btn-attach')?.addEventListener('click', () => attachCommentsToChat());
  el.querySelector('#btn-send')?.addEventListener('click', () => sendCommentsToAgent());
}

function renderDrawer() {
  const backdrop = document.getElementById('drawer-backdrop');
  const drawer = document.getElementById('drawer');
  if (!backdrop || !drawer) return;

  backdrop.classList.toggle('open', state.drawerOpen);
  if (!state.drawerOpen) return;

  const itemsHtml = state.comments
    .map((c) => {
      const range = c.startLine === c.endLine ? `L${c.startLine}` : `L${c.startLine}-L${c.endLine}`;
      return `
        <div class="drawer-item" data-file="${esc(c.filePath)}" data-id="${esc(c.id)}">
          <div class="comment-card-header">
            <span style="font-family:var(--font-mono);font-weight:600;">${esc(c.filePath)}</span>
            <span class="comment-line-tag">${range}</span>
            ${c.status === 'sent' ? '<span class="sent-tag">Sent</span>' : ''}
            <div class="spacer"></div>
            <button class="btn btn-danger btn-drawer-del" data-id="${esc(c.id)}">Delete</button>
          </div>
          <div class="comment-body">${esc(c.body)}</div>
        </div>
      `;
    })
    .join('');

  drawer.innerHTML = `
    <div class="drawer-header">
      <span>Review Comments (${state.comments.length})</span>
      <div class="spacer"></div>
      <button class="btn btn-danger" id="btn-clear-all" ${state.comments.length ? '' : 'disabled'}>Clear All</button>
      <button class="btn" id="btn-close-drawer">Close</button>
    </div>
    <div class="drawer-list">
      ${itemsHtml || '<div class="empty-state">No comments yet.</div>'}
    </div>
  `;

  backdrop.onclick = (ev) => {
    if (ev.target === backdrop) {
      state.drawerOpen = false;
      renderDrawer();
    }
  };
  drawer.querySelector('#btn-close-drawer')?.addEventListener('click', () => {
    state.drawerOpen = false;
    renderDrawer();
  });
  drawer.querySelector('#btn-clear-all')?.addEventListener('click', () => clearAllScopeComments());
  drawer.querySelectorAll('.btn-drawer-del').forEach((btn) => {
    btn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const id = btn.getAttribute('data-id');
      if (id) deleteCommentById(id);
    });
  });
  drawer.querySelectorAll('.drawer-item').forEach((item) => {
    item.addEventListener('click', async () => {
      const fp = item.getAttribute('data-file');
      const id = item.getAttribute('data-id');
      state.drawerOpen = false;
      renderDrawer();
      if (fp) {
        state.selectedFile = fp;
        renderSidebar();
        await loadActiveFileView(fp);
        const row = document.querySelector(`[data-comment-id="${id}"]`);
        row?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    });
  });
}

function renderAll() {
  renderHeader();
  renderSidebar();
  renderDiffPane();
  renderReviewBar();
  renderDrawer();
}

// Close branch picker when clicking outside
document.addEventListener('click', () => {
  if (state.openPicker) {
    state.openPicker = null;
    renderHeader();
  }
});

// Keyboard shortcuts for in-file & cross-file search
document.addEventListener('keydown', (ev) => {
  if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === 'f') {
    ev.preventDefault();
    openSearch(ev.shiftKey ? 'all' : 'file');
  } else if (ev.key === 'Escape' && state.searchOpen && !state.draft && !state.openPicker) {
    state.searchOpen = false;
    renderSearchBar();
    renderHeader();
  }
});

// Bootstrap MCP App lifecycle (register handlers BEFORE connect!)
renderShell();

app.ontoolinput = () => {
  state.loadingSummary = true;
  renderDiffPane();
};

app.ontoolresult = (result) => {
  state.loadingSummary = false;
  if (result.structuredContent) {
    applyInitialPayload(result.structuredContent as Record<string, unknown>);
  }
};

app.onhostcontextchanged = (ctx) => {
  if (ctx.theme) {
    applyDocumentTheme(ctx.theme);
    const nextTheme = ctx.theme === 'dark' ? 'dark' : 'light';
    if (nextTheme !== state.theme) {
      state.theme = nextTheme;
      if (state.mdViewMode === 'preview' && isMarkdownFile(state.selectedFile)) {
        renderDiffPane();
      }
    }
  }
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
  if (ctx.locale) {
    state.isZh = ctx.locale.toLowerCase().startsWith('zh');
    renderAll();
  }
};

async function init() {
  await app.connect();
  const ctx = app.getHostContext();
  if (ctx?.theme) {
    applyDocumentTheme(ctx.theme);
    state.theme = ctx.theme === 'dark' ? 'dark' : 'light';
  }
  if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
  if (ctx?.locale) state.isZh = ctx.locale.toLowerCase().startsWith('zh');

  const caps = app.getHostCapabilities();
  state.canMessage = Boolean(caps?.message);
  state.canUpdateContext = Boolean(caps?.updateModelContext);

  renderAll();

  // Start lightweight auto-sync polling + immediate check on focus/visibility return
  window.setInterval(() => {
    pollForRepoChanges();
  }, 2500);
  window.addEventListener('focus', () => {
    pollForRepoChanges();
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) pollForRepoChanges();
  });

  // Fallback if launched without initial tool result after a short beat
  window.setTimeout(async () => {
    if (!state.initializedFromTool && state.repos.length === 0) {
      try {
        const res = await callTool<{
          repos: RepoInfo[];
          scopedRepoPaths?: string[];
          scopeKey?: string | null;
          conversationId?: string;
          lastWorktreeByGroup?: Record<string, string>;
          hasMoreSavedRepos?: boolean;
        }>('app_list_repos', {});
        state.repos = res.repos || [];
        state.scopedRepoPaths = res.scopedRepoPaths || [];
        state.scopeKey = typeof res.scopeKey === 'string' ? res.scopeKey : '';
        if (res.conversationId) state.conversationId = res.conversationId;
        if (res.lastWorktreeByGroup) state.lastWorktreeByGroup = res.lastWorktreeByGroup;
        state.hasMoreSavedRepos = Boolean(res.hasMoreSavedRepos);
        if (state.repos.length > 0) {
          await selectRepo(state.repos[0].path);
        } else {
          renderAll();
        }
      } catch (e) {
        state.error = e instanceof Error ? e.message : String(e);
        renderAll();
      }
    }
  }, 400);
}

init().catch((err) => {
  state.error = `Failed to connect to Antigravity host: ${err instanceof Error ? err.message : String(err)}`;
  renderAll();
});
