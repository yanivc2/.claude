#!/usr/bin/env node
// SessionStart hook: report work that was left unsaved in the two repositories
// that are shared between sessions and machines — ~/.claude and ~/Vault.
//
// Why: the standing rule is "no commit or push without an explicit request".
// That rule works, but nothing reminded anyone to ask, so finished work sat
// uncommitted for a week and a commit sat unpushed until the two machines
// diverged (2026-12-05). This hook is the reminder.
//
// It only reads. It runs local `git` queries (no fetch, no network), writes no
// file, and never commits, pushes or pulls. "Behind" is therefore only as fresh
// as the last fetch. Any internal error exits 0 silently — a broken hook must
// never block a session. Prints nothing when there is nothing to report.
//
// Registered in settings.json under hooks.SessionStart.

import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// Paths that change on their own and are not unsaved work.
const NOISE = [/^\.obsidian\//, /^session-log\.md$/, /(^|\/)\.DS_Store$/];

// Untracked files are reported only where a new file is real work.
const REPOS = [
  {
    name: '~/.claude',
    dir: join(homedir(), '.claude'),
    untracked: /^(hooks|commands|templates|\.claude\/rules)\//,
  },
  {
    name: '~/Vault',
    dir: join(homedir(), 'Vault'),
    untracked: /\.(md|base)$/,
  },
];

function git(dir, args) {
  return execFileSync('git', ['-C', dir, ...args], {
    encoding: 'utf8',
    timeout: 4000,
    stdio: ['ignore', 'pipe', 'ignore'],
  }).trim();
}

const lines = (s) => (s ? s.split('\n').map((l) => l.trim()).filter(Boolean) : []);
const real = (paths) => paths.filter((p) => !NOISE.some((re) => re.test(p)));

export function inspect(repo) {
  if (!existsSync(join(repo.dir, '.git'))) return null;
  const changed = new Set([
    ...real(lines(git(repo.dir, ['diff', '--name-only']))),
    ...real(lines(git(repo.dir, ['diff', '--cached', '--name-only']))),
  ]);
  const added = real(lines(git(repo.dir, ['ls-files', '--others', '--exclude-standard'])))
    .filter((p) => repo.untracked.test(p));

  let unpushed = 0;
  let behind = 0;
  const hasRemote = lines(git(repo.dir, ['remote'])).length > 0;
  if (hasRemote) {
    unpushed = Number(git(repo.dir, ['rev-list', '--count', 'HEAD', '--not', '--remotes'])) || 0;
    try {
      behind = Number(git(repo.dir, ['rev-list', '--count', 'HEAD..@{u}'])) || 0;
    } catch { /* no upstream for this branch */ }
  }
  return { name: repo.name, changed: changed.size, added: added.length, unpushed, behind };
}

export function describe(r) {
  const parts = [];
  if (r.changed) parts.push(`${r.changed} קבצים ששונו ולא נכנסו ל-commit`);
  if (r.added) parts.push(`${r.added} קבצים חדשים שאינם במעקב`);
  if (r.unpushed) parts.push(`${r.unpushed} commits שלא נדחפו`);
  if (r.behind) parts.push(`${r.behind} commits מאחורי origin (לפי ה-fetch האחרון)`);
  return parts.length ? `${r.name}: ${parts.join(', ')}` : null;
}

export function output(reports) {
  const found = reports.map(describe).filter(Boolean);
  if (!found.length) return null;
  const summary = found.join(' | ');
  return {
    systemMessage: `עבודה שלא נשמרה — ${summary}`,
    hookSpecificOutput: {
      hookEventName: 'SessionStart',
      additionalContext:
        `Unsaved work was found at session start: ${summary}. `
        + 'Tell the user in one line, in Hebrew, and offer to commit / push / pull. '
        + 'This is a reminder only: do not commit, push or pull unless the user asks.',
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const reports = [];
    for (const repo of REPOS) {
      try {
        const r = inspect(repo);
        if (r) reports.push(r);
      } catch { /* skip a repo that cannot be read */ }
    }
    const out = output(reports);
    if (out) process.stdout.write(JSON.stringify(out));
  } catch { /* fail-safe */ }
  process.exit(0);
}
