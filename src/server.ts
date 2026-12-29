import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import * as fs from 'node:fs/promises';
import * as fsSync from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import * as crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { buildMarkdownRichDiff } from './markdown-diff.js';

const execFileAsync = promisify(execFile);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PLUGIN_ROOT = path.resolve(__dirname, '..');
const APP_URI = 'ui://branch-review/app.html';
const RESOURCE_MIME_TYPE = 'text/html;profile=mcp-app';
const WORKING_REF = '__WORKING__';
const EMPTY_TREE_SHA = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
const MAX_DIFF_LINES = 8000;

type DiffMode =
  | 'three-dot'
  | 'two-dot'
  | 'working'
  | 'uncommitted'
  | 'staged'
  | 'unstaged'
  | 'commit';

const DiffModeSchema = z.enum([
  'three-dot',
  'two-dot',
  'working',
  'uncommitted',
  'staged',
  'unstaged',
  'commit',
]);

// Parse --data-dir=... from CLI args
function getDataDir(): string {
  for (const arg of process.argv.slice(2)) {
    if (arg.startsWith('--data-dir=')) {
      return arg.slice('--data-dir='.length);
    }
  }
  return path.join(os.homedir(), '.gemini', 'plugin-data', 'branch-review');
}

const DATA_DIR = getDataDir();
const STATE_FILE = path.join(DATA_DIR, 'state.json');
const COMMENTS_FILE = path.join(DATA_DIR, 'comments.json');
const WORKSPACES_FILE = path.join(DATA_DIR, 'workspaces.json');

interface ConversationWorkspaceEntry {
  workspacePaths: string[];
  cwd?: string;
  projectId?: string;
  updatedAt: string;
}

interface WorkspacesStore {
  byConversation: Record<string, ConversationWorkspaceEntry>;
  byProject: Record<string, { workspacePaths: string[]; updatedAt: string }>;
}

interface RepoSelection {
  baseRef: string;
  headRef: string;
  diffMode: DiffMode;
  commitSha?: string;
}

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

interface PersistedState {
  lastRepoPath?: string;
  lastRepoByProject?: Record<string, string>;
  lastRepoByConversation?: Record<string, string>;
  lastWorktreeByGroup?: Record<string, string>;
  customRepos: string[];
  projectCustomRepos?: Record<string, string[]>;
  selections: Record<string, RepoSelection>;
  viewedFiles: Record<string, string[]>;
  contextLines?: number;
  sidebarWidth?: number;
  autoSync?: boolean;
}

interface ReviewComment {
  id: string;
  repoPath: string;
  baseRef: string;
  headRef: string;
  diffMode: string;
  commitSha?: string;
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

interface RepoInfo {
  path: string;
  name: string;
  parentLabel: string;
  repoGroupId: string;
  repoGroup: string;
  worktreeLabel: string;
  isMainWorktree: boolean;
  branch: string;
  dirtyCount: number;
  mtimeMs: number;
  isProjectRepo?: boolean;
}

interface FileSummary {
  filePath: string;
  oldPath?: string;
  status: 'M' | 'A' | 'D' | 'R' | 'C' | 'U' | 'T';
  additions: number;
  deletions: number;
  isBinary: boolean;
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

async function ensureDataDir(): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });
}

async function readJsonFile<T>(filePath: string, fallback: T): Promise<T> {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

async function writeJsonFile(filePath: string, data: unknown): Promise<void> {
  await ensureDataDir();
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(data, null, 2), 'utf8');
  await fs.rename(tmp, filePath);
}

async function loadState(): Promise<PersistedState> {
  const s = await readJsonFile<Partial<PersistedState>>(STATE_FILE, {});
  return {
    lastRepoPath: s.lastRepoPath,
    lastRepoByProject:
      s.lastRepoByProject && typeof s.lastRepoByProject === 'object' ? s.lastRepoByProject : {},
    lastRepoByConversation:
      s.lastRepoByConversation && typeof s.lastRepoByConversation === 'object'
        ? s.lastRepoByConversation
        : {},
    lastWorktreeByGroup:
      s.lastWorktreeByGroup && typeof s.lastWorktreeByGroup === 'object'
        ? s.lastWorktreeByGroup
        : {},
    customRepos: Array.isArray(s.customRepos) ? s.customRepos : [],
    projectCustomRepos:
      s.projectCustomRepos && typeof s.projectCustomRepos === 'object'
        ? s.projectCustomRepos
        : {},
    selections: s.selections && typeof s.selections === 'object' ? s.selections : {},
    viewedFiles: s.viewedFiles && typeof s.viewedFiles === 'object' ? s.viewedFiles : {},
    contextLines: typeof s.contextLines === 'number' ? s.contextLines : 10,
    sidebarWidth: typeof s.sidebarWidth === 'number' ? s.sidebarWidth : 245,
    autoSync: typeof s.autoSync === 'boolean' ? s.autoSync : true,
  };
}

async function loadWorkspacesStore(): Promise<WorkspacesStore> {
  const raw = await readJsonFile<Partial<WorkspacesStore>>(WORKSPACES_FILE, {});
  return {
    byConversation:
      raw.byConversation && typeof raw.byConversation === 'object' ? raw.byConversation : {},
    byProject: raw.byProject && typeof raw.byProject === 'object' ? raw.byProject : {},
  };
}

function resolveArtifactsDirForConversation(conversationId?: string): string | undefined {
  if (!conversationId || !/^[a-zA-Z0-9._-]+$/.test(conversationId)) return undefined;
  const candidates = [
    path.join(path.dirname(path.dirname(DATA_DIR)), 'brain', conversationId),
    path.join(os.homedir(), '.gemini', 'antigravity', 'brain', conversationId),
  ];
  for (const dir of candidates) {
    if (fsSync.existsSync(dir)) return dir;
  }
  return undefined;
}

function extractHostContext(
  extra?: { _meta?: Record<string, unknown> },
  fallbackConversationId?: string
): { conversationId?: string; artifactsDir?: string } {
  const meta = (extra?._meta || {}) as Record<string, unknown>;
  const convFromMeta =
    typeof meta['antigravity.google/conversation_id'] === 'string'
      ? meta['antigravity.google/conversation_id'].trim()
      : typeof meta['antigravity.google/root_conversation_id'] === 'string'
        ? meta['antigravity.google/root_conversation_id'].trim()
        : '';
  const conversationId = convFromMeta || fallbackConversationId || undefined;
  const artifactsFromMeta =
    typeof meta['antigravity.google/artifacts_dir'] === 'string' &&
    meta['antigravity.google/artifacts_dir'].trim()
      ? meta['antigravity.google/artifacts_dir'].trim()
      : undefined;
  const artifactsDir = artifactsFromMeta || resolveArtifactsDirForConversation(conversationId);
  return { conversationId, artifactsDir };
}

function findGitTopFast(candidatePath: string): string | null {
  try {
    let cur = path.resolve(candidatePath);
    if (!fsSync.existsSync(cur)) {
      cur = path.dirname(cur);
      if (!fsSync.existsSync(cur)) return null;
    } else if (!fsSync.statSync(cur).isDirectory()) {
      cur = path.dirname(cur);
    }
    const home = path.resolve(os.homedir());
    for (let depth = 0; depth < 24; depth++) {
      if (cur === home || cur === path.parse(cur).root) break;
      if (fsSync.existsSync(path.join(cur, '.git'))) {
        try {
          return fsSync.realpathSync(cur);
        } catch {
          return cur;
        }
      }
      const parent = path.dirname(cur);
      if (parent === cur) break;
      cur = parent;
    }
  } catch {
    // ignore
  }
  return null;
}

function isIgnoredSystemPath(p: string): boolean {
  const home = os.homedir();
  const norm = p.replace(/\\/g, '/');
  const ignoredPrefixes = [
    `${home}/.gemini`,
    `${home}/.agents`,
    `${home}/.config`,
    `${home}/.cache`,
    `${home}/.nvm`,
    `${home}/Library`,
    '/tmp/',
    '/private/tmp/',
    '/var/',
    '/usr/',
    '/bin/',
    '/sbin/',
    '/System/',
    '/Library/',
    '/Applications/',
    '/opt/homebrew/',
  ];
  return ignoredPrefixes.some((pref) => norm === pref || norm.startsWith(`${pref}/`) || norm.startsWith(pref));
}

