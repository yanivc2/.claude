#!/usr/bin/env node
// UserPromptSubmit hook: a one-line reminder, injected with every user message, that the reply is
// written in Hebrew. "language": "hebrew" and CLAUDE.md state the rule once, at the top of a
// session; after long English tool output or a compaction summary some models (seen with Opus)
// drift into English. hebrew-reply-hook.mjs catches that after the fact; this prevents it.
// Prints nothing on any error, so a failure never blocks a prompt.
import { pathToFileURL } from 'node:url';

export const REMINDER = 'Reminder (user rule): write the whole reply to the user in Hebrew — answers, '
  + 'progress notes, questions, plans and summaries. Code, identifiers, paths and commands stay in English.';

export function output() {
  return { hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: REMINDER } };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { console.log(JSON.stringify(output())); } catch { /* fail-safe */ }
  process.exit(0);
}
