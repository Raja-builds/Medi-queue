# MediQueue

Hospital appointment and queue management system with four portals: **patient, doctor, staff, admin**.
Node.js + SQLite, **zero npm dependencies**. Light monochrome UI in plain HTML, CSS and JavaScript.

## Run it in VS Code

1. Install **Node.js 22.13 or newer** (`node -v` to check). Nothing else to install.
2. Open this folder in VS Code, open the terminal, and run:

```bash
npm start          # or: npm run dev  (auto-restarts on file changes)
```

3. Open http://localhost:3000. The database file is created at `data/mediqueue.sqlite` and demo data is seeded on first run.
4. Run the end-to-end checks with `npm test`.

### Demo accounts (seeded)

| Portal  | Email                        | Password     |
|---------|------------------------------|--------------|
| Admin   | admin@mediqueue.test         | Admin@123    |
| Staff   | staff@mediqueue.test         | Staff@123    |
| Doctor  | dr.sharma@mediqueue.test     | Doctor@123   |
| Patient | patient@mediqueue.test       | Patient@123  |

Other doctors: `dr.verma`, `dr.gupta`, `dr.khan`, `dr.singh`, `dr.nair`, `dr.rao`, `dr.mehta` (same password, `@mediqueue.test`).
**Change or delete these accounts before any real deployment.** Patients create their own accounts on the sign-up page.
Doctor, staff and admin accounts are created by an admin under **Users**.

## What each portal does

- **Patient**: book a 30-minute slot, join a waitlist when a day is full, check in on the visit day, see live queue position and wait estimate, cancel, view history and notifications.
- **Doctor**: live queue for today (call, start, complete, no-show, recall), appointments by date, own weekly schedule and days off.
- **Staff**: queue desk across all doctors, check-in and cancel, search appointments, book for a patient (walk-ins included).
- **Admin**: clinic summary, create and disable accounts, edit weekly hours and days off (blocked if bookings would be affected), audit log.

## Project structure

```
mediqueue/
├── package.json            scripts: start, dev, test, reset-db
├── Dockerfile              container deploy
├── .env.example            configuration reference
├── .gitignore              keeps data/, .env and node_modules out of Git
├── database/
│   └── schema.sql          all tables, constraints and unique indexes
├── server/
│   ├── index.js            HTTP server, static files, JSON API plumbing, security headers
│   ├── routes.js           every API route, validation, queue and booking rules
│   ├── auth.js             scrypt passwords, hashed session tokens, cookies, login throttle
│   ├── db.js               SQLite connection and transaction helper
│   └── seed.js             demo departments, doctors, schedules and accounts
├── public/
│   ├── index.html          landing page
│   ├── login.html, signup.html
│   ├── patient.html, doctor.html, staff.html, admin.html
│   ├── css/style.css       light monochrome theme
│   └── js/                 common.js (helpers), auth.js, patient.js, doctor.js, staff.js, admin.js
└── test/smoke.js           end-to-end API test on a temporary database
```

## Configuration (environment variables)

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | 3000 | HTTP port (hosts set this for you) |
| `DB_PATH` | `./data/mediqueue.sqlite` | SQLite file location |
| `MIN_ADVANCE_DAYS` | 0 | Earliest bookable day. The project report uses 3 |
| `COOKIE_SECURE` | false | Set `true` on HTTPS hosts |
| `TZ` | Asia/Kolkata | Clinic time zone, used for "today" and slot times |

## Push to GitHub

```bash
git init
git add .
git commit -m "MediQueue: hospital appointment and queue system"
git branch -M main
git remote add origin https://github.com/<your-username>/mediqueue.git
git push -u origin main
```

## Deploy

GitHub Pages cannot run this app, because it needs a Node server. Use a host that runs Node, from the GitHub repo:

**Render (simplest)**
1. New, Web Service, connect the repo. Runtime: Node. Build command: *(empty)*. Start command: `npm start`.
2. Environment: `NODE_VERSION=22`, `COOKIE_SECURE=true`, `MIN_ADVANCE_DAYS=3`.
3. **Add a persistent disk** (for example mounted at `/var/data`) and set `DB_PATH=/var/data/mediqueue.sqlite`.
   Without a disk, SQLite data is wiped on every deploy or restart. That is fine for a demo, not for real use.

**Railway / Fly.io / any Docker host**: use the included `Dockerfile` and mount a volume at `/data`.

After the first deploy, sign in as admin, create your own admin account, then disable the demo accounts.

## Notes and limits

- Academic prototype. It stores no diagnoses or clinical notes and is not for real patient data.
- Passwords use scrypt. Sessions are random tokens stored hashed. API writes accept JSON only and cookies are `SameSite=Lax`.
- Login throttling is in memory, so it resets when the server restarts and is per instance.
- Live queue screens refresh by polling every 6 seconds (simple and reliable on any host).
- Notifications are in-app only. Email or SMS would be a next step.
