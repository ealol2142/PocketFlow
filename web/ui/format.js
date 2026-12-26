import { i18n, t } from "../i18n.js";

let collator, dateFormat, sizeFormat;
function updateFormats() {
  collator = new Intl.Collator(i18n.language, { numeric: true, sensitivity: "base" });
  dateFormat = new Intl.DateTimeFormat(i18n.language, { year: "numeric", month: "2-digit", day: "2-digit" });
  sizeFormat = new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 1 });
}
updateFormats();

const localError = (e) => (e && e.message ? i18n.message(e.message) : t("Не удалось выполнить операцию."));
function humanSize(value) {
  let n = Number(value) || 0,
    i = 0;
  const units = [t("Б"), t("КиБ"), t("МиБ"), t("ГиБ"), t("ТиБ")];
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i++;
  }
  return sizeFormat.format(n) + " " + units[i];
}

export { collator, dateFormat, humanSize, localError, updateFormats };
