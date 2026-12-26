const { test } = require("node:test");
const assert = require("node:assert/strict");
const { page, tick, localName } = require("./browser.cjs");

test("Storage, selected files and sorting survive a language switch", async () => {
  const w = await page("ru-RU", null, "MacIntel", "", {
    model: "PocketBook 740 Pro",
    modelCode: "PB740-2",
    iconState: "missing",
  });
  const q = (selector) => w.document.querySelector(selector);
  assert.equal(w.document.documentElement.lang, "ru");
  assert.deepEqual(
    Array.from(w.document.querySelectorAll("#tabs a"), (a) => a.id),
    ["tab-files", "tab-device"],
  );
  assert.equal(q("#view-title").textContent, "Файловый менеджер");
  assert.equal(q("#device-model").textContent, "PocketBook 740 Pro (PB740-2)");
  assert.match(q("#icon-status").textContent, /файлы значка отсутствуют/);
  assert.equal(q("#icon-status").hidden, false);
  assert.equal(q("#library .device-name").textContent, "PocketBook 740 Pro");
  assert.equal(q("#device .device-name").textContent, "PocketBook 740 Pro");
  assert.equal(q("#storage-text").textContent, "Свободно 5,5 ГиБ из 14 ГиБ");
  assert.equal(q("#storage-example").hidden, true);
  assert.equal(q("#storage-meter").value, 8.5 * 2 ** 30);
  assert.equal(q("#storage-meter").max, 14 * 2 ** 30);
  assert.equal(q("#storage-used").textContent, "Занято 61%");
  w.storage = { total: Math.round(13.7 * 2 ** 30), free: Math.round(13.2 * 2 ** 30) };
  q("#refresh").click();
  await tick();
  assert.equal(q("#storage-text").textContent, "Свободно 13,2 ГиБ из 13,7 ГиБ");
  assert.equal(q("#storage-meter").value, 512 * 2 ** 20);
  assert.equal(q("#storage-used").textContent, "Занято 4%");
  w.storage = { total: 14 * 2 ** 30, free: 14 * 2 ** 30 };
  q("#refresh").click();
  await tick();
  assert.equal(q("#storage-meter").value, 0);
  assert.equal(q("#storage-used").textContent, "Занято 0%");
  w.storage.free--;
  q("#refresh").click();
  await tick();
  assert.equal(q("#storage-used").textContent, "Занято <1%");
  w.storage.free = 1;
  q("#refresh").click();
  await tick();
  assert.equal(q("#storage-used").textContent, "Занято >99%");
  w.storage.free = 0;
  q("#refresh").click();
  await tick();
  assert.equal(q("#storage-text").textContent, "Свободно 0 Б из 14 ГиБ");
  assert.equal(q("#storage-meter").value, 14 * 2 ** 30);
  assert.equal(q("#storage-used").textContent, "Занято 100%");
  w.storage = null;
  q("#refresh").click();
  await tick();
  assert.equal(q("#storage-meter").hidden, true);
  assert.equal(q("#storage-used").hidden, true);
  assert.equal(q("#storage-text").textContent, "Объём памяти недоступен");
  w.storage = { total: 14 * 2 ** 30, free: 256 * 2 ** 20 };
  q("#refresh").click();
  await tick();
  assert.equal(q("#storage-meter").hidden, false);
  assert.equal(q("#rows .folder .type-cell").textContent, "Папка");
  assert.equal(q("#rows .epub .type-cell").textContent, "EPUB");
  assert.equal(q("#rows .folder .type-glyph use").getAttribute("href"), "/interface.svg#folder");
  assert.equal(q("#rows .epub .type-glyph use").getAttribute("href"), "/interface.svg#epub");
  assert.equal(q("#up").disabled, false);
  assert.equal(q("#crumbs a").textContent, "Память книги");
  assert.equal(q("#crumbs [aria-current]").tagName, "SPAN");
  const direction = q("#sort-order");
  assert.equal(direction.tagName, "BUTTON");
  assert.equal(direction.textContent, "А → Я");
  assert.equal(direction.getAttribute("aria-pressed"), "true");
  direction.click();
  assert.equal(direction.textContent, "Я → А");
  assert.equal(direction.getAttribute("aria-pressed"), "false");
  direction.click();
  assert.equal(direction.textContent, "А → Я");
  q('#sort input[value="modified"]').click();
  assert.equal(direction.textContent, "Сначала новые");
  direction.click();
  assert.equal(direction.textContent, "Сначала старые");
  q('#sort input[value="size"]').click();
  q("#rows input").click();
  q('[data-lang="en"]').click();
  assert.equal(q("#view-title").textContent, "File manager");
  assert.equal(q("#storage-text").textContent, "256 MiB free of 14 GiB");
  assert.equal(q("#storage-used").textContent, "98% used");
  assert.equal(q("#storage-used").hidden, false);
  assert.equal(q("#rows input").checked, true);
  assert.equal(q("#rows .fname").textContent, localName);
  assert.equal(direction.textContent, "Largest first");
  assert.equal(direction.getAttribute("aria-pressed"), "false");
  direction.click();
  assert.equal(direction.textContent, "Smallest first");
  assert.equal(q("#rows input").checked, true);
  q('#sort input[value="name"]').click();
  assert.equal(direction.textContent, "A → Z");
  direction.click();
  assert.equal(direction.textContent, "Z → A");
  q('[data-lang="ru"]').click();
  assert.equal(direction.textContent, "Я → А");
  q('[data-lang="en"]').click();
  assert.equal(direction.textContent, "Z → A");
  assert.equal(q("#search").placeholder, "Search this folder");
  assert.equal(q("#tab-device").textContent, "Device");
  assert.equal(q("#language").getAttribute("aria-label"), "Interface language");
  assert.equal(q("#version").textContent, "PocketFlow 1.0.0");
  assert.equal(q("#crumbs").lastElementChild.textContent, "Books");
  assert.equal(w.test.i18n.message("Имя уже занято: Файлы"), "Name already taken: Файлы");
  assert.equal(w.test.i18n.message("Файл или папка не найдены"), "File or folder not found");
  const saved = w.localStorage.getItem("pocketflow.language");
  assert.equal(saved, "en");
  w.close();
});

