// Metadata previews use local File slices. Only the selected ZIP members are inflated.
import { inflateSync } from "./zip.mjs";

const MiB = 1024 * 1024;
const utf8 = new TextDecoder();
const data = async (blob) => new Uint8Array(await blob.arrayBuffer());
const invalid = () => new Error("Не удалось прочитать метаданные файла.");
const view = (bytes) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

async function zipDirectory(file) {
  const start = Math.max(0, file.size - 65557);
  const tail = await data(file.slice(start)),
    end = view(tail);
  let i = tail.length - 22;
  for (; i >= 0; i--) {
    if (end.getUint32(i, true) === 0x06054b50 && i + 22 + end.getUint16(i + 20, true) === tail.length) break;
  }
  if (i < 0 || end.getUint32(i + 4, true) !== 0) throw invalid();
  const count = end.getUint16(i + 10, true),
    length = end.getUint32(i + 12, true),
    offset = end.getUint32(i + 16, true);
  if (count > 12000 || length > 8 * MiB || offset + length !== start + i) throw invalid();
  const bytes = await data(file.slice(offset, offset + length)),
    central = view(bytes);
  const entries = new Map();
  let at = 0;
  for (let n = 0; n < count; n++) {
    if (at + 46 > length || central.getUint32(at, true) !== 0x02014b50) throw invalid();
    const nameLen = central.getUint16(at + 28, true),
      extra = central.getUint16(at + 30, true),
      comment = central.getUint16(at + 32, true);
    const next = at + 46 + nameLen + extra + comment;
    if (next > length) throw invalid();
    const name = utf8.decode(bytes.subarray(at + 46, at + 46 + nameLen));
    entries.set(name, {
      flags: central.getUint16(at + 8, true),
      method: central.getUint16(at + 10, true),
      compressed: central.getUint32(at + 20, true),
      size: central.getUint32(at + 24, true),
      position: central.getUint32(at + 42, true),
    });
    at = next;
  }
  async function read(name, limit) {
    const member = entries.get(name);
    if (
      !member ||
      member.flags & 1 ||
      ![0, 8].includes(member.method) ||
      member.size > limit ||
      member.compressed > limit + 65536 ||
      member.position + 30 > offset
    )
      throw invalid();
    const header = view(await data(file.slice(member.position, member.position + 30)));
    if (header.getUint32(0, true) !== 0x04034b50) throw invalid();
    const p = member.position + 30 + header.getUint16(26, true) + header.getUint16(28, true);
    if (p + member.compressed > offset) throw invalid();
    const raw = await data(file.slice(p, p + member.compressed));
    return member.method === 0 ? raw : inflateSync(raw, { out: new Uint8Array(member.size) });
  }
  return { entries, read };
}

