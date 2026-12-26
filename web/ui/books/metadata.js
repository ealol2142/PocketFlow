import { t } from "../../i18n.js";
import { field } from "../dialog.js";

function metadataFields(container, initial = {}) {
  const inputs = {};
  for (const [key, label] of [
    ["title", t("Название")],
    ["author", t("Автор")],
    ["language", t("Язык")],
  ]) {
    const input = field(container, key, label, initial[key] || "");
    input.maxLength = key === "language" ? 127 : 1024;
    if (key === "language") input.placeholder = "ru, en-US…";
    input.oninput = () => {
      input.dataset.edited = "1";
    };
    input.onkeydown = (event) => {
      if (event.key === "Enter") event.preventDefault();
    };
    inputs[key] = input;
  }
  return inputs;
}
function metadataChanges(inputs, original) {
  const changes = {};
  for (const [key, input] of Object.entries(inputs)) {
    const value = input.value.trim();
    if (value && value !== (original[key] || "")) changes[key] = value.normalize("NFC");
  }
  return changes;
}

const layoutTextHint = () => t("Задаёт шрифт с засечками, боковые поля по 3 % и межстрочный интервал 1,35.");
const inkPadLayoutHint = () =>
  layoutTextHint() +
  t(" Подгоняет иллюстрации и таблицы по ширине страницы и переносит длинные строки кода.");
const fixedLayoutHint = () =>
  t("У этой книги фиксированная вёрстка. Положение текста и иллюстраций задано на каждой странице.");

export { fixedLayoutHint, inkPadLayoutHint, layoutTextHint, metadataChanges, metadataFields };
