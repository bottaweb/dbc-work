// Desserts by Clément — Daily Checklist API
// One Netlify Function handles every /api/* route. Data lives in Netlify Blobs.
//
// Stores:
//   "checklist"  config/locations, config/staff, config/tasks   (JSON)
//                snap/{date}/{loc}/{shift}                       (tasks expected that shift)
//                done/{date}/{loc}/{shift}/{taskId}              (one record per completed task)
//   "photos"     {date}/{loc}/{shift}/{taskId}-{timestamp}.jpg   (proof photos)
//
// No Netlify environment variables needed:
//   - the admin password is created on the first visit to /admin and stored hashed in Blobs (config/admin)
//   - the key that signs logins is generated automatically and stored in Blobs (config/secret)
//   Forgot the admin password? Delete the "config/admin" entry in Netlify → Blobs → checklist, then open /admin again.

import { getStore } from "@netlify/blobs";
import crypto from "node:crypto";

export const config = { path: "/api/*" };

const TZ = "America/Los_Angeles";
const SHIFTS = ["morning", "closing"];
const STAFF_SESSION_HOURS = 14;
const ADMIN_SESSION_DAYS = 7;
const MAX_PHOTO_BYTES = 4 * 1024 * 1024;

const DEFAULT_LOCATIONS = [
  { id: "pacific-beach", name: "Pacific Beach", active: true },
  { id: "del-mar", name: "Del Mar", active: true },
  { id: "vista", name: "Vista", active: true },
];

// ---------- helpers ----------
const db = () => getStore({ name: "checklist", consistency: "strong" });
const photoStore = () => getStore({ name: "photos", consistency: "strong" });

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
const fail = (message, status = 400) => json({ error: message }, status);

function todayLA() {
  // en-CA gives YYYY-MM-DD
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date());
}
const isDate = (s) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
const weekday = (date) => new Date(date + "T12:00:00Z").getUTCDay(); // 0 = Sunday
const newId = () => crypto.randomBytes(6).toString("hex");
const slug = (s) =>
  String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "") || newId();
const clean = (s, max = 500) => String(s ?? "").trim().slice(0, max);

