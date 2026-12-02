// Admin page: daily report & archive, tasks, staff, shops
const LS_ADMIN = "dbc_ck_admin";
const A = {
  token: localStorage.getItem(LS_ADMIN),
  cfg: { locations: [], staff: [], tasks: [] },
  today: null,
  date: null,
  taskShift: "morning",
  taskShop: "all",
};

const call = (path, opts = {}) =>
  api(path, { ...opts, token: A.token }).catch((e) => {
    if (e.status === 401) { adminLogout(); }
    throw e;
  });

function showAdmin(on) {
  $("#admin-login").classList.toggle("hidden", on);
  $("#admin-app").classList.toggle("hidden", !on);
}
function adminLogout() {
  A.token = null;
  localStorage.removeItem(LS_ADMIN);
  showLoginScreen();
}
const locName = (id) => A.cfg.locations.find((l) => l.id === id)?.name || id;
const activeLocs = () => A.cfg.locations.filter((l) => l.active !== false);
const photoUrl = (key) => `/api/photo?key=${encodeURIComponent(key)}&t=${encodeURIComponent(A.token)}`;

// ---------- dialog helper ----------
let dlgCurrent = null;
function openDialog({ html, onSave, onDelete }) {
  dlgCurrent = { onSave, onDelete };
  $("#dlg-body").innerHTML = html;
  $("#dlg-delete").classList.toggle("hidden", !onDelete);
  bindChips($("#dlg-body"));
  $("#dlg").showModal();
}
$("#dlg-form").addEventListener("submit", async (e) => {
  const v = e.submitter?.value;
  if (v === "ok") {
    e.preventDefault();
    try {
      const ok = await dlgCurrent.onSave();
      if (ok !== false) $("#dlg").close();
    } catch (err) { toast(err.message); }
  } else if (v === "delete") {
    e.preventDefault();
    if (!confirm("Delete this for good?")) return;
    try { await dlgCurrent.onDelete(); $("#dlg").close(); } catch (err) { toast(err.message); }
  }
});

function chipsHtml(name, options, selected) {
  return `<div class="chips" data-chips="${name}">${options.map((o) =>
    `<span class="chip ${selected.includes(o.value) ? "on" : ""}" data-v="${esc(o.value)}">${esc(o.label)}</span>`).join("")}</div>`;
}
function bindChips(root) {
  $$(".chips", root).forEach((box) => {
    const single = box.dataset.single === "1";
    $$(".chip", box).forEach((c) => c.onclick = () => {
      if (single) $$(".chip", box).forEach((x) => x.classList.remove("on"));
      c.classList.toggle("on", single ? true : undefined);
    });
  });
}
const chipValues = (name) => $$(`[data-chips="${name}"] .chip.on`).map((c) => c.dataset.v);

// ---------- tabs ----------
function switchTab(tab) {
  $$("#tabs button[data-tab]").forEach((b) => b.classList.toggle("on", b.dataset.tab === tab));
  ["report", "tasks", "staff", "shops"].forEach((t) => $("#tab-" + t).classList.toggle("hidden", t !== tab));
  if (tab === "report") loadDay();
  if (tab === "tasks") renderTasks();
  if (tab === "staff") renderStaff();
  if (tab === "shops") renderShops();
}