function xml(bytes, fb2Only = false) {
  let encoding = "utf-8";
  if ((bytes[0] === 255 && bytes[1] === 254) || (bytes[0] === 60 && bytes[1] === 0)) encoding = "utf-16le";
  else if ((bytes[0] === 254 && bytes[1] === 255) || (bytes[0] === 0 && bytes[1] === 60))
    encoding = "utf-16be";
  else
    encoding =
      /^\s*<\?xml[^?]*?\bencoding\s*=\s*["']([\w.-]+)["']/i.exec(utf8.decode(bytes.subarray(0, 512)))?.[1] ||
      encoding;
  let text = new TextDecoder(encoding).decode(bytes);
  if (/<!DOCTYPE/i.test(text)) throw invalid();
  if (fb2Only) {
    // Binary images and chapters can be large and are unnecessary for this preview.
    const root = /<((?:[\w.-]+:)?FictionBook)(?=[\s>])/.exec(text);
    const end = /<\/(?:[\w.-]+:)?description\s*>/.exec(text);
    if (!root || !end) throw invalid();
    text = text.slice(0, end.index + end[0].length) + "</" + root[1] + ">";
  }
  const doc = new DOMParser().parseFromString(text, "application/xml");
  if (doc.getElementsByTagNameNS("*", "parsererror").length) throw invalid();
  return doc;
}
const elements = (root, tag) => Array.from(root?.getElementsByTagNameNS("*", tag) || []);
const value = (root, tag) => elements(root, tag)[0]?.textContent.trim() || "";
export function normalizeISBN(raw) {
  const digits = String(raw || "")
    .trim()
    .toUpperCase()
    .replace(/^(?:URN:ISBN:|ISBN-1[03]:|ISBN:)\s*/, "")
    .replace(/[\s-]/g, "");
  if (!/^\d{9}[\dX]$|^97[89]\d{10}$/.test(digits)) return "";
  const short = digits.length === 10;
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    const value = digits[i] === "X" ? 10 : Number(digits[i]);
    sum += value * (short ? 10 - i : i % 2 ? 3 : 1);
  }
  return sum % (short ? 11 : 10) === 0 ? digits : "";
}
const isbn = (values) => values.map(normalizeISBN).find(Boolean) || "";
function fb2Meta(bytes) {
  const doc = xml(bytes, true),
    info = elements(doc, "title-info")[0];
  let cover;
  const img = elements(elements(info, "coverpage")[0], "image")[0];
  const ref = img?.getAttributeNS("http://www.w3.org/1999/xlink", "href") || img?.getAttribute("href");
  if (ref?.startsWith("#")) {
    try {
      const binary = elements(xml(bytes), "binary").find((n) => n.getAttribute("id") === ref.slice(1));
      const type = binary?.getAttribute("content-type");
      if (/^image\/(jpeg|png|gif|webp)$/i.test(type)) {
        const raw = atob(binary.textContent);
        if (raw.length <= 8 * MiB) {
          const data = new Uint8Array(raw.length);
          for (let i = 0; i < raw.length; i++) data[i] = raw.charCodeAt(i);
          cover = new Blob([data], { type });
        }
      }
    } catch (_) {
      /* Keep the metadata preview available for incomplete FB2 files. */
    }
  }
  return {
    cover,
    title: value(info, "book-title"),
    language: value(info, "lang"),
    isbn: isbn([value(doc, "isbn")]),
    author: elements(info, "author")
      .map(
        (a) =>
          ["first-name", "middle-name", "last-name"]
            .map((k) => value(a, k))
            .filter(Boolean)
            .join(" ") || value(a, "nickname"),
      )
      .filter(Boolean)
      .join("; "),
  };
}
// Resolve only embedded ZIP entries. Never fetch URLs from book metadata.
async function epubCover(zip, doc, metas, opf) {
  const items = elements(doc, "item");
  const id = metas.find((n) => n.getAttribute("name") === "cover")?.getAttribute("content");
  const marked = items.find((n) => (n.getAttribute("properties") || "").split(/\s+/).includes("cover-image"));
  const item =
    marked ||
    (id && items.find((n) => n.getAttribute("id") === id)) ||
    elements(doc, "reference").find((n) => n.getAttribute("type") === "cover");
  if (!item) return;
  function member(base, href) {
    if (!href || /^(?:[a-z][a-z0-9+.-]*:|\/)/i.test(href)) throw invalid();
    const parent = base.split("/").map(encodeURIComponent).join("/");
    return decodeURIComponent(new URL(href, "https://epub.invalid/" + parent).pathname.slice(1));
  }
  let name = member(opf, item.getAttribute("href"));
  if (/\.x?html?$/i.test(name) || item.getAttribute("media-type") === "application/xhtml+xml") {
    const page = xml(await zip.read(name, 2 * MiB));
    const src =
      elements(page, "img")[0]?.getAttribute("src") ||
      elements(page, "image")[0]?.getAttribute("xlink:href") ||
      elements(page, "image")[0]?.getAttribute("href");
    name = member(name, src);
  }
  const ext = name.split(".").pop().toLowerCase();
  const type = { jpg: "jpeg", jpeg: "jpeg", png: "png", gif: "gif", webp: "webp", avif: "avif" }[ext];
  if (typeof type === "string") return new Blob([await zip.read(name, 8 * MiB)], { type: "image/" + type });
}
async function epubMeta(zip) {
  const container = xml(await zip.read("META-INF/container.xml", 256 * 1024));
  const root = elements(container, "rootfile").find(
    (n) => n.getAttribute("media-type") === "application/oebps-package+xml",
  );
  const doc = xml(await zip.read(root?.getAttribute("full-path"), 2 * MiB));
  const metadata = elements(doc, "metadata")[0],
    metas = elements(metadata, "meta");
  const ref = metas
    .find((n) => n.getAttribute("property") === "title-type" && n.textContent.trim() === "main")
    ?.getAttribute("refines");
  const titles = elements(metadata, "title"),
    title = titles.find((n) => ref && "#" + n.getAttribute("id") === ref) || titles[0];
  let fixed =
    metas.some(
      (n) =>
        (n.getAttribute("property") === "rendition:layout" && n.textContent.trim() === "pre-paginated") ||
        ((n.getAttribute("name") || "").toLowerCase() === "fixed-layout" &&
          (n.getAttribute("content") || "").toLowerCase() === "true") ||
        ((n.getAttribute("name") || "").toLowerCase() === "book-type" &&
          (n.getAttribute("content") || "").toLowerCase() === "comic"),
    ) ||
    elements(doc, "itemref").some((n) =>
      (n.getAttribute("properties") || "").split(/\s+/).includes("rendition:layout-pre-paginated"),
    );
  for (const name of [
    "META-INF/com.apple.ibooks.display-options.xml",
    "META-INF/com.kobobooks.display-options.xml",
  ]) {
    if (!fixed && zip.entries.has(name)) {
      const options = xml(await zip.read(name, 256 * 1024));
      fixed = elements(options, "option").some(
        (n) => n.getAttribute("name") === "fixed-layout" && n.textContent.trim().toLowerCase() === "true",
      );
    }
  }
  const cover = await epubCover(zip, doc, metas, root.getAttribute("full-path")).catch(() => undefined);
  return {
    cover,
    title: title?.textContent.trim(),
    author: elements(metadata, "creator")
      .map((n) => n.textContent.trim())
      .filter(Boolean)
      .join("; "),
    language: value(metadata, "language"),
    isbn: isbn(elements(metadata, "identifier").map((n) => n.textContent)),
    fixed,
  };
}

