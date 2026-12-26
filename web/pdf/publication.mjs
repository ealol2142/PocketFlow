import { documentBytes, documentMiB } from "./limits.mjs";
import { chapter, container, header, packageDocument } from "./markup.mjs";
import { bibliography } from "./references.mjs";
import { zipSync, strToU8 } from "./zip.mjs";

const mediaType = "application/epub+zip";

function publicationId() {
  // Independent imports may have different text, artwork and reading progress.
  // getRandomValues also works over local HTTP, where randomUUID may be absent.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return (
    "urn:uuid:" +
    [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-")
  );
}

// Use a hash only to find candidates. Verify the bytes before reusing an
// image, since false matches would silently replace diagrams in the book.
function imageKey(img) {
  let hash = 2166136261;
  for (const byte of img.data) hash = Math.imul(hash ^ byte, 16777619);
  return img.ext + "/" + img.data.length + "/" + hash;
}

// Hold one copy of each resource. Resolve cross-chapter links only after
// reflow has decided which physical pages share a document.
export function createPublication(metadata) {
  const zip = { mimetype: [strToU8(mediaType), { level: 0 }], "META-INF/container.xml": strToU8(container) };
  const manifest = [],
    spine = [],
    imagesSeen = new Map();
  const references = bibliography();
  let total = 0;

  function account(bytes) {
    total += bytes;
    if (total <= documentBytes) return;
    const error = new Error(`Для подготовки этого EPUB требуется больше ${documentMiB} МиБ.`);
    error.name = "EpubSizeLimit";
    throw error;
  }

  function addImage(img, pageNumber) {
    const key = imageKey(img);
    const matches = imagesSeen.get(key) || [];
    for (const name of matches) {
      const other = zip["OEBPS/" + name][0];
      if (img.data.every((value, i) => value === other[i])) return name;
    }
    const name = "p" + pageNumber + "." + img.ext;
    zip["OEBPS/" + name] = [img.data, { level: 0 }];
    manifest.push(`<item id="i${pageNumber}" href="${name}" media-type="${img.media}"/>`);

    matches.push(name);
    imagesSeen.set(key, matches);
    account(img.data.length);
    return name;
  }

  function writeDocument(id, title, content, head = "", linear = true) {
    const body = strToU8(chapter(title, content, head));
    account(body.length);
    zip["OEBPS/" + id + ".xhtml"] = body;
    manifest.push(`<item id="${id}" href="${id}.xhtml" media-type="application/xhtml+xml"/>`);
    spine.push(`<itemref idref="${id}"${linear ? "" : ' linear="no"'}/>`);
  }

  function writeChapter(n, title, content, head) {
    references.record(n, content);
    writeDocument("p" + n, title, content, head);
  }

  function finish({ contents, destinations, redirects, noteFiles, fixed }) {
    for (const file of noteFiles) {
      writeDocument(file.id, "Примечания", "<h1>Примечания</h1>" + file.blocks.join("\n"), "", false);
    }
    account(references.link(zip));
    const id = publicationId();
    const { navigation, legacy, added } = contents.finish(zip, destinations, redirects, id, metadata.title);
    const nav = chapter("Оглавление", `<nav epub:type="toc"><h1>Оглавление</h1>${navigation}</nav>`);
    zip["OEBPS/nav.xhtml"] = strToU8(nav);
    zip["OEBPS/toc.ncx"] = strToU8(header + legacy);
    account(added + zip["OEBPS/nav.xhtml"].length + zip["OEBPS/toc.ncx"].length);
    zip["OEBPS/book.opf"] = strToU8(packageDocument({ ...metadata, id }, manifest, spine, fixed));
    account(zip["OEBPS/book.opf"].length);
    const packed = zipSync(zip, { level: 6 });
    return new File([packed], metadata.name + ".epub", { type: mediaType });
  }
  return { addImage, writeChapter, finish };
}
