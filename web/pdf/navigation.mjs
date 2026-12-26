import { strFromU8, strToU8 } from "./zip.mjs";

function resolveTargets(entries, destinations, redirects) {
  // Only extrapolate an offset to bitmap-only pages when many independent
  // text headings agree. Explicit matches always take precedence.
  const matched = entries.filter((e) => e.match);
  const delta =
    matched.length >= 4 && matched.every((e) => e.match - e.page === matched[0].match - matched[0].page)
      ? matched[0].match - matched[0].page
      : 0;
  const href = (e) => {
    if (!e.page) return href(e.children[0]);
    if (e.href) return e.href;
    const page = e.match || redirects.get(e.page) || e.page + delta;
    return destinations.get(page) || destinations.get(e.page);
  };

  return href;
}

// Printed entries are provisional. Keep their original text if a matching
// heading was not found while reflowing the body of the book.
function linkPrintedContents({ entries, printedPages, infer, escape }, zip, destinations, href) {
  let added = 0;
  const files = new Set(Array.from(printedPages, (p) => destinations.get(p).split("#")[0]));
  for (const file of files) {
    const path = "OEBPS/" + file,
      bytes = zip[path];
    const body = strFromU8(bytes).replace(/<a href="pf-contents-(\d+)">([^<]*)<\/a>/g, (_, id, label) => {
      const entry = entries[id - 1];
      if (entry.candidate && label === escape(entry.candidate.title) && !entry.candidate.confirmed)
        return escape(entry.candidate.original);
      if (entry.partial && label === escape(entry.partial.prefix)) {
        if (!entry.partial.joined) return label;
        label = escape(entry.title);
      }
      if (infer && !entry.href) return escape(entry.original);
      return '<a href="' + href(entry) + '">' + label + "</a>";
    });
    zip[path] = strToU8(body);
    added += zip[path].length - bytes.length;
  }

  return added;
}

// Some editors append late bookmarks out of reading order. Only
// reorder siblings with complete, physically consistent evidence.
function orderSiblings(list) {
  for (const e of list) orderSiblings(e.children);
  if (list.length < 2 || !list.every((e) => e.printedIndex && e.page)) return;
  const ordered = list.slice().sort((a, b) => a.printedIndex - b.printedIndex);
  if (ordered.every((e, i) => !i || (e.match || e.page) >= (ordered[i - 1].match || ordered[i - 1].page))) {
    list.splice(0, list.length, ...ordered);
  }
}

// PocketBook uses both the EPUB 3 navigation document and the NCX.
// Generate the two trees from the same resolved destinations and labels.
export function finishNavigation(state, zip, destinations, redirects, uid, title) {
  const { entries, roots, infer, escape } = state;
  const href = resolveTargets(entries, destinations, redirects);
  const added = linkPrintedContents(state, zip, destinations, href);
  const verified = infer ? entries.filter((e) => e.href) : roots;
  const items = verified.length
    ? verified
    : Array.from(destinations.keys(), (page) => ({
        title: "Страница " + page,
        page,
        id: page,
        children: [],
      }));
  if (!infer) orderSiblings(items);
  function html(list) {
    if (!list.length) return "";
    return (
      "<ol>" +
      list
        .map((e) => {
          const label = escape(e.printed || e.title);
          const link = e.page ? '<a href="' + href(e) + '">' + label + "</a>" : "<span>" + label + "</span>";
          return "<li>" + link + html(e.children) + "</li>";
        })
        .join("") +
      "</ol>"
    );
  }
  let order = 0,
    lastTarget;
  function ncx(list) {
    return list
      .map((e) => {
        const target = href(e);
        if (target !== lastTarget) order++;
        lastTarget = target;

        return `<navPoint id="n${e.id}" playOrder="${order}"><navLabel><text>${escape(e.printed || e.title)}</text></navLabel><content src="${target}"/>${ncx(e.children)}</navPoint>`;
      })
      .join("");
  }
  const depth = 1 + entries.reduce((max, e) => Math.max(max, e.depth), 0);

  const legacy = `<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head>
    <meta name="dtb:uid" content="${escape(uid)}"/>
    <meta name="dtb:depth" content="${depth}"/>
    <meta name="dtb:totalPageCount" content="0"/>
    <meta name="dtb:maxPageNumber" content="0"/>
  </head>
  <docTitle><text>${escape(title)}</text></docTitle>
  <navMap>${ncx(items)}</navMap>
</ncx>`;
  return { navigation: html(items), legacy, added };
}
