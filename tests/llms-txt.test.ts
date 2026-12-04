import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { renderLlmsTxt } from '@/lib/llms-txt';

describe('llms.txt', () => {
  const text = renderLlmsTxt('https://app.example/');

  it('follows the convention: a title, then a one-paragraph summary', () => {
    const lines = text.split('\n');
    expect(lines[0]).toBe('# Sail Scoring');
    expect(lines[2]).toMatch(/^> /);
  });

  it('points at the JSON indexes, the sitemap and the API at the origin', () => {
    expect(text).toContain('(https://app.example/p/index.json)');
    expect(text).toContain('`https://app.example/p/{workspace}/index.json`');
    expect(text).toContain('(https://app.example/p/sitemap.xml)');
    expect(text).toContain('(https://app.example/api/public/v1/openapi.json)');
  });

  it('links only to docs that exist in the repository', () => {
    const docs = [...text.matchAll(/blob\/main\/(docs\/[\w./-]+\.md)/g)].map((m) => m[1]);
    expect(docs.length).toBeGreaterThan(0);
    for (const doc of docs) expect(existsSync(join(process.cwd(), doc)), doc).toBe(true);
  });

  it('falls back to site-relative links with no configured origin', () => {
    expect(renderLlmsTxt('')).toContain('(/p/index.json)');
  });
});
