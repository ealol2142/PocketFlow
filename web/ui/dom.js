const $ = (id) => document.getElementById(id);
const cloneTemplate = (id) => $(id).content.firstElementChild.cloneNode(true);
const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

function symbol(key, className, viewBox) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("class", className);
  svg.setAttribute("viewBox", viewBox);
  svg.setAttribute("aria-hidden", "true");
  const use = document.createElementNS(ns, "use");
  use.setAttribute("href", "/interface.svg#" + key);
  svg.append(use);
  return svg;
}
function icon(key) {
  return symbol("icon-" + key, "icon", "0 0 24 24");
}
function artwork(key) {
  return symbol(key, "art", key === "library" ? "0 0 96 88" : "0 0 64 64");
}
function bindIcons() {
  document.querySelectorAll("[data-icon]").forEach((node) => node.append(icon(node.dataset.icon)));

  document.querySelectorAll("[data-art]").forEach((node) => node.append(artwork(node.dataset.art)));
}
let nextChoiceGroup = 0;
function addRadioChoices(fieldset, options) {
  const name = "choice-" + ++nextChoiceGroup;
  const list = el("div", "choice-list");
  for (const [value, caption] of options) {
    const label = el("label", "choice-row"),
      input = el("input");
    input.type = "radio";
    input.name = name;
    input.value = value;
    input.checked = !list.childElementCount;
    label.append(input, el("span", "", caption));
    list.append(label);
  }
  fieldset.append(list);
  const radios = Array.from(list.querySelectorAll("input"));
  return {
    get value() {
      return radios.find((radio) => radio.checked).value;
    },
    set value(value) {
      radios.find((radio) => radio.value === value).checked = true;
    },
  };
}

function setNotice(message = "", bad = false) {
  $("notice").textContent = message;
  $("notice").classList.toggle("bad", bad);
  $("notice").hidden = !message;
}
function setError(node, message = "") {
  node.textContent = message;
  node.hidden = !message;
}

function button(label, className, handler) {
  const b = el("button", className, label);
  b.type = "button";
  b.onclick = handler;
  return b;
}
function iconButton(label, key, handler) {
  const b = button("", "icon-btn", handler);
  b.title = label;
  b.setAttribute("aria-label", label);
  b.append(icon(key));
  return b;
}

export {
  $,
  addRadioChoices,
  artwork,
  bindIcons,
  button,
  cloneTemplate,
  el,
  icon,
  iconButton,
  setError,
  setNotice,
};
