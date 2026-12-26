const { test } = require("node:test");
const assert = require("node:assert/strict");
const { page, tick } = require("./browser.cjs");

test("Respect device-supplied filename and cover limits", async () => {
  const bounded = await page("ru", null, "Linux", "", {
    limits: { nameBytes: 42, coverBytes: 2 << 20, pdfPathBytes: 48 },
  });
  const find = (selector) => bounded.document.querySelector(selector);
  bounded.test.chooseUpload([new bounded.File(["x"], "Текст.pdf")], "/Books");
  await tick();
  find('[data-key="enabled"]').click();
  await tick();
  assert.equal(find('[data-key="name"]').maxLength, 42);
  assert.match(find('input[name="local-cover"]').title, /2 МиБ/);
  const longTitle = find('.meta-fields input[name="title"]');
  longTitle.value = "Ж".repeat(60);
  longTitle.dispatchEvent(new bounded.Event("input", { bubbles: true }));
  assert.ok(Buffer.byteLength(find('[data-part="filename"]').textContent) <= 41);
  bounded.close();
});

test("Only offer conversions supported by this reader or the browser", async () => {
  const reader = await page("ru", null, "Linux", "", { conversionFormats: [".fb2.zip"] });
  const files = ["A.FB2.ZIP", "B.docx", "C.pdf", "D.EPUB", "E.bin"].map(
    (name) => new reader.File(["x"], name),
  );
  reader.test.chooseUpload(files, "/Books");
  await tick();
  const options = (selector) => Array.from(reader.document.querySelectorAll(selector), (el) => el.disabled);
  const disabled = [false, true, false, false, true];
  assert.deepEqual(options('[data-key="mode"]'), disabled);
  assert.deepEqual(options('[data-key="naming"] input[value="book"]'), disabled);
  reader.close();
});

test("Restore the selected output and manual name after toggling adaptation", async () => {
  const client = await page("en");
  const field = (selector) => client.document.querySelector(selector);
  client.test.chooseUpload([new client.File(["x"], "Original.PDF")], "/Books");
  const enabled = field('[data-key="enabled"]');
  enabled.click();
  await tick();
  field('[data-key="naming"] input[value="custom"]').click();
  const name = field('[data-key="name"]');
  name.value = "Custom.epub";
  name.dispatchEvent(new client.Event("input", { bubbles: true }));
  field('[data-key="pdf-mode"] input[value="images"]').click();
  assert.equal(field('[data-key="layout"]').disabled, true);
  enabled.click();
  assert.equal(field('[data-part="filename"]').textContent, "Original.PDF");
  enabled.click();
  assert.equal(name.value, "Custom.epub");
  assert.equal(field('[data-key="mode"] input:checked').value, "prepare");
  assert.equal(field('[data-key="naming"] input:checked').value, "custom");
  assert.equal(field('[data-key="pdf-mode"] input:checked').value, "images");
  assert.equal(field(".cover-file .field-label").textContent, "Choose file…");
  client.close();
});

