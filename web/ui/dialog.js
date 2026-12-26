import { t } from "../i18n.js";
import { $, button, el, setError } from "./dom.js";
import { localError } from "./format.js";

let modalId = 0,
  modalBusy = false;
function dismissDialog() {
  modalId++;
  if ($("dialog").open) $("dialog").close();
}
function openDialog(title) {
  modalId++;
  modalBusy = false;
  $("dialog-title").textContent = title;
  $("dialog-body").replaceChildren();
  $("dialog-body").inert = false;
  $("close-dialog").disabled = false;
  setError($("dialog-error"));
  if (!$("dialog").open) $("dialog").showModal();
  $("dialog").scrollTop = 0;
  return modalId;
}
function closeDialog() {
  if (!modalBusy && $("dialog").open) $("dialog").close();
}
$("close-dialog").onclick = closeDialog;
$("dialog").addEventListener("cancel", (e) => {
  if (modalBusy) e.preventDefault();
});
$("dialog").addEventListener("close", () => {
  if (!$("dialog").open) modalId++;
});
const activeModal = (id) => id === modalId && $("dialog").open;
function busyDialog(value) {
  modalBusy = value;
  $("close-dialog").disabled = value;
  $("dialog-body").inert = value;
}
function openForm() {
  const form = el("form", "modal-form");
  $("dialog-body").append(form);
  return form;
}
function field(form, name, label, value = "", required = false, tip) {
  const box = el("label", "field");
  box.append(el("span", "field-label", label));
  const input = el("input");
  input.name = name;
  input.value = value;
  input.required = required;
  box.append(input);
  if (tip) box.append(el("span", "help", tip));
  form.append(box);
  return input;
}
function submitActions(form, label, handle, danger = false) {
  const bar = el("div", "modal-actions"),
    submit = el("button", "btn " + (danger ? "danger" : "primary"), label);
  submit.type = "submit";
  bar.append(button(t("Отмена"), "btn secondary", closeDialog), submit);
  form.append(bar);
  const id = modalId;
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (modalBusy || submit.disabled) return;
    busyDialog(true);
    submit.textContent = t("Выполняется…");
    setError($("dialog-error"));
    try {
      await handle();
    } catch (err) {
      if (activeModal(id)) setError($("dialog-error"), localError(err));
    } finally {
      if (activeModal(id)) {
        busyDialog(false);
        submit.textContent = label;
      }
    }
  };
  return submit;
}

export { activeModal, busyDialog, closeDialog, dismissDialog, field, openDialog, openForm, submitActions };
