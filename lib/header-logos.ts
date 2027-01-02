/**
 * The logos either side of a results page's title.
 *
 * Many clubs give a series their own logo as both its venue and its event
 * logo, for the symmetry. At phone width the page's header stacks, and the
 * second copy would show again under the title, so it is hidden there. A wide
 * screen and a printed page keep both.
 */

/** Hides the right-hand logo's cell, and so any link around the logo too. */
export const REPEATED_LOGO_CSS =
  '@media screen and (max-width: 640px) { table.headertable td:last-child { display: none; } }';

const HEADER_LOGO_SRC = /<img class="headerlogo(?: headerlogo-right)?" src="([^"]*)"/g;

/** What to add to the head of a page published before the renderer hid a
 *  repeated logo itself: empty for any other page. */
export function repeatedLogoStyle(html: string): string {
  if (html.includes(REPEATED_LOGO_CSS)) return '';
  const [left, right] = [...html.matchAll(HEADER_LOGO_SRC)].map((m) => m[1]);
  return left !== undefined && left === right ? `<style>${REPEATED_LOGO_CSS}</style>\n` : '';
}
