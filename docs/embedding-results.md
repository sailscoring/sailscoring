# Showing results on a club's website

How a club, class or event website shows results published with Sail
Scoring. It is written for whoever builds the website, and works with any
website builder that lets you add HTML to a page.

There are two ways, and a site can use both:

| | Link to the results | Show them in a frame |
|---|---|---|
| What a visitor sees | The results page on Sail Scoring, with its season and event menus | The results inside your page, under your header and menu |
| What you build | A link | The [snippet](#the-snippet) below, and usually a page of your own listing the events |
| What it costs | The visitor leaves your site | You look after the page around the frame: its navigation, and [an address for each result](#an-address-for-each-result) |

If in doubt, link. The results pages work on a phone, print cleanly and
carry the club's logo, and there is nothing to maintain.

Published results are public. You don't need a key, an account or
permission to link to them or to frame them.

## The frame view

Add `?embed=1` to the address of any published page to get its frame view:

```
https://app.sailscoring.ie/p/{workspace}/2026/autumn-league/class-1?embed=1
```

It works on every page under `/p`: a results page, an event, a season, a
category, or the whole workspace. The frame view

- **leaves out the season and event menus**, and the link back to the event,
  since your page has its own navigation;
- **keeps** the event title and logos, the results, the link to the data
  behind them, and the footer. Your page may already show the club's logo, so
  you can [leave that one out](#if-your-page-shows-the-clubs-logo);
- **opens links outside the frame**: another Sail Scoring page replaces your
  page, and any other website opens in a new tab. Your page can [open links to
  the club's other results itself](#staying-on-your-site) instead;
- **tells your page how tall it is**, so that the frame can be made to fit.

If a published page moves, its old address redirects to the new one, and the
frame view comes with it.

### If your page shows the club's logo

Add `&logo=host` to the frame's address to leave the club's logo out of the
results, so that it isn't shown twice:

```
https://app.sailscoring.ie/p/{workspace}/2026/autumn-league/class-1?embed=1&logo=host
```

Only the workspace's own logo goes: the one `index.json` gives as
`workspace.logo`. The logos of an event, a class, a sponsor or another club
stay. If the club's logo still shows on some results, that series uses a copy
of it from another address; ask the scorer to choose the workspace's logo in
the series' settings and publish again.

## The snippet

Paste this where the results should appear, and change the `src` and the
`title`:

```html
<script>
  window.addEventListener('message', function (event) {
    if (event.origin !== 'https://app.sailscoring.ie') return;
    var message = event.data && event.data.sailscoring;
    if (!message) return;
    document.querySelectorAll('iframe.sailscoring').forEach(function (frame) {
      if (frame.contentWindow !== event.source) return;
      if (message.height) frame.style.height = message.height + 'px';
      if (message.scrollTo === undefined) return;
      var top = frame.getBoundingClientRect().top + window.scrollY;
      window.scrollTo({ top: top + message.scrollTo });
    });
  });
</script>
<iframe
  class="sailscoring"
  src="https://app.sailscoring.ie/p/hyc?embed=1"
  title="Howth Yacht Club results"
  style="display: block; width: 100%; border: 0"
></iframe>
```

- **Keep the script above the frame**, so that it is listening before the
  results load. One copy does for any number of frames on the page.
- **Keep the `event.origin` check.** Any page can send your page a message;
  this one listens only to Sail Scoring.
- **Say in `title` what the frame shows.** It is what a screen reader
  announces.
- **If your site has a header that stays at the top of the window**, take
  its height off in the last line (`top + message.scrollTo - 80`), or it
  covers the heading that was scrolled to.

### What the frame sends

Every message is an object with a `sailscoring` property:

| Field | Meaning |
|---|---|
| `height` | The height of the page in CSS pixels. Sent when it loads and whenever it changes: a section is opened, or a phone is turned round. |
| `scrollTo` | Sent when the reader follows a link within the page, such as a race column to that race's results, and when the frame is loaded at a place within the page (`…?embed=1#…`): how far down the frame to scroll, in CSS pixels. Browsers don't let the framed page scroll yours, so without this those links do nothing. |
| `hash` | Sent with `scrollTo`: the place within the page, such as `#class-1-r3`. Empty when the reader goes Back to the top of the page. With [an address for each result](#an-address-for-each-result), put it in yours, so that one race can be shared. |
| `open` | Only with [`links=host`](#staying-on-your-site): the reader clicked a link to another page of the club's results. |

More fields may be added, so ignore the ones you don't know.

## Phones

Give the frame the full width of the screen, with as little margin around it
as your design allows. A results table wider than the screen scrolls
sideways inside the frame; the page around it doesn't.

## A page listing the club's events

To list seasons, events and classes in your own design, build the list from
the workspace's index, not from the HTML of our pages:

```
https://app.sailscoring.ie/p/{workspace}/index.json
https://app.sailscoring.ie/p/{workspace}/{season}/index.json
```

[The public index format](public-index-format.md) describes it. Each
publication has its name, season, event and dates, and each of its pages has
a `url`: link to it, or add `?embed=1` and frame it. New events appear in the
index when they are published, so the list looks after itself.

Any website may fetch the index from the browser. To fetch it from a server,
or to keep a page up to date while racing is on, follow [the advice on
polling](public-api.md#polling).

## An address for each result

When one page of yours shows many results, put the one being shown in the
address:

```
https://club.example/results/?p=2026/autumn-league/class-1
```

Then a result can be shared, bookmarked and reached with the Back button. If
the choice of result lives only in the page, everyone who is sent a link
lands on the list instead.

Build the frame's `src` from a page listed in the index, or check that the
value holds only letters, digits, `-`, `_` and `/` before adding it to
`https://app.sailscoring.ie/p/{workspace}/`, as the example below does. Never use an address from the
query as the `src` itself: someone could then use a link to your site to show
any page they like.

### Staying on your site

With an address for each result, your page can also open the links between
them, so that a reader who clicks from an event to a class stays on your
site. Add `&links=host` to the frame's address:

```
https://app.sailscoring.ie/p/{workspace}/2026/autumn-league?embed=1&links=host
```

A click on a link to another page of the same workspace then does nothing in
the frame. Your page is sent a message, with an `open` field, and does the
rest:

| Field | Meaning |
|---|---|
| `open.path` | The page's path within the workspace, such as `2026/autumn-league/class-1`. Empty for the workspace's own page. |
| `open.hash` | The place within that page, such as `#class-1-r3`, or empty. |
| `open.url` | The page's address on Sail Scoring, as the index gives it. |

Other links leave the frame as before: the data behind the results, "Open in
Sail Scoring", and other websites. So does a click that asks for a new tab.

**Add `links=host` only to a page that handles `open`**, or those links do
nothing.

This is a whole page that does it, showing the result its address names and
the club's list of results when it names none. When the reader opens a race
within a result, it adds the race to its address, so that the race can be
shared too. It takes the place of the snippet above:

```html
<iframe
  class="sailscoring"
  title="Howth Yacht Club results"
  style="display: block; width: 100%; border: 0"
></iframe>
<script>
  var results = 'https://app.sailscoring.ie/p/hyc';
  var frame = document.querySelector('iframe.sailscoring');

  window.addEventListener('message', function (event) {
    if (event.origin !== 'https://app.sailscoring.ie') return;
    if (event.source !== frame.contentWindow) return;
    var message = event.data && event.data.sailscoring;
    if (!message) return;
    if (message.height) frame.style.height = message.height + 'px';
    if (message.scrollTo !== undefined) {
      var top = frame.getBoundingClientRect().top + window.scrollY;
      window.scrollTo({ top: top + message.scrollTo });
    }
    if (message.hash !== undefined) {
      history.replaceState(null, '', location.pathname + location.search + message.hash);
    }
    if (message.open) {
      location.href = '?p=' + message.open.path + message.open.hash;
    }
  });

  var page = new URLSearchParams(location.search).get('p') || '';
  if (!/^[A-Za-z0-9_\/-]*$/.test(page)) page = '';
  frame.src = results + (page && '/' + page) + '?embed=1&links=host' + location.hash;
</script>
```

Here the frame has no `src` until the script has run and is listening, so
the script can come after it.

**Use `history.replaceState` for the race, not `pushState`.** Following the
link in the frame has already added a step to the browser's history, and a
second one would make the reader press Back twice.

## What not to do

- **Don't give the frame a fixed height.** Short results leave a gap above
  your footer, and long ones are cut off or get a second scrollbar.
- **Don't fetch our HTML and serve it yourself**, or read results out of it.
  The copy goes out of date when the scorer publishes again, and the HTML
  changes without notice. To draw results in your own design, use [the
  published results API](public-api.md#the-published-results).
- **Don't build on the `.sailscoring.json` data file.** It is for opening the
  series in Sail Scoring, and [isn't a stable
  API](public-export-format.md#stability).

## If it doesn't work

- **The frame stays short.** The script isn't on the page, or the frame has
  lost its `class="sailscoring"`. Some website builders remove scripts, and
  some put pasted HTML in a frame of their own, where the script can resize
  only what is inside it. Link to the results instead, or ask the builder's
  support how to add a script to the page itself.
- **The frame is refused.** Check that the address is under `/p/`: the rest
  of Sail Scoring, sign-in included, can't be shown in a frame. A page opened
  from a file on your computer is refused too, so test from a web server,
  even a local one.
- **It says "Not found".** Open the address without `?embed=1`. The page may
  have been unpublished.

## What stays the same

The `embed=1`, `links=host` and `logo=host` parameters and the messages change
only by adding to them. The look of the pages, and their HTML, may change at
any time.