async function pdfMeta(file) {
  // Keep PDF.js out of the path for DOCX/EPUB/FB2 metadata and ISBN lookups.
  const { openDocument } = await import("./document.mjs");
  const { pdf, close } = await openDocument(file, { metadataOnly: true });
  try {
    return await pdfMetadata(pdf);
  } finally {
    await close();
  }
}

// XMP may include several identifiers. The search field accepts only ISBNs,
// while an EPUB can keep the original identifier as secondary metadata.
export async function pdfFields(pdf) {
  const { info, metadata } = await pdf.getMetadata();
  const get = (key) => {
    const v = metadata?.get(key);
    return (Array.isArray(v) ? v.join(", ") : typeof v === "string" ? v : "").trim();
  };
  return {
    title: get("dc:title") || info?.Title,
    author: get("dc:creator") || info?.Author,
    language: get("dc:language") || info?.Language,
    identifiers: ["prism:isbn", "pdfx:isbn", "dc:identifier"].map(get).filter(Boolean),
  };
}

export async function pdfMetadata(pdf) {
  const { identifiers, ...fields } = await pdfFields(pdf);
  return { ...fields, isbn: isbn(identifiers) };
}

export async function readMetadata(file) {
  if (/\.pdf$/i.test(file.name)) return pdfMeta(file);
  if (/\.fb2$/i.test(file.name)) return fb2Meta(await data(file.slice(0, 12 * MiB)));
  if (/\.txt$/i.test(file.name)) return {};
  const zip = await zipDirectory(file);
  if (/\.epub$/i.test(file.name)) return epubMeta(zip);
  if (/\.fb2\.zip$/i.test(file.name)) {
    const member = Array.from(zip.entries.keys()).find((key) => /\.fb2$/i.test(key));
    return fb2Meta(await zip.read(member, 12 * MiB));
  }
  if (/\.docx$/i.test(file.name) && zip.entries.has("docProps/core.xml")) {
    const doc = xml(await zip.read("docProps/core.xml", 256 * 1024));
    return {
      title: value(doc, "title"),
      author: value(doc, "creator"),
      language: value(doc, "language"),
      isbn: isbn([value(doc, "identifier")]),
    };
  }
  return {};
}
