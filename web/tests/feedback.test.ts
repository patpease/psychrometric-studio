import { describe, expect, it, vi } from 'vitest';

import { FEEDBACK_TOOL as TOOL } from '../src/config/feedback';
import { asIssue, cleanFeedback, emailLink, handleFeedback, issueLink, MAX_TEXT } from '../src/feedback/feedback';

const URL_ = 'https://tool.test/api/feedback';
const good = { kind: 'number', text: 'The peak reads high.\nExpected 40.', context: 'v1, IP units', device: 'Firefox' };

const post = (body: unknown, headers: Record<string, string> = {}) =>
  new Request(URL_, {
    method: 'POST',
    headers: { Origin: 'https://tool.test', 'Content-Type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

const github = (status = 201) =>
  vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ html_url: `https://github.com/${TOOL.repo}/issues/7` }), { status }));

const env = { GITHUB_FEEDBACK_TOKEN: 'secret-token' };

describe('a message', () => {
  it('needs words', () => {
    for (const x of [null, 'x', {}, { text: 4 }, { text: '  \n ' }]) expect(cleanFeedback(x)).toBeNull();
  });

  it('keeps line breaks, drops control characters, and is cut to length', () => {
    expect(cleanFeedback({ text: 'a\r\nb\u0007c' })?.text).toBe('a\nb c');
    expect(cleanFeedback({ text: 'x'.repeat(MAX_TEXT + 50) })?.text).toHaveLength(MAX_TEXT);
  });

  it('falls back to "other" for a kind it does not know, inherited names included', () => {
    expect(cleanFeedback({ text: 'a', kind: 'toString' })?.kind).toBe('other');
  });
});

describe('the issue', () => {
  it('is labelled for triage and quotes every line', () => {
    const issue = asIssue(cleanFeedback(good)!, TOOL);
    expect(issue.title).toBe('The peak reads high.');
    expect(issue.labels).toEqual(['bug', 'external feedback', 'needs triage']);
    expect(issue.body).toContain('> The peak reads high.\n> Expected 40.');
    expect(issue.body).toContain('v1, IP units');
  });

  it('mentions nobody, links nothing and renders no markup', () => {
    const issue = asIssue(cleanFeedback({ text: '@patpease see #1 ![x](https://e.test/a.png) <img src=x>' })!, TOOL);
    for (const s of [issue.title, issue.body]) expect(s).not.toMatch(/@patpease|#1/);
    expect(issue.body).not.toMatch(/(^|[^\\])(!\[|<img)/);
  });

  it('has a prefilled link that GitHub will accept, at any length of text', () => {
    const link = issueLink(cleanFeedback({ text: '#'.repeat(MAX_TEXT) })!, TOOL);
    expect(link.startsWith(`https://github.com/${TOOL.repo}/issues/new?`)).toBe(true);
    expect(issueLink(cleanFeedback({ text: 'w '.repeat(MAX_TEXT) })!, TOOL).length).toBeLessThan(8000);
    expect(emailLink(cleanFeedback(good)!, TOOL, 'a@b.test')).toMatch(/^mailto:a@b\.test\?subject=.+&body=.+/);
  });
});

describe('the route', () => {
  it('opens an issue in this tool’s repository and answers with its address', async () => {
    const fetcher = github();
    const answer = await handleFeedback(post(good), env, TOOL, fetcher);
    expect(answer).toEqual({ status: 201, body: { url: `https://github.com/${TOOL.repo}/issues/7` } });
    const [url, init] = fetcher.mock.calls[0]!;
    expect(url).toBe(`https://api.github.com/repos/${TOOL.repo}/issues`);
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer secret-token');
  });

  it('refuses everything else without reaching GitHub', async () => {
    const fetcher = github();
    const status = async (request: Request, e: Parameters<typeof handleFeedback>[1] = env) =>
      (await handleFeedback(request, e, TOOL, fetcher)).status;
    expect(await status(new Request(URL_))).toBe(405);
    expect(await status(post(good, { Origin: 'https://other.test' }))).toBe(403);
    expect(await status(post('x'.repeat(30_000)))).toBe(413);
    expect(await status(post('{'))).toBe(400);
    expect(await status(post({ text: ' ' }))).toBe(400);
    expect(await status(post({ ...good, website: 'spam' }))).toBe(400);
    expect(await status(post(good), {})).toBe(503);
    expect(await status(post(good), { ...env, FEEDBACK_LIMIT: { limit: async () => ({ success: false }) } })).toBe(429);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('says so when GitHub refuses, and never repeats the token', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const answer = await handleFeedback(post(good), env, TOOL, github(401));
    expect(answer.status).toBe(502);
    expect(JSON.stringify([answer, log.mock.calls])).not.toContain('secret-token');
    log.mockRestore();
  });
});
