/* Kaolu UI 1.0.2: behaviour of the shared parts of the interface (looks: kaolu-ui.css).
   Classic script without dependency: <script src="kaolu-ui.js"> or import "…/kaolu-ui.js", then
   window.KaoluUI. No inline style and no inline handler: it runs under a strict CSP.
   It holds no text: every label comes from the app. Each function returns an object with
   destroy(). See README.md. */
(function () {
  "use strict";
  if (window.KaoluUI && window.KaoluUI.version === "1.0.2") return;

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const plain = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  /** Pictures come from the app itself (SVG markup or a node), never from a user. */
  const picture = (art) => {
    if (!art) return null;
    if (art instanceof Node) return art;
    const t = document.createElement("template");
    t.innerHTML = art;
    return t.content.firstElementChild;
  };
  const isTyping = (t) => !!t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || ""));
  /** B, or the key in its place on a keyboard without Latin letters. A Latin letter keeps its own meaning. */
  const isB = (e) => {
    const key = String(e.key || "").toLowerCase();
    return key === "b" || (e.code === "KeyB" && !/^[a-z]$/.test(key));
  };
  const store = {
    get(key) { try { return key ? localStorage.getItem(key) : null; } catch { return null; } },
    set(key, value) { try { if (key) localStorage.setItem(key, value); } catch { /* lasts for this session */ } },
  };
  /** Listeners removed together. */
  const listeners = () => {
    const all = [];
    return {
      on(target, type, fn, opts) { target.addEventListener(type, fn, opts); all.push(() => target.removeEventListener(type, fn, opts)); },
      add(fn) { all.push(fn); },
      off() { all.splice(0).forEach((fn) => fn()); },
    };
  };
  let uid = 0;

  const UI = {
    version: "1.0.2",
    /** An app with its own "less animation" setting replaces this. */
    reducedMotion: () => matchMedia("(prefers-reduced-motion: reduce)").matches,
  };

  // ── Window style ──────────────────────────────────────────────────────────────
  UI.WINDOW_STYLES = ["sheet", "full", "concentric"];
  UI.DEFAULT_WINDOW_STYLE = "sheet";
  UI.setWindowStyle = (id, root = document.documentElement) => {
    const style = UI.WINDOW_STYLES.includes(id) ? id : UI.DEFAULT_WINDOW_STYLE;
    root.setAttribute("data-ku-window", style);
    return style;
  };

  /** Arrow keys inside a radio group. */
  function radioKeys(host, L, pick) {
    L.on(host, "keydown", (e) => {
      const all = [...host.querySelectorAll('[role="radio"]')];
      const at = all.indexOf(e.target.closest('[role="radio"]'));
      const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
      if (at < 0 || !step) return;
      e.preventDefault();
      const next = all[(at + step + all.length) % all.length];
      next.focus();
      pick(next);
    });
  }
  const checkRadio = (host, chosen) => {
    const all = [...host.querySelectorAll('[role="radio"]')];
    all.forEach((b) => b.setAttribute("aria-checked", String(b === chosen)));
    all.forEach((b, i) => { b.tabIndex = b === chosen || (!chosen && i === 0) ? 0 : -1; });
  };

  /** @param o { value, label, labels: { sheet: [name, note], full, concentric }, onChange(id) } */
  UI.windowStyle = (host, o) => {
    const L = listeners();
    host.classList.add("ku-winstyle");
    host.setAttribute("role", "radiogroup");
    host.setAttribute("aria-label", o.label || "");
    host.replaceChildren(...UI.WINDOW_STYLES.map((id) => {
      const b = el("button");
      b.type = "button";
      b.dataset.style = id;
      b.setAttribute("role", "radio");
      const pic = el("span", "ku-winstyle__pic");
      pic.append(el("i"), el("i"), el("i"));
      const [name, note] = o.labels[id];
      b.append(pic, document.createTextNode(name), el("small", "", note));
      return b;
    }));
    const find = (id) => host.querySelector(`[data-style="${id}"]`);
    const set = (id) => checkRadio(host, find(UI.WINDOW_STYLES.includes(id) ? id : UI.DEFAULT_WINDOW_STYLE));
    const pick = (b) => { set(b.dataset.style); o.onChange && o.onChange(b.dataset.style); };
    L.on(host, "click", (e) => { const b = e.target.closest("[data-style]"); if (b) pick(b); });
    radioKeys(host, L, pick);
    set(o.value);
    return { set, destroy() { L.off(); host.replaceChildren(); } };
  };

  // ── Accent colour ─────────────────────────────────────────────────────────────
  UI.KAOLU_ACCENT = "#c4a8ff";
  /** Common list. The empty one follows the theme. Any other saved colour shows as the custom one. */
  UI.ACCENTS = [
    { id: "auto", hex: "" }, { id: "kaolu", hex: UI.KAOLU_ACCENT }, { id: "blue", hex: "#6ea8ff" }, { id: "cyan", hex: "#5fd4e6" },
    { id: "pink", hex: "#f472b6" }, { id: "red", hex: "#f87171" }, { id: "orange", hex: "#fb923c" }, { id: "amber", hex: "#fbbf24" }, { id: "silver", hex: "#cbd5e1" },
  ];
  /** @param o { value, label, choices?, names: { [id]: text, custom: text }, onInput?(hex), onChange(hex) } */
  UI.accents = (host, o) => {
    const L = listeners();
    const choices = o.choices || UI.ACCENTS;
    host.classList.add("ku-accents");
    host.setAttribute("role", "radiogroup");
    host.setAttribute("aria-label", o.label || "");
    const dots = choices.map((c) => {
      const b = el("button", c.hex ? "ku-accent" : "ku-accent ku-accent--auto");
      b.type = "button";
      b.dataset.hex = c.hex;
      b.dataset.accentId = c.id;
      b.setAttribute("role", "radio");
      b.setAttribute("aria-label", o.names[c.id] || c.id);
      b.setAttribute("data-ku-tip", o.names[c.id] || c.id);
      b.setAttribute("data-ku-tip-side", "top");
      b.style.setProperty("--ku-swatch", c.hex || "var(--ku-theme-accent, var(--ku-accent))");
      return b;
    });
    const custom = el("span", "ku-accent ku-accent--custom");
    custom.setAttribute("role", "radio");
    custom.setAttribute("aria-label", o.names.custom || "");
    custom.setAttribute("data-ku-tip", o.names.custom || "");
    custom.setAttribute("data-ku-tip-side", "top");
    const field = el("input");
    field.type = "color";
    field.setAttribute("aria-label", o.names.custom || "");
    custom.append(field);
    host.replaceChildren(...dots, custom);
    const paint = (hex) => {
      const own = /^#[0-9a-f]{6}$/i.test(hex || "") && !dots.some((d) => d.dataset.hex.toLowerCase() === hex.toLowerCase());
      custom.classList.toggle("has-colour", own);
      if (own) { custom.style.setProperty("--ku-swatch", hex); field.value = hex; } else custom.style.removeProperty("--ku-swatch");
      checkRadio(host, own ? custom : dots.find((d) => d.dataset.hex.toLowerCase() === String(hex || "").toLowerCase()) || dots[0]);
      custom.tabIndex = -1; // its field takes the focus
    };
    const pick = (b) => {
      if (b === custom) return;
      paint(b.dataset.hex);
      o.onChange && o.onChange(b.dataset.hex);
    };
    L.on(host, "click", (e) => { const b = e.target.closest("button.ku-accent"); if (b) pick(b); });
    L.on(field, "input", () => { paint(field.value); (o.onInput || o.onChange)(field.value); });
    L.on(field, "change", () => { paint(field.value); o.onChange && o.onChange(field.value); });
    radioKeys(host, L, pick);
    paint(o.value);
    return { set: paint, destroy() { L.off(); host.replaceChildren(); } };
  };

  // ── Wheel (language, theme) ───────────────────────────────────────────────────
  let audio = null;
  function tickSound() {
    try {
      audio = audio || new AudioContext();
      const osc = audio.createOscillator(), gain = audio.createGain(), t = audio.currentTime;
      osc.type = "triangle";
      osc.frequency.setValueAtTime(1500, t);
      osc.frequency.exponentialRampToValueAtTime(700, t + 0.02);
      gain.gain.setValueAtTime(0.05, t);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.03);
      osc.connect(gain).connect(audio.destination);
      osc.start(t);
      osc.stop(t + 0.035);
    } catch { /* no sound here */ }
  }
  /** Small picture of a theme for the wheel: its background and its accent. */
  UI.themeChip = (background, accent) =>
    `<svg class="ku-chip" width="36" height="24" viewBox="0 0 36 24" aria-hidden="true"><rect width="36" height="24" fill="${background}"/><rect width="9" height="24" fill="#888" opacity=".18"/><rect x="2.5" y="4" width="4.5" height="2" rx="1" fill="${accent}"/><circle cx="22" cy="12" r="6" fill="none" stroke="#888" stroke-opacity=".55" stroke-width="2.6"/><path d="M22 6a6 6 0 0 1 6 6" fill="none" stroke="${accent}" stroke-width="2.6"/><circle cx="22" cy="12" r="1.8" fill="${accent}"/></svg>`;

  /**
   * Closed: one line. Open: a dial that turns with the scroll wheel, a drag, a click, the arrows,
   * or the first letters of a name. Escape returns to the earlier choice; a click elsewhere keeps
   * the one in the middle.
   * @param o { items: [{ id, name, note?, alt?, art? }], value, label, bounds?: Element,
   *            onTick?(id)   at each step while it turns, and once more with the earlier id on Escape
   *            onChange?(id) when it closes on another choice
   *            sound?: () => boolean   a small tick at each step (off by default) }
   */
  UI.wheel = (host, o) => {
    const ROW = o.compact ? 34 : 48, R = o.compact ? 300 : 170, RT = 196, HIGH = o.compact ? 178 : 264, STEP = ((ROW / R) * 180) / Math.PI, PER = 4, N = Math.round(360 / (STEP / PER));
    const L = listeners();
    const id = `ku-wheel-${++uid}`;
    let items = o.items;
    let last = items.length - 1;
    const indexOf = (v) => Math.max(0, items.findIndex((x) => x.id === v));

    host.classList.add("ku-wheel-slot");
    const w = el("div", o.compact ? "ku-wheel ku-wheel--compact" : "ku-wheel");
    w.tabIndex = 0;
    for (const [k, v] of Object.entries({ role: "combobox", "aria-haspopup": "listbox", "aria-expanded": "false", "aria-label": o.label || "", "aria-controls": `${id}-list` })) w.setAttribute(k, v);
    const marks = Array.from({ length: N }, (_, k) => {
      const a = ((k * STEP) / PER) * (Math.PI / 180), long = k % PER === 0;
      const p = (r) => `${(-Math.cos(a) * r).toFixed(2)} ${(Math.sin(a) * r).toFixed(2)}`;
      return `<path d="M${p(RT - (long ? 9 : 5))}L${p(RT)}" stroke="currentColor" stroke-opacity="${long ? 0.55 : 0.28}" stroke-width="1.3" stroke-linecap="round"/>`;
    }).join("");
    w.innerHTML = `<div class="ku-wheel__fade"><div class="ku-wheel__mid"><div class="ku-wheel__mark"></div><svg class="ku-wheel__dial" width="1" height="1" aria-hidden="true"><g>${marks}</g></svg><div role="listbox" id="${id}-list"></div></div></div><div class="ku-wheel__mid"><div class="ku-wheel__arrow"></div></div>`;
    host.replaceChildren(w);
    const list = w.querySelector('[role="listbox"]'), dial = w.querySelector("g");
    let rows = [];

    let cur = indexOf(o.value), pos = cur, target = cur, speed = 0, open = false, drag = null, raf = 0, stamp = 0;
    let closing = false, shown = cur, typed = "", typedTimer = 0, pressed = false, seen = cur;

    function draw() {
      const n = clamp(Math.round(pos), 0, last);
      rows.forEach((e, k) => {
        const y = (k - pos) * ROW, a = Math.abs(y);
        e.style.visibility = a < R ? "visible" : "hidden";
        if (a < R) e.style.transform = `translate(${(R - Math.sqrt(R * R - y * y)).toFixed(2)}px,${y.toFixed(2)}px)`;
        e.style.opacity = clamp(1 - (a / ROW) * 0.36, 0.06, 1).toFixed(3);
        e.classList.toggle("is-current", k === n);
        e.setAttribute("aria-selected", String(k === n));
      });
      dial.setAttribute("transform", `translate(${54 + R} 0) rotate(${(pos * STEP).toFixed(3)})`);
      if (n !== shown) {
        shown = n;
        if (open) {
          w.setAttribute("aria-activedescendant", `${id}-${n}`);
          if (o.sound && o.sound()) tickSound();
          // With the scroll wheel turned fast, only the choices really reached are announced.
          tell(n);
        }
      }
    }
    const tell = (n) => { if (n !== seen) { seen = n; o.onTick && o.onTick(items[n].id); } };
    function loop(t) {
      const dt = Math.min(0.032, (t - stamp) / 1000 || 0.016);
      stamp = t;
      if (!drag) {
        speed += (-190 * (pos - target) - 25 * speed) * dt;
        pos += speed * dt;
        if (UI.reducedMotion() || (Math.abs(pos - target) < 0.002 && Math.abs(speed) < 0.02)) { pos = target; speed = 0; }
      }
      draw();
      if (drag || pos !== target) raf = requestAnimationFrame(loop);
      else { raf = 0; if (closing) shut(true); }
    }
    const run = () => { if (!raf) { stamp = performance.now(); raf = requestAnimationFrame(loop); } };
    const to = (n) => { target = clamp(n, 0, last); run(); };

    function show() {
      open = true; closing = false; pos = target = shown = seen = cur;
      const s = host.getBoundingClientRect();
      const b = o.bounds && o.bounds.isConnected ? o.bounds.getBoundingClientRect() : { top: 0, bottom: innerHeight };
      const top = clamp(s.top + s.height / 2 - HIGH / 2, b.top + 10, Math.max(b.top + 10, b.bottom - HIGH - 10));
      w.style.setProperty("--ku-wheel-top", `${top - s.top}px`);
      w.classList.add("is-open", "is-above");
      w.setAttribute("aria-expanded", "true");
      w.setAttribute("aria-activedescendant", `${id}-${cur}`);
      draw();
    }
    function shut(keep) {
      if (!open) return;
      closing = false; drag = null;
      const before = cur;
      if (keep) cur = clamp(Math.round(target), 0, last);
      tell(cur);
      open = false; pos = target = cur; speed = 0; typed = "";
      draw();
      w.classList.remove("is-open", "is-dragging");
      w.setAttribute("aria-expanded", "false");
      w.removeAttribute("aria-activedescendant");
      setTimeout(() => { if (!open) w.classList.remove("is-above"); }, 430);
      if (cur !== before && o.onChange) o.onChange(items[cur].id);
    }

    L.on(w, "pointerdown", (e) => {
      if (e.button) return;
      if (!open) { pressed = true; return; }
      pressed = false; closing = false;
      try { w.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
      drag = { y: e.clientY, from: pos, moved: false, lastY: e.clientY, lastT: e.timeStamp, v: 0 };
      w.classList.add("is-dragging");
      run();
    });
    L.on(w, "pointermove", (e) => {
      if (!drag) return;
      const d = e.clientY - drag.y;
      if (Math.abs(d) > 4) drag.moved = true;
      if (!drag.moved) return;
      let p = drag.from - d / ROW;
      if (p < 0) p *= 0.35;
      if (p > last) p = last + (p - last) * 0.35;
      pos = p;
      const dt = e.timeStamp - drag.lastT;
      if (dt > 0) { drag.v = 0.6 * drag.v + 0.4 * ((-(e.clientY - drag.lastY) / ROW / dt) * 1000); drag.lastY = e.clientY; drag.lastT = e.timeStamp; }
    });
    const release = (e) => {
      if (!drag) return;
      const d = drag;
      drag = null;
      w.classList.remove("is-dragging");
      if (d.moved) { speed = e.timeStamp - d.lastT > 80 ? 0 : clamp(d.v, -22, 22); to(Math.round(pos + speed * 0.16)); return; }
      if (e.type === "pointercancel") { to(Math.round(pos)); return; }
      const r = w.getBoundingClientRect();
      const n = Math.round(pos) + Math.round((e.clientY - r.top - r.height / 2) / ROW);
      if (n >= 0 && n <= last) { closing = true; to(n); } else to(Math.round(pos));
    };
    L.on(w, "pointerup", release);
    L.on(w, "pointercancel", release);
    L.on(w, "click", () => { if (pressed && !open) show(); pressed = false; });

    let sum = 0, sumTimer = 0;
    L.on(w, "wheel", (e) => {
      if (!open) return; // closed: the page scrolls
      e.preventDefault();
      closing = false;
      const d = e.deltaMode ? e.deltaY * 33 : e.deltaY;
      if (Math.abs(d) >= 60) to(Math.round(target) + Math.sign(d));
      else {
        sum += d;
        if (Math.abs(sum) > 28) { to(Math.round(target) + Math.sign(sum)); sum = 0; }
        clearTimeout(sumTimer);
        sumTimer = setTimeout(() => (sum = 0), 160);
      }
    }, { passive: false });

    L.on(w, "keydown", (e) => {
      const k = e.key;
      if (!open) {
        if (["Enter", " ", "ArrowDown", "ArrowUp"].includes(k)) { e.preventDefault(); show(); }
        return;
      }
      const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 4, PageUp: -4 }[k];
      if (step) to(Math.round(target) + step);
      else if (k === "Home") to(0);
      else if (k === "End") to(last);
      else if (k === "Enter" || (k === " " && !typed)) shut(true);
      else if (k === "Escape") { e.stopPropagation(); shut(false); }
      else if (k === "Tab") { shut(true); return; }
      else if (k.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        typed += plain(k);
        clearTimeout(typedTimer);
        typedTimer = setTimeout(() => (typed = ""), 800);
        const n = items.findIndex((x) => plain(x.name).startsWith(typed) || plain(x.alt).startsWith(typed));
        if (n >= 0) to(n);
      } else return;
      e.preventDefault();
    });
    L.on(document, "pointerdown", (e) => { if (open && !w.contains(e.target)) shut(true); }, true);
    L.add(() => { cancelAnimationFrame(raf); clearTimeout(typedTimer); clearTimeout(sumTimer); });

    function update(next, value) {
      const keep = value !== undefined ? value : items[cur] && items[cur].id;
      items = next;
      last = items.length - 1;
      rows = items.map((x, n) => {
        const e = el("div", "ku-wheel__item");
        e.id = `${id}-${n}`;
        e.setAttribute("role", "option");
        const art = picture(x.art);
        if (art) e.append(art);
        e.append(el("span", "", x.name));
        if (x.note) e.append(el("em", "", x.note));
        return e;
      });
      list.replaceChildren(...rows);
      if (!open) { cur = pos = target = shown = seen = indexOf(keep); }
      draw();
    }
    update(items, o.value);
    return {
      get value() { return items[cur].id; },
      get isOpen() { return open; },
      set(v) { if (!open) { cur = pos = target = shown = seen = indexOf(v); draw(); } },
      update,
      label(text) { w.setAttribute("aria-label", text); },
      close: () => shut(true),
      destroy() { L.off(); host.replaceChildren(); },
    };
  };

  // ── Sidebar ───────────────────────────────────────────────────────────────────
  /**
   * Width and folding with the mouse: dragging the edge past the minimum folds the bar, dragging
   * it back opens it. Ctrl+B (Cmd+B), arrows on the edge, double click for the usual width.
   * @param o { edge: Element, width?: 256, min?: 200, max?: 340, foldAt?: 150, shortcut?: true,
   *            keys?: { width, rail }   localStorage keys
   *            apply?: false            the app sizes the bar itself, in onChange
   *            onChange?({ width, rail, dragging }) }
   */
  UI.sidebar = (side, o) => {
    const L = listeners();
    const min = o.min || 200, max = o.max || 340, foldAt = o.foldAt || 150, usual = clamp(o.width || 256, min, max);
    const keys = o.keys || {};
    const saved = Number(store.get(keys.width));
    let width = saved >= min && saved <= max ? saved : usual;
    let rail = store.get(keys.rail) === "1";
    let dragging = false;
    const edge = o.edge;
    const tell = () => {
      if (o.apply !== false) {
        side.classList.toggle("is-rail", rail);
        side.style.width = rail ? "var(--ku-rail-w)" : `${width}px`;
      }
      edge.setAttribute("aria-valuenow", String(rail ? 0 : width));
      o.onChange && o.onChange({ width, rail, dragging });
    };
    const save = () => { store.set(keys.width, String(width)); store.set(keys.rail, rail ? "1" : "0"); };
    const set = (next) => {
      if (next.width !== undefined) width = clamp(Math.round(next.width), min, max);
      if (next.rail !== undefined) rail = !!next.rail;
      tell();
      if (!dragging) save();
    };
    for (const [k, v] of Object.entries({ role: "separator", "aria-orientation": "vertical", "aria-valuemin": "0", "aria-valuemax": String(max) })) edge.setAttribute(k, v);
    edge.tabIndex = 0;
    const rtl = () => getComputedStyle(side).direction === "rtl";
    L.on(edge, "pointerdown", (e) => {
      if (e.button) return;
      e.preventDefault();
      try { edge.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
      dragging = true;
      edge.classList.add("is-dragging");
    });
    L.on(edge, "pointermove", (e) => {
      if (!dragging) return;
      const r = side.getBoundingClientRect();
      const x = rtl() ? r.right - e.clientX : e.clientX - r.left;
      if (x < foldAt) { if (!rail) set({ rail: true }); }
      else set({ rail: false, width: x });
    });
    const end = () => { if (!dragging) return; dragging = false; edge.classList.remove("is-dragging"); tell(); save(); };
    L.on(edge, "pointerup", end);
    L.on(edge, "pointercancel", end);
    L.on(edge, "dblclick", () => set({ rail: false, width: usual }));
    L.on(edge, "keydown", (e) => {
      const step = ({ ArrowRight: 20, ArrowLeft: -20 }[e.key] || 0) * (rtl() ? -1 : 1);
      if (!step) return;
      e.preventDefault();
      if (rail) { if (step > 0) set({ rail: false, width: min }); }
      else if (width + step < min) set({ rail: true });
      else set({ width: width + step });
    });
    if (o.shortcut !== false) {
      L.on(window, "keydown", (e) => {
        if (e.defaultPrevented || e.repeat || e.altKey || e.shiftKey || !(e.ctrlKey || e.metaKey) || !isB(e) || isTyping(e.target)) return;
        e.preventDefault();
        set({ rail: !rail });
      });
    }
    tell();
    return { toggle: () => set({ rail: !rail }), set, get state() { return { width, rail }; }, destroy: L.off };
  };

  /** The glass of the chosen row slides to it. Rows: .ku-row, the chosen one has aria-current="page". */
  UI.slide = (nav) => {
    const L = listeners();
    const thumb = el("span", "ku-side__thumb");
    thumb.setAttribute("aria-hidden", "true");
    nav.prepend(thumb);
    let first = true;
    const place = () => {
      const on = nav.querySelector('.ku-row[aria-current="page"]');
      thumb.hidden = !on;
      if (!on) { first = true; return; }
      if (first) thumb.style.transition = "none";
      thumb.style.height = `${on.offsetHeight}px`;
      thumb.style.transform = `translateY(${on.offsetTop}px)`;
      if (first) { thumb.getBoundingClientRect(); thumb.style.transition = ""; first = false; }
    };
    const mo = new MutationObserver(place);
    mo.observe(nav, { subtree: true, childList: true, attributes: true, attributeFilter: ["aria-current"] });
    const ro = new ResizeObserver(place);
    ro.observe(nav);
    L.add(() => { mo.disconnect(); ro.disconnect(); thumb.remove(); });
    place();
    return { place, destroy: L.off };
  };

  /**
   * Bottom line: Settings, ?, Quit. The first click on Quit asks (it fills the line for 4 s), the
   * second one calls onQuit. When the word Settings does not fit, its icon goes, never the word.
   * @param o { onQuit, ms?: 4000, ask: "Click again to quit", name: "Quit" }
   */
  UI.foot = (foot, o) => {
    const L = listeners();
    const quit = foot.querySelector(".ku-foot__quit"), settings = foot.querySelector(".ku-foot__settings");
    let timer = 0;
    const name = (text) => { quit.setAttribute("aria-label", text); quit.setAttribute("data-ku-tip", text); };
    const calm = () => {
      clearTimeout(timer);
      timer = 0;
      foot.classList.remove("is-asking");
      name(o.name);
    };
    L.on(quit, "click", () => {
      if (timer) { calm(); o.onQuit(); return; }
      quit.querySelector(".ku-label").textContent = o.ask;
      name(o.ask);
      foot.classList.add("is-asking");
      timer = setTimeout(calm, o.ms || 4000);
      UI.tips.refresh(quit);
    });
    L.on(quit, "keydown", (e) => { if (e.key === "Escape" && timer) { e.stopPropagation(); calm(); } });
    const measure = () => {
      if (timer) return;
      const label = settings.querySelector(".ku-label");
      foot.classList.remove("is-tight");
      foot.classList.toggle("is-tight", label.offsetParent !== null && label.scrollWidth > label.clientWidth);
    };
    const ro = new ResizeObserver(measure);
    ro.observe(foot);
    const mo = new MutationObserver(measure);
    mo.observe(settings, { subtree: true, characterData: true, childList: true });
    L.add(() => { ro.disconnect(); mo.disconnect(); clearTimeout(timer); });
    calm();
    measure();
    return { calm, texts(next) { Object.assign(o, next); calm(); }, destroy: L.off };
  };

  // ── Bubbles ───────────────────────────────────────────────────────────────────
  /**
   * One bubble for the page: any element with data-ku-tip="Name" shows it at once, on hover and on
   * keyboard focus. data-ku-tip-side="top" puts it above; by default it is beside, after the
   * element. An empty data-ku-tip shows nothing.
   */
  UI.tips = (() => {
    let tip = null, on = null, started = null;
    const place = () => {
      const r = on.getBoundingClientRect(), t = tip.getBoundingClientRect();
      const rtl = getComputedStyle(on).direction === "rtl";
      let x, y;
      if (on.getAttribute("data-ku-tip-side") === "top") { x = r.left + r.width / 2 - t.width / 2; y = r.top - t.height - 8; if (y < 6) y = r.bottom + 8; }
      else { x = rtl ? r.left - 12 - t.width : r.right + 12; y = r.top + r.height / 2 - t.height / 2; }
      x = clamp(x, 6, Math.max(6, innerWidth - t.width - 6));
      y = clamp(y, 6, Math.max(6, innerHeight - t.height - 6));
      tip.style.transform = `translate(${Math.round(x)}px,${Math.round(y)}px)`;
    };
    const hide = () => { on = null; if (tip) tip.hidden = true; };
    const show = (target) => {
      const text = target.getAttribute("data-ku-tip");
      if (!text) return hide();
      on = target;
      tip.textContent = text;
      tip.hidden = false;
      place();
    };
    const start = () => {
      if (started) return started;
      const L = listeners();
      tip = el("div", "ku-tip");
      tip.setAttribute("role", "tooltip");
      tip.hidden = true;
      document.body.append(tip);
      const find = (t) => (t && t.closest ? t.closest("[data-ku-tip]") : null);
      L.on(document, "pointerover", (e) => { const t = find(e.target); if (t) { if (t !== on) show(t); } else if (on) hide(); });
      L.on(document, "pointerleave", hide);
      L.on(document, "focusin", (e) => { const t = find(e.target); if (t && e.target.matches(":focus-visible")) show(t); });
      L.on(document, "focusout", hide);
      L.on(document, "keydown", (e) => { if (e.key === "Escape") hide(); });
      L.on(window, "blur", hide);
      L.on(window, "scroll", hide, true);
      started = { destroy() { L.off(); tip.remove(); tip = on = started = null; } };
      return started;
    };
    start.refresh = (target) => { if (started && on === target) show(target); };
    start.hide = () => { if (started) hide(); };
    return start;
  })();

  // ── Guide ─────────────────────────────────────────────────────────────────────
  /**
   * Shortcuts of the app, then "Start the tutorial" and "Edit", above the ? button.
   * @param o { title, rows: [{ label, keys: ["Ctrl", "B"] }], none: "No shortcut",
   *            tutorial: { label, onClick }, edit: { label, onClick }, onClose? }
   */
  UI.guide = (anchor, o) => {
    const L = listeners();
    const box = el("div", "ku-guide");
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-label", o.title);
    box.append(el("h2", "", o.title));
    for (const r of o.rows) {
      const row = el("div", "ku-guide__row");
      row.append(el("span", "", r.label));
      if (r.keys && r.keys.length) {
        const keys = el("span", "ku-guide__keys");
        keys.append(...r.keys.map((k) => el("kbd", "ku-kbd", k)));
        row.append(keys);
      } else row.append(el("span", "ku-guide__none", o.none || ""));
      box.append(row);
    }
    const foot = el("div", "ku-guide__foot");
    const close = (back = true) => {
      if (!box.isConnected) return;
      L.off();
      box.remove();
      if (back && anchor && anchor.isConnected) anchor.focus({ preventScroll: true });
      o.onClose && o.onClose();
    };
    for (const [b, cls] of [[o.tutorial, "ku-btn ku-btn--accent"], [o.edit, "ku-btn"]]) {
      if (!b) continue;
      const button = el("button", cls, b.label);
      button.type = "button";
      button.addEventListener("click", () => { close(false); b.onClick(); });
      foot.append(button);
    }
    box.append(foot);
    document.body.append(box);
    UI.tips.hide();
    const a = anchor.getBoundingClientRect(), s = box.getBoundingClientRect();
    box.style.left = `${clamp(a.left, 12, Math.max(12, innerWidth - s.width - 12))}px`;
    box.style.top = `${clamp(a.top - s.height - 10, 12, Math.max(12, innerHeight - s.height - 12))}px`;
    const first = foot.querySelector("button");
    if (first) first.focus({ preventScroll: true });
    L.on(document, "keydown", (e) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); }
      else if (e.key === "Tab") {
        const all = [...foot.querySelectorAll("button")], at = all.indexOf(document.activeElement);
        e.preventDefault();
        if (all.length) all[(at + (e.shiftKey ? -1 : 1) + all.length) % all.length].focus();
      }
    }, true);
    L.on(document, "pointerdown", (e) => { if (!box.contains(e.target) && !anchor.contains(e.target)) close(false); }, true);
    L.on(window, "resize", () => close(false));
    return { close, destroy: () => close(false) };
  };
  /** The ? key opens the guide, except while typing. Returns a function that removes it. */
  UI.guideKey = (open) => {
    const onKey = (e) => {
      if (e.key !== "?" || e.defaultPrevented || e.repeat || e.ctrlKey || e.metaKey || isTyping(e.target)) return;
      e.preventDefault();
      open();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  };

  // ── Code of the account ───────────────────────────────────────────────────────
  /**
   * Circles drawn under one real field: automatic filling, pasting and screen readers all work.
   * @param o { length: 6 | 8, label, texts: { wait, ok, wrong }, autofocus?,
   *            verify(code) => Promise<boolean | { ok: boolean, message?: string }>
   *            onMessage?(text, isError), onDone?(code) }
   */
  UI.code = (host, o) => {
    const L = listeners();
    const size = o.length || 6, digits = size === 6;
    const box = el("div", digits ? "ku-code" : "ku-code ku-code--long");
    const cells = el("div", "ku-code__cells");
    const cell = Array.from({ length: size }, () => el("span", "ku-code__cell"));
    const cursor = el("span", "ku-code__cursor");
    cells.setAttribute("aria-hidden", "true");
    cells.append(...cell, cursor);
    const field = el("input");
    field.type = "text";
    field.autocomplete = digits ? "one-time-code" : "off";
    field.inputMode = digits ? "numeric" : "text";
    field.setAttribute("autocapitalize", digits ? "off" : "characters");
    field.setAttribute("autocorrect", "off");
    field.spellcheck = false;
    field.setAttribute("aria-label", o.label || "");
    const wait = el("span", "ku-code__say ku-code__say--wait");
    wait.append(el("span", "ku-code__spin"), el("span", "", o.texts.wait));
    const done = el("span", "ku-code__say ku-code__say--ok");
    done.append(
      picture('<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.6 4.6L19 7.5"/></svg>'),
      el("span", "", o.texts.ok),
    );
    box.append(cells, field, wait, done);
    host.replaceChildren(box);

    let value = "", busy = false, gone = false;
    const timers = new Set();
    const later = (ms) => new Promise((r) => { const t = setTimeout(() => { timers.delete(t); r(); }, ms); timers.add(t); });
    const say = (text, bad) => o.onMessage && o.onMessage(text || "", !!bad);
    const clean = (v) => (digits ? v.replace(/\D/g, "") : v.toUpperCase().replace(/[^A-Z0-9]/g, "")).slice(0, size);
    const fit = () => { if (!busy && cells.offsetWidth) box.style.width = `${cells.offsetWidth + 12}px`; };
    const move = () => {
      cursor.style.transform = `translateX(${cell[Math.min(value.length, size - 1)].offsetLeft}px)`;
      box.classList.toggle("is-full", value.length >= size);
    };
    const widthOf = (label) => [...label.children].reduce((a, e) => a + e.offsetWidth, 10) + 48;

    function put(raw) {
      const next = clean(raw), many = next.length - value.length > 1;
      cell.forEach((e, k) => {
        const c = next[k] || "";
        if (e.textContent === c) return;
        e.replaceChildren();
        if (!c) return;
        const i = el("i", "", c);
        if (many) i.style.animationDelay = `${(k - value.length) * 45}ms`;
        e.append(i);
      });
      value = next;
      field.value = next;
      move();
      if (next) say("");
      if (next.length === size && !busy) check(many ? size * 45 + 300 : 260);
    }
    async function check(delay) {
      busy = true;
      field.readOnly = true;
      const code = value;
      const answer = Promise.resolve().then(() => o.verify(code)).then((r) => (typeof r === "object" && r ? r : { ok: !!r }), () => ({ ok: false }));
      await later(delay);
      if (gone) return;
      const middle = (box.offsetWidth - 12) / 2;
      cell.forEach((e) => { e.style.transform = `translateX(${(middle - e.offsetLeft - e.offsetWidth / 2) * 0.8}px) scale(.6)`; });
      box.classList.add("is-folded");
      box.style.width = `${widthOf(wait)}px`;
      const [r] = await Promise.all([answer, later(700)]);
      if (gone) return;
      if (r.ok) {
        box.classList.add("is-ok");
        box.style.width = `${widthOf(done)}px`;
        say(o.texts.ok);
        await later(650);
        if (!gone && o.onDone) o.onDone(code);
        return;
      }
      box.classList.remove("is-folded");
      box.style.width = `${cells.offsetWidth + 12}px`;
      cell.forEach((e) => { e.style.transform = ""; });
      await later(380);
      if (gone) return;
      box.classList.add("is-wrong");
      say(r.message || o.texts.wrong, true);
      await later(520);
      if (gone) return;
      box.classList.remove("is-wrong");
      busy = false;
      field.readOnly = false;
      put("");
      field.focus();
    }
    const toEnd = () => field.setSelectionRange(value.length, value.length);
    L.on(field, "input", () => { if (busy) field.value = value; else put(field.value); });
    // The maximum length is ours, so that a code pasted with spaces or a dash is taken whole.
    L.on(field, "focus", () => box.classList.add("is-focused"));
    L.on(field, "blur", () => box.classList.remove("is-focused"));
    L.on(field, "click", toEnd);
    L.on(field, "keydown", (e) => { if (/^(ArrowLeft|ArrowUp|Home)$/.test(e.key)) e.preventDefault(); });
    L.on(window, "resize", () => { fit(); move(); });
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { if (!gone) { fit(); move(); } });
    fit();
    move();
    if (o.autofocus) field.focus();
    return {
      field,
      fill(code) { if (!busy) put(code); },
      clear() { if (!busy) put(""); },
      focus: () => field.focus(),
      destroy() { gone = true; timers.forEach(clearTimeout); L.off(); host.replaceChildren(); },
    };
  };

  window.KaoluUI = UI;
})();
