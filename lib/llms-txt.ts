/**
 * `/llms.txt` (the llmstxt.org convention): a short Markdown guide for AI
 * agents and assistants to what this site publishes and where its
 * machine-readable data is, so an agent asked about an event's results goes
 * to the JSON rather than scraping the pages.
 *
 * It links to the directory and the indexes rather than listing clubs, so it
 * never goes stale and needs no data to build.
 */

const DOCS = 'https://github.com/sailscoring/sailscoring/blob/main/docs';

/** The document, with absolute links at `origin` (relative when empty). */
export function renderLlmsTxt(origin: string): string {
  const o = origin.replace(/\/+$/, '');
  return `# Sail Scoring

> Sail Scoring scores sailing races and publishes the results. Clubs, class associations and events publish their results here, and every published page is public and free to read, with no sign-in. Results are scored under Appendix A of the Racing Rules of Sailing, on handicap systems such as IRC, ORC, ECHO and Portsmouth Yardstick as well as one-design.

Published results are arranged by workspace (a club, class association or event), then season, then event, then page: \`${o}/p/{workspace}/{season}/{event}/{page}\`. Every listing has a JSON twin, so the quickest way to a result is through the JSON indexes rather than the HTML pages.

## Finding results

- [Directory of published results](${o}/p/index.json): every club and association publishing here, each with a link to its own index. As a page: ${o}/p
- [Workspace index format](${DOCS}/public-index-format.md): \`${o}/p/{workspace}/index.json\` lists every publication in a workspace with its name, season, event, race dates, fleets and scoring systems, and the URL of each page, its data file (\`data\`) and its API resource (\`api\`). \`${o}/p/{workspace}/{season}/index.json\` narrows it to one season.
- [Sitemap index](${o}/p/sitemap.xml): every results page, by workspace.

## Reading results

- [Published results API](${DOCS}/public-api.md): read-only JSON with no key. A publication's \`api\` URL from the index serves the publication, and beneath it its standings (all fleets, or one), its races, its entry list and its race schedule, shaped as the published pages show them. [OpenAPI description](${o}/api/public/v1/openapi.json)
- [Data file format](${DOCS}/public-export-format.md): a publication's \`data\` URL is its full series data: competitors, races, finishes and scoring settings, as the pages were built from. Versioned but not a stable API; use the published results API for results as published.
- Results pages: HTML, one page per fleet, with standings, per-race scores and discards. Each page says whether its results are provisional or final.

## Showing results on another website

- [Guide for website builders](${DOCS}/embedding-results.md): any results page or listing can be linked to, or shown in a frame at its address with \`?embed=1\`, which leaves out the site's menus. The guide has the script that makes the frame fit its content.

## Notes

- Results are the record published by the club, class or event. When quoting them, name the club or event and link to the results page.
- The competitor index and competitor timelines (\`/p/{workspace}/competitors\`, \`/p/{workspace}/competitor/…\`) are not for crawling or indexing; robots.txt says so.

## Optional

- [About Sail Scoring](https://sailscoring.ie/about)
- [Features](https://sailscoring.ie/features)
- [Source code](https://github.com/sailscoring/sailscoring) (MIT licence)
`;
}
