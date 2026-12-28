/* Shared accessible yes/no and text question boxes for Chronexa.
 * Exports: askYesNo({ title, text, yes, no, danger }) -> Promise<boolean>
 *          askText({ title, label, value, ok, cancel, text, placeholder, check }) -> Promise<string | null>
 */

let seq = 0;
let active = null;
const queue = [];

function nextId(prefix) {
  seq += 1;
  return `${prefix}-${seq}`;
}

function el(tag, attrs, ...children) {
  const node = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === "class") node.className = v;
      else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, v === true ? "" : String(v));
    }
  }
  for (const child of children) {
    if (child == null || child === false) continue;
    node.appendChild(typeof child === "string" ? document.createTextNode(child) : child);
  }
  return node;
}

function getFocusable(root) {
  return [...root.querySelectorAll(
    'button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
  )].filter((n) => {
    if (n.hidden) return false;
    // In jsdom offsetParent is always null; keep elements not explicitly display:none.
    if (n.style && n.style.display === "none") return false;
    return true;
  });
}

function restoreFocus(opener) {
  if (!opener || opener === document.body || !opener.isConnected) return;
  if (typeof opener.focus === "function") {
    try { opener.focus({ preventScroll: true }); } catch {
      try { opener.focus(); } catch { /* detached or unfocusable */ }
    }
  }
}

function enqueue(run) {
  return new Promise((resolve) => {
    const start = () => {
      active = true;
      run((value) => {
        active = null;
        resolve(value);
        if (queue.length) {
          const next = queue.shift();
          next();
        }
      });
    };
    if (active) queue.push(start);
    else start();
  });
}

function mountBox({ role, danger, title, text, bodyNodes, footNodes, initialFocus, onCancel }) {
  const opener = document.activeElement;
  const titleId = nextId("chrx-ask-title");
  const descId = text ? nextId("chrx-ask-desc") : null;

  const paragraphs = text
    ? String(text).split(/\n\s*\n/).map((part) => part.trim()).filter(Boolean)
    : [];

  const body = el("div", { class: "chrx-ask__body", id: descId },
    ...paragraphs.map((p) => el("p", { class: "chrx-ask__text" }, p)),
    ...(bodyNodes || []),
  );

  const foot = el("div", { class: "chrx-ask__foot" }, ...(footNodes || []));
  const card = el("div", {
    class: "chrx-ask" + (danger ? " is-danger" : ""),
    role,
    "aria-modal": "true",
    "aria-labelledby": titleId,
    "aria-describedby": descId,
    tabindex: "-1",
  },
    el("h2", { class: "chrx-ask__title", id: titleId }, title || ""),
    body,
    foot,
  );

  const scrim = el("div", { class: "chrx-ask-scrim" }, card);

  let settled = false;
  let pointerDownOnScrim = null;

  const onPointerDown = (e) => {
    pointerDownOnScrim = e.target === scrim;
  };
  const onScrimClick = (e) => {
    if (e.target === scrim && pointerDownOnScrim !== false) {
      e.stopPropagation();
      close(onCancel());
    }
    pointerDownOnScrim = null;
  };
  scrim.addEventListener("pointerdown", onPointerDown);
  scrim.addEventListener("click", onScrimClick);

  // Stop non-navigation keys from bubbling to editor/dialog listeners behind the box.
  card.addEventListener("keydown", (e) => {
    e.stopPropagation();
  });

  const onWindowKey = (e) => {
    if (settled) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      close(onCancel());
      return;
    }
    if (e.key === "Tab") {
      const items = getFocusable(card);
      if (!items.length) {
        e.preventDefault();
        e.stopPropagation();
        card.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const cur = document.activeElement;
      if (!card.contains(cur)) {
        e.preventDefault();
        e.stopPropagation();
        (e.shiftKey ? last : first).focus();
      } else if (e.shiftKey && cur === first) {
        e.preventDefault();
        e.stopPropagation();
        last.focus();
      } else if (!e.shiftKey && cur === last) {
        e.preventDefault();
        e.stopPropagation();
        first.focus();
      }
      return;
    }
    // Block global shortcuts (save, undo, new, export, print) while asking.
    if ((e.metaKey || e.ctrlKey) && /^(s|z|y|n|e|p)$/i.test(e.key)) {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
    }
  };

  let onDone = null;
  function close(result) {
    if (settled) return;
    settled = true;
    for (const btn of card.querySelectorAll("button")) btn.disabled = true;
    window.removeEventListener("keydown", onWindowKey, true);
    scrim.removeEventListener("pointerdown", onPointerDown);
    scrim.removeEventListener("click", onScrimClick);
    scrim.remove();
    restoreFocus(opener);
    if (onDone) onDone(result);
  }

  document.body.appendChild(scrim);
  window.addEventListener("keydown", onWindowKey, true);

  const focusTarget = initialFocus || getFocusable(card)[0] || card;
  try {
    focusTarget.focus({ preventScroll: true });
    if (focusTarget.tagName === "INPUT" && typeof focusTarget.select === "function") {
      focusTarget.select();
    }
  } catch {
    try { focusTarget.focus(); } catch { /* ignore */ }
  }

  return {
    card,
    close,
    done(cb) { onDone = cb; },
  };
}