async function inferWorkspacesFromTranscript(
  artifactsDir: string
): Promise<{ repoPaths: string[]; preferredWorktree?: string }> {
  const transcriptPath = path.join(artifactsDir, '.system_generated', 'logs', 'transcript.jsonl');
  try {
    const st = await fs.stat(transcriptPath);
    if (!st.isFile() || st.size === 0) return { repoPaths: [] };

    const chunks: string[] = [];
    const fh = await fs.open(transcriptPath, 'r');
    try {
      const headLen = Math.min(st.size, 64 * 1024);
      const headBuf = Buffer.alloc(headLen);
      await fh.read(headBuf, 0, headLen, 0);
      chunks.push(headBuf.toString('utf8'));

      const tailStart = Math.max(headLen, st.size - 256 * 1024);
      const tailLen = st.size - tailStart;
      if (tailLen > 0) {
        const tailBuf = Buffer.alloc(tailLen);
        await fh.read(tailBuf, 0, tailLen, tailStart);
        chunks.push(tailBuf.toString('utf8'));
      }
    } finally {
      await fh.close();
    }

    const lines = chunks.join('\n').split('\n');
    const home = os.homedir();
    const pathRegex = /((?:\/Users\/|\/home\/|~\/)[^\s"'`\\<>|;:,)}{[\]]+)/g;

    const dirToGitTopCache = new Map<string, string | null>();
    const topToGroupCache = new Map<string, string | null>();

    interface GroupScore {
      score: number;
      writeHits: number;
      latestWorktree: string;
      latestOrder: number;
    }
    const groupScores = new Map<string, GroupScore>();
    let order = 0;

    const recordCandidate = async (rawPath: string, weight: number, isWrite: boolean) => {
      if (!rawPath) return;
      const expanded = rawPath.startsWith('~/')
        ? path.join(home, rawPath.slice(2))
        : rawPath;
      if (!path.isAbsolute(expanded) || isIgnoredSystemPath(expanded)) return;

      const lookupDir = fsSync.existsSync(expanded)
        ? fsSync.statSync(expanded).isDirectory()
          ? expanded
          : path.dirname(expanded)
        : path.dirname(expanded);

      let gitTop = dirToGitTopCache.get(lookupDir);
      if (gitTop === undefined) {
        gitTop = findGitTopFast(lookupDir);
        dirToGitTopCache.set(lookupDir, gitTop);
      }
      if (!gitTop) return;

      let groupId = topToGroupCache.get(gitTop);
      if (groupId === undefined) {
        groupId = await resolveRepoGroupId(gitTop);
        topToGroupCache.set(gitTop, groupId);
      }
      if (!groupId) return;

      order++;
      const cur = groupScores.get(groupId);
      if (cur) {
        cur.score += weight;
        if (isWrite) cur.writeHits += 1;
        cur.latestWorktree = gitTop;
        cur.latestOrder = order;
      } else {
        groupScores.set(groupId, {
          score: weight,
          writeHits: isWrite ? 1 : 0,
          latestWorktree: gitTop,
          latestOrder: order,
        });
      }
    };

    const unwrapString = (v: unknown): string => {
      if (typeof v !== 'string') return '';
      const trimmed = v.trim();
      if (
        (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
        (trimmed.startsWith("'") && trimmed.endsWith("'"))
      ) {
        return trimmed.slice(1, -1);
      }
      return trimmed;
    };

    for (const line of lines) {
      if (!line.startsWith('{')) continue;
      let row: { tool_calls?: Array<{ name?: string; args?: Record<string, unknown> }> };
      try {
        row = JSON.parse(line);
      } catch {
        continue;
      }
      if (!Array.isArray(row.tool_calls)) continue;
      for (const tc of row.tool_calls) {
        const name = tc.name || '';
        const args = tc.args || {};
        const isWriteTool =
          name === 'edit_file' ||
          name === 'write_file' ||
          name === 'replace_file_content' ||
          name === 'multi_replace_file_content' ||
          name === 'write_to_file' ||
          name === 'open_branch_review';
        const isCmdTool = name === 'run_command';
        const weight = isWriteTool ? 4 : isCmdTool ? 2 : 1;

        for (const key of [
          'Path',
          'AbsolutePath',
          'TargetFile',
          'TargetDir',
          'SearchPath',
          'DirectoryPath',
          'repoPath',
          'Cwd',
        ]) {
          const val = unwrapString(args[key]);
          if (val) await recordCandidate(val, weight, isWriteTool);
        }
        if (Array.isArray(args.repoPaths)) {
          for (const p of args.repoPaths) {
            const val = unwrapString(p);
            if (val) await recordCandidate(val, 4, true);
          }
        }
        if (isCmdTool) {
          const cmd = unwrapString(args.CommandLine);
          if (cmd) {
            pathRegex.lastIndex = 0;
            let m: RegExpExecArray | null;
            let count = 0;
            while ((m = pathRegex.exec(cmd)) !== null && count < 16) {
              count++;
              await recordCandidate(m[1], 2, false);
            }
          }
        }
      }
    }

    if (groupScores.size === 0) return { repoPaths: [] };

    const ranked = Array.from(groupScores.entries()).sort((a, b) => {
      if (b[1].score !== a[1].score) return b[1].score - a[1].score;
      return b[1].latestOrder - a[1].latestOrder;
    });

    const topScore = ranked[0][1].score;
    const selectedPaths: string[] = [];
    for (let i = 0; i < ranked.length; i++) {
      const [, gs] = ranked[i];
      if (i === 0 || (gs.score >= topScore * 0.25 && gs.writeHits >= 2)) {
        selectedPaths.push(gs.latestWorktree);
      }
    }

    return {
      repoPaths: selectedPaths,
      preferredWorktree: ranked[0][1].latestWorktree,
    };
  } catch {
    return { repoPaths: [] };
  }
}

async function saveState(state: PersistedState): Promise<void> {
  await writeJsonFile(STATE_FILE, state);
}

async function loadComments(): Promise<ReviewComment[]> {
  const data = await readJsonFile<ReviewComment[]>(COMMENTS_FILE, []);
  return Array.isArray(data) ? data : [];
}

async function saveComments(comments: ReviewComment[]): Promise<void> {
  await writeJsonFile(COMMENTS_FILE, comments);
}

async function runGit(
  repoPath: string,
  args: string[],
  maxBuffer = 20 * 1024 * 1024
): Promise<{ stdout: string; stderr: string }> {
  try {
    return await execFileAsync('git', ['-C', repoPath, ...args], {
      maxBuffer,
      encoding: 'utf8',
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' },
    });
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | undefined)?.code;
    if (code === 'ENOENT') {
      throw new Error('Git executable not found in PATH. Please install Git to use Branch Review.');
    }
    throw err;
  }
}

async function isGitRepo(dirPath: string): Promise<string | null> {
  try {
    const { stdout } = await runGit(dirPath, ['rev-parse', '--show-toplevel']);
    const top = stdout.trim();
    if (!top) return null;
    try {
      return await fs.realpath(top);
    } catch {
      return top;
    }
  } catch {
    return null;
  }
}

async function expandWorktreesForRepo(repoPath: string): Promise<string[]> {
  const results = new Set<string>();
  const reposToExpand: string[] = [];

  const top = await isGitRepo(repoPath);
  if (top) {
    reposToExpand.push(top);
  } else {
    // If a Project folder is a wrapper directory containing git repos (depth 1), include those repos
    try {
      const entries = await fs.readdir(repoPath, { withFileTypes: true });
      for (const e of entries) {
        if (e.isDirectory() && !e.name.startsWith('.')) {
          const child = path.join(repoPath, e.name);
          if (fsSync.existsSync(path.join(child, '.git'))) {
            const childTop = await isGitRepo(child);
            if (childTop) reposToExpand.push(childTop);
          }
        }
      }
    } catch {
      // ignore
    }
  }

  await Promise.all(
    reposToExpand.map(async (repo) => {
      results.add(repo);
      try {
        const { stdout } = await runGit(repo, ['worktree', 'list', '--porcelain']);
        for (const line of stdout.split('\n')) {
          if (line.startsWith('worktree ')) {
            const wt = line.slice('worktree '.length).trim();
            if (wt && fsSync.existsSync(wt)) {
              try {
                results.add(await fs.realpath(wt));
              } catch {
                results.add(wt);
              }
            }
          }
        }
      } catch {
        // ignore
      }
    })
  );

  return Array.from(results);
}

async function getProjectRootPaths(): Promise<string[]> {
  const paths: string[] = [];
  try {
    const caps = server.server.getClientCapabilities();
    if (caps?.roots) {
      const res = await server.server.listRoots();
      for (const root of res.roots || []) {
        if (root.uri && root.uri.startsWith('file://')) {
          try {
            const p = fileURLToPath(root.uri);
            if (fsSync.existsSync(p)) paths.push(p);
          } catch {
            // ignore invalid file URI
          }
        }
      }
    }
  } catch {
    // Host may not implement roots/list or no workspace is active
  }
  return paths;
}

async function resolveGitDirFast(repoPath: string): Promise<string | null> {
  const dotGit = path.join(repoPath, '.git');
  try {
    const st = await fs.lstat(dotGit);
    if (st.isDirectory()) return dotGit;
    if (st.isFile()) {
      const text = await fs.readFile(dotGit, 'utf8');
      const m = /^gitdir:\s*(.+)$/m.exec(text);
      if (m) return path.resolve(repoPath, m[1].trim());
    }
  } catch {
    return null;
  }
  return null;
}

function makeProjectKey(projectRoots: string[]): string | null {
  if (projectRoots.length === 0) return null;
  const normalized = Array.from(new Set(projectRoots.map((p) => path.resolve(p)))).sort();
  return normalized.join('||');
}

async function resolveCommonGitDirFast(gitDir: string): Promise<string> {
  try {
    const commonRel = (await fs.readFile(path.join(gitDir, 'commondir'), 'utf8')).trim();
    if (commonRel) return path.resolve(gitDir, commonRel);
  } catch {
    // Primary repo (no commondir file)
  }
  return gitDir;
}

async function getRepoInfo(repoPath: string, isProjectRepo?: boolean): Promise<RepoInfo | null> {
  try {
    const gitDir = await resolveGitDirFast(repoPath);
    if (!gitDir) return null;
    const commonGitDir = await resolveCommonGitDirFast(gitDir);

    let branch = 'HEAD';
    try {
      const headText = (await fs.readFile(path.join(gitDir, 'HEAD'), 'utf8')).trim();
      if (headText.startsWith('ref: refs/heads/')) {
        branch = headText.slice('ref: refs/heads/'.length);
      } else if (headText.startsWith('ref: ')) {
        branch = headText.slice('ref: '.length);
      } else if (headText.length >= 7) {
        branch = `detached@${headText.slice(0, 7)}`;
      }
    } catch {
      // ignore
    }

    let mtimeMs = 0;
    for (const f of ['HEAD', 'index', 'logs/HEAD']) {
      try {
        const st = await fs.stat(path.join(gitDir, f));
        if (st.mtimeMs > mtimeMs) mtimeMs = st.mtimeMs;
      } catch {
        // ignore
      }
    }
    if (mtimeMs === 0) {
      const st = await fs.stat(repoPath);
      mtimeMs = st.mtimeMs;
    }

    const baseName = path.basename(repoPath);
    const parentName = path.basename(path.dirname(repoPath));
    const parentLabel =
      parentName && parentName !== os.userInfo().username && parentName !== '/'
        ? `${parentName}/${baseName}`
        : baseName;

    let canonicalCommonGitDir = commonGitDir;
    try {
      canonicalCommonGitDir = await fs.realpath(commonGitDir);
    } catch {
      canonicalCommonGitDir = path.resolve(commonGitDir);
    }
    let canonicalGitDir = gitDir;
    try {
      canonicalGitDir = await fs.realpath(gitDir);
    } catch {
      canonicalGitDir = path.resolve(gitDir);
    }

    const commonParentName =
      path.basename(canonicalCommonGitDir) === '.git'
        ? path.basename(path.dirname(canonicalCommonGitDir))
        : path.basename(canonicalCommonGitDir).replace(/\.git$/i, '');
    const repoGroup = commonParentName || baseName;
    const isMainWorktree = canonicalGitDir === canonicalCommonGitDir;

    // Clean short label for the worktree picker:
    // - main checkout: repo baseName (UI appends a "main" badge)
    // - linked worktree whose folder name repeats repoGroup (e.g. Worktrees/foo/xtron): parentName ("foo")
    // - linked worktree with its own folder name (e.g. .slim/worktrees/my-fix): baseName ("my-fix")
    const worktreeLabel = isMainWorktree
      ? baseName
      : baseName === repoGroup && parentName && parentName !== '/'
        ? parentName
        : baseName;

    return {
      path: repoPath,
      name: baseName,
      parentLabel,
      repoGroupId: canonicalCommonGitDir,
      repoGroup,
      worktreeLabel,
      isMainWorktree,
      branch,
      dirtyCount: 0,
      mtimeMs,
      isProjectRepo,
    };
  } catch {
    return null;
  }
}

interface DiscoverReposOptions {
  extraPath?: string;
  explicitRepoPaths?: string[];
  scopedRepoPaths?: string[];
  includeAllSaved?: boolean;
  conversationId?: string;
  artifactsDir?: string;
  resyncWorkspace?: boolean;
}

interface DiscoverReposResult {
  repos: RepoInfo[];
  scopedRepoPaths: string[];
  scopeKey: string | null;
  conversationId?: string;
  lastWorktreeByGroup: Record<string, string>;
  hasMoreSavedRepos: boolean;
}

async function resolveRepoGroupId(repoPath: string): Promise<string | null> {
  const info = await getRepoInfo(repoPath);
  return info ? info.repoGroupId : null;
}

async function resolveGitRootsFromPaths(paths: string[]): Promise<string[]> {
  const home = os.homedir();
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of paths) {
    if (!raw) continue;
    const resolved = raw.startsWith('~') ? path.join(home, raw.slice(1)) : path.resolve(raw);
    if (!fsSync.existsSync(resolved)) continue;
    const top = await isGitRepo(resolved);
    if (top) {
      if (!seen.has(top)) {
        seen.add(top);
        out.push(top);
      }
    } else {
      // Wrapper directory containing git repos at depth 1 (matches expandWorktreesForRepo)
      try {
        const entries = await fs.readdir(resolved, { withFileTypes: true });
        for (const e of entries) {
          if (e.isDirectory() && !e.name.startsWith('.')) {
            const child = path.join(resolved, e.name);
            if (fsSync.existsSync(path.join(child, '.git'))) {
              const childTop = await isGitRepo(child);
              if (childTop && !seen.has(childTop)) {
                seen.add(childTop);
                out.push(childTop);
              }
            }
          }
        }
      } catch {
        // ignore
      }
    }
  }
  return out;
}

async function discoverRepos(opts: DiscoverReposOptions = {}): Promise<DiscoverReposResult> {
  const home = os.homedir();
  const state = await loadState();
  let stateDirty = false;

  // 1. Authoritative project folders from MCP roots/list (hosts that support MCP roots)
  const mcpRoots = await getProjectRootPaths();

  // 2. Authoritative project folders recorded by plugin hooks.json for this conversation
  let hookWorkspacePaths: string[] = [];
  let hookCwdRepo: string | null = null;
  if (opts.conversationId) {
    const wsStore = await loadWorkspacesStore();
    const entry = wsStore.byConversation[opts.conversationId];
    if (entry) {
      hookWorkspacePaths = (entry.workspacePaths || []).filter((p) => fsSync.existsSync(p));
      if (hookWorkspacePaths.length === 0 && entry.cwd && fsSync.existsSync(entry.cwd)) {
        hookCwdRepo = await isGitRepo(entry.cwd);
      }
    }
  }

  // 3. Explicit args from open_branch_review(repoPath, repoPaths)
  const explicitRoots = await resolveGitRootsFromPaths(opts.explicitRepoPaths || []);
  const hookRoots = await resolveGitRootsFromPaths(
    hookWorkspacePaths.length > 0 ? hookWorkspacePaths : hookCwdRepo ? [hookCwdRepo] : []
  );
  const mcpGitRoots = await resolveGitRootsFromPaths(mcpRoots);
  const uiScopedRoots = opts.resyncWorkspace
    ? []
    : await resolveGitRootsFromPaths(opts.scopedRepoPaths || []);

  // 4. Transcript fallback ONLY for older/idle conversations not yet recorded by hooks.json
  let transcriptRepoPaths: string[] = [];
  let transcriptPreferredWorktree: string | undefined;
  if (
    !opts.includeAllSaved &&
    explicitRoots.length === 0 &&
    mcpGitRoots.length === 0 &&
    hookRoots.length === 0 &&
    uiScopedRoots.length === 0 &&
    opts.artifactsDir
  ) {
    const inferred = await inferWorkspacesFromTranscript(opts.artifactsDir);
    transcriptRepoPaths = inferred.repoPaths;
    transcriptPreferredWorktree = inferred.preferredWorktree;
  }

  // Combine authoritative project/session roots in priority order:
  // If hooks.json or MCP roots gave us the project's Folders, ALWAYS include them alongside any explicit repoPath.
  const projectRootsCombined: string[] = [];
  const seenProj = new Set<string>();
  const addUnique = (arr: string[]) => {
    for (const p of arr) {
      if (!seenProj.has(p)) {
        seenProj.add(p);
        projectRootsCombined.push(p);
      }
    }
  };

  if (mcpGitRoots.length > 0 || hookRoots.length > 0) {
    addUnique(explicitRoots);
    addUnique(mcpGitRoots);
    addUnique(hookRoots);
  } else if (explicitRoots.length > 0) {
    addUnique(explicitRoots);
  } else if (uiScopedRoots.length > 0) {
    addUnique(uiScopedRoots);
  } else if (transcriptRepoPaths.length > 0) {
    addUnique(transcriptRepoPaths);
  }

  const scopeKey = makeProjectKey(projectRootsCombined);

  // Resolve explicit extraPath (from UI "+" button)
  let addedTop: string | null = null;
  if (opts.extraPath) {
    const resolved = opts.extraPath.startsWith('~')
      ? path.join(home, opts.extraPath.slice(1))
      : path.resolve(opts.extraPath);
    addedTop = await isGitRepo(resolved);
  }

  // Persist manually added "+" paths strictly to the current project scope (or global only if unscoped)
  if (addedTop) {
    if (scopeKey && !opts.includeAllSaved) {
      if (!state.projectCustomRepos) state.projectCustomRepos = {};
      const list = state.projectCustomRepos[scopeKey] || [];
      if (!list.includes(addedTop)) {
        state.projectCustomRepos[scopeKey] = [addedTop, ...list].slice(0, 30);
        stateDirty = true;
      }
    }
    const existingGroupIds = new Set<string>();
    for (const p of state.customRepos) {
      const gid = await resolveRepoGroupId(p);
      if (gid) existingGroupIds.add(gid);
    }
    const addedGid = await resolveRepoGroupId(addedTop);
    if (!addedGid || !existingGroupIds.has(addedGid)) {
      if (!state.customRepos.includes(addedTop)) {
        state.customRepos.unshift(addedTop);
        state.customRepos = state.customRepos.slice(0, 30);
        stateDirty = true;
      }
    }
  }

  // Also keep global saved history aware of visited repos (for standalone unscoped chats only)
  if (projectRootsCombined.length > 0) {
    const existingGroupIds = new Set<string>();
    for (const p of state.customRepos) {
      const gid = await resolveRepoGroupId(p);
      if (gid) existingGroupIds.add(gid);
    }
    for (const top of projectRootsCombined) {
      const gid = await resolveRepoGroupId(top);
      if (gid && !existingGroupIds.has(gid)) {
        state.customRepos.unshift(top);
        state.customRepos = state.customRepos.slice(0, 30);
        existingGroupIds.add(gid);
        stateDirty = true;
      }
    }
  }

  if (stateDirty) {
    await saveState(state);
  }

  const isScoped = !opts.includeAllSaved && projectRootsCombined.length > 0;
  const projectSeedPaths = new Set<string>(projectRootsCombined);
  const seedPaths = new Set<string>(projectRootsCombined);

  if (addedTop) {
    seedPaths.add(addedTop);
  }

  if (isScoped && scopeKey) {
    // Scoped mode: ONLY active project/conversation repos + custom paths added inside THIS project
    const projCustom = state.projectCustomRepos?.[scopeKey] || [];
    for (const p of projCustom) {
      if (fsSync.existsSync(p)) seedPaths.add(p);
    }
  } else if (!isScoped) {
    // Unscoped mode (e.g., standalone chat not in a project, or user clicked "Show all saved")
    for (const p of state.customRepos) {
      if (fsSync.existsSync(p)) seedPaths.add(p);
    }
    if (state.lastRepoPath && fsSync.existsSync(state.lastRepoPath)) {
      seedPaths.add(state.lastRepoPath);
    }
  }

  // Expand `git worktree list` ONLY for the scoped seed repos
  const projectExpandedPaths = new Set<string>();
  if (projectSeedPaths.size > 0) {
    const projLists = await Promise.all(
      Array.from(projectSeedPaths).map((p) => expandWorktreesForRepo(p))
    );
    for (const list of projLists) {
      for (const wt of list) projectExpandedPaths.add(wt);
    }
  }

  const allPaths = new Set<string>(projectExpandedPaths);
  const remainingSeeds = Array.from(seedPaths).filter((p) => !projectSeedPaths.has(p));
  if (remainingSeeds.length > 0) {
    const extraLists = await Promise.all(remainingSeeds.map((p) => expandWorktreesForRepo(p)));
    for (const list of extraLists) {
      for (const wt of list) allPaths.add(wt);
    }
  }

  const infos = (
    await Promise.all(
      Array.from(allPaths).map((p) =>
        getRepoInfo(p, isScoped ? projectExpandedPaths.has(p) : false)
      )
    )
  ).filter((x): x is RepoInfo => x !== null);

  const inScopeSet = new Set(infos.map((i) => i.path));
  const convLast =
    opts.conversationId && state.lastRepoByConversation?.[opts.conversationId]
      ? state.lastRepoByConversation[opts.conversationId]
      : undefined;
  const projLast = scopeKey ? state.lastRepoByProject?.[scopeKey] : undefined;

  const preferredRepo =
    (addedTop && inScopeSet.has(addedTop) ? addedTop : undefined) ||
    (explicitRoots[0] && inScopeSet.has(explicitRoots[0]) ? explicitRoots[0] : undefined) ||
    (convLast && inScopeSet.has(convLast) ? convLast : undefined) ||
    (transcriptPreferredWorktree && inScopeSet.has(transcriptPreferredWorktree)
      ? transcriptPreferredWorktree
      : undefined) ||
    (projLast && inScopeSet.has(projLast) ? projLast : undefined) ||
    (!isScoped && state.lastRepoPath && inScopeSet.has(state.lastRepoPath)
      ? state.lastRepoPath
      : undefined);

  infos.sort((a, b) => {
    if (preferredRepo && a.path === preferredRepo) return -1;
    if (preferredRepo && b.path === preferredRepo) return 1;
    if (a.isProjectRepo && !b.isProjectRepo) return -1;
    if (!a.isProjectRepo && b.isProjectRepo) return 1;
    return b.mtimeMs - a.mtimeMs;
  });

  // Check if there are additional saved repositories outside the current scope
  let hasMoreSavedRepos = false;
  if (isScoped) {
    const includedGroups = new Set(infos.map((i) => i.repoGroupId));
    for (const p of state.customRepos) {
      if (!fsSync.existsSync(p)) continue;
      const gid = await resolveRepoGroupId(p);
      if (gid && !includedGroups.has(gid)) {
        hasMoreSavedRepos = true;
        break;
      }
    }
  }

  return {
    repos: infos,
    scopedRepoPaths: opts.includeAllSaved ? [] : projectRootsCombined,
    scopeKey: opts.includeAllSaved ? null : scopeKey,
    conversationId: opts.conversationId,
    lastWorktreeByGroup: state.lastWorktreeByGroup || {},
    hasMoreSavedRepos,
  };
}

async function removeRepoGroupFromState(groupId: string, scopeKey?: string | null): Promise<void> {
  const state = await loadState();
  const keepIfNotGroup = async (paths: string[]) => {
    const kept: string[] = [];
    for (const p of paths) {
      if (!fsSync.existsSync(p)) continue;
      const gid = await resolveRepoGroupId(p);
      if (gid !== groupId) kept.push(p);
    }
    return kept;
  };

  if (scopeKey) {
    // Scoped removal: ONLY remove manually added custom repos for THIS project, never touch other projects!
    if (state.projectCustomRepos?.[scopeKey]) {
      state.projectCustomRepos[scopeKey] = await keepIfNotGroup(state.projectCustomRepos[scopeKey]);
    }
    await saveState(state);
    return;
  }

  // Unscoped removal (standalone chat / "Show all saved" view)
  state.customRepos = await keepIfNotGroup(state.customRepos);
  if (state.lastRepoPath) {
    const gid = await resolveRepoGroupId(state.lastRepoPath);
    if (gid === groupId) state.lastRepoPath = undefined;
  }
  if (state.lastWorktreeByGroup && state.lastWorktreeByGroup[groupId]) {
    delete state.lastWorktreeByGroup[groupId];
  }
  await saveState(state);
}

async function refExists(repoPath: string, ref: string): Promise<boolean> {
  if (!ref || ref === WORKING_REF) return true;
  try {
    await runGit(repoPath, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
    return true;
  } catch {
    return false;
  }
}

async function listRefs(repoPath: string) {
  const [headRes, localRes, remoteRes, tagRes, originHeadRes, statusRes] = await Promise.all([
    runGit(repoPath, ['rev-parse', '--abbrev-ref', 'HEAD']).catch(() => ({ stdout: 'HEAD' })),
    runGit(repoPath, [
      'for-each-ref',
      '--sort=-committerdate',
      '--format=%(refname:short)\t%(objectname:short)\t%(committerdate:relative)',
      'refs/heads',
    ]).catch(() => ({ stdout: '' })),
    runGit(repoPath, [
      'for-each-ref',
      '--sort=-committerdate',
      '--count=2000',
      '--format=%(refname:short)\t%(objectname:short)\t%(committerdate:relative)',
      'refs/remotes',
    ]).catch(() => ({ stdout: '' })),
    runGit(repoPath, [
      'for-each-ref',
      '--sort=-creatordate',
      '--count=100',
      '--format=%(refname:short)\t%(objectname:short)\t%(creatordate:relative)',
      'refs/tags',
    ]).catch(() => ({ stdout: '' })),
    runGit(repoPath, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']).catch(() => ({
      stdout: '',
    })),
    runGit(repoPath, ['status', '--porcelain']).catch(() => ({ stdout: '' })),
  ]);

  const parseList = (out: string) =>
    out
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => {
        const [name, sha, date] = l.split('\t');
        return { name, sha: sha || '', date: date || '' };
      })
      .filter((r) => r.name && !r.name.endsWith('/HEAD'));

  const currentBranch = headRes.stdout.trim();
  const localBranches = parseList(localRes.stdout);
  const remoteBranches = parseList(remoteRes.stdout);
  const tags = parseList(tagRes.stdout);
  const defaultOriginBranch = originHeadRes.stdout.trim();
  const hasWorkingChanges = statusRes.stdout.trim().length > 0;

  // Smart default baseRef detection:
  // 1. Saved selection for this repo
  // 2. Closest ancestor/merge-base among candidate integration branches
  const state = await loadState();
  const saved = state.selections[repoPath];
  let suggestedBase = '';
  if (saved?.baseRef && (await refExists(repoPath, saved.baseRef))) {
    suggestedBase = saved.baseRef;
  } else {
    const isIntegrationBranch = (name: string) =>
      (Boolean(defaultOriginBranch) && name === defaultOriginBranch) ||
      /^(origin\/)?(main|master|develop|dev|release|prod)$/i.test(name) ||
      /^(origin\/)?(release|hotfix)\//i.test(name);

    const candidateNames = new Set<string>();
    const commonNames = ['main', 'master', 'develop', 'dev'];
    for (const b of localBranches) {
      if (b.name !== currentBranch) {
        if (
          commonNames.includes(b.name) ||
          /^(main|master|develop|release|prod)/i.test(b.name)
        ) {
          candidateNames.add(b.name);
        }
      }
    }
    if (defaultOriginBranch && defaultOriginBranch !== `origin/${currentBranch}`) {
      candidateNames.add(defaultOriginBranch);
    }
    for (const b of remoteBranches) {
      if (
        b.name !== `origin/${currentBranch}` &&
        /^origin\/(main|master|develop|dev|release|prod)$/i.test(b.name)
      ) {
        candidateNames.add(b.name);
      }
    }
    // Also add first 6 local branches as fallback candidates
    for (const b of localBranches.slice(0, 6)) {
      if (b.name !== currentBranch) candidateNames.add(b.name);
    }

    // Score candidates by fewest commits between merge-base and HEAD.
    // Never heavily penalize ahead === 0 on primary integration branches (e.g. origin/master)
    // because freshly branched worktrees with uncommitted edits sit right on origin/master
    // while local `master` can be dozens of commits stale.
    let bestRef = '';
    let bestScore = Number.POSITIVE_INFINITY;
    await Promise.all(
      Array.from(candidateNames)
        .slice(0, 18)
        .map(async (cand) => {
          try {
            const { stdout: mb } = await runGit(repoPath, ['merge-base', cand, 'HEAD']);
            const baseSha = mb.trim();
            if (!baseSha) return;
            const { stdout: cnt } = await runGit(repoPath, [
              'rev-list',
              '--count',
              `${baseSha}..HEAD`,
            ]);
            const ahead = parseInt(cnt.trim(), 10);
            if (Number.isNaN(ahead)) return;
            const integration = isIntegrationBranch(cand);
            // Penalize peer non-integration branches at the exact same commit as HEAD
            const zeroPenalty =
              ahead === 0 ? (integration ? (hasWorkingChanges ? 0 : 0.2) : 100000) : 0;
            const nonIntegrationPenalty = integration ? 0 : 2;
            // Slight preference for local branch over remote ONLY when tied on ahead count
            const remotePenalty = cand.startsWith('origin/') ? 0.5 : 0;
            const score = ahead + zeroPenalty + nonIntegrationPenalty + remotePenalty;
            if (score < bestScore) {
              bestScore = score;
              bestRef = cand;
            }
          } catch {
            // ignore
          }
        })
    );

    suggestedBase =
      bestRef ||
      defaultOriginBranch ||
      localBranches.find((b) => b.name !== currentBranch)?.name ||
      'HEAD~1';
  }

  const suggestedHead =
    saved?.headRef && (saved.headRef === WORKING_REF || (await refExists(repoPath, saved.headRef)))
      ? saved.headRef
      : currentBranch && currentBranch !== 'HEAD'
        ? currentBranch
        : 'HEAD';

  const suggestedMode: DiffMode =
    saved?.diffMode ||
    (suggestedHead === WORKING_REF || hasWorkingChanges ? 'working' : 'three-dot');
  const suggestedCommitSha = saved?.commitSha;

  return {
    repoPath,
    currentBranch,
    defaultOriginBranch,
    localBranches,
    remoteBranches,
    tags,
    suggestedBase,
    suggestedHead,
    suggestedMode,
    suggestedCommitSha,
  };
}

