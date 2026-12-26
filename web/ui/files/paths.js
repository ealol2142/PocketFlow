import { t } from "../../i18n.js";
import { downloadURL, listFolder } from "../api.js";
import { $, el } from "../dom.js";

const files = (path) => listFolder(path, $("hidden-files").checked);
const parent = (path) => path.slice(0, path.lastIndexOf("/")) || "/";
const leaf = (path) => path.split("/").filter(Boolean).pop() || "/";
const isEpub = (entry) => !entry.dir && /\.epub$/i.test(entry.name);
const routeURL = (view, path) => "#" + view + "?" + new URLSearchParams({ path });

function trail(path, add) {
  add("/", t("Память книги"));
  let built = "";
  for (const name of path.split("/").filter(Boolean)) {
    built += "/" + name;
    add(built, name);
  }
}

function downloadLink(path, className, label) {
  const a = el("a", className);
  a.href = downloadURL(path);
  a.download = leaf(path);
  a.title = label;
  a.setAttribute("aria-label", label);
  return a;
}

const isPDF = (file) => /\.pdf$/i.test(file.name);

const sourceExtension = (name) => name.match(/\.fb2\.zip$|\.[^.]+$/i)?.[0] || "";

export { downloadLink, files, isEpub, isPDF, leaf, parent, routeURL, sourceExtension, trail };
