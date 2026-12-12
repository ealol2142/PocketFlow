// Run with Node 22+ and jsdom. No real files, TCP sockets or network calls.
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { JSDOM } = require("jsdom");
const read = name => readFileSync(join(__dirname,"../web",name),"utf8");
const tick = () => new Promise(resolve => setImmediate(resolve));
const localName = "Файлы";
async function page(locale, saved) {
  const dom = new JSDOM(read("index.html"), {
    url:"http://reader.test/#files?path=/Books",runScripts:"outside-only",pretendToBeVisual:true
  });
  const w = dom.window;
  Object.defineProperty(w.navigator,"language",{value:locale});
  w.TextEncoder = TextEncoder;
  w.HTMLDialogElement.prototype.showModal = function() { this.open = true; };
  w.HTMLDialogElement.prototype.close = function() { this.open = false; };
  if (saved) w.localStorage.setItem("pocketflow.language",saved);
  w.fetch = async url => {
    const path = String(url).split("?")[0];
    const data = {
      "/api/status":{name:"PocketFlow",model:"PocketBook",version:"1.0.0"},
      "/api/files":{path:"/Books",entries:[
        {name:localName,dir:true,path:"/Books/"+localName},
        {name:"Издание.epub",dir:false,path:"/Books/Издание.epub",size:1638400,modified:1769999999}
      ]},
      "/api/library":{status:"done"},
      "/api/epub":{title:"Название",author:"Автор",language:"ru"}
    };
    assert.ok(data[path],path);
    return new Response(JSON.stringify(data[path]));
  };
  w.eval(read("i18n.js")+"\n"+read("app.js")+"\nwindow.test = { chooseUpload, i18n, navigate };");
  await tick();
  return w;
}
(async () => {
  const w = await page("ru-RU");
  const q = selector => w.document.querySelector(selector);
  assert.equal(w.document.documentElement.lang,"ru");
  assert.equal(q("#view-title").textContent,"Файловый менеджер");
  q('#sort input[value="size"]').click();
  q("#rows input").click();
  q('[data-lang="en"]').click();
  assert.equal(q("#view-title").textContent,"File manager");
  assert.equal(q("#rows input").checked,true);
  assert.equal(q("#rows .fname").textContent,localName);
  assert.match(q("#sort-order").textContent,/Largest first/);
  assert.equal(q("#search").placeholder,"Search this folder");
  assert.equal(q("#tab-device").textContent,"Device");
  assert.equal(q("#language").getAttribute("aria-label"),"Interface language");
  assert.equal(q("#version").textContent,"PocketFlow 1.0.0");
  assert.equal(q("#crumbs").lastElementChild.textContent,"Books");
  assert.equal(w.test.i18n.message("Имя уже занято: Файлы"),"Name already taken: Файлы");
  assert.equal(w.test.i18n.message("Файл или папка не найдены"),"File or folder not found");
  const saved = w.localStorage.getItem("pocketflow.language");
  assert.equal(saved,"en");
  for (const lang of ["en","ru","en"]) {
    q('[data-lang="'+lang+'"]').click();
    assert.equal(w.document.documentElement.lang,lang);
    w.test.chooseUpload([new w.File(["example"],"Моя книга.pdf")],"/Books");
    assert.equal(q("#dialog-title").textContent,lang==="en" ? "Upload file" : "Загрузка файла");
    assert.equal(q("#start-upload").textContent,lang==="en" ? "Upload to reader" : "Загрузить на читалку");
    assert.equal(q(".book-filename").textContent,"Моя книга.pdf");
    assert.equal(q(".upload-settings").disabled,true);
    q('[data-key="enabled"]').click();
    await tick();
    assert.equal(q(".upload-settings").disabled,false);
    assert.match(q(".upload-settings").textContent,lang==="en" ? /Reflowable text with OCR/ : /распознаванием сканов/);
    if (lang==="en") assert.doesNotMatch(q(".upload-settings").textContent.replaceAll("Моя книга",""),/[а-яё]/i);
    q("#cancel-upload").click();
  }
  q("#rows button.name-btn").click();
  await tick();
  assert.equal(q("#dialog-title").textContent,"EPUB editor");
  assert.equal(q('input[name="author"]').value,"Автор");
  q("#close-dialog").click();
  w.location.hash = "#device?path=/Books";
  await w.test.navigate();
  assert.match(q("#library-scan-status").textContent,/Refresh complete/);
  q('[data-lang="ru"]').click();
  await tick();
  assert.match(q("#library-scan-status").textContent,/Обновление завершено/);
  w.close();
  for (const [locale,stored,expected] of [["ru",saved,"en"],["en-US",null,"en"],["en","ru","ru"]]) {
    const fresh = await page(locale,stored);
    assert.equal(fresh.document.documentElement.lang,expected);
    fresh.close();
  }
  console.log("Language switching, storage, metadata and upload dialogs passed");
})().catch(e => { console.error(e); process.exitCode=1; });