function makeScopeKey(
  repoPath: string,
  baseRef: string,
  headRef: string,
  diffMode: DiffMode,
  commitSha?: string
): string {
  if (diffMode === 'uncommitted' || diffMode === 'staged' || diffMode === 'unstaged') {
    return `${repoPath}::mode:${diffMode}`;
  }
  if (diffMode === 'commit' && commitSha) {
    return `${repoPath}::commit:${commitSha}`;
  }
  return `${repoPath}::${baseRef}::${headRef}`;
}

function matchesCommentScope(
  c: ReviewComment,
  repoPath: string,
  baseRef: string,
  headRef: string,
  diffMode: DiffMode,
  commitSha?: string
): boolean {
  if (c.repoPath !== repoPath) return false;
  if (diffMode === 'uncommitted' || diffMode === 'staged' || diffMode === 'unstaged') {
    return c.diffMode === diffMode;
  }
  if (diffMode === 'commit') {
    return c.diffMode === 'commit' && c.commitSha === commitSha;
  }
  return (
    c.baseRef === baseRef &&
    c.headRef === headRef &&
    c.diffMode !== 'uncommitted' &&
    c.diffMode !== 'staged' &&
    c.diffMode !== 'unstaged' &&
    c.diffMode !== 'commit'
  );
}

