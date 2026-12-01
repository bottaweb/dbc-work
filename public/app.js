// Staff app: choose shop (once per device) → shift + PIN → checklist with photo & notes
const LS_LOC = "dbc_ck_location";
const LS_SESSION = "dbc_ck_session";
const IDLE_MINUTES = 15; // shared devices log out automatically after this long without use

const state = {
  location: JSON.parse(localStorage.getItem(LS_LOC) || "null"),
  session: JSON.parse(localStorage.getItem(LS_SESSION) || "null"),
  shift: null,
  pin: "",
  data: null,
  drafts: {}, // taskId -> { photo: dataURL, note: string }
  photoFor: null,
  busy: new Set(),
};

function show(id) {
  $$("section[id^=screen-]").forEach((s) => s.classList.toggle("hidden", s.id !== id));
  window.scrollTo(0, 0);
}
const defaultShift = () => (new Date().getHours() < 14 ? "morning" : "closing");

// ---------- setup ----------
async function showSetup() {
  show("screen-setup");
  const box = $("#setup-locations");
  box.innerHTML = `<p class="muted">Loading…</p>`;
  try {
    const { locations } = await api("public/config");
    box.innerHTML = locations.map((l) =>
      `<button class="btn-block btn-lg" data-id="${esc(l.id)}" data-name="${esc(l.name)}">${esc(l.name)}</button>`).join("");
    $$("button", box).forEach((b) => b.onclick = () => {
      state.location = { id: b.dataset.id, name: b.dataset.name };
      localStorage.setItem(LS_LOC, JSON.stringify(state.location));
      showLogin();
    });
  } catch (e) {
    box.innerHTML = `<p class="error">${esc(e.message)}</p>`;
  }
}

// ---------- login ----------
function showLogin() {
  show("screen-login");
  state.pin = "";
  state.shift = state.shift || defaultShift();
  $("#login-shop").textContent = state.location.name;
  $("#login-date").textContent = new Date().toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" });
  $("#login-error").textContent = "";
  renderShiftToggle();
  renderPin();
}
function renderShiftToggle() {
  $$("#login-shift button").forEach((b) => {
    b.classList.toggle("on", b.dataset.shift === state.shift);
    b.onclick = () => { state.shift = b.dataset.shift; renderShiftToggle(); };
  });
}
function renderPin() {
  $$("#pin-dots span").forEach((d, i) => d.classList.toggle("on", i < state.pin.length));
}
function buildPinpad() {
  const keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "⌫"];
  $("#pinpad").innerHTML = keys.map((k) =>
    k ? `<button data-k="${k}">${k}</button>` : `<span></span>`).join("");
  $$("#pinpad button").forEach((b) => b.onclick = () => pressKey(b.dataset.k));
  document.addEventListener("keydown", (e) => {
    if ($("#screen-login").classList.contains("hidden")) return;
    if (/^\d$/.test(e.key)) pressKey(e.key);
    if (e.key === "Backspace") pressKey("⌫");
  });
}
async function pressKey(k) {
  $("#login-error").textContent = "";
  if (k === "⌫") state.pin = state.pin.slice(0, -1);
  else if (state.pin.length < 4) state.pin += k;
  renderPin();
  if (state.pin.length === 4) {
    const pin = state.pin;
    try {
      const res = await api("login", { method: "POST", body: { locationId: state.location.id, pin } });
      state.session = { token: res.token, name: res.name, shift: state.shift };
      localStorage.setItem(LS_SESSION, JSON.stringify(state.session));
      state.drafts = {};
      showList();
    } catch (e) {
      state.pin = "";
      renderPin();
      $("#login-error").textContent = e.message;
      const dots = $("#pin-dots");
      dots.classList.remove("shake"); void dots.offsetWidth; dots.classList.add("shake");
    }
  }
}

function logout() {
  state.session = null;
  state.data = null;
  state.drafts = {};
  localStorage.removeItem(LS_SESSION);
  showLogin();
}

