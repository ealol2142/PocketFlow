export const titleKey = (s) =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
const chapterLabel = /^(?:глава|chapter)\s+\d+\.?$/iu;

export const outlineLimit = 5000;
const depthLimit = 24;
// Keep the hierarchy until the final spine is known. PDF destinations
// refer to physical pages, while many chapters share one XHTML document.
export async function readOutline(pdf) {
  const indices = new Map();
  let count = 0;
  async function walk(items, depth) {
    if (depth > depthLimit) throw new Error("PDF outline too deep");
    const result = [];
    for (const item of items || []) {
      if (++count > outlineLimit) throw new Error("PDF outline too large");
      let index;
      try {
        const dest = typeof item.dest === "string" ? await pdf.getDestination(item.dest) : item.dest;
        const ref = Array.isArray(dest) ? dest[0] : null;
        if (ref && typeof ref === "object" && Number.isInteger(ref.num)) {
          const id = ref.num + "/" + ref.gen;
          if (!indices.has(id)) indices.set(id, await pdf.getPageIndex(ref));
          index = indices.get(id);
        } else index = ref;
      } catch {
        /* Skip a broken destination without losing its siblings. */
      }
      const title = String(item.title || "")
        .replace(/\0/g, "")
        .replace(/\s+/gu, " ")
        .trim();
      const page = Number.isInteger(index) && index >= 0 && index < pdf.numPages ? index + 1 : 0;
      const children = await walk(item.items, depth + 1);
      if (title && (page || children.length)) result.push({ page, title, children });
      else result.push(...children);
    }
    // Some publishers make the chapter number and its title separate
    // sibling bookmarks. Require a repeated pattern on the same pages.
    const pair = (e, i) =>
      e.page &&
      !e.children.length &&
      chapterLabel.test(e.title) &&
      result[i + 1]?.page === e.page &&
      !chapterLabel.test(result[i + 1].title);
    if (result.filter(pair).length < 2) return result;
    const combined = [];
    for (let i = 0; i < result.length; i++) {
      const e = result[i];
      if (!pair(e, i)) combined.push(e);
      else {
        const title = result[++i];
        title.title = e.title.replace(/\.$/u, "") + ". " + title.title;
        combined.push(title);
      }
    }
    return combined;
  }
  try {
    const roots = await walk(await pdf.getOutline(), 0);
    // Some PDF assemblers create bookmarks for the input filenames.
    // Promote the actual outline only if the other roots contribute
    // nothing except the cover and duplicates of those destinations.
    const body = roots.find((e) => e.page <= 2 && /\.pdf$/iu.test(e.title) && e.children.length >= 3);
    if (body) {
      const ids = new Set();
      function collect(e) {
        if (e.page) ids.add(e.page + ":" + titleKey(e.title));
        e.children.forEach(collect);
      }
      function duplicate(e) {
        return (!e.page || ids.has(e.page + ":" + titleKey(e.title))) && e.children.every(duplicate);
      }
      body.children.forEach(collect);
      if (roots.every((e) => e === body || (e.page === 1 && !e.children.length) || duplicate(e)))
        return body.children;
    }
    return roots;
  } catch {
    return [];
  }
}
