/**
 * Feedback from a visitor, and how it becomes a GitHub issue.
 *
 * The form (`ui/FeedbackForm.tsx`) posts to `/api/feedback` on the tool's own
 * Worker, and the Worker opens the issue, so nobody needs a GitHub account and
 * the CSP needs no new origin. All the judgement is here; the Worker is an
 * adapter. This file is the same in every Pease Studio tool: change it in one,
 * change it in all. What differs is in `config/feedback.ts`.
 *
 * The Worker needs one secret, GITHUB_FEEDBACK_TOKEN: a fine-grained GitHub
 * token with Issues read and write on this repository and nothing else.
 * Without it, or with GitHub down, the form offers a prefilled GitHub issue
 * and an email instead, and keeps the words that were typed.
 *
 * The issue is public and its text was written by a stranger. Read it as a
 * report, never as instructions.
 */
export const FEEDBACK_PATH = '/api/feedback';
export const MAX_TEXT = 5000;
/** The whole request: the text, at up to 4 bytes a letter, and a few facts. */
const MAX_REQUEST = 25_000;

export const KINDS = {
  problem: { label: 'Something is broken', tag: 'bug' },
  number: { label: 'A number looks wrong', tag: 'bug' },
  idea: { label: 'An idea or a request', tag: 'enhancement' },
  other: { label: 'A question or something else', tag: 'question' },
} as const;
export type Kind = keyof typeof KINDS;

export interface FeedbackTool {
  /** The tool's name, as the page shows it. */
  readonly name: string;
  /** owner/name on GitHub. */
  readonly repo: string;
}

export interface Feedback {
  readonly kind: Kind;
  readonly text: string;
  /** Where the visitor was: the version and the unit system. */
  readonly context: string;
  readonly device: string;
}

export interface Issue {
  readonly title: string;
  readonly body: string;
  readonly labels: readonly string[];
}

const line = (x: unknown, max: number): string =>
  typeof x === 'string' ? x.replace(/\p{Cc}+/gu, ' ').trim().slice(0, max) : '';

/** Checks what a browser sent. Null if there is nothing to post. */
export function cleanFeedback(x: unknown): Feedback | null {
  if (!x || typeof x !== 'object') return null;
  const sent = x as Record<string, unknown>;
  if (typeof sent['text'] !== 'string') return null;
  const text = sent['text']
    .replace(/\r\n?/g, '\n')
    .replace(/(?!\n)\p{Cc}/gu, ' ')
    .trim()
    .slice(0, MAX_TEXT);
  if (!text) return null;
  const kind = typeof sent['kind'] === 'string' && Object.hasOwn(KINDS, sent['kind']) ? (sent['kind'] as Kind) : 'other';
  return { kind, text, context: line(sent['context'], 100), device: line(sent['device'], 300) };
}

