# DBC Work — Daily Checklist

Daily shift checklists for the Desserts by Clément shops. Staff log in with a PIN, complete each task with a photo and a note, and the admin sees every shop's progress and the archive for any day.

- **Staff app:** `https://<your-site>.netlify.app/`
- **Admin:** `https://<your-site>.netlify.app/admin`

Built on Netlify (static pages + one Function), with data and photos in **Netlify Blobs**. There's no outside database.

## Deploy (same steps as dbc-orders)

1. Create a GitHub repo, e.g. `bottaweb/dbc-work`, and upload everything in this folder. Leave out `node_modules` and `.local-blobs`.
2. In Netlify, go to **Add new site → Import an existing project → GitHub** and pick the repo. The build settings come from `netlify.toml`, so leave the defaults.
3. Go to **Site configuration → Environment variables** and add:
   - `ADMIN_PASSWORD`: the password for `/admin`
   - `SESSION_SECRET`: a long random string, e.g. 40 random letters and numbers
4. Under **Deploys → Trigger deploy**, deploy again so the variables take effect.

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
npm run local        # http://localhost:8888 · admin password: admin123
```