async function resolveCommitParent(repoPath: string, commitSha: string): Promise<string> {
  try {
    const { stdout } = await runGit(repoPath, ['rev-parse', '--verify', '--quiet', `${commitSha}^`]);
    const p = stdout.trim();
    return p || EMPTY_TREE_SHA;
  } catch {
    return EMPTY_TREE_SHA;
  }
}

async function buildDiffArgs(
  repoPath: string,
  baseRef: string,
  headRef: string,
  diffMode: DiffMode,
  commitSha?: string
): Promise<{ rangeArgs: string[]; includeUntracked: boolean }> {
  if (diffMode === 'uncommitted') {
    return { rangeArgs: ['HEAD'], includeUntracked: true };
  }
  if (diffMode === 'staged') {
    return { rangeArgs: ['--cached'], includeUntracked: false };
  }
  if (diffMode === 'unstaged') {
    return { rangeArgs: [], includeUntracked: true };
  }
  if (diffMode === 'commit') {
    const target = commitSha || 'HEAD';
    const parent = await resolveCommitParent(repoPath, target);
    return { rangeArgs: [parent, target], includeUntracked: false };
  }
  if (diffMode === 'working' || headRef === WORKING_REF) {
    return { rangeArgs: [baseRef], includeUntracked: true };
  }
  if (diffMode === 'two-dot') {
    return { rangeArgs: [`${baseRef}..${headRef}`], includeUntracked: false };
  }
  return { rangeArgs: [`${baseRef}...${headRef}`], includeUntracked: false };
}

async function computeSyncFingerprint(
  repoPath: string,
  baseRef: string,
  headRef: string,
  diffMode: DiffMode,
  commitSha?: string
): Promise<string> {
  const safeRev = async (ref: string) => {
    if (!ref || ref === WORKING_REF) return '';
    try {
      const { stdout } = await runGit(repoPath, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
      return stdout.trim();
    } catch {
      return '';
    }
  };

  const [headSha, baseSha, targetHeadSha, statusRes] = await Promise.all([
    safeRev('HEAD'),
    safeRev(baseRef),
    safeRev(headRef),
    runGit(repoPath, ['status', '--porcelain', '-z']).catch(() => ({ stdout: '' })),
  ]);

  const hash = crypto.createHash('sha1');
  hash.update(`mode:${diffMode}|commit:${commitSha || ''}|HEAD:${headSha}|base:${baseSha}|head:${targetHeadSha}\n`);
  hash.update(statusRes.stdout);

  // Include mtime & size of dirty/untracked files so edits to already-modified files trigger sync immediately
  if (statusRes.stdout) {
    const tokens = statusRes.stdout.split('\0');
    const dirtyPaths: string[] = [];
    for (let i = 0; i < tokens.length && dirtyPaths.length < 80; i++) {
      const entry = tokens[i];
      if (!entry || entry.length < 4) continue;
      const x = entry[0];
      const fp = entry.slice(3);
      if (x === 'R' || x === 'C') i++;
      if (fp) dirtyPaths.push(fp);
    }
    const stats = await Promise.all(
      dirtyPaths.map(async (fp) => {
        try {
          const st = await fs.stat(path.join(repoPath, fp));
          return `${fp}:${st.size}:${Math.floor(st.mtimeMs)}`;
        } catch {
          return `${fp}:missing`;
        }
      })
    );
    hash.update('\n' + stats.join('|'));
  }

  return hash.digest('hex');
}

async function getWorkingCounts(repoPath: string): Promise<WorkingCounts> {
  try {
    const { stdout } = await runGit(repoPath, ['status', '--porcelain', '-z']);
    const tokens = stdout.split('\0');
    let uncommitted = 0;
    let staged = 0;
    let unstaged = 0;
    for (let i = 0; i < tokens.length; i++) {
      const entry = tokens[i];
      if (!entry || entry.length < 3) continue;
      const x = entry[0];
      const y = entry[1];
      if (x === 'R' || x === 'C') i++; // skip original path token
      uncommitted++;
      if (x !== ' ' && x !== '?') staged++;
      if ((y !== ' ' && y !== '?') || (x === '?' && y === '?')) unstaged++;
    }
    return { uncommitted, staged, unstaged };
  } catch {
    return { uncommitted: 0, staged: 0, unstaged: 0 };
  }
}

async function getBranchCommits(
  repoPath: string,
  baseRef: string,
  headRef: string
): Promise<CommitInfo[]> {
  const targetHead = !headRef || headRef === WORKING_REF ? 'HEAD' : headRef;
  try {
    const { stdout } = await runGit(repoPath, [
      'log',
      '-n',
      '60',
      '--format=%H%x1f%h%x1f%s%x1f%an%x1f%cr',
      `${baseRef}..${targetHead}`,
    ]);
    return stdout
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => {
        const [sha, shortSha, subject, author, relativeDate] = l.split('\x1f');
        return {
          sha: sha || '',
          shortSha: shortSha || (sha || '').slice(0, 7),
          subject: subject || '',
          author: author || '',
          relativeDate: relativeDate || '',
        };
      })
      .filter((c) => c.sha);
  } catch {
    return [];
  }
}

