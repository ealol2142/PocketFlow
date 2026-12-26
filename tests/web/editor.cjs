const { test } = require("node:test");
const assert = require("node:assert/strict");
const { page, tick } = require("./browser.cjs");

test("The English and Russian editors expose the same metadata and cover controls", async () => {
  const w = await page("en");
  const q = (selector) => w.document.querySelector(selector);
  for (const lang of ["en", "ru", "en"]) {
    q('[data-lang="' + lang + '"]').click();
    assert.equal(w.document.documentElement.lang, lang);
    const before = w.pdfRenders;
    w.test.chooseUpload([new w.File(["example"], "Моя книга.pdf")], "/Books");
    assert.equal(q("#dialog-title").textContent, lang === "en" ? "Upload file" : "Загрузка файла");
    assert.equal(q("#start-upload").textContent, lang === "en" ? "Upload to reader" : "Загрузить на читалку");
    assert.equal(q(".book-filename").textContent, "Моя книга.pdf");
    assert.equal(q(".upload-settings").disabled, true);
    await tick();
    const empty = lang === "en" ? "No cover selected" : "Обложка не выбрана";
    assert.equal(w.pdfRenders, before, "No automatic thumbnail gallery");
    assert.equal(q(".cover-slot .current-cover").textContent, empty);
    assert.equal(q(".current-cover img[src]"), null);
    assert.ok(q(".cover-slot .pdf-browse").matches(":disabled"));
    q('[data-key="enabled"]').click();
    await tick();
    assert.equal(q(".upload-settings").disabled, false);
    assert.equal(w.pdfRenders, before);
    q(".pdf-browse").click();
    await tick();
    assert.ok(q("dialog.pdf-preview[open]"));
    assert.equal(q(".upload-book .image-card"), null);
    assert.equal(w.document.querySelectorAll(".pdf-preview .image-card").length, 6);
    if (lang === "en") assert.doesNotMatch(q(".pdf-preview").textContent, /[а-яё]/i);
    q(".pdf-parts").click();
    await tick();
    assert.equal(w.document.querySelectorAll(".pdf-preview .image-card").length, 1);
    q(".image-turns button:last-child").click();
    assert.equal(q(".chosen-cover").hidden, true, "Rotation alone is a preview");
    q(".pick-image").click();
    assert.ok(q("#dialog").open && !q(".pdf-preview[open]"));
    assert.ok(q(".cover-slot .current-cover").hidden);
    assert.match(
      q(".chosen-cover").textContent,
      lang === "en" ? /Page 2 · Image 1/ : /Страница 2 · Рисунок 1/,
    );
    assert.equal(q(".chosen-cover img").style.transform, "rotate(90deg)");
    q(".pdf-browse").click();
    await tick();
    assert.equal(q(".pick-image").getAttribute("aria-pressed"), "true");
    q(".image-turns button:last-child").click();
    q(".pdf-back").click();
    await tick();
    q(".pdf-next").click();
    await tick();
    assert.equal(w.document.querySelectorAll(".pdf-preview .image-card").length, 2);
    q(".pdf-preview .modal-head button").click();
    assert.equal(q(".chosen-cover img").style.transform, "rotate(90deg)");
    assert.equal(q(".chosen-cover").hidden, false);
    q('[data-key="mode"] input[value="original"]').click();
    assert.equal(q(".chosen-cover").hidden, true);
    assert.equal(q(".current-cover").hidden, false);
    q('[data-key="mode"] input[value="prepare"]').click();
    assert.equal(q(".chosen-cover").hidden, false);
    q(".chosen-cover button").click();
    assert.equal(q(".chosen-cover").hidden, true);
    assert.equal(q(".current-cover").hidden, false);
    assert.equal(q(".current-cover").textContent, empty);
    assert.match(
      q(".upload-settings").textContent,
      lang === "en" ? /Reflowable text with OCR/ : /распознаванием сканов/,
    );
    if (lang === "en")
      assert.doesNotMatch(q(".upload-settings").textContent.replaceAll("Моя книга", ""), /[а-яё]/i);
    q("#cancel-upload").click();
  }
  w.close();
});

test("Opening and editing a stored EPUB keeps cover selection separate from rotation", async () => {
  const w = await page("en");
  const q = (selector) => w.document.querySelector(selector);
  q("#rows button.name-btn").click();
  await tick();
  assert.equal(q("#dialog-title").textContent, "EPUB editor");
  assert.equal(q('input[name="author"]').value, "Автор");
  q("#close-dialog").click();
  q("#rows .epub .row-buttons button").click();
  const edit = Array.from(w.document.querySelectorAll("#dialog .menu button")).find(
    (b) => b.textContent === "Edit EPUB",
  );
  assert.ok(edit);
  edit.click();
  await tick();
  assert.equal(q("#dialog-title").textContent, "EPUB editor");
  assert.equal(q('input[name="author"]').value, "Автор");
  assert.match(q(".current-cover img").src, /key=id0/);
  assert.equal(q(".current-cover span").textContent, "Current cover");
  assert.equal(q(".chosen-cover").hidden, true);
  assert.equal(q(".image-card"), null);
  assert.equal(q(".editor-fields .epub-browse").textContent, "Images in this book · 8");
  q(".epub-browse").click();
  assert.ok(q("dialog.epub-preview[open]"));
  assert.equal(w.document.querySelectorAll(".image-card").length, 6);
  const tile = '[data-key="id1"] ';
  q(tile + ".image-turns button:last-child").click();
  q(tile + ".pick-image").click();
  q(".epub-preview .modal-actions .primary").click();
  assert.equal(q(".image-card"), null);
  assert.equal(q(".chosen-cover img").style.transform, "rotate(90deg)");
  assert.match(q(".chosen-cover img").src, /key=id1/);
  assert.match(q(".current-cover img").src, /key=id0/);
  q(".chosen-cover button").click();
  assert.equal(q(".chosen-cover").hidden, true);
  q(".epub-browse").click();
  q(tile + ".pick-image").click();
  q(".gallery-nav button:last-child").click();
  assert.equal(w.document.querySelectorAll(".image-card").length, 2);
  q(".image-card .image-turns button:first-child").click();
  q(".gallery-nav button:first-child").click();
  assert.equal(q(tile + ".pick-image").getAttribute("aria-pressed"), "true");
  assert.equal(q(tile + ".image-thumb img").style.transform, "rotate(90deg)");
  q(".epub-preview .modal-actions .primary").click();
  q(".epub-browse").click();
  q(tile + ".image-turns button:last-child").click();
  q(".epub-preview .modal-actions .secondary").click();
  assert.equal(q(".chosen-cover img").style.transform, "rotate(90deg)");
  q("#dialog button[type=submit]").click();
  await tick();
  assert.equal(w.lastEdit.get("coverKey"), "id1");
  assert.deepEqual(JSON.parse(w.lastEdit.get("rotations")), { id1: 90, id6: 270 });
  assert.equal(w.lastEdit.has("cover"), false);
  q("#close-dialog").click();
  w.close();
});
