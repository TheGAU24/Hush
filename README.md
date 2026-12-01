# Hush

Privacy-first, X-style social platform. Node 20+, Express 5, SQLite (WAL), zero front-end dependencies.

Run locally: `npm install && npm start` → http://localhost:3000

## Deploy to Railway
1. Push this folder to a GitHub repo.
2. Railway → New Project → Deploy from GitHub repo (build and start are automatic).
3. Add a **Volume** to the service, mount path `/data`. Without it, the database resets on every deploy.
4. Set variable `DATA_DIR=/data`. Then Settings → Networking → Generate Domain.

## Privacy by design
No analytics, no third-party scripts/fonts (CSP `default-src 'none'`), no email, no IP storage (rate limiting is in memory only),
scrypt-hashed passwords, hashed session tokens in HttpOnly SameSite=Strict cookies, self-deleting posts, one-click data export and account deletion.
