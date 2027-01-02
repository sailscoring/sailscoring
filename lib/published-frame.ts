/**
 * The frame view of a published page: what `/p/...?embed=1` serves, for a
 * club to show results inside a page of its own website.
 *
 * It is the page with its navigation taken out, since the host page has its
 * own, and its links turned to leave the frame, so that nobody ends up
 * browsing Sail Scoring inside a box. A small script tells the host page how
 * tall the page is, which the host has no other way to know: a page can't look
 * inside a frame from another origin.
 *
 * A host page that has an address of its own for each result can ask to open
 * them itself (`&links=host`): then a link to another page of the workspace
 * is a message to the host instead. One that shows the workspace's logo itself
 * can ask for the page without it (`&logo=host`).
 *
 * `docs/embedding-results.md` is the guide for website builders. The query
 * parameters and the shape of the messages are promised there, so change them
 * only by adding.
 */

import { injectBeforeBodyEnd, injectBeforeHeadEnd } from './published-tree';

/** Part of a frame view's ETag: bump it when what is done to the page below
 *  changes, so a browser holding an earlier copy is sent the new one. */
const FRAME_VIEW_REVISION = 3;

/** A frame view as asked for: what the host page does itself, that the framed
 *  page would do otherwise. */
export interface FrameView {
  /** Opens a link to another page of the workspace. */
  hostOpensLinks: boolean;
  /** Shows the workspace's logo. */
  hostShowsLogo: boolean;
}

/** The frame view a request asks for, or null when it asks for the page. */
export function frameViewOf(params: URLSearchParams): FrameView | null {
  if (params.get('embed') !== '1') return null;
  return {
    hostOpensLinks: params.get('links') === 'host',
    hostShowsLogo: params.get('logo') === 'host',
  };
}

/** The query string that asks for this view again, empty for none: what a
 *  redirect passes on. */
export function frameQuery(view: FrameView | null): string {
  if (!view) return '';
  return `?embed=1${view.hostOpensLinks ? '&links=host' : ''}${view.hostShowsLogo ? '&logo=host' : ''}`;
}

/** What the view adds to a page's ETag: each is a page of its own at the same
 *  path. */
export function frameEtag(view: FrameView | null): string {
  if (!view) return '';
  return `+f${FRAME_VIEW_REVISION}${view.hostOpensLinks ? 'h' : ''}${view.hostShowsLogo ? 'l' : ''}`;
}

/**
 * A browser may refuse storage to a framed page (a sandboxed frame, or
 * third-party storage blocked), and then merely reading `localStorage`
 * throws. The pages' own scripts read it to remember a reader's choices, so
 * give them one that remembers nothing instead of letting them stop there.
 */
const STORAGE_SCRIPT = `<script>try{window.localStorage}catch(e){Object.defineProperty(window,'localStorage',{value:{getItem:function(){return null},setItem:function(){},removeItem:function(){}}})}</script>
`;

/**
 * Tells the host page the height of this one, on load and whenever it
 * changes, and where to scroll to when a link within the page is followed or
 * the page is opened at a place within it.
 *
 * The height is the root element's own box, never `scrollHeight`: that is at
 * least as tall as the frame, so a page that got shorter would never say so. A
 * page too wide for the frame has a horizontal scrollbar, which takes its
 * height from the content's, so that is added on.
 *
 * The scroll is there because the browser won't do it: in a frame as tall as
 * its content there is nothing to scroll inside, and a framed page isn't let
 * scroll a host on another origin. Height and scroll go in one message, as
 * following a link can also change the height (the starters checklist). The
 * place itself goes with them, so that the host can put it in its own address:
 * the one in the frame's address is seen by nobody.
 */
const REPORT_SCRIPT = `<script>(function(){
if(window.parent===window)return;
var root=document.documentElement;
function height(){return Math.ceil(root.getBoundingClientRect().height)+window.innerHeight-root.clientHeight;}
function send(message){window.parent.postMessage({sailscoring:message},'*');}
function sendHeight(){send({height:height()});}
function sendTarget(){
  var id=location.hash.slice(1),el=null;
  try{el=document.getElementById(decodeURIComponent(id));}catch(e){}
  send({height:height(),scrollTo:el?Math.max(0,Math.round(el.getBoundingClientRect().top+window.scrollY)):0,hash:location.hash});
}
sendHeight();
window.addEventListener('load',function(){if(location.hash)sendTarget();else sendHeight();});
if(window.ResizeObserver)new ResizeObserver(sendHeight).observe(root);
window.addEventListener('hashchange',sendTarget);
document.addEventListener('click',function(e){
  var a=e.target.closest&&e.target.closest('a[href^="#"]');
  if(a&&a.getAttribute('href')===location.hash)sendTarget();
});
})();</script>
`;