// ---------- daily report ----------
function shiftDate(iso, delta) {
  const d = new Date(iso + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

async function loadDay() {
  $("#day-date").value = A.date;
  $("#day-next").disabled = A.date >= A.today;
  $("#day-title").textContent = fmtDate(A.date) + (A.date === A.today ? " — today" : "");
  $("#day-shops").innerHTML = `<p class="muted">Loading…</p>`;
  try {
    const data = await call("admin/day?date=" + A.date);
    A.today = data.today;
    renderDay(data);
  } catch (e) {
    $("#day-shops").innerHTML = `<p class="error">${esc(e.message)}</p>`;
  }
}

function renderDay(data) {
  if (data.date < data.firstDay) {
    $("#day-summary").innerHTML = "";
    $("#day-shops").innerHTML = `<div class="card muted">Checklists started on ${esc(fmtDate(data.firstDay))} — nothing recorded before that day.</div>`;
    return;
  }
  const isToday = data.date === data.today;
  const isFuture = data.date > data.today;
  const missingOnly = $("#day-filter").value === "missing";
  const shifts = data.shifts;
  const total = shifts.reduce((n, s) => n + s.total, 0);
  const done = shifts.reduce((n, s) => n + s.done, 0);
  const photos = shifts.reduce((n, s) => n + s.tasks.filter((t) => t.completion?.photoKey).length, 0);
  const complete = shifts.filter((s) => s.total > 0 && s.done === s.total).length;
  const withTasks = shifts.filter((s) => s.total > 0).length;

  $("#day-summary").innerHTML = `
    <div class="card"><div class="num">${done}/${total}</div><div class="muted small">Tasks done</div></div>
    <div class="card"><div class="num">${complete}/${withTasks}</div><div class="muted small">Shifts fully completed</div></div>
    <div class="card"><div class="num">${total - done}</div><div class="muted small">${isToday ? "Still to do" : "Missed"}</div></div>
    <div class="card"><div class="num">${photos}</div><div class="muted small">Photos</div></div>`;

  $("#day-shops").innerHTML = data.locations.map((loc) => {
    const cols = ["morning", "closing"].map((sh) => {
      const s = shifts.find((x) => x.locationId === loc.id && x.shift === sh);
      if (!s) return "";
      const full = s.total > 0 && s.done === s.total;
      const pct = s.total ? Math.round((s.done / s.total) * 100) : 0;
      let status = "";
      if (!s.total) status = `<span class="tag grey">No tasks</span>`;
      else if (full) status = `<span class="tag green">Complete</span>`;
      else if (!s.started && !isToday && !isFuture) status = `<span class="tag red">No activity</span>`;
      else status = `<span class="tag ${isToday || isFuture ? "" : "red"}">${s.done}/${s.total}</span>`;

      const rows = s.tasks
        .filter((t) => !missingOnly || !t.completion)
        .map((t) => {
          const c = t.completion;
          if (c) {
            return `<div class="report-row ok">
              <div class="ico">✓</div>
              <div class="grow">
                <div>${esc(t.title)}${t.removed ? ` <span class="tag grey">removed task</span>` : ""}</div>
                <div class="muted small">${esc(c.staffName)} · ${fmtTime(c.at)}</div>
                ${c.note ? `<div class="note-text small" style="margin-top:4px">${esc(c.note)}</div>` : ""}
              </div>
              ${c.photoKey ? `<img class="thumb" loading="lazy" src="${photoUrl(c.photoKey)}"
                 data-cap="${esc(`${loc.name} · ${t.title} · ${c.staffName} ${fmtTime(c.at)}`)}" alt="">` : ""}
            </div>`;
          }
          return `<div class="report-row ${isToday || isFuture ? "" : "miss"}">
            <div class="ico">${isToday || isFuture ? "○" : "✗"}</div>
            <div class="grow">${esc(t.title)}
              <div class="muted small">${isToday ? "Not done yet" : isFuture ? "Scheduled" : "Not done"}${t.photoRequired ? " · photo required" : ""}</div>
            </div>
          </div>`;
        }).join("");

      return `<div class="shift-col">
        <div class="row between"><h3>${SHIFT_LABEL[sh]}</h3>${status}</div>
        ${s.total ? `<div class="progress ${full ? "full" : ""}" style="margin:8px 0"><div style="width:${pct}%"></div></div>` : ""}
        ${rows || (missingOnly && s.total ? `<p class="muted small">Nothing missing 👍</p>` : "")}
      </div>`;
    }).join("");
    return `<div class="card"><h2 style="margin-bottom:10px">${esc(loc.name)}</h2>${cols}</div>`;
  }).join("") || `<p class="muted">No shops yet — add them in the Shops tab.</p>`;

  $$("#day-shops img.thumb").forEach((img) => img.onclick = () => lightbox(img.src, img.dataset.cap));
}

// ---------- tasks ----------
const dayLabel = (days) => {
  const d = [...(days || [])].sort();
  if (d.length === 7) return "";
  if (d.join() === "1,2,3,4,5") return "Mon–Fri";
  if (d.join() === "0,6") return "Weekends";
  return d.map((x) => DAY_NAMES[x]).join(", ");
};

function renderTaskFilters() {
  $$("#task-shift button").forEach((b) => b.classList.toggle("on", b.dataset.shift === A.taskShift));
  $("#task-shop").innerHTML = `<option value="all">All shops</option>` +
    activeLocs().map((l) => `<option value="${esc(l.id)}">${esc(l.name)}</option>`).join("");
  $("#task-shop").value = A.taskShop;
}

function visibleTasks() {
  return A.cfg.tasks.filter((t) => t.shift === A.taskShift &&
    (A.taskShop === "all" || (t.locationIds || []).includes(A.taskShop)));
}

function renderTasks() {
  renderTaskFilters();
  const list = visibleTasks();
  const nLocs = activeLocs().length;
  $("#task-list").innerHTML = list.length ? list.map((t, i) => {
    const shops = (t.locationIds || []).filter((id) => activeLocs().some((l) => l.id === id));
    const shopTxt = shops.length === nLocs ? "All shops" : shops.map(locName).join(", ") || "No shop";
    const days = dayLabel(t.days);
    return `<div class="list-row" data-id="${esc(t.id)}">
      <div style="display:flex;flex-direction:column">
        <button class="btn-ghost small" data-act="up" ${i === 0 ? "disabled" : ""} style="min-height:28px;padding:2px 8px">▲</button>
        <button class="btn-ghost small" data-act="down" ${i === list.length - 1 ? "disabled" : ""} style="min-height:28px;padding:2px 8px">▼</button>
      </div>
      <div class="grow" style="${t.active === false ? "opacity:.5" : ""}">
        <div><strong>${esc(t.title)}</strong></div>
        <div class="row wrap-row small" style="gap:6px;margin-top:4px">
          <span class="tag grey">${esc(shopTxt)}</span>
          ${days ? `<span class="tag grey">${esc(days)}</span>` : ""}
          ${t.photoRequired ? `<span class="tag">📷 Photo</span>` : ""}
          ${t.active === false ? `<span class="tag red">Paused</span>` : ""}
        </div>
      </div>
      <button data-act="edit">Edit</button>
    </div>`;
  }).join("") : `<p class="muted" style="text-align:center">No ${A.taskShift} tasks yet. Click “+ Add task”.</p>`;

  $$("#task-list .list-row").forEach((row) => {
    const id = row.dataset.id;
    row.querySelector("[data-act=edit]").onclick = () => editTask(A.cfg.tasks.find((t) => t.id === id));
    row.querySelector("[data-act=up]").onclick = () => moveTask(id, -1);
    row.querySelector("[data-act=down]").onclick = () => moveTask(id, 1);
  });
}

async function saveTasks(tasks) {
  A.cfg.tasks = await call("admin/tasks", { method: "PUT", body: tasks });
  renderTasks();
}

async function moveTask(id, dir) {
  const vis = visibleTasks();
  const i = vis.findIndex((t) => t.id === id);
  const other = vis[i + dir];
  if (!other) return;
  const all = [...A.cfg.tasks];
  const a = all.findIndex((t) => t.id === id), b = all.findIndex((t) => t.id === other.id);
  [all[a], all[b]] = [all[b], all[a]];
  try { await saveTasks(all); } catch (e) { toast(e.message); }
}

function editTask(task) {
  const isNew = !task;
  const t = task || {
    title: "", description: "", shift: A.taskShift,
    locationIds: A.taskShop === "all" ? activeLocs().map((l) => l.id) : [A.taskShop],
    days: [0, 1, 2, 3, 4, 5, 6], photoRequired: true, active: true,
  };
  openDialog({
    html: `<h2>${isNew ? "New task" : "Edit task"}</h2>
      <label class="field"><span>Task</span><input type="text" id="f-title" value="${esc(t.title)}" placeholder="e.g. Clean the espresso machine" required></label>
      <label class="field"><span>Instructions (optional)</span><textarea id="f-desc" placeholder="How to do it, what the photo should show…">${esc(t.description)}</textarea></label>
      <div><label class="field"><span>Shift</span></label>
        <div class="chips" data-chips="shift" data-single="1">
          <span class="chip ${t.shift === "morning" ? "on" : ""}" data-v="morning">☀️ Morning</span>
          <span class="chip ${t.shift === "closing" ? "on" : ""}" data-v="closing">🌙 Closing</span>
        </div></div>
      <div><label class="field"><span>Shops</span></label>
        ${chipsHtml("shops", activeLocs().map((l) => ({ value: l.id, label: l.name })), t.locationIds || [])}</div>
      <div><label class="field"><span>Days</span></label>
        ${chipsHtml("days", [1, 2, 3, 4, 5, 6, 0].map((d) => ({ value: String(d), label: DAY_NAMES[d] })), (t.days || []).map(String))}</div>
      <label class="row"><input type="checkbox" id="f-photo" ${t.photoRequired ? "checked" : ""} style="width:20px;height:20px"> Photo required to complete</label>
      <label class="row"><input type="checkbox" id="f-active" ${t.active !== false ? "checked" : ""} style="width:20px;height:20px"> Active (uncheck to pause without deleting)</label>`,
    onSave: async () => {
      const updated = {
        ...t,
        title: $("#f-title").value.trim(),
        description: $("#f-desc").value.trim(),
        shift: chipValues("shift")[0] || "morning",
        locationIds: chipValues("shops"),
        days: chipValues("days").map(Number),
        photoRequired: $("#f-photo").checked,
        active: $("#f-active").checked,
      };
      if (!updated.title) { toast("Give the task a name"); return false; }
      if (!updated.locationIds.length) { toast("Choose at least one shop"); return false; }
      if (!updated.days.length) { toast("Choose at least one day"); return false; }
      const tasks = isNew ? [...A.cfg.tasks, updated] : A.cfg.tasks.map((x) => (x.id === t.id ? updated : x));
      A.taskShift = updated.shift;
      await saveTasks(tasks);
      toast("Task saved");
    },
    onDelete: isNew ? null : async () => {
      await saveTasks(A.cfg.tasks.filter((x) => x.id !== t.id));
      toast("Task deleted");
    },
  });
}

// ---------- staff ----------
function renderStaff() {
  const list = [...A.cfg.staff].sort((a, b) => a.name.localeCompare(b.name));
  $("#staff-list").innerHTML = list.length ? list.map((s) => `
    <div class="list-row" data-id="${esc(s.id)}">
      <div class="grow" style="${s.active === false ? "opacity:.5" : ""}">
        <strong>${esc(s.name)}</strong> <span class="muted small">PIN ${esc(s.pin)}</span>
        <div class="row wrap-row small" style="gap:6px;margin-top:4px">
          ${(s.locationIds || []).map((id) => `<span class="tag grey">${esc(locName(id))}</span>`).join("") || `<span class="tag red">No shop</span>`}
          ${s.active === false ? `<span class="tag red">Inactive</span>` : ""}
        </div>
      </div>
      <button data-act="edit">Edit</button>
    </div>`).join("") : `<p class="muted" style="text-align:center">No staff yet. Click “+ Add staff”.</p>`;
  $$("#staff-list .list-row").forEach((row) => {
    row.querySelector("[data-act=edit]").onclick = () => editStaff(A.cfg.staff.find((s) => s.id === row.dataset.id));
  });
}

function randomPin() {
  const used = new Set(A.cfg.staff.map((s) => s.pin));
  let p;
  do { p = String(Math.floor(Math.random() * 10000)).padStart(4, "0"); } while (used.has(p));
  return p;
}

function editStaff(person) {
  const isNew = !person;
  const s = person || { name: "", pin: randomPin(), locationIds: activeLocs().map((l) => l.id), active: true };
  openDialog({
    html: `<h2>${isNew ? "New staff member" : "Edit staff member"}</h2>
      <label class="field"><span>Name</span><input type="text" id="f-name" value="${esc(s.name)}" required></label>
      <label class="field"><span>4-digit PIN</span>
        <div class="row"><input type="tel" id="f-pin" value="${esc(s.pin)}" maxlength="4" inputmode="numeric" pattern="\\d{4}" required>
        <button type="button" id="f-genpin">New PIN</button></div></label>
      <div><label class="field"><span>Shops they work at</span></label>
        ${chipsHtml("shops", activeLocs().map((l) => ({ value: l.id, label: l.name })), s.locationIds || [])}</div>
      <label class="row"><input type="checkbox" id="f-active" ${s.active !== false ? "checked" : ""} style="width:20px;height:20px"> Active (uncheck when someone leaves)</label>`,
    onSave: async () => {
      const updated = {
        ...s, name: $("#f-name").value.trim(), pin: $("#f-pin").value.trim(),
        locationIds: chipValues("shops"), active: $("#f-active").checked,
      };
      const staff = isNew ? [...A.cfg.staff, updated] : A.cfg.staff.map((x) => (x.id === s.id ? updated : x));
      A.cfg.staff = await call("admin/staff", { method: "PUT", body: staff });
      renderStaff();
      toast("Saved");
    },
    onDelete: isNew ? null : async () => {
      A.cfg.staff = await call("admin/staff", { method: "PUT", body: A.cfg.staff.filter((x) => x.id !== s.id) });
      renderStaff();
    },
  });
  $("#f-genpin").onclick = () => { $("#f-pin").value = randomPin(); };
}

// ---------- shops ----------
function renderShops() {
  $("#shop-list").innerHTML = A.cfg.locations.map((l) => `
    <div class="list-row" data-id="${esc(l.id)}">
      <div class="grow" style="${l.active === false ? "opacity:.5" : ""}"><strong>${esc(l.name)}</strong>
        ${l.active === false ? ` <span class="tag red">Hidden</span>` : ""}</div>
      <button data-act="edit">Edit</button>
    </div>`).join("");
  $$("#shop-list .list-row").forEach((row) => {
    row.querySelector("[data-act=edit]").onclick = () => editShop(A.cfg.locations.find((l) => l.id === row.dataset.id));
  });
}

function editShop(shop) {
  const isNew = !shop;
  const l = shop || { name: "", active: true };
  openDialog({
    html: `<h2>${isNew ? "New shop" : "Edit shop"}</h2>
      <label class="field"><span>Shop name</span><input type="text" id="f-name" value="${esc(l.name)}" required></label>
      <label class="row"><input type="checkbox" id="f-active" ${l.active !== false ? "checked" : ""} style="width:20px;height:20px"> Active</label>
      ${isNew ? `<p class="muted small">After adding a shop, assign tasks and staff to it.</p>` : ""}`,
    onSave: async () => {
      const updated = { ...l, name: $("#f-name").value.trim(), active: $("#f-active").checked };
      const locs = isNew ? [...A.cfg.locations, updated] : A.cfg.locations.map((x) => (x.id === l.id ? updated : x));
      A.cfg.locations = await call("admin/locations", { method: "PUT", body: locs });
      renderShops();
      toast("Saved");
    },
  });
}

// ---------- start ----------
async function startAdmin() {
  try {
    const cfg = await call("admin/config");
    A.cfg = cfg;
    A.today = cfg.today;
    A.date = A.date || cfg.today;
    showAdmin(true);
    switchTab("report");
  } catch (e) {
    if (e.status !== 401) { showAdmin(false); $("#admin-error").textContent = e.message; }
  }
}

let setupMode = false;
async function showLoginScreen() {
  showAdmin(false);
  try {
    const { needsSetup } = await api("admin/status");
    setupMode = needsSetup;
  } catch (e) { $("#admin-error").textContent = e.message; }
  $("#setup-intro").classList.toggle("hidden", !setupMode);
  $("#pw2-wrap").classList.toggle("hidden", !setupMode);
  $("#login-btn").textContent = setupMode ? "Create password" : "Log in";
  $("#admin-pw").autocomplete = setupMode ? "new-password" : "current-password";
}

$("#login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("#admin-error").textContent = "";
  const password = $("#admin-pw").value;
  if (setupMode && password !== $("#admin-pw2").value) {
    $("#admin-error").textContent = "The two passwords don't match";
    return;
  }
  try {
    const { token } = await api(setupMode ? "admin/setup" : "admin/login", { method: "POST", body: { password } });
    $("#admin-pw2").value = "";
    A.token = token;
    localStorage.setItem(LS_ADMIN, token);
    $("#admin-pw").value = "";
    startAdmin();
  } catch (err) {
    $("#admin-error").textContent = err.message;
  }
});
$$("#tabs button[data-tab]").forEach((b) => b.onclick = () => switchTab(b.dataset.tab));
$("#admin-logout").onclick = adminLogout;
$("#day-date").onchange = (e) => { if (e.target.value) { A.date = e.target.value; loadDay(); } };
$("#day-prev").onclick = () => { A.date = shiftDate(A.date, -1); loadDay(); };
$("#day-next").onclick = () => { if (A.date < A.today) { A.date = shiftDate(A.date, 1); loadDay(); } };
$("#day-today").onclick = () => { A.date = A.today; loadDay(); };
$("#day-refresh").onclick = loadDay;
$("#day-filter").onchange = loadDay;
$$("#task-shift button").forEach((b) => b.onclick = () => { A.taskShift = b.dataset.shift; renderTasks(); });
$("#task-shop").onchange = (e) => { A.taskShop = e.target.value; renderTasks(); };
$("#add-task").onclick = () => editTask(null);
$("#add-staff").onclick = () => editStaff(null);
$("#add-shop").onclick = () => editShop(null);

// Auto-refresh today's report every 2 minutes
setInterval(() => {
  if (A.token && A.date === A.today && !$("#tab-report").classList.contains("hidden") && !$("#dlg").open) loadDay();
}, 120e3);

$("#admin-password").onclick = () => openDialog({
  html: `<h2>Change admin password</h2>
    <label class="field"><span>Current password</span><input type="password" id="f-cur" autocomplete="current-password" required></label>
    <label class="field"><span>New password</span><input type="password" id="f-new" autocomplete="new-password" required></label>
    <label class="field"><span>New password again</span><input type="password" id="f-new2" autocomplete="new-password" required></label>`,
  onSave: async () => {
    if ($("#f-new").value !== $("#f-new2").value) { toast("The new passwords don't match"); return false; }
    await call("admin/password", { method: "POST", body: { current: $("#f-cur").value, password: $("#f-new").value } });
    toast("Password changed");
  },
});

if (A.token) startAdmin(); else showLoginScreen();