test("File links, the device panel and WebDAV respect location and platform", async () => {
  const w = await page("en");
  const q = (selector) => w.document.querySelector(selector);
  w.storage = { total: 14 * 2 ** 30, free: 256 * 2 ** 20 };
  q("#refresh").click();
  await tick();
  // Old editor bookmarks should still open the same folder in Files.
  w.location.hash = "#epub?path=/Books/Science";
  await w.test.navigate();
  assert.equal(q("#view-icon use").getAttribute("href"), "/interface.svg#library");
  assert.equal(q("#view-title").textContent, "File manager");
  assert.equal(q("#crumbs").lastElementChild.textContent, "Science");
  q("#up").click();
  await w.test.navigate();
  assert.equal(q("#crumbs").lastElementChild.textContent, "Books");
  assert.equal(q("#tab-files").getAttribute("aria-current"), "page");
  q("#up").click();
  await w.test.navigate();
  assert.equal(q("#up").disabled, true);
  assert.equal(q("#crumbs a"), null);
  assert.equal(q("#crumbs").lastElementChild.textContent, "Internal storage");
  w.location.hash = "#device?path=/Books";
  await w.test.navigate();
  assert.equal(q("#folder-stats").hidden, true);
  assert.equal(q("#storage-stats").hidden, false);
  assert.equal(q("#storage-text").textContent, "256 MiB free of 14 GiB");
  assert.match(q("#library-scan-status").textContent, /Refresh complete/);
  const instructions = () => q("#dav-help > :not([hidden])").textContent;
  assert.equal(q(".dav-body h3").textContent, "How to connect");
  assert.equal(q("#dav-mac").children.length, 3);
  assert.match(instructions(), /Finder/);
  assert.equal(q("#dav-url").textContent, "http://reader.test/dav/");
  q('[data-dav="windows"]').click();
  assert.match(instructions(), /Map network drive/);
  assert.equal(q("#dav-url").textContent, "http://reader.test/dav/");
  q('[data-lang="ru"]').click();
  await tick();
  assert.match(q("#library-scan-status").textContent, /Обновление завершено/);
  assert.match(instructions(), /Подключить сетевой диск/);
  const copied = [];
  Object.defineProperty(w.navigator, "clipboard", {
    value: { writeText: async (text) => copied.push(text) },
  });
  q('[data-dav="linux"]').click();
  assert.match(instructions(), /GNOME/);
  q("#copy-dav").click();
  await tick();
  q('[data-dav="mac"]').click();
  assert.match(instructions(), /Гость/);
  q("#copy-dav").click();
  await tick();
  assert.deepEqual(copied, ["dav://reader.test/dav/", "http://reader.test/dav/"]);
  assert.equal(q("#home").title, "На главную");
  const goHome = async (selector) => {
    const change = new Promise((resolve) => w.addEventListener("hashchange", resolve, { once: true }));
    q(selector).click();
    await change;
    await tick();
    assert.equal(w.location.hash, "#files?path=%2F");
    assert.equal(q("#tab-files").getAttribute("aria-current"), "page");
    assert.equal(q("#up").disabled, true);
    assert.equal(q("#search").value, "");
  };
  await goHome("#home img");
  const bookmark = new Promise((resolve) => w.addEventListener("hashchange", resolve, { once: true }));
  w.location.hash = "#epub?path=/Books";
  await bookmark;
  await tick();
  assert.equal(q("#tab-files").getAttribute("aria-current"), "page");
  assert.equal(q("#view-title").textContent, "Файловый менеджер");
  await goHome("#home b");
  q("#search").value = "missing";
  q("#search").dispatchEvent(new w.Event("input"));
  q("#home").click();
  await tick();
  assert.equal(q("#search").value, "");
  assert.equal(q("#rows").children.length, 2);
  for (const [platform, agent, expected] of [
    ["Win32", "", "windows"],
    ["Linux x86_64", "", "linux"],
    ["Linux armv8l", "Android", "other"],
    ["MacIntel", "iPad", "other"],
    ["", "", "other"],
  ]) {
    const client = await page("en", null, platform, agent);
    const active = client.document.querySelectorAll("#dav-help > :not([hidden])");
    assert.equal(active.length, 1);
    assert.equal(active[0].id, "dav-" + expected);
    client.close();
  }
  w.close();
});