/**
 * Hands a click on a link to another page of the workspace to the host page.
 *
 * Only a plain click: one that asks for a new tab or window is the reader's
 * own choice of where to go, and gets the page itself. The link is read when
 * it is clicked, as the workspace index sets one of its links as the reader
 * filters. A path with a dot in it is a file (the data file, an index.json),
 * not a page the host could show.
 */
const HOST_LINKS_SCRIPT = `<script>(function(){
if(window.parent===window)return;
var root=location.pathname.split('/').slice(0,3).join('/');
document.addEventListener('click',function(e){
  if(e.defaultPrevented||e.button!==0||e.ctrlKey||e.metaKey||e.shiftKey||e.altKey)return;
  var a=e.target.closest&&e.target.closest('a[href]');
  if(!a||a.getAttribute('href').charAt(0)==='#'||a.origin!==location.origin)return;
  var path=a.pathname;
  if((path!==root&&path.indexOf(root+'/')!==0)||path.indexOf('.')!==-1)return;
  e.preventDefault();
  window.parent.postMessage({sailscoring:{open:{path:path.slice(root.length+1),hash:a.hash,url:a.origin+path}}},'*');
});
})();</script>
`;

/** The lines above a page's title that lead back up the tree: a results
 *  page's breadcrumb, and an index page's "← back". */
const BACK_LINE = /<p class="(?:breadcrumb|back)">[\s\S]*?<\/p>\n?/g;

/** A link's opening tag, or a whole script or style, which is matched only so
 *  that what looks like a link inside one is left alone. */
const LINK = /<(script|style)\b[\s\S]*?<\/\1>|<a\b[^>]*>/gi;

/** The workspace's logo in a listing's banner. */
const BANNER_LOGO = /<div class="wslogo">[\s\S]*?<\/div>/g;

/** A logo beside a results page's title, with the link around it if it has
 *  one: a link with nothing in it would still be a stop for the keyboard. */
const HEADER_LOGO = /(?:<a\b[^>]*>)?<img class="headerlogo[^"]*" src="([^"]*)"[^>]*>(?:<\/a>)?/g;

/**
 * The page without the workspace's own logo. A listing's banner holds no
 * other, but the two beside a results page's title are whatever the series
 * has: a class's, a sponsor's or another club's stays. They are told apart by
 * address, so a copy of the workspace's logo from somewhere else stays too.
 */
function withoutWorkspaceLogo(html: string, pageUrl: string, workspaceLogo: string): string {
  const address = (src: string) => (URL.canParse(src, pageUrl) ? new URL(src, pageUrl).href : src);
  const page = html.replace(BANNER_LOGO, '');
  if (!workspaceLogo) return page;
  const own = address(workspaceLogo);
  return page.replace(HEADER_LOGO, (logo, src: string) =>
    address(src.replaceAll('&amp;', '&')) === own ? '' : logo,
  );
}

/**
 * The frame view of a finished page. `pageUrl` is the page's own public
 * address, which its links are read against: a link within the page stays as
 * it is, one to anywhere else on this site opens in place of the host page,
 * and one to another site opens a new tab. Where the host opens the links, a
 * script takes the click before the first of those happens. `workspaceLogo` is
 * the address of the logo that a host page showing it itself is spared.
 */
export function renderFrameView(
  html: string,
  pageUrl: string,
  view: FrameView,
  workspaceLogo = '',
): string {
  const page = (view.hostShowsLogo ? withoutWorkspaceLogo(html, pageUrl, workspaceLogo) : html)
    .replace(BACK_LINE, '')
    .replace(LINK, (tag, block?: string) => (block ? tag : leaveFrame(tag, pageUrl)));
  return injectBeforeBodyEnd(
    injectBeforeHeadEnd(page, STORAGE_SCRIPT),
    REPORT_SCRIPT + (view.hostOpensLinks ? HOST_LINKS_SCRIPT : ''),
  );
}

function leaveFrame(tag: string, pageUrl: string): string {
  const href = /\shref="([^"]*)"/i.exec(tag)?.[1];
  if (href === undefined || href.startsWith('#')) return tag;
  if (!URL.canParse(href, pageUrl)) return tag;
  const to = new URL(href, pageUrl);
  if (to.protocol !== 'http:' && to.protocol !== 'https:') return tag;
  const target = to.origin === new URL(pageUrl).origin ? '_top' : '_blank';
  const rel = /\srel="/i.test(tag) ? '' : ' rel="noopener"';
  return `${tag.replace(/\starget="[^"]*"/i, '').slice(0, -1)} target="${target}"${rel}>`;
}