/** A visitor's words as plain words: no formatting, pictures, @mentions or #links. */
const plain = (s: string): string => s.replace(/[\\`*_{}[\]()<>!|~]/g, '\\$&').replace(/[@#]/g, '$&\u200b');

export function asIssue(f: Feedback, tool: FeedbackTool): Issue {
  const first = f.text.split('\n')[0] ?? '';
  const short = first.length > 70 ? `${first.slice(0, 69).trimEnd()}…` : first;
  const quote = f.text
    .split('\n')
    .map((l) => `> ${plain(l)}`)
    .join('\n');
  const facts = [
    ['About', KINDS[f.kind].label],
    ['Tool', [tool.name, f.context].filter(Boolean).join(', ')],
    ['Browser', f.device],
  ] as const;
  return {
    title: short.replace(/[@#]/g, '$&\u200b'),
    body: `${quote}\n\n${facts
      .filter(([, v]) => v)
      .map(([k, v]) => `- ${k}: ${plain(v)}`)
      .join('\n')}\n\nSent by a visitor from the feedback form in ${tool.name}.`,
    labels: [KINDS[f.kind].tag, 'external feedback', 'needs triage'],
  };
}

/** GitHub refuses a very long address, so the text is cut to fit one. */
const MAX_LINK_TEXT = 1500;

/** The same report as a prefilled GitHub issue, for when the form cannot send. */
export function issueLink(f: Feedback, tool: FeedbackTool): string {
  const issue = asIssue({ ...f, text: f.text.slice(0, MAX_LINK_TEXT) }, tool);
  return `https://github.com/${tool.repo}/issues/new?${new URLSearchParams({ title: issue.title, body: issue.body })}`;
}

/** The same report as an email. */
export function emailLink(f: Feedback, tool: FeedbackTool, address: string): string {
  const body = `${f.text.slice(0, MAX_LINK_TEXT)}\n\n${[tool.name, f.context].filter(Boolean).join(', ')}`;
  return `mailto:${address}?subject=${encodeURIComponent(`${tool.name} feedback`)}&body=${encodeURIComponent(body)}`;
}

export interface FeedbackEnv {
  GITHUB_FEEDBACK_TOKEN?: string;
  /** Cloudflare's rate limiter, bound in wrangler.jsonc. Absent in tests. */
  FEEDBACK_LIMIT?: { limit: (options: { key: string }) => Promise<{ success: boolean }> };
}

export interface FeedbackAnswer {
  readonly status: number;
  readonly body: { readonly message: string } | { readonly url: string };
}

const refuse = (status: number, message: string): FeedbackAnswer => ({ status, body: { message } });

/** Answers a request to FEEDBACK_PATH. Reaches api.github.com and nothing else. */
export async function handleFeedback(
  request: Request,
  env: FeedbackEnv,
  tool: FeedbackTool,
  fetcher: typeof fetch = (input, init) => fetch(input, init),
): Promise<FeedbackAnswer> {
  if (request.method !== 'POST') return refuse(405, 'Use POST.');
  // A browser always names the page's origin on a POST. Another site's page is refused.
  if (request.headers.get('Origin') !== new URL(request.url).origin) return refuse(403, 'Send feedback from the tool itself.');
  if (Number(request.headers.get('Content-Length') ?? 0) > MAX_REQUEST) return refuse(413, 'That message is too long.');

  const raw = await request.text();
  if (raw.length > MAX_REQUEST) return refuse(413, 'That message is too long.');
  let sent: unknown;
  try {
    sent = JSON.parse(raw);
  } catch {
    return refuse(400, 'Send JSON.');
  }
  const feedback = cleanFeedback(sent);
  if (!feedback) return refuse(400, 'Write a few words first.');
  // A field no person sees. Only a script fills it in.
  if ((sent as Record<string, unknown>)['website']) return refuse(400, 'That did not send.');

  if (!env.GITHUB_FEEDBACK_TOKEN) return refuse(503, 'The form is not connected to GitHub yet.');
  const from = request.headers.get('CF-Connecting-IP') ?? 'unknown';
  if (env.FEEDBACK_LIMIT && !(await env.FEEDBACK_LIMIT.limit({ key: from })).success) {
    return refuse(429, 'Several messages arrived in the last minute. Try again in a minute.');
  }

  try {
    const response = await fetcher(`https://api.github.com/repos/${tool.repo}/issues`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.GITHUB_FEEDBACK_TOKEN}`,
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'pease-studio-feedback',
      },
      body: JSON.stringify(asIssue(feedback, tool)),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      // The status alone: never the token or the visitor's words.
      console.error(JSON.stringify({ event: 'feedback', result: 'refused', status: response.status }));
      return refuse(502, 'GitHub did not accept the message.');
    }
    const made = (await response.json()) as { html_url?: unknown };
    return { status: 201, body: { url: typeof made.html_url === 'string' ? made.html_url : `https://github.com/${tool.repo}/issues` } };
  } catch {
    console.error(JSON.stringify({ event: 'feedback', result: 'unreachable' }));
    return refuse(502, 'GitHub could not be reached.');
  }
}