test("Batch upload keeps originals and converted books separate", async () => {
  const upload = await page("en");
  const find = (selector) => upload.document.querySelector(selector);
  const original = new upload.File(["untouched"], "original.pdf", { type: "application/pdf" });
  const edited = new upload.File(["edited"], "second.pdf", { type: "application/pdf" });
  upload.test.chooseUpload([edited, original], "/Books");
  await tick();
  find('[data-key="enabled"]').click();
  await tick();
  const fullTitle = "Северный ветер. " + "Длинный подзаголовок ".repeat(5).trim();
  const titleField = find('.meta-fields input[name="title"]');
  titleField.value = fullTitle.normalize("NFD");
  find('.meta-fields input[name="author"]').value = "Майя Орлова".normalize("NFD");
  titleField.dispatchEvent(new upload.Event("input", { bubbles: true }));
  assert.equal(find('[data-part="filename"]').textContent, "Майя Орлова — Северный ветер.epub");
  find(".pdf-browse").click();
  await tick();
  find(".pdf-parts").click();
  await tick();
  find(".image-turns button:first-child").click();
  find(".pick-image").click();
  find("#start-upload").click();
  await tick();
  assert.equal(upload.converted.file, edited);
  assert.deepEqual({ ...upload.converted.coverItem }, { number: 2, photo: 0, angle: 270 });
  assert.deepEqual({ ...upload.converted.pdfTurns }, {});
  assert.equal(upload.uploads.length, 2);
  const [first, second] = upload.uploads;
  assert.match(first.url, /api\/prepare/);
  assert.equal(first.data.get("cover").name, "cover.jpg");
  assert.equal(first.data.get("title"), fullTitle);
  assert.equal(first.data.get("author"), "Майя Орлова");
  assert.equal(first.data.get("name"), "Майя Орлова — Северный ветер.epub");
  assert.equal(first.data.get("file").name, "book.epub");
  assert.match(second.url, /api\/upload/);
  assert.equal(second.data.has("cover"), false);
  const fileReader = new upload.FileReader();
  const received = await new Promise((resolve) => {
    fileReader.onload = () => resolve(fileReader.result);
    fileReader.readAsText(second.data.get("file"));
  });
  assert.equal(received, "untouched");
  upload.close();
});

test("Rotate an image in the book without making it the cover", async () => {
  const rotated = await page("ru");
  const r = (selector) => rotated.document.querySelector(selector);
  rotated.test.chooseUpload([new rotated.File(["pdf"], "illustrated.pdf")], "/Books");
  await tick();
  r('[data-key="enabled"]').click();
  await tick();
  r(".pdf-browse").click();
  await tick();
  r(".image-turns button:last-child").click();
  r(".apply-turn").click();
  r(".pdf-parts").click();
  await tick();
  r(".image-turns button:first-child").click();
  r(".apply-turn").click();
  r(".pdf-preview .modal-head button").click();
  assert.ok(r(".chosen-cover").hidden);
  assert.match(r(".edit-count").textContent, /· 2/);
  r(".pdf-browse").click();
  await tick();
  assert.equal(r(".saved-angle").textContent, "В книге · 90°");
  r(".apply-turn").click();
  r(".pdf-preview .modal-head button").click();
  r("#start-upload").click();
  await tick();
  assert.deepEqual({ ...rotated.converted.pdfTurns }, { "2:0": 270 });
  assert.equal(rotated.uploads[0].data.has("cover"), false);
  rotated.close();
});

test("Display embedded, file, catalog and empty cover choices", async () => {
  // Each book reports the source it will actually send, including no cover.
  const sources = await page("en");
  sources.localMetadata = {
    readMetadata: async (file) => (file.name === "original.epub" ? { cover: new sources.Blob(["art"]) } : {}),
  };
  sources.test.chooseUpload(
    ["original.epub", "local.pdf", "catalog.pdf", "clear.pdf"].map((name) => new sources.File(["x"], name)),
    "/Books",
  );
  const [embedded, local, catalog, clear] = Array.from(
    sources.document.querySelectorAll(".upload-book"),
    (book) => (s) => book.querySelector(s),
  );
  for (const get of [embedded, local, catalog, clear]) get('[data-key="enabled"]').click();
  await tick();
  assert.equal(embedded(".current-cover span").textContent, "Current cover");
  assert.equal(embedded(".pdf-browse"), null);
  const originalSrc = embedded(".current-cover img").src;
  for (const get of [embedded, local, clear]) {
    const file = get('input[name="local-cover"]');
    Object.defineProperty(file, "files", {
      value: [new sources.File(["jpeg"], "art.jpg", { type: "image/jpeg" })],
    });
    file.dispatchEvent(new sources.Event("change"));
    assert.ok(get(".current-cover").hidden);
    assert.equal(get(".chosen-cover small").textContent, "File · art.jpg");
  }
  embedded(".chosen-cover button").click();
  assert.equal(embedded(".current-cover").hidden, false);
  assert.equal(embedded(".current-cover img").src, originalSrc);
  clear(".chosen-cover button").click();
  assert.equal(clear(".current-cover").textContent, "No cover selected");
  catalog(".catalog-controls button").click();
  await tick();
  catalog(".cover-card").click();
  assert.equal(catalog(".chosen-cover small").textContent, "Apple Books · Atlas · A. Page");
  assert.equal(sources.pdfRenders, 0);
  sources.document.querySelector("#start-upload").click();
  await tick();
  assert.equal(sources.uploads.length, 4);
  assert.equal(sources.uploads[0].data.has("cover"), false);
  assert.equal(sources.uploads[1].data.get("cover").name, "art.jpg");
  assert.equal(sources.uploads[2].data.get("coverId"), "apple:42");
  assert.equal(sources.uploads[3].data.has("cover"), false);
  assert.equal(sources.uploads[3].data.has("coverId"), false);
  sources.close();
});

