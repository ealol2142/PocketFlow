// This walkthrough only switches between illustrations. No files or network access.
(() => {
  const demo = document.querySelector("[data-demo]");
  if (!demo) return;
  const steps = [...demo.querySelectorAll("[data-step]")];
  const previous = demo.querySelector("[data-previous]");
  const next = demo.querySelector("[data-next]");
  const status = demo.querySelector('[role="status"]');
  let index = 0;

  function show(i) {
    index = i;
    steps.forEach((step, k) => { step.hidden = k !== index; });
    const current = steps[index];
    const hint = current.querySelector("p");
    next.textContent = current.dataset.action;
    next.setAttribute("aria-describedby", hint.id);
    status.textContent = (index + 1) + " / " + steps.length;
    if (index === 0 && document.activeElement === previous) next.focus();
    previous.disabled = index === 0;
  }

  previous.addEventListener("click", () => show(Math.max(0, index - 1)));
  next.addEventListener("click", () => show((index + 1) % steps.length));
  show(0);
  demo.hidden = false;
})();
