# DBC Work — Daily Checklist

Daily shift checklists for the Desserts by Clément shops. Staff log in with a PIN, complete each task with a photo and a note, and the admin sees every shop's progress and the archive for any day.

- **Staff app:** `https://<your-site>.netlify.app/`
- **Admin:** `https://<your-site>.netlify.app/admin`

Built on Netlify (static pages + one Function), with data and photos in **Netlify Blobs**. There's no outside database.

## Deploy (same as dbc-orders, with no Netlify settings needed)

1. Upload everything in this folder to the GitHub repo `bottaweb/dbc-work`. Leave out `node_modules` and `.local-blobs`.
2. Connect the repo to Netlify. After that, every change on GitHub redeploys automatically.
3. Open `/admin`. The first time, it asks you to **create your admin password**. Do this right after deploying.

You can change the password anytime with the **Password** button in the admin.
Forgot it? In Netlify, open **Blobs → checklist**, delete `config/admin`, then open `/admin` again to create a new one.

## First-time setup (in /admin)

1. **Shops:** Pacific Beach, Del Mar and Vista are already there. Rename them or add more.
2. **Staff:** add each person with a 4-digit PIN and the shops they work at.
3. **Tasks:** add Morning and Closing tasks. For each, choose the shops, the days, and whether a photo is required.
4. On each shop's tablet or phone, open the staff link once and choose the shop. Add it to the home screen so it opens like an app.

## How it works

- Staff pick Morning or Closing, enter their PIN, and see that shift's tasks for their shop. A task marked "photo required" can't be completed without a photo. Photos are shrunk on the phone before upload, to about 200–400 KB.
- Undo is available for the same day only (it deletes that task's photo and note).
- Shared devices log out after 15 minutes without use.
- **Daily report:** today's progress for every shop and shift, refreshed every 2 minutes. Use the date arrows or the date picker to open any past day. "Missing only" shows just the tasks that weren't done.
- Task changes apply to today right away. Past days keep the list they had, so the archive stays accurate.

## Data layout (Netlify Blobs)

| Store | Key | Content |
|---|---|---|
| checklist | `config/locations`, `config/staff`, `config/tasks`, `config/meta` | Setup |
| checklist | `snap/{date}/{shop}/{shift}` | Tasks expected that shift |
| checklist | `done/{date}/{shop}/{shift}/{taskId}` | Who, when, note, photo key |
| photos | `{date}/{shop}/{shift}/{taskId}-{time}.jpg` | Proof photos |

You can browse these in Netlify under **Blobs**.

## Run locally (optional)

```
npm install
npm run local        # http://localhost:8888
```