async function getDiffSummary(
  repoPath: string,
  baseRef: string,
  headRef: string,
  diffMode: DiffMode,
  commitSha?: string,
  ctx?: { conversationId?: string; scopeKey?: string | null }
) {
  const [commits, workingCounts] = await Promise.all([
    getBranchCommits(repoPath, baseRef, headRef),
    getWorkingCounts(repoPath),
  ]);

  let activeCommitSha = commitSha;
  if (diffMode === 'commit' && !activeCommitSha) {
    activeCommitSha = commits[0]?.sha || 'HEAD';
  }

  const { rangeArgs, includeUntracked } = await buildDiffArgs(
    repoPath,
    baseRef,
    headRef,
    diffMode,
    activeCommitSha
  );

  const [numstatRes, nameStatusRes, mergeBaseRes] = await Promise.all([
    runGit(repoPath, ['diff', '-M', '--numstat', '-z', ...rangeArgs]),
    runGit(repoPath, ['diff', '-M', '--name-status', '-z', ...rangeArgs]),
    headRef === WORKING_REF
      ? runGit(repoPath, ['rev-parse', '--short', baseRef]).catch(() => ({ stdout: '' }))
      : runGit(repoPath, ['merge-base', baseRef, headRef]).catch(() => ({ stdout: '' })),
  ]);

  // Parse --name-status -z
  const statusMap = new Map<string, { status: FileSummary['status']; oldPath?: string }>();
  const nsTokens = nameStatusRes.stdout.split('\0');
  for (let i = 0; i < nsTokens.length; ) {
    const rawStatus = nsTokens[i++];
    if (!rawStatus) break;
    const code = rawStatus[0] as FileSummary['status'];
    if (code === 'R' || code === 'C') {
      const oldPath = nsTokens[i++];
      const newPath = nsTokens[i++];
      if (newPath) statusMap.set(newPath, { status: code, oldPath });
    } else {
      const filePath = nsTokens[i++];
      if (filePath) statusMap.set(filePath, { status: code });
    }
  }

  // Parse --numstat -z
  // Format: "<add>\t<del>\t<path>\0" OR for rename: "<add>\t<del>\t\0<old>\0<new>\0"
  const files: FileSummary[] = [];
  const numTokens = numstatRes.stdout.split('\0');
  for (let i = 0; i < numTokens.length; ) {
    const entry = numTokens[i++];
    if (!entry) continue;
    const parts = entry.split('\t');
    if (parts.length < 3) continue;
    const addRaw = parts[0];
    const delRaw = parts[1];
    let filePath = parts.slice(2).join('\t');
    let oldPath: string | undefined;
    if (filePath === '') {
      // Rename entry
      oldPath = numTokens[i++];
      filePath = numTokens[i++];
    }
    if (!filePath) continue;
    const isBinary = addRaw === '-' && delRaw === '-';
    const additions = isBinary ? 0 : parseInt(addRaw, 10) || 0;
    const deletions = isBinary ? 0 : parseInt(delRaw, 10) || 0;
    const st = statusMap.get(filePath);
    files.push({
      filePath,
      oldPath: oldPath || st?.oldPath,
      status: st?.status || 'M',
      additions,
      deletions,
      isBinary,
    });
  }

  // Add untracked files in working mode
  if (includeUntracked) {
    try {
      const { stdout: untrackedOut } = await runGit(repoPath, [
        'ls-files',
        '--others',
        '--exclude-standard',
        '-z',
      ]);
      const existing = new Set(files.map((f) => f.filePath));
      for (const fp of untrackedOut.split('\0').filter(Boolean)) {
        if (existing.has(fp)) continue;
        let lineCount = 0;
        let isBinary = false;
        try {
          const buf = await fs.readFile(path.join(repoPath, fp));
          if (buf.subarray(0, 8000).includes(0)) {
            isBinary = true;
          } else {
            const text = buf.toString('utf8');
            lineCount = text.length === 0 ? 0 : text.split('\n').length;
          }
        } catch {
          // ignore
        }
        files.push({
          filePath: fp,
          status: 'U',
          additions: lineCount,
          deletions: 0,
          isBinary,
        });
      }
    } catch {
      // ignore
    }
  }

  files.sort((a, b) => a.filePath.localeCompare(b.filePath));

  const totalAdditions = files.reduce((s, f) => s + f.additions, 0);
  const totalDeletions = files.reduce((s, f) => s + f.deletions, 0);

  // Save last selection (per-conversation, per-project, per-repo-group worktree, and global fallback)
  const state = await loadState();
  state.lastRepoPath = repoPath;
  const projectKey = ctx?.scopeKey || makeProjectKey(await getProjectRootPaths());
  if (projectKey) {
    if (!state.lastRepoByProject) state.lastRepoByProject = {};
    state.lastRepoByProject[projectKey] = repoPath;
  }
  if (ctx?.conversationId) {
    if (!state.lastRepoByConversation) state.lastRepoByConversation = {};
    state.lastRepoByConversation[ctx.conversationId] = repoPath;
    const convEntries = Object.entries(state.lastRepoByConversation);
    if (convEntries.length > 300) {
      state.lastRepoByConversation = Object.fromEntries(convEntries.slice(-300));
    }
  }
  const groupId = await resolveRepoGroupId(repoPath);
  if (groupId) {
    if (!state.lastWorktreeByGroup) state.lastWorktreeByGroup = {};
    state.lastWorktreeByGroup[groupId] = repoPath;
  }
  state.selections[repoPath] = { baseRef, headRef, diffMode, commitSha: activeCommitSha };
  await saveState(state);

  const scopeKey = makeScopeKey(repoPath, baseRef, headRef, diffMode, activeCommitSha);
  const viewed = state.viewedFiles[scopeKey] || [];

  return {
    repoPath,
    baseRef,
    headRef,
    diffMode,
    commitSha: activeCommitSha,
    mergeBase: mergeBaseRes.stdout.trim().slice(0, 10),
    commits,
    workingCounts,
    totalFiles: files.length,
    totalAdditions,
    totalDeletions,
    files,
    viewedFiles: viewed,
  };
}

function parseUnifiedDiff(patch: string): {
  hunks: DiffHunk[];
  isBinary: boolean;
  truncated: boolean;
} {
  const lines = patch.split('\n');
  const hunks: DiffHunk[] = [];
  let isBinary = false;
  let truncated = false;
  let renderedCount = 0;
  let current: DiffHunk | null = null;
  let oldLine = 0;
  let newLine = 0;

  const hunkHeaderRe = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith('Binary files ') || line === 'GIT binary patch') {
      isBinary = true;
      continue;
    }
    const m = hunkHeaderRe.exec(line);
    if (m) {
      if (renderedCount >= MAX_DIFF_LINES) {
        truncated = true;
        break;
      }
      oldLine = parseInt(m[1], 10);
      const oldLines = m[2] !== undefined ? parseInt(m[2], 10) : 1;
      newLine = parseInt(m[3], 10);
      const newLines = m[4] !== undefined ? parseInt(m[4], 10) : 1;
      current = {
        header: line,
        oldStart: oldLine,
        oldLines,
        newStart: newLine,
        newLines,
        lines: [],
      };
      hunks.push(current);
      continue;
    }
    if (!current) continue;
    if (line.startsWith('\\ No newline at end of file')) {
      continue;
    }
    if (renderedCount >= MAX_DIFF_LINES) {
      truncated = true;
      break;
    }
    if (line.startsWith('+')) {
      current.lines.push({
        type: 'add',
        oldLine: null,
        newLine: newLine++,
        content: line.slice(1),
      });
      renderedCount++;
    } else if (line.startsWith('-')) {
      current.lines.push({
        type: 'del',
        oldLine: oldLine++,
        newLine: null,
        content: line.slice(1),
      });
      renderedCount++;
    } else if (line.startsWith(' ')) {
      current.lines.push({
        type: 'context',
        oldLine: oldLine++,
        newLine: newLine++,
        content: line.slice(1),
      });
      renderedCount++;
    }
  }

  return { hunks, isBinary, truncated };
}

async function readOldSideFileText(
  repoPath: string,
  baseRef: string,
  headRef: string,
  diffMode: DiffMode,
  oldFilePath: string,
  commitSha?: string
): Promise<string> {
  try {
    if (diffMode === 'uncommitted' || diffMode === 'staged') {
      const { stdout } = await runGit(repoPath, ['show', `HEAD:${oldFilePath}`], 5 * 1024 * 1024);
      return stdout;
    }
    if (diffMode === 'unstaged') {
      const { stdout } = await runGit(repoPath, ['show', `:${oldFilePath}`], 5 * 1024 * 1024);
      return stdout;
    }
    if (diffMode === 'commit') {
      const target = commitSha || 'HEAD';
      const parent = await resolveCommitParent(repoPath, target);
      if (parent === EMPTY_TREE_SHA) return '';
      const { stdout } = await runGit(repoPath, ['show', `${parent}:${oldFilePath}`], 5 * 1024 * 1024);
      return stdout;
    }
    if (diffMode === 'three-dot') {
      const mbRes = await runGit(repoPath, ['merge-base', baseRef, headRef]).catch(() => ({
        stdout: baseRef,
      }));
      const base = mbRes.stdout.trim() || baseRef;
      const { stdout } = await runGit(repoPath, ['show', `${base}:${oldFilePath}`], 5 * 1024 * 1024);
      return stdout;
    }
    // two-dot or working
    const { stdout } = await runGit(repoPath, ['show', `${baseRef}:${oldFilePath}`], 5 * 1024 * 1024);
    return stdout;
  } catch {
    return '';
  }
}

