import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';

function emitAndExit(eventName) {
  if (eventName === 'PreToolUse') {
    process.stdout.write('{"decision":"allow"}\n');
  } else {
    process.stdout.write('{}\n');
  }
  process.exit(0);
}

let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  raw += chunk;
});

process.stdin.on('end', () => {
  let payload = {};
  try {
    payload = raw.trim() ? JSON.parse(raw) : {};
  } catch {
    emitAndExit('');
  }

  const eventName = typeof payload.hookEventName === 'string' ? payload.hookEventName : '';
  const conversationId =
    typeof payload.conversationId === 'string' ? payload.conversationId.trim() : '';
  if (!conversationId) {
    emitAndExit(eventName);
  }

  const dataDir =
    process.env.PLUGIN_DATA ||
    path.join(os.homedir(), '.gemini', 'antigravity', 'plugin_data', 'branch-review');
  const storePath = path.join(dataDir, 'workspaces.json');

  // Debounce PreInvocation on follow-up model calls once this conversation is already recorded
  if (
    eventName === 'PreInvocation' &&
    typeof payload.invocationNum === 'number' &&
    payload.invocationNum > 0
  ) {
    try {
      const existing = JSON.parse(fs.readFileSync(storePath, 'utf8'));
      if (existing?.byConversation?.[conversationId]) {
        emitAndExit(eventName);
      }
    } catch {
      // not yet recorded — proceed to record once
    }
  }

  const workspacePaths = Array.isArray(payload.workspacePaths)
    ? payload.workspacePaths.filter((p) => typeof p === 'string' && p.trim().length > 0)
    : [];
  const cwd = typeof payload.cwd === 'string' && payload.cwd.trim() ? payload.cwd.trim() : undefined;
  const projectId =
    typeof process.env.ANTIGRAVITY_PROJECT_ID === 'string' &&
    process.env.ANTIGRAVITY_PROJECT_ID.trim()
      ? process.env.ANTIGRAVITY_PROJECT_ID.trim()
      : undefined;

  try {
    fs.mkdirSync(dataDir, { recursive: true });
    let store = { byConversation: {}, byProject: {} };
    try {
      const existing = JSON.parse(fs.readFileSync(storePath, 'utf8'));
      if (existing && typeof existing === 'object') {
        store = {
          byConversation:
            existing.byConversation && typeof existing.byConversation === 'object'
              ? existing.byConversation
              : {},
          byProject:
            existing.byProject && typeof existing.byProject === 'object'
              ? existing.byProject
              : {},
        };
      }
    } catch {
      // fresh store
    }

    const now = new Date().toISOString();
    const prev = store.byConversation[conversationId];
    const unchanged =
      prev &&
      JSON.stringify(prev.workspacePaths || []) === JSON.stringify(workspacePaths) &&
      (prev.cwd || '') === (cwd || '') &&
      (prev.projectId || '') === (projectId || '');

    if (!unchanged) {
      store.byConversation[conversationId] = {
        workspacePaths,
        cwd,
        projectId,
        updatedAt: now,
      };
      if (projectId && workspacePaths.length > 0) {
        store.byProject[projectId] = {
          workspacePaths,
          updatedAt: now,
        };
      }

      // Keep map bounded to the 300 most recent conversations
      const entries = Object.entries(store.byConversation);
      if (entries.length > 300) {
        entries.sort((a, b) =>
          String(b[1]?.updatedAt || '').localeCompare(String(a[1]?.updatedAt || ''))
        );
        store.byConversation = Object.fromEntries(entries.slice(0, 300));
      }

      const tmp = `${storePath}.${process.pid}.${Date.now()}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf8');
      fs.renameSync(tmp, storePath);
    }
  } catch {
    // Fail open — never disrupt an agent turn
  }

  emitAndExit(eventName);
});
