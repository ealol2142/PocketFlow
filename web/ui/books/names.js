import { limits } from "../state.js";

const filenameEncoder = new TextEncoder();
const nameBytes = (value) => filenameEncoder.encode(value).length;
const reservedName = (name) =>
  /^(?:CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|CLOCK\$|(?:COM|LPT)[1-9¹²³])$/i.test(name.split(".")[0].trimEnd()) ||
  /^\.(?:pocketflow|pocketshelf)-/i.test(name);
function fitNamePart(text, budget) {
  if (nameBytes(text) <= budget) return text;
  let size = 0,
    result = "";
  for (const char of text) {
    size += nameBytes(char);
    if (size > budget) break;
    result += char;
  }
  return result.replace(/[ .]+$/g, "");
}
const sourceTitle = (stem) => stem.replace(/_/g, " ").replace(/\s+/g, " ").trim();
const removeCopySuffix = (value) =>
  value.replace(/(?:\s+[—–-]\s+(?:InkPad|PocketBook)(?:\s+\(\d+\))?)+$/i, "").trim();
function validManualName(name, extension) {
  if (!name || nameBytes(name) > limits().nameBytes || reservedName(name)) return false;
  if (!name.toLowerCase().endsWith(extension.toLowerCase())) return false;
  if (/[\\/:*?"<>|\u0000-\u001f\u007f-\u009f]/.test(name) || /[. ]$/.test(name)) return false;
  const stem = name.slice(0, name.length - extension.length);
  return stem.replace(/[. ]/g, "") !== "";
}

function displayName(title, author, stem, extension, maxBytes = limits().nameBytes) {
  const clean = (value) =>
    value.replace(/[\\/:*?"<>|\u0000-\u001f\u007f-\u009f\s]+/g, " ").replace(/^[. ]+|[. ]+$/g, "");
  const raw = sourceTitle(stem),
    fallback = removeCopySuffix(raw);
  if (raw !== fallback && !title.includes("/") && removeCopySuffix(sourceTitle(title)) === fallback)
    title = fallback;
  title = clean(title) || clean(fallback) || "Book";
  author = clean(author.replace(/; /g, ", "));
  const budget = maxBytes - nameBytes(extension),
    sep = " — ";
  let base = title;
  if (author) {
    if (
      title === clean(fallback) &&
      title.toLowerCase().startsWith((author + sep).toLowerCase()) &&
      title.length > author.length + sep.length
    ) {
      title = title.slice(author.length + sep.length);
    }
    author = fitNamePart(
      author,
      budget - nameBytes(sep) - Math.min(nameBytes(title), Math.floor(budget / 2)),
    );
    base = author + sep + fitNamePart(title, budget - nameBytes(author + sep));
  }
  if (reservedName(base + extension)) base = "_" + base;
  return fitNamePart(base, budget) + extension;
}

// Short paths helped the PB740-2 display the Home cover. This is a
// conservative target for automatic PDF names, not a filesystem limit.
function pdfBookName(title, author, stem, folder) {
  title = (title || removeCopySuffix(sourceTitle(stem))).normalize("NFC");
  author = author.normalize("NFC");
  const directory = folder === "/" ? "/" : folder + "/";
  // Keep a usable filename even when the directory alone exceeds the target.
  const budget = Math.min(limits().nameBytes, Math.max(32, limits().pdfPathBytes - nameBytes(directory)));
  const full = displayName(title, author, stem, ".epub");
  if (nameBytes(full) <= budget) return full;

  // Preserve the actual metadata and the selected cover. Drop series and
  // subtitle text from the filename before trimming the main title.
  const main = title.replace(/(?:\s+\([^()]*\)|\s+\[[^\]]*\])+\s*$/u, "").trim() || title;
  let short = main;
  if (nameBytes(displayName(main, author, stem, ".epub")) > budget) {
    const first = main.split(/(?:[.:] | [—–] )/, 1)[0].trim();
    if ([...first].length >= 8) short = first;
  }
  const compact = displayName(short, author, stem, ".epub");
  if (nameBytes(compact) <= budget) return compact;
  // Prefer a complete title to a cut-off author and a few letters of title.
  return displayName(short, "", stem, ".epub", budget);
}

export { displayName, pdfBookName, removeCopySuffix, sourceTitle, validManualName };
