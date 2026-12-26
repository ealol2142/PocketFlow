import { en } from "./ui/locales/en.js";

// UI messages are separate from book content, filenames and metadata.
// Bind the original static text once, before the app inserts any user data.
export const i18n = (() => {
  const key = "pocketflow.language";
  let language = /^ru\b/i.test(navigator.language) ? "ru" : "en";
  try {
    const saved = localStorage.getItem(key);
    if (saved === "ru" || saved === "en") language = saved;
  } catch (_) {
    /* Private browsing can block storage. */
  }

  function t(source, values) {
    const template = language === "en" && Object.hasOwn(en, source) ? en[source] : source;
    if (!values) return template;
    return template.replace(/\{(\w+)\}/g, (match, key) => (Object.hasOwn(values, key) ? values[key] : match));
  }

  // Errors arrive in the reader's language. Keep variable details (filenames,
  // provider names, converter errors) intact, including any Cyrillic text.
  function message(source) {
    if (!source || language !== "en") return source;
    if (Object.hasOwn(en, source)) return t(source);
    const prefixes = [
      "Имя уже занято: ",
      "Сначала освободите папку ",
      "Не удалось преобразовать книгу: ",
      "Не удалось обработать EPUB (",
      "Не удалось загрузить ",
    ];
    for (const [prefix, suffix] of [
      ["Эта обложка отсутствует в ", ". Выберите другую."],
      ["Не удалось загрузить обложку из ", ". Попробуйте ещё раз."],
    ]) {
      if (source.startsWith(prefix) && source.endsWith(suffix)) {
        return t(prefix) + source.slice(prefix.length, -suffix.length) + t(suffix);
      }
    }
    for (const prefix of prefixes) {
      if (source.startsWith(prefix)) return t(prefix) + source.slice(prefix.length);
    }
    return source;
  }

  const bindings = [];
  function collect(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const original = node.data;
      if (Object.hasOwn(en, original))
        bindings.push(() => {
          node.data = t(original);
        });
    }
    for (const element of root.querySelectorAll("[aria-label], [title], [placeholder]")) {
      for (const attr of ["aria-label", "title", "placeholder"]) {
        const original = element.getAttribute(attr);
        if (original && Object.hasOwn(en, original))
          bindings.push(() => element.setAttribute(attr, t(original)));
      }
    }
  }
  collect(document);
  document.querySelectorAll("template").forEach((template) => collect(template.content));
  const buttons = document.querySelectorAll("#language [data-lang]");
  function apply() {
    document.documentElement.lang = language;
    bindings.forEach((render) => render());
    buttons.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.lang === language)));
  }
  apply();
  function onChange(refresh) {
    buttons.forEach((button) =>
      button.addEventListener("click", () => {
        if (button.dataset.lang === language) return;
        language = button.dataset.lang;
        try {
          localStorage.setItem(key, language);
        } catch (_) {
          /* Use this tab only. */
        }
        apply();
        refresh();
      }),
    );
  }
  return {
    t,
    message,
    onChange,
    get language() {
      return language;
    },
  };
})();

export const { t } = i18n;