let SECRET = "";
function secret() { return SECRET; }
async function loadSecret() {
  if (SECRET) return;
  const store = db();
  let rec = await store.get("config/secret", { type: "json" });
  if (!rec?.key) {
    rec = { key: crypto.randomBytes(32).toString("base64url") };
    await store.setJSON("config/secret", rec);
  }
  SECRET = rec.key;
}
function hashPassword(password, salt = crypto.randomBytes(16).toString("hex")) {
  const hash = crypto.scryptSync(String(password), salt, 32).toString("hex");
  return { salt, hash };
}
function checkPassword(password, rec) {
  if (!rec?.salt || !rec?.hash) return false;
  const a = Buffer.from(hashPassword(password, rec.salt).hash, "hex");
  const b = Buffer.from(rec.hash, "hex");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
const adminToken = () => sign({ r: "admin", exp: Date.now() + ADMIN_SESSION_DAYS * 864e5 });
function sign(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const mac = crypto.createHmac("sha256", secret()).update(body).digest("base64url");
  return `${body}.${mac}`;
}
function verify(token) {
  if (!token || !secret()) return null;
  const [body, mac] = String(token).split(".");
  if (!body || !mac) return null;
  const expected = crypto.createHmac("sha256", secret()).update(body).digest("base64url");
  const a = Buffer.from(mac), b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, "base64url").toString());
    if (!p.exp || p.exp < Date.now()) return null;
    return p;
  } catch { return null; }
}
function auth(req, url) {
  const h = req.headers.get("authorization") || "";
  const token = h.startsWith("Bearer ") ? h.slice(7) : url.searchParams.get("t");
  return verify(token);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- config ----------
async function getConfig() {
  const store = db();
  const [locations, staff, tasks, meta] = await Promise.all([
    store.get("config/locations", { type: "json" }),
    store.get("config/staff", { type: "json" }),
    store.get("config/tasks", { type: "json" }),
    store.get("config/meta", { type: "json" }),
  ]);
  let m = meta;
  if (!m?.firstDay) {
    m = { firstDay: todayLA() };
    await store.setJSON("config/meta", m);
  }
  return {
    firstDay: m.firstDay,
    locations: locations || DEFAULT_LOCATIONS,
    staff: staff || [],
    tasks: tasks || [],
  };
}

function applicableTasks(tasks, date, loc, shift) {
  const wd = weekday(date);
  return tasks
    .filter((t) => t.active !== false && t.shift === shift &&
      (t.locationIds || []).includes(loc) && (t.days || []).includes(wd))
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
    .map((t) => ({
      id: t.id, title: t.title, description: t.description || "",
      photoRequired: !!t.photoRequired,
    }));
}

async function getCompletions(date, loc, shift) {
  const store = db();
  const prefix = `done/${date}/${loc}/${shift}/`;
  const { blobs } = await store.list({ prefix });
  const records = await Promise.all(blobs.map((b) => store.get(b.key, { type: "json" })));
  const map = {};
  for (const r of records) if (r && r.taskId) map[r.taskId] = r;
  return map;
}

// Builds the checklist for one shop + shift + day.
// Today: current task setup (so admin edits apply right away), saved as a snapshot.
// Past days: the snapshot taken that day, so the archive shows what was expected then.
async function buildShift(cfg, date, loc, shift) {
  const store = db();
  const snapKey = `snap/${date}/${loc}/${shift}`;
  const isToday = date === todayLA();
  const [snap, done] = await Promise.all([
    store.get(snapKey, { type: "json" }),
    getCompletions(date, loc, shift),
  ]);

  let list;
  let started = !!snap || Object.keys(done).length > 0;
  if (isToday) {
    list = applicableTasks(cfg.tasks, date, loc, shift);
    const snapIds = (snap?.tasks || []).map((t) => t.id).join(",");
    if (snapIds !== list.map((t) => t.id).join(",") || !snap) {
      await store.setJSON(snapKey, { tasks: list, savedAt: Date.now() });
    }
  } else if (snap) {
    list = snap.tasks;
  } else if (date < cfg.firstDay) {
    list = []; // before the tool was in use
  } else {
    // Nobody opened this shift that day: best guess from the current task setup
    list = applicableTasks(cfg.tasks, date, loc, shift);
  }

  // Keep any completed task even if it has since been removed from the list
  const ids = new Set(list.map((t) => t.id));
  for (const c of Object.values(done)) {
    if (!ids.has(c.taskId)) {
      list.push({ id: c.taskId, title: c.title, description: "", photoRequired: !!c.photoKey, removed: true });
    }
  }
  const tasks = list.map((t) => ({ ...t, completion: done[t.id] || null }));
  const doneCount = tasks.filter((t) => t.completion).length;
  return { date, locationId: loc, shift, started, total: tasks.length, done: doneCount, tasks };
}

// ---------- route handlers ----------
async function staffLogin(req) {
  const { locationId, pin } = await req.json().catch(() => ({}));
  const cfg = await getConfig();
  const loc = cfg.locations.find((l) => l.id === locationId && l.active !== false);
  if (!loc) return fail("Unknown location");
  const p = String(pin || "");
  const person = cfg.staff.find((s) => s.active !== false && String(s.pin) === p);
  if (!person) { await sleep(600); return fail("Wrong PIN", 401); }
  if (!(person.locationIds || []).includes(loc.id)) {
    return fail(`${person.name} is not set up for ${loc.name}`, 403);
  }
  const token = sign({ r: "staff", sid: person.id, name: person.name, loc: loc.id,
    exp: Date.now() + STAFF_SESSION_HOURS * 3600e3 });
  return json({ token, name: person.name, location: loc });
}

async function adminStatus() {
  const rec = await db().get("config/admin", { type: "json" });
  return json({ needsSetup: !rec?.hash });
}

async function adminSetup(req) {
  const { password } = await req.json().catch(() => ({}));
  const store = db();
  const rec = await store.get("config/admin", { type: "json" });
  if (rec?.hash) return fail("The admin password is already set. Log in instead.", 409);
  if (String(password || "").length < 6) return fail("Use at least 6 characters");
  await store.setJSON("config/admin", hashPassword(password));
  return json({ token: adminToken() });
}

async function adminLogin(req) {
  const { password } = await req.json().catch(() => ({}));
  const rec = await db().get("config/admin", { type: "json" });
  if (!rec?.hash) return fail("No admin password yet — reload the page to create one", 409);
  if (!checkPassword(password, rec)) { await sleep(800); return fail("Wrong password", 401); }
  return json({ token: adminToken() });
}

async function adminChangePassword(req) {
  const { current, password } = await req.json().catch(() => ({}));
  const store = db();
  const rec = await store.get("config/admin", { type: "json" });
  if (!checkPassword(current, rec)) { await sleep(800); return fail("Current password is wrong", 401); }
  if (String(password || "").length < 6) return fail("Use at least 6 characters");
  await store.setJSON("config/admin", hashPassword(password));
  return json({ ok: true });
}

async function staffChecklist(user, url) {
  const shift = url.searchParams.get("shift");
  if (!SHIFTS.includes(shift)) return fail("Unknown shift");
  const cfg = await getConfig();
  const data = await buildShift(cfg, todayLA(), user.loc, shift);
  const loc = cfg.locations.find((l) => l.id === user.loc);
  return json({ ...data, locationName: loc?.name || user.loc });
}

async function complete(user, req) {
  const body = await req.json().catch(() => ({}));
  const { shift, taskId } = body;
  if (!SHIFTS.includes(shift)) return fail("Unknown shift");
  const date = todayLA();
  const cfg = await getConfig();
  const task = applicableTasks(cfg.tasks, date, user.loc, shift).find((t) => t.id === taskId);
  if (!task) return fail("This task is not on today's list (refresh the page)", 404);

  let photoKey = null;
  if (body.photo) {
    const m = /^data:(image\/(jpeg|png|webp));base64,(.+)$/.exec(body.photo);
    if (!m) return fail("Photo format not supported");
    const buf = Buffer.from(m[3], "base64");
    if (buf.length > MAX_PHOTO_BYTES) return fail("Photo too large");
    const ext = m[2] === "jpeg" ? "jpg" : m[2];
    photoKey = `${date}/${user.loc}/${shift}/${taskId}-${Date.now()}.${ext}`;
    await photoStore().set(photoKey, new Blob([buf], { type: m[1] }), { metadata: { contentType: m[1] } });
  }
  if (task.photoRequired && !photoKey) return fail("A photo is required for this task");

  const store = db();
  const key = `done/${date}/${user.loc}/${shift}/${taskId}`;
  const previous = await store.get(key, { type: "json" });
  if (previous?.photoKey && photoKey) await photoStore().delete(previous.photoKey).catch(() => {});

  const record = {
    taskId, title: task.title, staffId: user.sid, staffName: user.name,
    at: Date.now(), note: clean(body.note, 1000), photoKey,
  };
  await store.setJSON(key, record);
  return json({ ok: true, completion: record });
}

async function uncomplete(user, req) {
  const { shift, taskId } = await req.json().catch(() => ({}));
  if (!SHIFTS.includes(shift)) return fail("Unknown shift");
  const date = todayLA();
  const store = db();
  const key = `done/${date}/${user.loc}/${shift}/${taskId}`;
  const rec = await store.get(key, { type: "json" });
  if (rec?.photoKey) await photoStore().delete(rec.photoKey).catch(() => {});
  await store.delete(key);
  return json({ ok: true });
}

async function photo(user, url) {
  const key = url.searchParams.get("key") || "";
  if (user.r === "staff" && key.split("/")[1] !== user.loc) return fail("Forbidden", 403);
  const res = await photoStore().getWithMetadata(key, { type: "arrayBuffer" });
  if (!res) return fail("Not found", 404);
  return new Response(res.data, {
    headers: {
      "content-type": res.metadata?.contentType || "image/jpeg",
      "cache-control": "private, max-age=86400",
    },
  });
}

// ----- admin -----
async function saveLocations(req) {
  const list = await req.json().catch(() => null);
  if (!Array.isArray(list)) return fail("Expected a list");
  const out = [];
  const seen = new Set();
  for (const l of list) {
    const name = clean(l.name, 80);
    if (!name) continue;
    let id = l.id || slug(name);
    while (seen.has(id)) id = `${id}-${newId().slice(0, 3)}`;
    seen.add(id);
    out.push({ id, name, active: l.active !== false });
  }
  await db().setJSON("config/locations", out);
  return json(out);
}

async function saveStaff(req) {
  const list = await req.json().catch(() => null);
  if (!Array.isArray(list)) return fail("Expected a list");
  const out = [];
  const pins = new Map();
  for (const s of list) {
    const name = clean(s.name, 80);
    if (!name) continue;
    const pin = String(s.pin || "").trim();
    if (!/^\d{4}$/.test(pin)) return fail(`PIN for ${name} must be exactly 4 digits`);
    if (s.active !== false) {
      if (pins.has(pin)) return fail(`${name} and ${pins.get(pin)} have the same PIN`);
      pins.set(pin, name);
    }
    out.push({
      id: s.id || newId(), name, pin,
      locationIds: Array.isArray(s.locationIds) ? s.locationIds : [],
      active: s.active !== false,
    });
  }
  await db().setJSON("config/staff", out);
  return json(out);
}

async function saveTasks(req) {
  const list = await req.json().catch(() => null);
  if (!Array.isArray(list)) return fail("Expected a list");
  const out = list
    .filter((t) => clean(t.title, 200))
    .map((t, i) => ({
      id: t.id || newId(),
      title: clean(t.title, 200),
      description: clean(t.description, 1000),
      shift: SHIFTS.includes(t.shift) ? t.shift : "morning",
      locationIds: Array.isArray(t.locationIds) ? t.locationIds : [],
      days: Array.isArray(t.days) ? t.days.map(Number).filter((d) => d >= 0 && d <= 6) : [0, 1, 2, 3, 4, 5, 6],
      photoRequired: !!t.photoRequired,
      active: t.active !== false,
      order: i,
    }));
  await db().setJSON("config/tasks", out);
  return json(out);
}

async function adminDay(url) {
  const date = url.searchParams.get("date") || todayLA();
  if (!isDate(date)) return fail("Bad date");
  const cfg = await getConfig();
  const locs = cfg.locations.filter((l) => l.active !== false);
  const shifts = await Promise.all(
    locs.flatMap((l) => SHIFTS.map((s) => buildShift(cfg, date, l.id, s))),
  );
  return json({ date, today: todayLA(), firstDay: cfg.firstDay, locations: locs, shifts });
}

// ---------- router ----------
export default async (req) => {
  const url = new URL(req.url);
  const path = url.pathname.replace(/^\/api\/?/, "").replace(/\/$/, "");
  const method = req.method;

  try {
    await loadSecret();
    // public
    if (path === "public/config" && method === "GET") {
      const cfg = await getConfig();
      return json({
        today: todayLA(),
        locations: cfg.locations.filter((l) => l.active !== false).map(({ id, name }) => ({ id, name })),
      });
    }
    if (path === "login" && method === "POST") return staffLogin(req);
    if (path === "admin/status" && method === "GET") return adminStatus();
    if (path === "admin/setup" && method === "POST") return adminSetup(req);
    if (path === "admin/login" && method === "POST") return adminLogin(req);

    const user = auth(req, url);
    if (!user) return fail("Please log in again", 401);

    if (path === "photo" && method === "GET") return photo(user, url);

    if (user.r === "staff") {
      if (path === "checklist" && method === "GET") return staffChecklist(user, url);
      if (path === "complete" && method === "POST") return complete(user, req);
      if (path === "uncomplete" && method === "POST") return uncomplete(user, req);
    }

    if (user.r === "admin") {
      if (path === "admin/config" && method === "GET") {
        return json({ ...(await getConfig()), today: todayLA() });
      }
      if (path === "admin/password" && method === "POST") return adminChangePassword(req);
      if (path === "admin/locations" && method === "PUT") return saveLocations(req);
      if (path === "admin/staff" && method === "PUT") return saveStaff(req);
      if (path === "admin/tasks" && method === "PUT") return saveTasks(req);
      if (path === "admin/day" && method === "GET") return adminDay(url);
    }

    return fail("Not found", 404);
  } catch (err) {
    console.error(err);
    return fail("Server error: " + (err?.message || "unknown"), 500);
  }
};