async function readNewSideFileLines(
  repoPath: string,
  headRef: string,
  diffMode: DiffMode,
  filePath: string,
  commitSha?: string
): Promise<string[] | null> {
  try {
    if (
      diffMode === 'working' ||
      diffMode === 'uncommitted' ||
      diffMode === 'unstaged' ||
      headRef === WORKING_REF
    ) {
      const fullPath = path.join(repoPath, filePath);
      const st = await fs.stat(fullPath);
      if (st.size > 2 * 1024 * 1024) return null;
      const content = await fs.readFile(fullPath, 'utf8');
      return content.split('\n');
    } else if (diffMode === 'staged') {
      const { stdout } = await runGit(repoPath, ['show', `:${filePath}`], 5 * 1024 * 1024);
      return stdout.split('\n');
    } else if (diffMode === 'commit') {
      const ref = commitSha || 'HEAD';
      const { stdout } = await runGit(repoPath, ['show', `${ref}:${filePath}`], 5 * 1024 * 1024);
      return stdout.split('\n');
    } else {
      const { stdout } = await runGit(repoPath, ['show', `${headRef}:${filePath}`], 5 * 1024 * 1024);
      return stdout.split('\n');
    }
  } catch {
    return null;
  }
}

async function getFileDiff(
  repoPath: string,
  baseRef: string,
  headRef: string,
  diffMode: DiffMode,
  filePath: string,
  oldPath?: string,
  status?: string,
  contextLines = 3,
  ignoreWhitespace = false,
  commitSha?: string
) {
  const absPath = path.join(repoPath, filePath);

  // Untracked file handling
  if (status === 'U') {
    try {
      const st = await fs.stat(absPath);
      if (st.size > 1.5 * 1024 * 1024) {
        return {
          filePath,
          oldPath,
          absPath,
          status: 'U',
          isBinary: false,
          tooLarge: true,
          hunks: [],
          totalNewLines: 0,
        };
      }
      const buf = await fs.readFile(absPath);
      if (buf.subarray(0, 8000).includes(0)) {
        return {
          filePath,
          oldPath,
          absPath,
          status: 'U',
          isBinary: true,
          hunks: [],
          totalNewLines: 0,
        };
      }
      const rawLines = buf.toString('utf8').split('\n');
      const truncated = rawLines.length > MAX_DIFF_LINES;
      const sliced = truncated ? rawLines.slice(0, MAX_DIFF_LINES) : rawLines;
      const hunkLines: DiffLine[] = sliced.map((content, idx) => ({
        type: 'add',
        oldLine: null,
        newLine: idx + 1,
        content,
      }));
      return {
        filePath,
        oldPath,
        absPath,
        status: 'U',
        isBinary: false,
        truncated,
        totalNewLines: rawLines.length,
        hunks: [
          {
            header: `@@ -0,0 +1,${sliced.length} @@ (untracked file)`,
            oldStart: 0,
            oldLines: 0,
            newStart: 1,
            newLines: sliced.length,
            lines: hunkLines,
          },
        ],
      };
    } catch (err) {
      return {
        filePath,
        oldPath,
        absPath,
        status: 'U',
        isBinary: false,
        error: String(err),
        hunks: [],
        totalNewLines: 0,
      };
    }
  }

  const { rangeArgs } = await buildDiffArgs(repoPath, baseRef, headRef, diffMode, commitSha);
  const args = ['diff', '-M', `-U${Math.max(0, Math.min(99999, contextLines))}`];
  if (ignoreWhitespace) args.push('-w');
  args.push(...rangeArgs, '--');
  if (oldPath && oldPath !== filePath) args.push(oldPath);
  args.push(filePath);

  const { stdout } = await runGit(repoPath, args);
  const { hunks, isBinary, truncated } = parseUnifiedDiff(stdout);
  const newLinesArr =
    status === 'D'
      ? null
      : await readNewSideFileLines(repoPath, headRef, diffMode, filePath, commitSha);

  return {
    filePath,
    oldPath,
    absPath,
    status: status || 'M',
    isBinary,
    truncated,
    totalNewLines: newLinesArr ? newLinesArr.length : 0,
    hunks,
  };
}

interface SearchMatch {
  filePath: string;
  lineType: 'add' | 'del' | 'context';
  oldLine: number | null;
  newLine: number | null;
  content: string;
}

async function searchDiff(
  repoPath: string,
  baseRef: string,
  headRef: string,
  diffMode: DiffMode,
  query: string,
  caseSensitive = false,
  maxResults = 200,
  commitSha?: string
): Promise<{ matches: SearchMatch[]; truncated: boolean }> {
  const needle = caseSensitive ? query : query.toLowerCase();
  if (!needle) return { matches: [], truncated: false };

  const { rangeArgs, includeUntracked } = await buildDiffArgs(
    repoPath,
    baseRef,
    headRef,
    diffMode,
    commitSha
  );
  const { stdout } = await runGit(
    repoPath,
    ['diff', '-M', '-U3', ...rangeArgs],
    40 * 1024 * 1024
  );

  const matches: SearchMatch[] = [];
  let truncated = false;
  const lines = stdout.split('\n');
  let curFile = '';
  let inHunk = false;
  let oldLine = 0;
  let newLine = 0;
  const hunkRe = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

  const pushIfMatch = (
    filePath: string,
    lineType: 'add' | 'del' | 'context',
    oLine: number | null,
    nLine: number | null,
    content: string
  ) => {
    const hay = caseSensitive ? content : content.toLowerCase();
    if (!hay.includes(needle)) return;
    if (matches.length >= maxResults) {
      truncated = true;
      return;
    }
    matches.push({
      filePath,
      lineType,
      oldLine: oLine,
      newLine: nLine,
      content: content.length > 240 ? content.slice(0, 240) + '…' : content,
    });
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith('diff --git ')) {
      curFile = '';
      inHunk = false;
      continue;
    }
    if (!inHunk && line.startsWith('+++ b/')) {
      curFile = line.slice('+++ b/'.length);
      continue;
    }
    if (!inHunk && line.startsWith('--- a/') && !curFile) {
      curFile = line.slice('--- a/'.length);
      continue;
    }
    const hm = hunkRe.exec(line);
    if (hm) {
      oldLine = parseInt(hm[1], 10);
      newLine = parseInt(hm[2], 10);
      inHunk = true;
      continue;
    }
    if (!inHunk || !curFile) continue;
    if (line.startsWith('\\ No newline')) continue;

    if (line.startsWith('+')) {
      pushIfMatch(curFile, 'add', null, newLine++, line.slice(1));
    } else if (line.startsWith('-')) {
      pushIfMatch(curFile, 'del', oldLine++, null, line.slice(1));
    } else if (line.startsWith(' ')) {
      pushIfMatch(curFile, 'context', oldLine++, newLine++, line.slice(1));
    }
    if (truncated) break;
  }

  // Also search untracked files when in working mode
  if (includeUntracked && !truncated) {
    try {
      const { stdout: untrackedOut } = await runGit(repoPath, [
        'ls-files',
        '--others',
        '--exclude-standard',
        '-z',
      ]);
      for (const fp of untrackedOut.split('\0').filter(Boolean)) {
        if (truncated) break;
        try {
          const abs = path.join(repoPath, fp);
          const st = await fs.stat(abs);
          if (st.size > 1.5 * 1024 * 1024) continue;
          const buf = await fs.readFile(abs);
          if (buf.subarray(0, 8000).includes(0)) continue;
          const fileLines = buf.toString('utf8').split('\n');
          for (let idx = 0; idx < fileLines.length; idx++) {
            pushIfMatch(fp, 'add', null, idx + 1, fileLines[idx]);
            if (truncated) break;
          }
        } catch {
          // ignore
        }
      }
    } catch {
      // ignore
    }
  }

  return { matches, truncated };
}

function formatDiffScopeLabel(
  baseRef: string,
  headRef: string,
  diffMode: string,
  commitSha?: string
): string {
  if (diffMode === 'uncommitted') return 'Uncommitted (HEAD -> Working Tree)';
  if (diffMode === 'staged') return 'Staged (HEAD -> Index)';
  if (diffMode === 'unstaged') return 'Unstaged (Index -> Working Tree)';
  if (diffMode === 'commit' && commitSha) {
    return `Commit ${commitSha.slice(0, 7)} (on ${headRef})`;
  }
  const headLabel = headRef === WORKING_REF ? 'Working Tree' : headRef;
  const sep = diffMode === 'two-dot' ? '..' : '...';
  return `${baseRef}${sep}${headLabel}`;
}

