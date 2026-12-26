import { t } from "../i18n.js";

async function check(response) {
  if (response.ok) return response;
  let message;
  try {
    message = (await response.json()).error;
  } catch (_) {
    /* HTTP status fallback */
  }
  throw new Error(message || t("Ошибка устройства (HTTP ") + response.status + ").");
}
async function api(url, options = {}) {
  const response = await check(await fetch(url, { cache: "no-store", ...options }));
  if (response.status === 204) return {};
  const data = await response.text();
  return data.trim() ? JSON.parse(data) : {};
}
const jsonPost = (body) => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});
const post = (path, data) => api(path, jsonPost(data));
const query = (path, fields) => path + "?" + new URLSearchParams(fields);

const getStatus = () => api("/api/status");
const stopServer = () => post("/api/stop", { confirmed: true });
const libraryStatus = (requestScan = false) => (requestScan ? post("/api/library", {}) : api("/api/library"));
const getBook = (path) => api(query("/api/epub", { path }));
const saveBook = (body) => api("/api/epub", { method: "POST", body });
const imageURL = (path, key) => query("/api/epub/image", { path, key });
const searchCatalog = (params, signal) => api(query("/api/covers", params), { signal });
const thumbnailPath = "/api/cover-thumbnail";

const downloadURL = (path) => query("/download", { path });
const listFolder = (path, hidden) => api(query("/api/files", { path, hidden: hidden ? "1" : "0" }));
const createFolder = (path, name) => post("/api/mkdir", { path, name });
const renameEntry = (path, name) => post("/api/rename", { path, name });
const moveEntries = (paths, dest) => post("/api/move", { paths, dest });
const deleteEntries = (paths) => post("/api/delete", { paths });
async function downloadArchive(paths) {
  const response = await check(await fetch("/api/zip", jsonPost({ paths })));
  return response.blob();
}

function uploadURL(path, job) {
  if (!job.prepare) return query("/api/upload", { path });
  return query("/api/prepare", { path, layout: job.layout ? "1" : "0", naming: job.naming });
}

// The file part must precede the metadata. The reader streams it to its
// destination volume without first buffering the whole upload in memory.
function uploadForm(file, job) {
  const data = new FormData();
  data.append("file", file, job.prepare ? file.name : job.uploadName);
  if (job.prepare) {
    for (const [key, value] of Object.entries(job.metadata)) data.append(key, value);
    if (job.targetName) data.append("name", job.targetName);
    if (job.cover?.file) data.append("cover", job.cover.file, job.cover.file.name);
    if (job.cover?.id) data.append("coverId", job.cover.id);
  }
  return data;
}

export {
  createFolder,
  deleteEntries,
  downloadArchive,
  downloadURL,
  getBook,
  getStatus,
  imageURL,
  libraryStatus,
  listFolder,
  moveEntries,
  renameEntry,
  saveBook,
  searchCatalog,
  stopServer,
  thumbnailPath,
  uploadForm,
  uploadURL,
};
