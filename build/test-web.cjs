// Run with Node 22+ and jsdom. No real files, TCP sockets or network calls.
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { JSDOM } = require("jsdom");
const read = name => readFileSync(join(__dirname,"../web",name),"utf8");
const tick = () => new Promise(resolve => setImmediate(resolve));
const localName = "Файлы";
async function page(locale, saved, platform = "MacIntel", userAgent = "", reader = {model:"PocketBook 740 Pro",modelCode:"PB740-2"}) {
  const dom = new JSDOM(read("index.html"), {
    url:"http://reader.test/#files?path=/Books",runScripts:"outside-only",pretendToBeVisual:true
  });
  const w = dom.window;
  Object.defineProperty(w.navigator,"language",{value:locale});
  Object.defineProperty(w.navigator,"platform",{value:platform});
  Object.defineProperty(w.navigator,"userAgent",{value:userAgent});
  w.TextEncoder = TextEncoder;
  w.URL.createObjectURL=()=> "blob:http://reader.test/" + (++w.urlCount);
  w.URL.revokeObjectURL=()=>{};
  w.urlCount=0;
  w.HTMLDialogElement.prototype.showModal = function() { this.open = true; };
  w.HTMLDialogElement.prototype.close = function() { this.open = false; this.dispatchEvent(new w.Event("close")); };
  if (saved) w.localStorage.setItem("pocketflow.language",saved);
  w.storage = {total:14*2**30, free:5.5*2**30};
  w.fetch = async (url,opts={}) => {
    if (opts.method==="POST" && url==="/api/epub") { w.lastEdit=opts.body;return new Response(JSON.stringify({path:"/Books/New.epub"})); }
    const path = String(url).split("?")[0];
    const data = {
      "/api/status":{name:"PocketFlow",...reader,storage:w.storage,version:"1.0.0"},
      "/api/files":{storage:w.storage,path:new URL(url,w.location.href).searchParams.get("path"),entries:[
        {name:localName,dir:true,path:"/Books/"+localName},
        {name:"Издание.epub",dir:false,path:"/Books/Издание.epub",size:1638400,modified:1769999999}
      ]},
      "/api/library":{status:"done"},
      "/api/covers":{items:[{id:"apple:42",title:"Atlas",author:"A. Page",thumbnail:"/api/cover-thumbnail?id=apple:42"}]},
      "/api/epub":{title:"Название",author:"Автор",language:"ru",images:Array.from({length:8},(_,n)=>({
          key:"id"+n, mime:"image/png", name:"Art/"+n+".png",cover:n===0
        }))}
    };
    assert.ok(data[path],path);
    return new Response(JSON.stringify(data[path]));
  };
  w.pdfRenders=0;
  w.previewModule={openPdfPreview:async()=>({
    count:8,metadata:{title:"Test"},close:async()=>{},
    async render(number,photo) {
      w.pdfRenders++;
      return {thumb:new w.Blob([String(number)]),photos:photo===-1 && number===2?1:0};
    }
  })};
  w.pdfConverter={async convert(file,{coverItem,onCover,pdfTurns}) {
    w.converted={file,coverItem,pdfTurns};
    if (coverItem) onCover(new w.File(["cover"],"cover.jpg",{type:"image/jpeg"}));
    return new w.File(["converted"],"book.epub",{type:"application/epub+zip"});
  }};
  w.uploads=[];
  w.XMLHttpRequest=class {
    upload={};
    open(method,url){ this.url=url; }
    send(data) {
      w.uploads.push({url:this.url,data});
      this.status=200;
      this.response={path:"/Books/"+data.get("file").name};
      this.onload();
    }
  };
  w.eval(read("i18n.js")+"\n"+read("app.js")
    .replaceAll('import("/pdf/preview.mjs")','Promise.resolve(window.previewModule)')
    .replaceAll('import("/pdf/local-metadata.mjs")','Promise.resolve(window.localMetadata)')
    .replaceAll('import("/pdf/prepare.mjs")','Promise.resolve(window.pdfConverter)')+
    "\nwindow.test = { chooseUpload, i18n, navigate };");
  await tick();
  return w;
}
(async () => {
  const w = await page("ru-RU",null,"MacIntel","",{model:"PocketBook 740 Pro",modelCode:"PB740-2",iconState:"missing"});
  const q = selector => w.document.querySelector(selector);
  assert.equal(w.document.documentElement.lang,"ru");
  assert.deepEqual(Array.from(w.document.querySelectorAll("#tabs a"),a=>a.id),["tab-files","tab-device"]);
  assert.equal(q("#view-title").textContent,"Файловый менеджер");
  assert.equal(q("#device-model").textContent,"PocketBook 740 Pro (PB740-2)");
  assert.match(q("#icon-status").textContent,/файлы значка отсутствуют/);
  assert.equal(q("#icon-status").hidden,false);
  assert.equal(q("#library .device-name").textContent,"PocketBook 740 Pro");
  assert.equal(q("#device .device-name").textContent,"PocketBook 740 Pro");
  assert.equal(q("#storage-text").textContent,"Свободно 5,5 ГиБ из 14 ГиБ");
  assert.equal(q("#storage-example").hidden,true);
  assert.equal(q("#storage-meter").value,8.5*2**30);
  assert.equal(q("#storage-meter").max,14*2**30);
  assert.equal(q("#storage-used").textContent,"Занято 61%");
  w.storage = {total:Math.round(13.7*2**30),free:Math.round(13.2*2**30)};
  q("#refresh").click();
  await tick();
  assert.equal(q("#storage-text").textContent,"Свободно 13,2 ГиБ из 13,7 ГиБ");
  assert.equal(q("#storage-meter").value,512*2**20);
  assert.equal(q("#storage-used").textContent,"Занято 4%");
  w.storage = {total:14*2**30,free:14*2**30};
  q("#refresh").click();
  await tick();
  assert.equal(q("#storage-meter").value,0);
  assert.equal(q("#storage-used").textContent,"Занято 0%");
  w.storage.free--;
  q("#refresh").click();
  await tick();
  assert.equal(q("#storage-used").textContent,"Занято <1%");
  w.storage.free = 1;
  q("#refresh").click();
  await tick();
  assert.equal(q("#storage-used").textContent,"Занято >99%");
  w.storage.free = 0;
  q("#refresh").click();
  await tick();
  assert.equal(q("#storage-text").textContent,"Свободно 0 Б из 14 ГиБ");
  assert.equal(q("#storage-meter").value,14*2**30);
  assert.equal(q("#storage-used").textContent,"Занято 100%");
  w.storage = null;
  q("#refresh").click();
  await tick();
  assert.equal(q("#storage-meter").hidden,true);
  assert.equal(q("#storage-used").hidden,true);
  assert.equal(q("#storage-text").textContent,"Объём памяти недоступен");
  w.storage = {total:14*2**30,free:256*2**20};
  q("#refresh").click();
  await tick();
  assert.equal(q("#storage-meter").hidden,false);
  assert.equal(q("#rows .folder .type-cell").textContent,"Папка");
  assert.equal(q("#rows .epub .type-cell").textContent,"EPUB");
  assert.equal(q("#rows .folder .type-glyph use").getAttribute("href"),"/interface.svg#folder");
  assert.equal(q("#rows .epub .type-glyph use").getAttribute("href"),"/interface.svg#epub");
  assert.equal(q("#up").disabled,false);
  assert.equal(q("#crumbs a").textContent,"Память книги");
  assert.equal(q("#crumbs [aria-current]").tagName,"SPAN");
  const direction = q("#sort-order");
  assert.equal(direction.tagName,"BUTTON");
  assert.equal(direction.textContent,"А → Я");
  assert.equal(direction.getAttribute("aria-pressed"),"true");
  direction.click();
  assert.equal(direction.textContent,"Я → А");
  assert.equal(direction.getAttribute("aria-pressed"),"false");
  direction.click();
  assert.equal(direction.textContent,"А → Я");
  q('#sort input[value="modified"]').click();
  assert.equal(direction.textContent,"Сначала новые");
  direction.click();
  assert.equal(direction.textContent,"Сначала старые");
  q('#sort input[value="size"]').click();
  q("#rows input").click();
  q('[data-lang="en"]').click();
  assert.equal(q("#view-title").textContent,"File manager");
  assert.equal(q("#storage-text").textContent,"256 MiB free of 14 GiB");
  assert.equal(q("#storage-used").textContent,"98% used");
  assert.equal(q("#storage-used").hidden,false);
  assert.equal(q("#rows input").checked,true);
  assert.equal(q("#rows .fname").textContent,localName);
  assert.equal(direction.textContent,"Largest first");
  assert.equal(direction.getAttribute("aria-pressed"),"false");
  direction.click();
  assert.equal(direction.textContent,"Smallest first");
  assert.equal(q("#rows input").checked,true);
  q('#sort input[value="name"]').click();
  assert.equal(direction.textContent,"A → Z");
  direction.click();
  assert.equal(direction.textContent,"Z → A");
  q('[data-lang="ru"]').click();
  assert.equal(direction.textContent,"Я → А");
  q('[data-lang="en"]').click();
  assert.equal(direction.textContent,"Z → A");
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
    const before=w.pdfRenders;
    w.test.chooseUpload([new w.File(["example"],"Моя книга.pdf")],"/Books");
    assert.equal(q("#dialog-title").textContent,lang==="en" ? "Upload file" : "Загрузка файла");
    assert.equal(q("#start-upload").textContent,lang==="en" ? "Upload to reader" : "Загрузить на читалку");
    assert.equal(q(".book-filename").textContent,"Моя книга.pdf");
    assert.equal(q(".upload-settings").disabled,true);
    await tick();
    const empty=lang==="en" ? "No cover selected" : "Обложка не выбрана";
    assert.equal(w.pdfRenders,before,"No automatic thumbnail gallery");
    assert.equal(q(".cover-slot .current-cover").textContent,empty);
    assert.equal(q(".current-cover img[src]"),null);
    assert.ok(q(".cover-slot .pdf-browse").matches(":disabled"));
    q('[data-key="enabled"]').click();
    await tick();
    assert.equal(q(".upload-settings").disabled,false);
    assert.equal(w.pdfRenders,before);
    q(".pdf-browse").click();
    await tick();
    assert.ok(q("dialog.pdf-preview[open]"));
    assert.equal(q(".upload-book .image-card"),null);
    assert.equal(w.document.querySelectorAll(".pdf-preview .image-card").length,6);
    if (lang==="en") assert.doesNotMatch(q(".pdf-preview").textContent,/[а-яё]/i);
    q(".pdf-parts").click();
    await tick();
    assert.equal(w.document.querySelectorAll(".pdf-preview .image-card").length,1);
    q(".image-turns button:last-child").click();
    assert.equal(q(".chosen-cover").hidden,true,"Rotation alone is a preview");
    q(".pick-image").click();
    assert.ok(q("#dialog").open && !q(".pdf-preview[open]"));
    assert.ok(q(".cover-slot .current-cover").hidden);
    assert.match(q(".chosen-cover").textContent,lang==="en" ? /Page 2 · Image 1/ : /Страница 2 · Рисунок 1/);
    assert.equal(q(".chosen-cover img").style.transform,"rotate(90deg)");
    q(".pdf-browse").click();
    await tick();
    assert.equal(q(".pick-image").getAttribute("aria-pressed"),"true");
    q(".image-turns button:last-child").click();
    q(".pdf-back").click();
    await tick();
    q(".pdf-next").click();
    await tick();
    assert.equal(w.document.querySelectorAll(".pdf-preview .image-card").length,2);
    q(".pdf-preview .modal-head button").click();
    assert.equal(q(".chosen-cover img").style.transform,"rotate(90deg)");
    assert.equal(q(".chosen-cover").hidden,false);
    q('[data-key="mode"] input[value="original"]').click();
    assert.equal(q(".chosen-cover").hidden,true);
    assert.equal(q(".current-cover").hidden,false);
    q('[data-key="mode"] input[value="prepare"]').click();
    assert.equal(q(".chosen-cover").hidden,false);
    q(".chosen-cover button").click();
    assert.equal(q(".chosen-cover").hidden,true);
    assert.equal(q(".current-cover").hidden,false);
    assert.equal(q(".current-cover").textContent,empty);
    assert.match(q(".upload-settings").textContent,lang==="en" ? /Reflowable text with OCR/ : /распознаванием сканов/);
    if (lang==="en") assert.doesNotMatch(q(".upload-settings").textContent.replaceAll("Моя книга",""),/[а-яё]/i);
    q("#cancel-upload").click();
  }
  q("#rows button.name-btn").click();
  await tick();
  assert.equal(q("#dialog-title").textContent,"EPUB editor");
  assert.equal(q('input[name="author"]').value,"Автор");
  q("#close-dialog").click();
  q("#rows .epub .row-buttons button").click();
  const edit = Array.from(w.document.querySelectorAll("#dialog .menu button")).find(b=>b.textContent==="Edit EPUB");
  assert.ok(edit);
  edit.click();
  await tick();
  assert.equal(q("#dialog-title").textContent,"EPUB editor");
  assert.equal(q('input[name="author"]').value,"Автор");
  assert.match(q(".current-cover img").src,/key=id0/);
  assert.equal(q(".current-cover span").textContent,"Current cover");
  assert.equal(q(".chosen-cover").hidden,true);
  assert.equal(q(".image-card"),null);
  assert.equal(q(".editor-fields .epub-browse").textContent,"Images in this book · 8");
  q(".epub-browse").click();
  assert.ok(q("dialog.epub-preview[open]"));
  assert.equal(w.document.querySelectorAll(".image-card").length,6);
  const tile = '[data-key="id1"] ';
  q(tile+".image-turns button:last-child").click();
  q(tile+".pick-image").click();
  q(".epub-preview .modal-actions .primary").click();
  assert.equal(q(".image-card"),null);
  assert.equal(q(".chosen-cover img").style.transform,"rotate(90deg)");
  assert.match(q(".chosen-cover img").src,/key=id1/);
  assert.match(q(".current-cover img").src,/key=id0/);
  q(".chosen-cover button").click();
  assert.equal(q(".chosen-cover").hidden,true);
  q(".epub-browse").click();
  q(tile+".pick-image").click();
  q(".gallery-nav button:last-child").click();
  assert.equal(w.document.querySelectorAll(".image-card").length,2);
  q(".image-card .image-turns button:first-child").click();
  q(".gallery-nav button:first-child").click();
  assert.equal(q(tile+".pick-image").getAttribute("aria-pressed"),"true");
  assert.equal(q(tile+".image-thumb img").style.transform,"rotate(90deg)");
  q(".epub-preview .modal-actions .primary").click();
  q(".epub-browse").click();
  q(tile+".image-turns button:last-child").click();
  q(".epub-preview .modal-actions .secondary").click();
  assert.equal(q(".chosen-cover img").style.transform,"rotate(90deg)");
  q("#dialog button[type=submit]").click();
  await tick();
  assert.equal(w.lastEdit.get("coverKey"),"id1");
  assert.deepEqual(JSON.parse(w.lastEdit.get("rotations")),{id1:90,id6:270});
  assert.equal(w.lastEdit.has("cover"),false);
  q("#close-dialog").click();
  // Old editor bookmarks should still open the same folder in Files.
  w.location.hash = "#epub?path=/Books/Science";
  await w.test.navigate();
  assert.equal(q("#view-icon use").getAttribute("href"),"/interface.svg#library");
  assert.equal(q("#view-title").textContent,"File manager");
  assert.equal(q("#crumbs").lastElementChild.textContent,"Science");
  q("#up").click();
  await w.test.navigate();
  assert.equal(q("#crumbs").lastElementChild.textContent,"Books");
  assert.equal(q("#tab-files").getAttribute("aria-current"),"page");
  q("#up").click();
  await w.test.navigate();
  assert.equal(q("#up").disabled,true);
  assert.equal(q("#crumbs a"),null);
  assert.equal(q("#crumbs").lastElementChild.textContent,"Internal storage");
  w.location.hash = "#device?path=/Books";
  await w.test.navigate();
  assert.equal(q("#folder-stats").hidden,true);
  assert.equal(q("#storage-stats").hidden,false);
  assert.equal(q("#storage-text").textContent,"256 MiB free of 14 GiB");
  assert.match(q("#library-scan-status").textContent,/Refresh complete/);
  const instructions = () => q("#dav-help > :not([hidden])").textContent;
  assert.equal(q(".dav-body h3").textContent,"How to connect");
  assert.equal(q("#dav-mac").children.length,3);
  assert.match(instructions(),/Finder/);
  assert.equal(q("#dav-url").textContent,"http://reader.test/dav/");
  q('[data-dav="windows"]').click();
  assert.match(instructions(),/Map network drive/);
  assert.equal(q("#dav-url").textContent,"http://reader.test/dav/");
  q('[data-lang="ru"]').click();
  await tick();
  assert.match(q("#library-scan-status").textContent,/Обновление завершено/);
  assert.match(instructions(),/Подключить сетевой диск/);
  const copied = [];
  Object.defineProperty(w.navigator,"clipboard",{value:{writeText:async text => copied.push(text)}});
  q('[data-dav="linux"]').click();
  assert.match(instructions(),/GNOME/);
  q("#copy-dav").click();
  await tick();
  q('[data-dav="mac"]').click();
  assert.match(instructions(),/Гость/);
  q("#copy-dav").click();
  await tick();
  assert.deepEqual(copied,["dav://reader.test/dav/","http://reader.test/dav/"]);
  assert.equal(q("#home").title,"На главную");
  const goHome = async selector => {
    const change = new Promise(resolve => w.addEventListener("hashchange",resolve,{once:true}));
    q(selector).click();
    await change;
    await tick();
    assert.equal(w.location.hash,"#files?path=%2F");
    assert.equal(q("#tab-files").getAttribute("aria-current"),"page");
    assert.equal(q("#up").disabled,true);
    assert.equal(q("#search").value,"");
  };
  await goHome("#home img");
  const bookmark = new Promise(resolve => w.addEventListener("hashchange",resolve,{once:true}));
  w.location.hash = "#epub?path=/Books";
  await bookmark;
  await tick();
  assert.equal(q("#tab-files").getAttribute("aria-current"),"page");
  assert.equal(q("#view-title").textContent,"Файловый менеджер");
  await goHome("#home b");
  q("#search").value = "missing";
  q("#search").dispatchEvent(new w.Event("input"));
  q("#home").click();
  await tick();
  assert.equal(q("#search").value,"");
  assert.equal(q("#rows").children.length,2);
  for (const [platform,agent,expected] of [
    ["Win32","","windows"],["Linux x86_64","","linux"],["Linux armv8l","Android","other"],
    ["MacIntel","iPad","other"],["","","other"]
  ]) {
    const client = await page("en",null,platform,agent);
    const active = client.document.querySelectorAll("#dav-help > :not([hidden])");
    assert.equal(active.length,1);
    assert.equal(active[0].id,"dav-"+expected);
    client.close();
  }
  w.close();
  const upload=await page("en");
  const find=selector=>upload.document.querySelector(selector);
  const original=new upload.File(["untouched"],"original.pdf",{type:"application/pdf"});
  const edited=new upload.File(["edited"],"second.pdf",{type:"application/pdf"});
  upload.test.chooseUpload([edited,original],"/Books");
  await tick();
  find('[data-key="enabled"]').click();
  await tick();
  const fullTitle="Северный ветер. " + "Длинный подзаголовок ".repeat(5).trim();
  const titleField=find('.meta-fields input[name="title"]');
  titleField.value=fullTitle.normalize("NFD");
  find('.meta-fields input[name="author"]').value="Майя Орлова".normalize("NFD");
  titleField.dispatchEvent(new upload.Event("input",{bubbles:true}));
  assert.equal(find('[data-part="filename"]').textContent,"Майя Орлова — Северный ветер.epub");
  find(".pdf-browse").click();
  await tick();
  find(".pdf-parts").click();
  await tick();
  find(".image-turns button:first-child").click();
  find(".pick-image").click();
  find("#start-upload").click();
  await tick();
  assert.equal(upload.converted.file,edited);
  assert.deepEqual({...upload.converted.coverItem},{number:2,photo:0,angle:270});
  assert.deepEqual({...upload.converted.pdfTurns},{});
  assert.equal(upload.uploads.length,2);
  const [first,second]=upload.uploads;
  assert.match(first.url,/api\/prepare/);
  assert.equal(first.data.get("cover").name,"cover.jpg");
  assert.equal(first.data.get("title"),fullTitle);
  assert.equal(first.data.get("author"),"Майя Орлова");
  assert.equal(first.data.get("name"),"Майя Орлова — Северный ветер.epub");
  assert.equal(first.data.get("file").name,"book.epub");
  assert.match(second.url,/api\/upload/);
  assert.equal(second.data.has("cover"),false);
  const fileReader=new upload.FileReader();
  const received=await new Promise(resolve=>{fileReader.onload=()=>resolve(fileReader.result);fileReader.readAsText(second.data.get("file"));});
  assert.equal(received,"untouched");
  upload.close();
  const rotated=await page("ru");
  const r=selector=>rotated.document.querySelector(selector);
  rotated.test.chooseUpload([new rotated.File(["pdf"],"illustrated.pdf")],"/Books");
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
  assert.match(r(".edit-count").textContent,/· 2/);
  r(".pdf-browse").click();
  await tick();
  assert.equal(r(".saved-angle").textContent,"В книге · 90°");
  r(".apply-turn").click();
  r(".pdf-preview .modal-head button").click();
  r("#start-upload").click();
  await tick();
  assert.deepEqual({...rotated.converted.pdfTurns},{"2:0":270});
  assert.equal(rotated.uploads[0].data.has("cover"),false);
  rotated.close();
  // Each book reports the source it will actually send, including no cover.
  const sources=await page("en");
  sources.localMetadata={readMetadata:async file=>file.name==="original.epub" ? {cover:new sources.Blob(["art"])} : {}};
  sources.test.chooseUpload(["original.epub","local.pdf","catalog.pdf","clear.pdf"].map(name=>new sources.File(["x"],name)),"/Books");
  const [embedded,local,catalog,clear]=Array.from(sources.document.querySelectorAll(".upload-book"),book=>s=>book.querySelector(s));
  for (const get of [embedded,local,catalog,clear]) get('[data-key="enabled"]').click();
  await tick();
  assert.equal(embedded(".current-cover span").textContent,"Current cover");
  assert.equal(embedded(".pdf-browse"),null);
  const originalSrc=embedded(".current-cover img").src;
  for (const get of [embedded,local,clear]) {
    const file=get('input[name="local-cover"]');
    Object.defineProperty(file,"files",{value:[new sources.File(["jpeg"],"art.jpg",{type:"image/jpeg"})]});
    file.dispatchEvent(new sources.Event("change"));
    assert.ok(get(".current-cover").hidden);
    assert.equal(get(".chosen-cover small").textContent,"File · art.jpg");
  }
  embedded(".chosen-cover button").click();
  assert.equal(embedded(".current-cover").hidden,false);
  assert.equal(embedded(".current-cover img").src,originalSrc);
  clear(".chosen-cover button").click();
  assert.equal(clear(".current-cover").textContent,"No cover selected");
  catalog(".catalog-controls button").click();
  await tick();
  catalog(".cover-card").click();
  assert.equal(catalog(".chosen-cover small").textContent,"Apple Books · Atlas · A. Page");
  assert.equal(sources.pdfRenders,0);
  sources.document.querySelector("#start-upload").click();
  await tick();
  assert.equal(sources.uploads.length,4);
  assert.equal(sources.uploads[0].data.has("cover"),false);
  assert.equal(sources.uploads[1].data.get("cover").name,"art.jpg");
  assert.equal(sources.uploads[2].data.get("coverId"),"apple:42");
  assert.equal(sources.uploads[3].data.has("cover"),false);
  assert.equal(sources.uploads[3].data.has("coverId"),false);
  sources.close();
  // A file that fits at the root can have a long UTF-8 path in a nested folder.
  const seriesTitle="Основы Python (Библиотека разработчика)";
  const fullName="Иван Орлов — "+seriesTitle+".epub";
  for (const [folder,title,manual,expected] of [
    ["/A",seriesTitle,"","Иван Орлов — Основы Python.epub"],
    ["/Техническая",seriesTitle,"","Иван Орлов — Основы Python.epub"],
    ["/Техническая",seriesTitle,fullName,fullName],
    ["/Книги/Учебники", "Задачи 📚 ".repeat(16).trim(),"",null]
  ]) {
    const client=await page("ru");
    const input=sel=>client.document.querySelector(sel);
    client.test.chooseUpload([new client.File(["pdf"],"source.pdf")],folder);
    await tick();
    input('[data-key="enabled"]').click();
    await tick();
    const field=input('.meta-fields input[name="title"]');
    field.value=title;
    input('.meta-fields input[name="author"]').value="Иван Орлов";
    field.dispatchEvent(new client.Event("input",{bubbles:true}));
    input(".pdf-browse").click();
    await tick();
    input(".image-card .pick-image").click();
    assert.match(input(".chosen-cover").textContent,/Страница 1/);
    if (manual) {
      input('[data-key="naming"] input[value="custom"]').click();
      const name=input('[data-key="name"]');
      name.value=manual;
      name.dispatchEvent(new client.Event("input",{bubbles:true}));
    }
    const shown=manual ? input('[data-key="name"]').value : input('[data-part="filename"]').textContent;
    if (expected) assert.equal(shown,expected);
    if (!manual) {
      assert.ok(Buffer.byteLength("/mnt/ext1"+folder+"/"+shown)<=88,shown);
      assert.match(shown,/^.+\.epub$/);
      assert.equal(shown,Buffer.from(shown).toString("utf8"));
    }
    input("#start-upload").click();
    await tick();
    const sent=client.uploads[0].data;
    assert.equal(sent.get("name"),shown);
    assert.equal(sent.get("title"),title);
    assert.equal(sent.get("author"),"Иван Орлов");
    assert.equal(sent.get("cover").name,"cover.jpg");
    client.close();
  }
  const technical=await page("ru");
  const field=sel=>technical.document.querySelector(sel);
  technical.test.chooseUpload([new technical.File(["pdf"],"source.pdf")],"/Техническая");
  await tick();
  field('[data-key="enabled"]').click();
  await tick();
  const fullTechnicalTitle="Основы геометрии. Практическое руководство для начинающих";
  field('.meta-fields input[name="title"]').value=fullTechnicalTitle;
  field('.meta-fields input[name="author"]').value="Автор И. А.";
  field('.meta-fields input[name="title"]').dispatchEvent(new technical.Event("input",{bubbles:true}));
  assert.equal(field('[data-part="filename"]').textContent,"Основы геометрии.epub");
  field("#start-upload").click();
  await tick();
  assert.equal(technical.uploads[0].data.get("title"),fullTechnicalTitle);
  assert.equal(technical.uploads[0].data.get("author"),"Автор И. А.");
  technical.close();
  const demo = await page("ru",null,"MacIntel","",{preview:true});
  assert.equal(demo.document.querySelector("#device-model").textContent,"Читалка не подключена");
  assert.equal(demo.document.querySelector("#storage-example").hidden,false);
  demo.document.querySelector('[data-lang="en"]').click();
  assert.equal(demo.document.querySelector("#device-model").textContent,"No reader connected");
  demo.close();
  const codeOnly = await page("ru",null,"MacIntel","",{model:"PocketBook",modelCode:"PB740-2"});
  assert.equal(codeOnly.document.querySelector("#library .device-name").textContent,"PocketBook PB740-2");
  assert.equal(codeOnly.document.querySelector("#device-model").textContent,"PocketBook PB740-2");
  codeOnly.close();
  const unknown = await page("ru",null,"Win32","",{});
  assert.equal(unknown.document.querySelector("#device-model").textContent,"Не определена");
  assert.equal(unknown.document.querySelector("#device .device-name").textContent,"PocketBook");
  unknown.close();
  for (const [locale,stored,expected] of [["ru",saved,"en"],["en-US",null,"en"],["en","ru","ru"]]) {
    const fresh = await page(locale,stored);
    assert.equal(fresh.document.documentElement.lang,expected);
    fresh.close();
  }
  console.log("Home navigation, WebDAV, language switching, volume capacity, metadata and upload dialogs passed");
})().catch(e => { console.error(e); process.exitCode=1; });