/**
 * Show a modal yes/no confirmation box. Focus starts on the safe button.
 * Resolves to true when the action button is chosen, false otherwise.
 */
export function askYesNo({
  title = "Are you sure?",
  text = "",
  yes = "Continue",
  no = "Cancel",
  danger = false,
} = {}) {
  if (typeof document === "undefined" || !document.body) {
    return Promise.resolve(false);
  }
  return enqueue((finish) => {
    const noBtn = el("button", {
      type: "button",
      class: "chrx-ask__btn chrx-ask__btn--no",
      "data-ask": "no",
    }, no);

    const yesBtn = el("button", {
      type: "button",
      class: "chrx-ask__btn " + (danger ? "chrx-ask__btn--danger" : "chrx-ask__btn--yes"),
      "data-ask": "yes",
    }, yes);

    const box = mountBox({
      role: danger ? "alertdialog" : "dialog",
      danger: !!danger,
      title,
      text,
      bodyNodes: [],
      footNodes: [noBtn, yesBtn],
      initialFocus: noBtn,
      onCancel: () => false,
    });
    box.done(finish);

    noBtn.addEventListener("click", () => box.close(false));
    yesBtn.addEventListener("click", () => box.close(true));
  });
}

/**
 * Show a modal text-input box with optional inline validation.
 * Resolves to the entered string on submit, or null when cancelled.
 */
export function askText({
  title = "",
  label = "",
  value = "",
  ok = "Save",
  cancel = "Keep as is",
  text = "",
  placeholder = "",
  check = null,
} = {}) {
  if (typeof document === "undefined" || !document.body) {
    return Promise.resolve(null);
  }
  return enqueue((finish) => {
    const inputId = nextId("chrx-ask-input");
    const errId = nextId("chrx-ask-err");

    const input = el("input", {
      type: "text",
      class: "chrx-ask__input",
      id: inputId,
      placeholder: placeholder || null,
      autocomplete: "off",
    });
    input.value = value == null ? "" : String(value);

    const errEl = el("p", {
      class: "chrx-ask__err",
      id: errId,
      role: "alert",
      hidden: true,
    });

    const field = el("div", { class: "chrx-ask__field" },
      label ? el("label", { class: "chrx-ask__label", for: inputId }, label) : null,
      input,
      errEl,
    );

    const cancelBtn = el("button", {
      type: "button",
      class: "chrx-ask__btn chrx-ask__btn--no",
      "data-ask": "no",
    }, cancel);

    const okBtn = el("button", {
      type: "submit",
      class: "chrx-ask__btn chrx-ask__btn--yes",
      "data-ask": "yes",
    }, ok);

    const form = el("form", { class: "chrx-ask__form", novalidate: true }, field);
    form.id = nextId("chrx-ask-form");
    okBtn.setAttribute("form", form.id);

    const box = mountBox({
      role: "dialog",
      danger: false,
      title,
      text,
      bodyNodes: [form],
      footNodes: [cancelBtn, okBtn],
      initialFocus: input,
      onCancel: () => null,
    });
    box.done(finish);

    const showErr = (msg) => {
      errEl.textContent = msg;
      errEl.hidden = false;
      input.setAttribute("aria-invalid", "true");
      input.setAttribute("aria-describedby", errId);
      input.focus();
    };

    const clearErr = () => {
      if (errEl.hidden) return;
      errEl.hidden = true;
      errEl.textContent = "";
      input.removeAttribute("aria-invalid");
      input.removeAttribute("aria-describedby");
    };

    input.addEventListener("input", clearErr);

    cancelBtn.addEventListener("click", () => box.close(null));

    form.addEventListener("submit", (e) => {
      e.preventDefault();
      if (typeof check === "function") {
        const res = check(input.value);
        if (typeof res === "string" && res.trim()) {
          showErr(res.trim());
          return;
        }
        if (res === false) {
          showErr("Check what you typed and try again.");
          return;
        }
      }
      box.close(input.value);
    });
  });
}

if (typeof window !== "undefined") {
  window.ChrxAsk = { askYesNo, askText };
}
