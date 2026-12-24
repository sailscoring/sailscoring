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
 * `docs/embedding-results.md` is the guide for website builders. The query
 * parameter and the shape of the messages are promised there, so change them
 * only by adding.
 */

import { injectBeforeBodyEnd, injectBeforeHeadEnd } from './published-tree';

/** The query parameter that asks for the frame view, and its only value. */
export const FRAME_PARAM = 'embed';

/** Part of a frame view's ETag: bump it when what is done to the page below
 *  changes, so a browser holding an earlier copy is sent the new one. */
export const FRAME_VIEW_REVISION = 1;

export function isFrameView(params: URLSearchParams): boolean {
  return params.get(FRAME_PARAM) === '1';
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
 * changes, and where to scroll to when a link within the page is followed.
 *
 * The height is the root element's own box, never `scrollHeight`: that is at
 * least as tall as the frame, so a page that got shorter would never say so. A
 * page too wide for the frame has a horizontal scrollbar, which takes its
 * height from the content's, so that is added on.
 *
 * The scroll is there because the browser won't do it: in a frame as tall as
 * its content there is nothing to scroll inside, and a framed page isn't let
 * scroll a host on another origin. Height and scroll go in one message, as
 * following a link can also change the height (the starters checklist).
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
  send({height:height(),scrollTo:el?Math.max(0,Math.round(el.getBoundingClientRect().top+window.scrollY)):0});
}
sendHeight();
window.addEventListener('load',sendHeight);
if(window.ResizeObserver)new ResizeObserver(sendHeight).observe(root);
window.addEventListener('hashchange',sendTarget);
document.addEventListener('click',function(e){
  var a=e.target.closest&&e.target.closest('a[href^="#"]');
  if(a&&a.getAttribute('href')===location.hash)sendTarget();
});
})();</script>
`;

/** The lines above a page's title that lead back up the tree: a results
 *  page's breadcrumb, and an index page's "← back". */
const BACK_LINE = /<p class="(?:breadcrumb|back)">[\s\S]*?<\/p>\n?/g;

/** A link's opening tag, or a whole script or style, which is matched only so
 *  that what looks like a link inside one is left alone. */
const LINK = /<(script|style)\b[\s\S]*?<\/\1>|<a\b[^>]*>/gi;

/**
 * The frame view of a finished page. `pageUrl` is the page's own public
 * address, which its links are read against: a link within the page stays as
 * it is, one to anywhere else on this site opens in place of the host page,
 * and one to another site opens a new tab.
 */
export function renderFrameView(html: string, pageUrl: string): string {
  const page = html
    .replace(BACK_LINE, '')
    .replace(LINK, (tag, block?: string) => (block ? tag : leaveFrame(tag, pageUrl)));
  return injectBeforeBodyEnd(injectBeforeHeadEnd(page, STORAGE_SCRIPT), REPORT_SCRIPT);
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