test("Preview, partial device data and saved language preferences", async () => {
  const demo = await page("ru", null, "MacIntel", "", { preview: true });
  assert.equal(demo.document.querySelector("#device-model").textContent, "Читалка не подключена");
  assert.equal(demo.document.querySelector("#storage-example").hidden, false);
  demo.document.querySelector('[data-lang="en"]').click();
  assert.equal(demo.document.querySelector("#device-model").textContent, "No reader connected");
  demo.close();
  const codeOnly = await page("ru", null, "MacIntel", "", { model: "PocketBook", modelCode: "PB740-2" });
  assert.equal(codeOnly.document.querySelector("#library .device-name").textContent, "PocketBook PB740-2");
  assert.equal(codeOnly.document.querySelector("#device-model").textContent, "PocketBook PB740-2");
  codeOnly.close();
  const unknown = await page("ru", null, "Win32", "", {});
  assert.equal(unknown.document.querySelector("#device-model").textContent, "Не определена");
  assert.equal(unknown.document.querySelector("#device .device-name").textContent, "PocketBook");
  unknown.close();
  for (const [locale, stored, expected] of [
    ["ru", "en", "en"],
    ["en-US", null, "en"],
    ["en", "ru", "ru"],
  ]) {
    const fresh = await page(locale, stored);
    assert.equal(fresh.document.documentElement.lang, expected);
    fresh.close();
  }
});