// ---------- checklist ----------
async function showList() {
  show("screen-list");
  state.shift = state.session.shift;
  $("#tasks").innerHTML = `<p class="muted">Loading…</p>`;
  await loadList();
}

async function loadList() {
  try {
    state.data = await api("checklist?shift=" + state.shift, { token: state.session.token });
    renderList();
  } catch (e) {
    if (e.status === 401) return logout();
    $("#tasks").innerHTML = `<div class="card error">${esc(e.message)}</div>`;
  }
}

function photoUrl(key) {
  return `/api/photo?key=${encodeURIComponent(key)}&t=${encodeURIComponent(state.session.token)}`;
}

function renderList() {
  const d = state.data;
  $("#list-title").textContent = `${d.locationName} · ${SHIFT_LABEL[d.shift]}`;
  $("#list-sub").textContent = `${fmtDate(d.date)} · ${state.session.name}`;
  const pct = d.total ? Math.round((d.done / d.total) * 100) : 0;
  $("#progress > div").style.width = pct + "%";
  $("#progress").classList.toggle("full", d.total > 0 && d.done === d.total);
  $("#progress-text").textContent = `${d.done}/${d.total}`;
  const other = d.shift === "morning" ? "closing" : "morning";
  $("#switch-shift").textContent = `Switch to ${SHIFT_LABEL[other]} checklist`;
  $("#switch-shift").onclick = () => {
    state.shift = other;
    state.session.shift = other;
    localStorage.setItem(LS_SESSION, JSON.stringify(state.session));
    state.drafts = {};
    showList();
  };

  if (!d.tasks.length) {
    $("#tasks").innerHTML = `<div class="card muted" style="text-align:center">No tasks for this shift today.</div>`;
    return;
  }

  const allDone = d.total > 0 && d.done === d.total;
  $("#tasks").innerHTML =
    (allDone ? `<div class="card" style="text-align:center;background:var(--green-soft);border-color:#cfe7d8">
      <strong>All done — thank you, ${esc(state.session.name)}! 🥐</strong></div>` : "") +
    d.tasks.map(taskHtml).join("");
  bindTasks();
}

function taskHtml(t) {
  const c = t.completion;
  if (c) {
    return `<div class="card task done" data-id="${esc(t.id)}">
      <div class="row" style="align-items:flex-start">
        <div class="check">✓</div>
        <div class="grow">
          <div class="title">${esc(t.title)}</div>
          <div class="muted small">Done by ${esc(c.staffName)} at ${fmtTime(c.at)}</div>
          ${c.note ? `<div class="note-text" style="margin-top:8px">${esc(c.note)}</div>` : ""}
        </div>
        ${c.photoKey ? `<img class="thumb" src="${photoUrl(c.photoKey)}" data-full="${photoUrl(c.photoKey)}" alt="">` : ""}
      </div>
      <div style="text-align:right;margin-top:6px"><button class="btn-ghost small" data-act="undo">Undo</button></div>
    </div>`;
  }
  const dr = state.drafts[t.id] || {};
  const canSubmit = !t.photoRequired || dr.photo;
  const busy = state.busy.has(t.id);
  return `<div class="card task" data-id="${esc(t.id)}">
    <div class="row" style="align-items:flex-start">
      <div class="check"></div>
      <div class="grow">
        <div class="title">${esc(t.title)}</div>
        ${t.photoRequired ? `<span class="tag" style="margin-top:4px">📷 Photo required</span>` : ""}
        ${t.description ? `<div class="desc">${esc(t.description)}</div>` : ""}
      </div>
    </div>
    <div class="stack" style="margin-top:12px">
      ${dr.photo ? `<div class="row"><img class="thumb" src="${dr.photo}" data-full="${dr.photo}" alt="">
         <button class="btn-ghost small" data-act="photo">Retake</button>
         <button class="btn-ghost small btn-danger" data-act="rmphoto">Remove</button></div>`
        : `<button class="btn-block" data-act="photo">📷 ${t.photoRequired ? "Take photo" : "Add photo (optional)"}</button>`}
      <textarea placeholder="Note (optional)" data-act="note">${esc(dr.note || "")}</textarea>
      <button class="btn-block btn-green btn-lg" data-act="done" ${canSubmit && !busy ? "" : "disabled"}>
        ${busy ? "Saving…" : "✓ Mark done"}</button>
    </div>
  </div>`;
}

