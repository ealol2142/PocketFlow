// Run with Node 22+ and jsdom. No real files, TCP sockets or network calls.
const vm = require("node:vm");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { JSDOM } = require("jsdom");
const read = (name) => readFileSync(join(__dirname, "../../web", name), "utf8");
const tick = () => new Promise((resolve) => setImmediate(resolve));
async function loadUI(dom) {
  const context = dom.getInternalVMContext();
  const w = dom.window;
  const modules = new Map();
  // The PDF rendering engine is exercised separately with real canvases.
  async function importModuleDynamically(specifier) {
    const mocks = {
      "/pdf/preview.mjs": w.previewModule,
      "/pdf/local-metadata.mjs": w.localMetadata || { readMetadata: async () => ({}) },
      "/pdf/prepare.mjs": w.pdfConverter,
    };
    const data = mocks[specifier];
    assert.ok(data, "Unexpected lazy import: " + specifier);
    const mod = new vm.SyntheticModule(
      Object.keys(data),
      function () {
        for (const [key, value] of Object.entries(data)) this.setExport(key, value);
      },
      { context, identifier: specifier },
    );
    await mod.link(() => {});
    await mod.evaluate();
    return mod;
  }
  function get(url) {
    if (!modules.has(url)) {
      const src = read(new URL(url).pathname.slice(1));
      modules.set(url, new vm.SourceTextModule(src, { context, identifier: url, importModuleDynamically }));
    }
    return modules.get(url);
  }
  const entry = get(w.document.querySelector('script[type="module"]').src);
  await entry.link((name, source) => get(new URL(name, source.identifier).href));
  await entry.evaluate();
  function exportsOf(name) {
    return modules.get(new URL(name, w.location.href).href).namespace;
  }
  return {
    chooseUpload: exportsOf("/ui/files/upload.js").chooseUpload,
    i18n: exportsOf("/i18n.js").i18n,
    navigate: exportsOf("/ui/files/view.js").navigate,
  };
}

const localName = "Файлы";
async function page(
  locale,
  saved,
  platform = "MacIntel",
  userAgent = "",
  reader = { model: "PocketBook 740 Pro", modelCode: "PB740-2" },
) {
  const dom = new JSDOM(read("index.html"), {
    url: "http://reader.test/#files?path=/Books",
    runScripts: "outside-only",
    pretendToBeVisual: true,
  });
  const w = dom.window;
  Object.defineProperty(w.navigator, "language", { value: locale });
  Object.defineProperty(w.navigator, "platform", { value: platform });
  Object.defineProperty(w.navigator, "userAgent", { value: userAgent });
  w.TextEncoder = TextEncoder;
  w.URL.createObjectURL = () => "blob:http://reader.test/" + ++w.urlCount;
  w.URL.revokeObjectURL = () => {};
  w.urlCount = 0;
  w.HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  w.HTMLDialogElement.prototype.close = function () {
    this.open = false;
    this.dispatchEvent(new w.Event("close"));
  };
  if (saved) w.localStorage.setItem("pocketflow.language", saved);
  w.storage = { total: 14 * 2 ** 30, free: 5.5 * 2 ** 30 };
  w.fetch = async (url, opts = {}) => {
    if (opts.method === "POST" && url === "/api/epub") {
      w.lastEdit = opts.body;
      return new Response(JSON.stringify({ path: "/Books/New.epub" }));
    }
    const path = String(url).split("?")[0];
    const data = {
      "/api/status": {
        name: "PocketFlow",
        conversionFormats: [".docx", ".fb2", ".fb2.zip", ".txt"],
        limits: { nameBytes: 255, coverBytes: 8 << 20, pdfPathBytes: 79 },
        ...reader,
        storage: w.storage,
        version: "1.0.0",
      },
      "/api/files": {
        storage: w.storage,
        path: new URL(url, w.location.href).searchParams.get("path"),
        entries: [
          { name: localName, dir: true, path: "/Books/" + localName },
          {
            name: "Издание.epub",
            dir: false,
            path: "/Books/Издание.epub",
            size: 1638400,
            modified: 1769999999,
          },
        ],
      },
      "/api/library": { status: "done" },
      "/api/covers": {
        items: [
          {
            id: "apple:42",
            title: "Atlas",
            author: "A. Page",
            thumbnail: "/api/cover-thumbnail?id=apple:42",
          },
        ],
      },
      "/api/epub": {
        title: "Название",
        author: "Автор",
        language: "ru",
        images: Array.from({ length: 8 }, (_, n) => ({
          key: "id" + n,
          mime: "image/png",
          name: "Art/" + n + ".png",
          cover: n === 0,
        })),
      },
    };
    assert.ok(data[path], path);
    return new Response(JSON.stringify(data[path]));
  };
  w.pdfRenders = 0;
  w.previewModule = {
    openPdfPreview: async () => ({
      count: 8,
      metadata: { title: "Test" },
      close: async () => {},
      async render(number, photo) {
        w.pdfRenders++;
        return { thumb: new w.Blob([String(number)]), photos: photo === -1 && number === 2 ? 1 : 0 };
      },
    }),
  };
  w.pdfConverter = {
    async convert(file, { coverItem, onCover, pdfTurns }) {
      w.converted = { file, coverItem, pdfTurns };
      if (coverItem) onCover(new w.File(["cover"], "cover.jpg", { type: "image/jpeg" }));
      return new w.File(["converted"], "book.epub", { type: "application/epub+zip" });
    },
  };
  w.uploads = [];
  w.XMLHttpRequest = class {
    upload = {};
    open(method, url) {
      this.url = url;
    }
    send(data) {
      w.uploads.push({ url: this.url, data });
      this.status = 200;
      this.response = { path: "/Books/" + data.get("file").name };
      this.onload();
    }
  };
  w.test = await loadUI(dom);
  await tick();
  return w;
}

module.exports = { page, tick, localName };