function formatCommentsMarkdown(
  comments: ReviewComment[],
  repoPath: string,
  baseRef: string,
  headRef: string,
  diffMode: string,
  commitSha?: string
): string {
  const open = comments.filter((c) => c.status !== 'sent');
  const list = open.length > 0 ? open : comments;
  if (list.length === 0) return 'No review comments.';

  const scopeLabel = formatDiffScopeLabel(baseRef, headRef, diffMode, commitSha);
  const lines: string[] = [
    `## Branch Review Feedback`,
    `- **Repository / Worktree**: \`${repoPath}\``,
    `- **Diff**: \`${scopeLabel}\``,
    `- **Comments**: ${list.length}`,
    '',
  ];

  // Group by filePath
  const byFile = new Map<string, ReviewComment[]>();
  for (const c of list) {
    const arr = byFile.get(c.filePath) || [];
    arr.push(c);
    byFile.set(c.filePath, arr);
  }

  for (const [fp, fileComments] of byFile.entries()) {
    fileComments.sort((a, b) => a.startLine - b.startLine);
    lines.push(`### \`${fp}\``);
    for (const c of fileComments) {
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

  lines.push('Please address the review comments above in the specified repository/worktree.');
  return lines.join('\n');
}

// Create MCP Server
const server = new McpServer(
  {
    name: 'branch-review',
    version: '1.0.0',
  },
  {
    capabilities: {
      resources: {},
      tools: {},
    },
  }
);

// 1. Register UI HTML resource
server.registerResource(
  'Branch Review UI',
  APP_URI,
  {
    title: 'Branch Review UI',
    description: 'Interactive Git branch/worktree diff viewer and inline review comment panel',
    mimeType: RESOURCE_MIME_TYPE,
    _meta: {
      ui: {
        prefersBorder: false,
      },
    },
  },
  async () => {
    const htmlPath = path.join(PLUGIN_ROOT, 'dist', 'app.html');
    const html = await fs.readFile(htmlPath, 'utf8');
    return {
      contents: [
        {
          uri: APP_URI,
          mimeType: RESOURCE_MIME_TYPE,
          text: html,
          _meta: {
            ui: {
              prefersBorder: false,
            },
          },
        },
      ],
    };
  }
);

// 2. Main entrypoint tool (aux_pane + model callable)
server.registerTool(
  'open_branch_review',
  {
    title: 'Branch Review',
    description:
      'Open the interactive Branch Review side panel to compare any Git branches/refs or worktree changes, inspect diffs, and leave line-level comments synced back to this conversation.',
    inputSchema: {
      repoPath: z
        .string()
        .optional()
        .describe('Absolute path to the primary Git repository or worktree to open. Optional; auto-discovers if omitted.'),
      repoPaths: z
        .array(z.string())
        .optional()
        .describe('Optional list of all Git repository/worktree paths linked to the current project or conversation. Keeps the repo switcher scoped to these repositories.'),
      baseRef: z
        .string()
        .optional()
        .describe('Base branch, tag, or commit ref to compare from (e.g., "main", "develop").'),
      headRef: z
        .string()
        .optional()
        .describe('Head branch, commit ref, or "__WORKING__" for working tree.'),
      diffMode: DiffModeSchema.optional().describe(
        'Diff mode: three-dot (PR diff), two-dot (direct diff), working (branch+working), uncommitted, staged, unstaged, or commit.'
      ),
      commitSha: z
        .string()
        .optional()
        .describe('Commit SHA to inspect when diffMode is "commit".'),
    },
    _meta: {
      ui: {
        resourceUri: APP_URI,
      },
      'com.google.antigravity/ui': {
        entrypoints: [{ type: 'aux_pane', title: 'Branch Review' }],
      },
    },
  },
  async (args, extra) => {
    const hostCtx = extractHostContext(extra as { _meta?: Record<string, unknown> });
    const explicitInputs = [args.repoPath, ...(args.repoPaths || [])].filter(
      (p): p is string => Boolean(p)
    );
    const discovered = await discoverRepos({
      explicitRepoPaths: explicitInputs,
      conversationId: hostCtx.conversationId,
      artifactsDir: hostCtx.artifactsDir,
    });
    const repos = discovered.repos;
    let selectedRepo = args.repoPath ? await isGitRepo(args.repoPath) : null;
    if (!selectedRepo && repos.length > 0) {
      selectedRepo = repos[0].path;
    }

    if (!selectedRepo) {
      return {
        content: [
          {
            type: 'text',
            text: 'Opened Branch Review panel. No Git repositories were auto-detected; enter a repository or worktree path in the panel.',
          },
        ],
        structuredContent: {
          repos: [],
          selectedRepo: null,
          scopedRepoPaths: discovered.scopedRepoPaths,
          scopeKey: discovered.scopeKey,
          conversationId: discovered.conversationId,
          lastWorktreeByGroup: discovered.lastWorktreeByGroup,
          hasMoreSavedRepos: discovered.hasMoreSavedRepos,
        },
      };
    }

    const refs = await listRefs(selectedRepo);
    const baseRef = args.baseRef || refs.suggestedBase;
    const headRef = args.headRef || refs.suggestedHead;
    const diffMode: DiffMode =
      args.diffMode || (headRef === WORKING_REF ? 'working' : refs.suggestedMode || 'three-dot');
    const commitSha = args.commitSha || (diffMode === 'commit' ? refs.suggestedCommitSha : undefined);

    let summary = null;
    let error: string | undefined;
    try {
      summary = await getDiffSummary(selectedRepo, baseRef, headRef, diffMode, commitSha, {
        conversationId: discovered.conversationId,
        scopeKey: discovered.scopeKey,
      });
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }

    const effectiveCommit = summary?.commitSha || commitSha;
    const savedState = await loadState();
    const allComments = await loadComments();
    const comments = allComments.filter((c) =>
      matchesCommentScope(c, selectedRepo, baseRef, headRef, diffMode, effectiveCommit)
    );

    const scopeLabel = formatDiffScopeLabel(baseRef, headRef, diffMode, effectiveCommit);
    const textSummary = summary
      ? `Opened Branch Review for ${selectedRepo} (${scopeLabel}): ${summary.totalFiles} files changed (+${summary.totalAdditions} -${summary.totalDeletions}), ${comments.filter((c) => c.status !== 'sent').length} open comment(s).`
      : `Opened Branch Review for ${selectedRepo}. Error loading diff: ${error}`;

    return {
      content: [{ type: 'text', text: textSummary }],
      structuredContent: {
        repos,
        selectedRepo,
        scopedRepoPaths: discovered.scopedRepoPaths,
        scopeKey: discovered.scopeKey,
        conversationId: discovered.conversationId,
        lastWorktreeByGroup: savedState.lastWorktreeByGroup || discovered.lastWorktreeByGroup,
        hasMoreSavedRepos: discovered.hasMoreSavedRepos,
        refs,
        summary,
        comments,
        prefs: {
          contextLines: savedState.contextLines ?? 10,
          sidebarWidth: savedState.sidebarWidth ?? 245,
          autoSync: savedState.autoSync ?? true,
        },
        error,
      },
    };
  }
);

// 3. Model + App tool: read pending comments
server.registerTool(
  'get_review_comments',
  {
    title: 'Get Branch Review Comments',
    description:
      'Read saved inline code review comments from Branch Review (optionally filtered by repoPath). Useful when the user asks to address their pending review comments.',
    inputSchema: {
      repoPath: z.string().optional().describe('Optional repository/worktree path filter.'),
      includeSent: z.boolean().optional().describe('Include comments already marked as sent.'),
    },
  },
  async ({ repoPath, includeSent }) => {
    const all = await loadComments();
    const filtered = all.filter((c) => {
      if (repoPath && c.repoPath !== repoPath) return false;
      if (!includeSent && c.status === 'sent') return false;
      return true;
    });

    if (filtered.length === 0) {
      return {
        content: [{ type: 'text', text: 'No pending Branch Review comments found.' }],
        structuredContent: { comments: [] },
      };
    }

    const first = filtered[0];
    const md = formatCommentsMarkdown(
      filtered,
      first.repoPath,
      first.baseRef,
      first.headRef,
      first.diffMode,
      first.commitSha
    );
    return {
      content: [{ type: 'text', text: md }],
      structuredContent: { comments: filtered },
    };
  }
);

// --- App-only tools (hidden from model, callable by the UI iframe) ---
const APP_ONLY_META = { ui: { visibility: ['app'] } };

server.registerTool(
  'app_list_repos',
  {
    title: 'List Git Repositories & Worktrees',
    description:
      'Discover local Git repos and worktrees, optionally scoping to workspace paths, adding a path, or removing a saved repository group.',
    inputSchema: {
      extraPath: z.string().optional(),
      scopedRepoPaths: z.array(z.string()).optional(),
      scopeKey: z.string().optional(),
      conversationId: z.string().optional(),
      includeAllSaved: z.boolean().optional(),
      resyncWorkspace: z.boolean().optional(),
      removeRepoGroupId: z.string().optional(),
    },
    _meta: APP_ONLY_META,
  },
  async (
    {
      extraPath,
      scopedRepoPaths,
      scopeKey,
      conversationId,
      includeAllSaved,
      resyncWorkspace,
      removeRepoGroupId,
    },
    extra
  ) => {
    const hostCtx = extractHostContext(extra as { _meta?: Record<string, unknown> }, conversationId);
    let customError: string | undefined;
    let addedPath: string | null = null;
    if (removeRepoGroupId) {
      await removeRepoGroupFromState(removeRepoGroupId, scopeKey || null);
    }
    if (extraPath) {
      const resolved = extraPath.startsWith('~')
        ? path.join(os.homedir(), extraPath.slice(1))
        : path.resolve(extraPath);
      addedPath = await isGitRepo(resolved);
      if (!addedPath) {
        customError = `Not a valid Git repository: ${resolved}`;
      }
    }
    const filteredScoped: string[] = [];
    if (scopedRepoPaths && scopedRepoPaths.length > 0) {
      for (const p of scopedRepoPaths) {
        if (removeRepoGroupId) {
          const gid = await resolveRepoGroupId(p);
          if (gid === removeRepoGroupId) continue;
        }
        filteredScoped.push(p);
      }
    }
    const discovered = await discoverRepos({
      extraPath: addedPath || undefined,
      scopedRepoPaths: filteredScoped.length > 0 ? filteredScoped : undefined,
      includeAllSaved,
      resyncWorkspace,
      conversationId: hostCtx.conversationId,
      artifactsDir: hostCtx.artifactsDir,
    });
    return {
      content: [{ type: 'text', text: `Found ${discovered.repos.length} repositories.` }],
      structuredContent: {
        repos: discovered.repos,
        scopedRepoPaths: discovered.scopedRepoPaths,
        scopeKey: discovered.scopeKey,
        conversationId: discovered.conversationId,
        lastWorktreeByGroup: discovered.lastWorktreeByGroup,
        hasMoreSavedRepos: discovered.hasMoreSavedRepos,
        addedPath,
        error: customError,
      },
    };
  }
);

server.registerTool(
  'app_list_refs',
  {
    title: 'List Git Refs',
    description: 'List branches, tags, and suggested diff refs for a repository.',
    inputSchema: {
      repoPath: z.string(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ repoPath }) => {
    const refs = await listRefs(repoPath);
    return {
      content: [{ type: 'text', text: `Loaded refs for ${repoPath}` }],
      structuredContent: refs,
    };
  }
);

server.registerTool(
  'app_get_diff_summary',
  {
    title: 'Get Diff Summary',
    description: 'Get changed files and stats for the selected diff mode or commit.',
    inputSchema: {
      repoPath: z.string(),
      baseRef: z.string(),
      headRef: z.string(),
      diffMode: DiffModeSchema,
      commitSha: z.string().optional(),
      conversationId: z.string().optional(),
      scopeKey: z.string().optional(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ repoPath, baseRef, headRef, diffMode, commitSha, conversationId, scopeKey }, extra) => {
    const hostCtx = extractHostContext(extra as { _meta?: Record<string, unknown> }, conversationId);
    try {
      const summary = await getDiffSummary(repoPath, baseRef, headRef, diffMode, commitSha, {
        conversationId: hostCtx.conversationId,
        scopeKey: scopeKey || null,
      });
      const allComments = await loadComments();
      const comments = allComments.filter((c) =>
        matchesCommentScope(c, repoPath, baseRef, headRef, diffMode, summary.commitSha)
      );
      return {
        content: [{ type: 'text', text: `${summary.totalFiles} files changed.` }],
        structuredContent: { summary, comments },
      };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      return {
        isError: true,
        content: [{ type: 'text', text: msg }],
        structuredContent: { error: msg },
      };
    }
  }
);

server.registerTool(
  'app_get_file_diff',
  {
    title: 'Get File Diff',
    description: 'Get parsed hunks for a single file diff.',
    inputSchema: {
      repoPath: z.string(),
      baseRef: z.string(),
      headRef: z.string(),
      diffMode: DiffModeSchema,
      commitSha: z.string().optional(),
      filePath: z.string(),
      oldPath: z.string().optional(),
      status: z.string().optional(),
      contextLines: z.number().optional(),
      ignoreWhitespace: z.boolean().optional(),
    },
    _meta: APP_ONLY_META,
  },
  async (args) => {
    try {
      const diff = await getFileDiff(
        args.repoPath,
        args.baseRef,
        args.headRef,
        args.diffMode,
        args.filePath,
        args.oldPath,
        args.status,
        args.contextLines ?? 3,
        args.ignoreWhitespace ?? false,
        args.commitSha
      );
      return {
        content: [{ type: 'text', text: `Loaded diff for ${args.filePath}` }],
        structuredContent: diff,
      };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      return {
        isError: true,
        content: [{ type: 'text', text: msg }],
        structuredContent: { error: msg },
      };
    }
  }
);

server.registerTool(
  'app_get_markdown_preview',
  {
    title: 'Get Markdown Rich Diff Preview',
    description:
      'Render a Markdown file diff with block-level added/deleted/modified annotations, CJK-aware inline highlights, KaTeX math, and source line mappings.',
    inputSchema: {
      repoPath: z.string(),
      baseRef: z.string(),
      headRef: z.string(),
      diffMode: DiffModeSchema,
      commitSha: z.string().optional(),
      filePath: z.string(),
      oldPath: z.string().optional(),
      status: z.string().optional(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ repoPath, baseRef, headRef, diffMode, commitSha, filePath, oldPath, status }) => {
    try {
      const absPath = path.join(repoPath, filePath);
      const oldText =
        status === 'A' || status === 'U'
          ? ''
          : await readOldSideFileText(
              repoPath,
              baseRef,
              headRef,
              diffMode,
              oldPath || filePath,
              commitSha
            );
      const newLines =
        status === 'D'
          ? []
          : (await readNewSideFileLines(repoPath, headRef, diffMode, filePath, commitSha)) || [];
      const newText = newLines.join('\n');

      const preview = buildMarkdownRichDiff(filePath, absPath, oldText, newText);
      return {
        content: [
          {
            type: 'text',
            text: `Rendered Markdown preview for ${filePath} (+${preview.counts.added}, -${preview.counts.deleted}, ~${preview.counts.modified}).`,
          },
        ],
        structuredContent: preview as unknown as Record<string, unknown>,
      };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      return {
        isError: true,
        content: [{ type: 'text', text: msg }],
        structuredContent: { error: msg },
      };
    }
  }
);

server.registerTool(
  'app_search_diff',
  {
    title: 'Search Across All Changed Files',
    description: 'Search text across all diff hunks in the current comparison.',
    inputSchema: {
      repoPath: z.string(),
      baseRef: z.string(),
      headRef: z.string(),
      diffMode: DiffModeSchema,
      commitSha: z.string().optional(),
      query: z.string(),
      caseSensitive: z.boolean().optional(),
      maxResults: z.number().int().min(1).max(500).optional(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ repoPath, baseRef, headRef, diffMode, commitSha, query, caseSensitive, maxResults }) => {
    try {
      const res = await searchDiff(
        repoPath,
        baseRef,
        headRef,
        diffMode,
        query,
        caseSensitive ?? false,
        maxResults ?? 200,
        commitSha
      );
      return {
        content: [{ type: 'text', text: `Found ${res.matches.length} match(es).` }],
        structuredContent: res,
      };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      return {
        isError: true,
        content: [{ type: 'text', text: msg }],
        structuredContent: { error: msg, matches: [], truncated: false },
      };
    }
  }
);

server.registerTool(
  'app_expand_context',
  {
    title: 'Expand Context Lines',
    description: 'Fetch unchanged lines from a file to expand context between hunks.',
    inputSchema: {
      repoPath: z.string(),
      headRef: z.string(),
      diffMode: DiffModeSchema,
      commitSha: z.string().optional(),
      filePath: z.string(),
      startNewLine: z.number(),
      endNewLine: z.number(),
      oldLineOffset: z.number(),
    },
    _meta: APP_ONLY_META,
  },
  async ({
    repoPath,
    headRef,
    diffMode,
    commitSha,
    filePath,
    startNewLine,
    endNewLine,
    oldLineOffset,
  }) => {
    const fileLines = await readNewSideFileLines(repoPath, headRef, diffMode, filePath, commitSha);
    if (!fileLines) {
      return {
        content: [{ type: 'text', text: 'Could not read file lines.' }],
        structuredContent: { lines: [] },
      };
    }
    const start = Math.max(1, startNewLine);
    const end = Math.min(fileLines.length, endNewLine);
    const lines: DiffLine[] = [];
    for (let ln = start; ln <= end; ln++) {
      lines.push({
        type: 'context',
        oldLine: ln + oldLineOffset > 0 ? ln + oldLineOffset : null,
        newLine: ln,
        content: fileLines[ln - 1] ?? '',
      });
    }
    return {
      content: [{ type: 'text', text: `Expanded ${lines.length} lines.` }],
      structuredContent: { lines },
    };
  }
);

server.registerTool(
  'app_save_comment',
  {
    title: 'Save Inline Comment',
    description: 'Create or update a persisted inline review comment.',
    inputSchema: {
      id: z.string().optional(),
      repoPath: z.string(),
      baseRef: z.string(),
      headRef: z.string(),
      diffMode: DiffModeSchema,
      commitSha: z.string().optional(),
      filePath: z.string(),
      side: z.enum(['new', 'old']),
      startLine: z.number(),
      endLine: z.number(),
      codeSnippet: z.string(),
      body: z.string(),
    },
    _meta: APP_ONLY_META,
  },
  async (args) => {
    const comments = await loadComments();
    const now = new Date().toISOString();
    let savedComment: ReviewComment;
    if (args.id) {
      const idx = comments.findIndex((c) => c.id === args.id);
      if (idx >= 0) {
        comments[idx] = {
          ...comments[idx],
          body: args.body,
          updatedAt: now,
          status: 'open',
        };
        savedComment = comments[idx];
      } else {
        savedComment = {
          id: args.id,
          repoPath: args.repoPath,
          baseRef: args.baseRef,
          headRef: args.headRef,
          diffMode: args.diffMode,
          commitSha: args.commitSha,
          filePath: args.filePath,
          side: args.side,
          startLine: args.startLine,
          endLine: args.endLine,
          codeSnippet: args.codeSnippet,
          body: args.body,
          status: 'open',
          createdAt: now,
          updatedAt: now,
        };
        comments.push(savedComment);
      }
    } else {
      savedComment = {
        id: crypto.randomUUID(),
        repoPath: args.repoPath,
        baseRef: args.baseRef,
        headRef: args.headRef,
        diffMode: args.diffMode,
        commitSha: args.commitSha,
        filePath: args.filePath,
        side: args.side,
        startLine: args.startLine,
        endLine: args.endLine,
        codeSnippet: args.codeSnippet,
        body: args.body,
        status: 'open',
        createdAt: now,
        updatedAt: now,
      };
      comments.push(savedComment);
    }
    await saveComments(comments);
    const scoped = comments.filter((c) =>
      matchesCommentScope(
        c,
        args.repoPath,
        args.baseRef,
        args.headRef,
        args.diffMode,
        args.commitSha
      )
    );
    return {
      content: [{ type: 'text', text: 'Saved comment.' }],
      structuredContent: { comment: savedComment, comments: scoped },
    };
  }
);

server.registerTool(
  'app_delete_comment',
  {
    title: 'Delete or Mark Comments',
    description: 'Delete one comment, clear scope comments, or mark them as sent.',
    inputSchema: {
      repoPath: z.string(),
      baseRef: z.string(),
      headRef: z.string(),
      diffMode: DiffModeSchema.optional(),
      commitSha: z.string().optional(),
      id: z.string().optional(),
      action: z.enum(['delete_one', 'clear_scope', 'mark_sent']).default('delete_one'),
    },
    _meta: APP_ONLY_META,
  },
  async ({ repoPath, baseRef, headRef, diffMode, commitSha, id, action }) => {
    const mode: DiffMode = diffMode || 'three-dot';
    let comments = await loadComments();
    if (action === 'delete_one' && id) {
      comments = comments.filter((c) => c.id !== id);
    } else if (action === 'clear_scope') {
      comments = comments.filter(
        (c) => !matchesCommentScope(c, repoPath, baseRef, headRef, mode, commitSha)
      );
    } else if (action === 'mark_sent') {
      const now = new Date().toISOString();
      comments = comments.map((c) =>
        matchesCommentScope(c, repoPath, baseRef, headRef, mode, commitSha)
          ? { ...c, status: 'sent', updatedAt: now }
          : c
      );
    }
    await saveComments(comments);
    const scoped = comments.filter((c) =>
      matchesCommentScope(c, repoPath, baseRef, headRef, mode, commitSha)
    );
    return {
      content: [{ type: 'text', text: `Updated comments (${action}).` }],
      structuredContent: { comments: scoped },
    };
  }
);

server.registerTool(
  'app_check_sync',
  {
    title: 'Check Repository Sync Fingerprint',
    description: 'Compute a lightweight fingerprint of refs and dirty file stats to detect changes for auto-sync.',
    inputSchema: {
      repoPath: z.string(),
      baseRef: z.string(),
      headRef: z.string(),
      diffMode: DiffModeSchema,
      commitSha: z.string().optional(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ repoPath, baseRef, headRef, diffMode, commitSha }) => {
    try {
      const fingerprint = await computeSyncFingerprint(
        repoPath,
        baseRef,
        headRef,
        diffMode,
        commitSha
      );
      return {
        content: [{ type: 'text', text: fingerprint }],
        structuredContent: { fingerprint },
      };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      return {
        isError: true,
        content: [{ type: 'text', text: msg }],
        structuredContent: { error: msg },
      };
    }
  }
);

server.registerTool(
  'app_save_prefs',
  {
    title: 'Save UI Preferences',
    description:
      'Persist Branch Review UI preferences such as default context lines, sidebar width, and auto-sync.',
    inputSchema: {
      contextLines: z.number().int().min(0).max(99999).optional(),
      sidebarWidth: z.number().int().min(160).max(800).optional(),
      autoSync: z.boolean().optional(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ contextLines, sidebarWidth, autoSync }) => {
    const state = await loadState();
    if (typeof contextLines === 'number') {
      state.contextLines = contextLines;
    }
    if (typeof sidebarWidth === 'number') {
      state.sidebarWidth = sidebarWidth;
    }
    if (typeof autoSync === 'boolean') {
      state.autoSync = autoSync;
    }
    await saveState(state);
    return {
      content: [{ type: 'text', text: 'Saved preferences.' }],
      structuredContent: {
        prefs: {
          contextLines: state.contextLines ?? 10,
          sidebarWidth: state.sidebarWidth ?? 245,
          autoSync: state.autoSync ?? true,
        },
      },
    };
  }
);

server.registerTool(
  'app_toggle_viewed',
  {
    title: 'Toggle File Viewed State',
    description: 'Mark or unmark a file as viewed in the current diff scope.',
    inputSchema: {
      repoPath: z.string(),
      baseRef: z.string(),
      headRef: z.string(),
      diffMode: DiffModeSchema.optional(),
      commitSha: z.string().optional(),
      filePath: z.string(),
      viewed: z.boolean(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ repoPath, baseRef, headRef, diffMode, commitSha, filePath, viewed }) => {
    const state = await loadState();
    const key = makeScopeKey(repoPath, baseRef, headRef, diffMode || 'three-dot', commitSha);
    const set = new Set<string>(state.viewedFiles[key] || []);
    if (viewed) set.add(filePath);
    else set.delete(filePath);
    state.viewedFiles[key] = Array.from(set);
    await saveState(state);
    return {
      content: [{ type: 'text', text: 'Updated viewed state.' }],
      structuredContent: { viewedFiles: state.viewedFiles[key] },
    };
  }
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error('branch-review server error:', err);
  process.exit(1);
});
