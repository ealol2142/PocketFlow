// Keep markup separate from book text: only trusted, pre-escaped fragments
// (body, head, manifest and spine) can be inserted directly into templates.
const entities = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" };
export function xml(value) {
  return String(value ?? "")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "")
    .replace(/[&<>"']/g, (c) => entities[c]);
}

export const header = '<?xml version="1.0" encoding="utf-8"?>';
export const container = `${header}<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/book.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`;

export function chapter(title, body, head = "") {
  return `${header}<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>${xml(title)}</title>${head}</head><body>${body}</body></html>`;
}

export function pageHead({ width, height }) {
  return `<meta name="viewport" content="width=${width}, height=${height}"/><style type="text/css">html,body{margin:0;padding:0}img{display:block;width:100%;height:auto;max-width:100%}</style>`;
}

export function pageFigure(name, number, original = false) {
  const label = (original ? "Оригинал страницы " : "Фрагмент страницы ") + number;
  const caption = original ? `<figcaption>${label}</figcaption>` : "";
  const margin = original ? "1em" : "0.35em";
  return `<figure style="margin:${margin} 0"><img src="${name}" style="width:100%;height:auto" alt="${label}"/>${caption}</figure>`;
}

export function packageDocument({ id, title, author, language, identifier }, manifest, spine, fixed) {
  const modified = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  return `${header}<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="pocketflow-pdf">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="pocketflow-pdf">${xml(id)}</dc:identifier>
    <dc:title>${xml(title)}</dc:title>
    <dc:language>${xml(language)}</dc:language>
    ${author ? `<dc:creator>${xml(author)}</dc:creator>` : ""}
    ${identifier ? `<dc:identifier>${xml(identifier)}</dc:identifier>` : ""}
    <meta property="dcterms:modified">${modified}</meta>
    ${fixed ? '<meta property="rendition:layout">pre-paginated</meta>' : ""}
  </metadata>
  <manifest>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    ${manifest.join("\n    ")}
  </manifest>
  <spine toc="ncx">${spine.join("")}</spine>
</package>`;
}