function bindTasks() {
  $$("#tasks .task").forEach((card) => {
    const id = card.dataset.id;
    const draft = () => (state.drafts[id] = state.drafts[id] || {});
    card.querySelectorAll("[data-act]").forEach((el) => {
      const act = el.dataset.act;
      if (act === "note") el.oninput = () => { draft().note = el.value; };
      if (act === "photo") el.onclick = () => { state.photoFor = id; $("#photo-input").value = ""; $("#photo-input").click(); };
      if (act === "rmphoto") el.onclick = () => { delete draft().photo; renderList(); };
      if (act === "done") el.onclick = () => markDone(id);
      if (act === "undo") el.onclick = () => undo(id);
    });
    card.querySelectorAll("img[data-full]").forEach((img) => img.onclick = () => lightbox(img.dataset.full));
  });
}

async function onPhotoPicked(e) {
  const file = e.target.files?.[0];
  const id = state.photoFor;
  if (!file || !id) return;
  try {
    const dataUrl = await compressImage(file);
    state.drafts[id] = { ...(state.drafts[id] || {}), photo: dataUrl };
    renderList();
  } catch (err) {
    toast(err.message);
  }
}

async function markDone(id) {
  const dr = state.drafts[id] || {};
  state.busy.add(id);
  renderList();
  try {
    await api("complete", {
      method: "POST", token: state.session.token,
      body: { shift: state.shift, taskId: id, note: dr.note || "", photo: dr.photo || null },
    });
    delete state.drafts[id];
    toast("Saved ✓");
  } catch (e) {
    if (e.status === 401) { state.busy.delete(id); return logout(); }
    toast(e.message);
  }
  state.busy.delete(id);
  await loadList();
}

async function undo(id) {
  if (!confirm("Undo this task? The photo and note will be deleted.")) return;
  try {
    await api("uncomplete", { method: "POST", token: state.session.token, body: { shift: state.shift, taskId: id } });
  } catch (e) {
    if (e.status === 401) return logout();
    toast(e.message);
  }
  await loadList();
}

// ---------- idle auto-logout (shared devices) ----------
const LS_ACTIVE = "dbc_ck_active";
let lastActive = Number(localStorage.getItem(LS_ACTIVE)) || Date.now();
["pointerdown", "keydown", "scroll"].forEach((ev) =>
  addEventListener(ev, () => {
    const now = Date.now();
    if (now - lastActive > 5000) localStorage.setItem(LS_ACTIVE, String(now));
    lastActive = now;
  }, { passive: true }));
if (state.session && Date.now() - lastActive > IDLE_MINUTES * 60e3) {
  state.session = null;
  localStorage.removeItem(LS_SESSION);
}
lastActive = Date.now();
localStorage.setItem(LS_ACTIVE, String(lastActive));
setInterval(() => {
  if (state.session && Date.now() - lastActive > IDLE_MINUTES * 60e3) logout();
}, 30e3);
// Refresh the list when coming back to the app (someone else may have checked tasks)
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && state.session && !$("#screen-list").classList.contains("hidden")) loadList();
});

// ---------- start ----------
buildPinpad();
$("#photo-input").addEventListener("change", onPhotoPicked);
$("#logout").onclick = logout;
$("#change-shop").onclick = () => { localStorage.removeItem(LS_LOC); state.location = null; showSetup(); };

if (!state.location) showSetup();
else if (state.session) showList();
else showLogin();
