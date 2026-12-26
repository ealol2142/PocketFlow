import { contentsBlock } from "./contents.mjs";
import { xml } from "./markup.mjs";
import { citationSeparator, noteStart } from "./references.mjs";
import { joinLines } from "./word-breaks.mjs";

function inlineText(text, refs) {
  let start = 0,
    html = "";
  for (const [from, to] of refs) {
    html += xml(text.slice(start, from)) + "<sup>" + xml(text.slice(from, to)) + "</sup>";
    start = to;
  }
  return html + xml(text.slice(start));
}

function medianSize(lines) {
  const sizes = lines.map((l) => l.size).sort((a, b) => a - b);
  return sizes[Math.floor(sizes.length / 2)];
}

export function bodyFont(lines, view) {
  // Measure prose before splitting around illustrations. A fragment
  // containing only footnotes has no body type to compare against.
  const proseLines = lines.filter((l) => !l.noteMarker && l.text.replace(/[^\p{L}]/gu, "").length >= 24);
  return (
    medianSize(proseLines.filter((l) => l.y > view[1] + 0.45 * (view[3] - view[1]))) || medianSize(proseLines)
  );
}

export function textBody(lines, words, page, bodySize) {
  const normal = medianSize(lines) || 12;
  const blocks = [];
  const refs = [];
  let text = "",
    last,
    entry,
    note,
    raisedNote;
  function finish() {
    if (text) {
      const html = inlineText(text, refs);
      if (entry)
        blocks.push({
          html: '<p dir="auto"><span id="bib-' + page.pageNumber + "-" + entry + '">' + html + "</span></p>",
        });
      else blocks.push({ text, html, note, raisedNote });
    }
    entry = note = raisedNote = undefined;
    refs.length = 0;
    text = "";
  }
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const block = contentsBlock(lines, i, xml);
    if (block) {
      finish();
      blocks.push(block);
      last = undefined;
      i += block.length - 1;
      continue;
    }
    if (l.code !== undefined) {
      finish();
      const listing = [l];
      while (i + 1 < lines.length && lines[i + 1].code !== undefined) listing.push(lines[++i]);
      const hasMarkers = listing.some((line) => line.codeMarker);
      const code = listing
        .map((line, j) => {
          const marker = line.codeMarker
            ? '<span class="code-marker" style="position:absolute;left:-2em;width:1.75em;text-align:right">' +
              xml(line.codeMarker) +
              "</span>"
            : "";
          const run = marker
            ? '<span style="position:relative">' + marker + xml(line.code) + "</span>"
            : xml(line.code);
          return (j && line.codeBlankBefore ? "\n" : "") + run;
        })
        .join("\n");
      blocks.push({
        grid: listing.at(-1).codeGrid,
        html:
          '<pre style="white-space:pre-wrap;' +
          (hasMarkers ? "padding-left:2em" : "") +
          '"><code>' +
          code +
          "</code></pre>",
      });
      last = undefined;
      continue;
    }
    const value = l.text.trim();
    if (/\.{5,}\s*\d+$/u.test(value)) {
      finish();
      blocks.push({ html: '<p dir="auto">' + xml(value.replace(/\.{5,}/gu, " … ")) + "</p>" });
      last = undefined;
      continue;
    }
    if (l.size > 1.24 * normal && value.length < 160) {
      finish();
      blocks.push({ heading: value, html: '<h2 dir="auto">' + xml(value) + "</h2>" });
      last = undefined;
      continue;
    }
    // A quantity at the start of a wrapped line inside a symbolic note
    // should not become a separate numbered footnote.
    const startsNote =
      !l.continuedCitation &&
      noteStart(l, bodySize || normal, page.view) &&
      !(note && /^\d/u.test(value) && (!/^\d/u.test(text) || (!l.noteMarker && /^\d{4}\s/u.test(value))));
    // A wrapped note aligns with its text, not with the marker in the margin.
    const hanging =
      last &&
      ((note && Math.abs(l.size - last.size) < 0.1 * l.size && l.x - last.x < 2 * l.size) ||
        (/^[•◦▪]\s/u.test(last.text.trim()) && l.x - last.x < 2.5 * l.size));
    // The final line of a centered quotation can have a large indent.
    const centered =
      last &&
      /^\p{Ll}/u.test(value) &&
      /[\p{Ll},]$/u.test(text) &&
      Math.abs(l.size - last.size) < 0.1 * l.size &&
      Math.abs(l.x + l.right - (last.x + last.right)) < l.size;
    if (
      l.entry ||
      startsNote ||
      (last &&
        !entry &&
        !l.continuedCitation &&
        (Math.abs(last.y - l.y) > 1.65 * Math.max(normal, last.size, l.size) ||
          (!hanging && !centered && l.x - last.x > normal * 0.85) ||
          /^([•◦▪]|\d{1,3}[.)])\s/.test(value)))
    )
      finish();
    if (l.entry) entry = l.entry;
    if (startsNote) {
      note = true;
      raisedNote = !!l.noteMarker;
    }
    text = joinLines(text, value, words);
    if (l.refs) {
      const offset = text.length - value.length - (l.text.length - l.text.trimStart().length);
      for (const [item, index] of l.refs) {
        const from = offset + index;
        const label = item.str.trim().replace(/[.,;‐‑‒–—-]$/u, "");
        if (!label) continue;
        const prev = refs.at(-1);
        if (
          prev &&
          citationSeparator.test(text.slice(prev[1], from)) &&
          /^\d/u.test(label) &&
          /\d/u.test(text[prev[1] - 1])
        ) {
          prev[1] = from + label.length;
        } else refs.push([from, from + label.length]);
      }
    }
    if (l.softHyphen && !text.endsWith("\u00ad")) text += "\u00ad";
    last = l;
  }
  finish();
  return blocks;
}