test("Fit generated UTF-8 filenames to their folder while preserving explicit names", async () => {
  // A file that fits at the root can have a long UTF-8 path in a nested folder.
  const seriesTitle = "Основы Python (Библиотека разработчика)";
  const fullName = "Иван Орлов — " + seriesTitle + ".epub";
  for (const [folder, title, manual, expected] of [
    ["/A", seriesTitle, "", "Иван Орлов — Основы Python.epub"],
    ["/Техническая", seriesTitle, "", "Иван Орлов — Основы Python.epub"],
    ["/Техническая", seriesTitle, fullName, fullName],
    ["/Книги/Учебники", "Задачи 📚 ".repeat(16).trim(), "", null],
  ]) {
    const client = await page("ru");
    const input = (sel) => client.document.querySelector(sel);
    client.test.chooseUpload([new client.File(["pdf"], "source.pdf")], folder);
    await tick();
    input('[data-key="enabled"]').click();
    await tick();
    const field = input('.meta-fields input[name="title"]');
    field.value = title;
    input('.meta-fields input[name="author"]').value = "Иван Орлов";
    field.dispatchEvent(new client.Event("input", { bubbles: true }));
    input(".pdf-browse").click();
    await tick();
    input(".image-card .pick-image").click();
    assert.match(input(".chosen-cover").textContent, /Страница 1/);
    if (manual) {
      input('[data-key="naming"] input[value="custom"]').click();
      const name = input('[data-key="name"]');
      name.value = manual;
      name.dispatchEvent(new client.Event("input", { bubbles: true }));
    }
    const shown = manual ? input('[data-key="name"]').value : input('[data-part="filename"]').textContent;
    if (expected) assert.equal(shown, expected);
    if (!manual) {
      assert.ok(Buffer.byteLength("/mnt/ext1" + folder + "/" + shown) <= 88, shown);
      assert.match(shown, /^.+\.epub$/);
      assert.equal(shown, Buffer.from(shown).toString("utf8"));
    }
    input("#start-upload").click();
    await tick();
    const sent = client.uploads[0].data;
    assert.equal(sent.get("name"), shown);
    assert.equal(sent.get("title"), title);
    assert.equal(sent.get("author"), "Иван Орлов");
    assert.equal(sent.get("cover").name, "cover.jpg");
    client.close();
  }
  const technical = await page("ru");
  const field = (sel) => technical.document.querySelector(sel);
  technical.test.chooseUpload([new technical.File(["pdf"], "source.pdf")], "/Техническая");
  await tick();
  field('[data-key="enabled"]').click();
  await tick();
  const fullTechnicalTitle = "Основы геометрии. Практическое руководство для начинающих";
  field('.meta-fields input[name="title"]').value = fullTechnicalTitle;
  field('.meta-fields input[name="author"]').value = "Автор И. А.";
  field('.meta-fields input[name="title"]').dispatchEvent(new technical.Event("input", { bubbles: true }));
  assert.equal(field('[data-part="filename"]').textContent, "Основы геометрии.epub");
  field("#start-upload").click();
  await tick();
  assert.equal(technical.uploads[0].data.get("title"), fullTechnicalTitle);
  assert.equal(technical.uploads[0].data.get("author"), "Автор И. А.");
  technical.close();
});
