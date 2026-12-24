import { describe, expect, it } from 'vitest';

import { frameEtag, frameQuery, frameViewOf, renderFrameView } from '@/lib/published-frame';
import { renderPublicHero, renderPublicShell } from '@/lib/published-shell';
import { renderSponsorFooterHtml } from '@/lib/sponsors';
import { injectBeforeBodyEnd } from '@/lib/published-tree';

const PAGE = 'https://app.example/p/hyc/2026/autumn-league/class-1';
const PLAIN = { hostOpensLinks: false };

function frame(body: string): string {
  return renderFrameView(`<html><head><title>t</title></head><body>${body}</body></html>`, PAGE, PLAIN);
}

describe('asking for the frame view', () => {
  it('takes embed=1 and nothing else', () => {
    const asks = (query: string) => frameViewOf(new URLSearchParams(query)) !== null;
    expect(asks('embed=1')).toBe(true);
    expect(asks('utm_source=x&embed=1')).toBe(true);
    for (const query of ['', 'embed', 'embed=', 'embed=0', 'embed=true', 'links=host']) {
      expect(asks(query), query).toBe(false);
    }
  });

  it('leaves links to the page unless the host asks to open them', () => {
    const view = (query: string) => frameViewOf(new URLSearchParams(query));
    expect(view('embed=1')).toEqual({ hostOpensLinks: false });
    expect(view('embed=1&links=frame')).toEqual({ hostOpensLinks: false });
    expect(view('links=host&embed=1')).toEqual({ hostOpensLinks: true });
  });

  it('tells the page and its two frame views apart, and asks for each again', () => {
    const views = [null, { hostOpensLinks: false }, { hostOpensLinks: true }];
    expect(new Set(views.map(frameEtag)).size).toBe(3);
    for (const view of views) {
      expect(frameViewOf(new URLSearchParams(frameQuery(view)))).toEqual(view);
    }
  });
});

describe('the links of a frame view', () => {
  it('leaves a link within the page alone', () => {
    expect(frame('<a class="racelink" href="#race-1">R1</a>')).toContain(
      '<a class="racelink" href="#race-1">R1</a>',
    );
  });

  it('opens another Sail Scoring page in place of the host page', () => {
    for (const href of ['/p/hyc/2026', 'https://app.example/open?from=%2Fp%2Fx']) {
      expect(frame(`<a href="${href}">x</a>`)).toContain(
        `<a href="${href}" target="_top" rel="noopener">x</a>`,
      );
    }
  });

  it('opens another website in a new tab, whatever the page asked for', () => {
    expect(
      frame('<a class="s" href="https://sponsor.example" target="_top" rel="noopener" title="A">x</a>'),
    ).toContain('<a class="s" href="https://sponsor.example" rel="noopener" title="A" target="_blank">x</a>');
  });

  it('does not mistake an app at a similar address for this one', () => {
    expect(frame('<a href="https://app.example.net/p/hyc">x</a>')).toContain('target="_blank"');
  });

  it('leaves alone what is not a web link', () => {
    for (const tag of ['<a href="mailto:a@b.example">', '<a name="x">', '<abbr title="x">']) {
      expect(frame(`${tag}x`)).toContain(`${tag}x`);
    }
  });

  it('does not touch scripts and styles', () => {
    const script = `<script>var s='<a href="/p/x">';</script>`;
    expect(frame(script)).toContain(script);
  });
});

describe('a whole page as a frame view', () => {
  const page = injectBeforeBodyEnd(
    renderPublicShell(
      'Autumn League',
      renderPublicHero('Autumn League', 'https://logos.example/hyc.png'),
      '<p class="back"><a href="/p/hyc">&larr; HYC</a></p>\n<ul class="listing"><li><a href="/p/hyc/a">Class 1</a></li></ul>',
    ),
    renderSponsorFooterHtml(),
  );
  const html = renderFrameView(page, PAGE, PLAIN);

  it('drops the line that leads back up the tree', () => {
    expect(html).not.toContain('class="back"');
    expect(frame('<p class="breadcrumb"><a href="/p/hyc">&larr; League</a></p>\n<h1>x</h1>')).toContain(
      '<body><h1>x</h1>',
    );
  });

  it('keeps the title, the logo, the listing and the sponsors', () => {
    expect(html).toContain('<h1>Autumn League</h1>');
    expect(html).toContain('https://logos.example/hyc.png');
    expect(html).toContain('>Class 1</a>');
    expect(html).toContain('class="ss-sponsors"');
  });

  it('leaves no link that would open inside the frame', () => {
    const links = html.match(/<a\s[^>]*>/g) ?? [];
    expect(links.length).toBeGreaterThan(3);
    for (const link of links) expect(link).toMatch(/ target="_(?:top|blank)"/);
  });
});
