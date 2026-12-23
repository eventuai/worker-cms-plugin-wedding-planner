# worker-cms-plugin-wedding-planner

Wedding profile, project team, checklist, budget, and wedding-day rundown planning for the
0xCMS Worker CMS. All data is stored as CMS pages through the Plugin API; the
plugin owns no database and uses the `wedding`, `wedding_task`, `budget_item`,
`wedding_member`, and `rundown_item` page types declared in `src/manifest.json`.

Each wedding is treated as a project with five tools: Wedding team, Checklist,
Timeline, Budget, and Big-day rundown. Team members receive a suggested
planning role (couple, planner, bridesmaid/groomsman, parents, finance, guests,
or day-of coordination), an agreed responsibility area, and assigned checklist
tasks. Seeded checklist tasks also carry a recommended owner role until a
specific member is assigned.

## Setup

```bash
npm install
wrangler secret put PLUGIN_SECRET
npm run deploy
```

Register the deployed HTTPS Worker URL under **Admin → Plugins → Register
plugin**, configure this plugin's dedicated shared secret, and approve the
declared permissions. The manifest is `trusted-ui` + `autoTenant`; CMS Connect
enrolls the Worker through `/__plugin/tenants/enroll` and stores the per-CMS
record in `TENANTS` KV. `CMS_URL` + `PLUGIN_SECRET` remain a single-tenant
fallback for local development.

### Team members' names and contact details

The CMS hides team members' names, emails and phone numbers from plugins. To show
them, approve **See real names and contact details** for `wedding_member` under
**Plugins → Wedding Planner → Page types**, and give `pii:reveal` to the staff who
should see them.

- Without `pii:reveal`, staff see part of each name (`M*** Ja***n`), enough to assign
  tasks. They can still add members.
- Editing a member whose details are hidden: blank name, email and phone boxes keep
  what is stored, and anything entered replaces it. Clearing one needs `pii:reveal`.

## Development

```bash
npm run typecheck
npm test
npm run dev
```

## Self-host next to the CMS (workerd)

For a self-hosted CMS, running the plugin on the same server removes the
internet round trip on every `/__cms/*` call. [`scripts/build-workerd.mjs`](scripts/build-workerd.mjs)
bundles the worker and writes a standalone `config.capnp` from
[`wrangler.selfhost.toml`](wrangler.selfhost.toml) (Node and Miniflare run only
while building; add `--no-bundle` to reuse the last bundle), and
[`scripts/workerd.sh`](scripts/workerd.sh) keeps plain workerd running.

```bash
npm ci
npm run selfhost:build   # bundle + write config.capnp (private, gitignored)
npm run selfhost         # serve on 127.0.0.1:8820, cron socket on 127.0.0.1:8821
```

`HOST`, `PORT` and `CRON_PORT` go in `.env`; secrets (`PLUGIN_SECRET` (if using single-tenant fallback)) in `.dev.vars`.
Regenerate with `npm run selfhost:build` after any code, config or secret change,
then restart (or `kill -USR2` the script to restart workerd in place). Local
state lives in `.wrangler/state/v3`; back it up.

1. **Reach the plugin from the CMS.** Register it in Admin → Plugins as
   `http://localhost:8820` (and add `localhost:8820=host.docker.internal:8820`
   to the CMS's `LOCAL_PLUGIN_ROUTES`, with `HOST=172.17.0.1` in `.env`), or
   serve it behind HTTPS on a public hostname.
2. **Move the tenant record; keep its `signKey`.** Re-enrolling mints a new `signKey`, which breaks already-minted signed links. Copy the existing record instead, with workerd stopped:

   ```bash
   # where Cloudflare credentials are available, using wrangler.toml:
   npx wrangler kv key get --remote --binding TENANTS "tenant:https://cms.example.com" > tenant.json
   # on the server:
   npx wrangler kv key put --local -c wrangler.selfhost.toml --binding TENANTS \
     "tenant:https://cms.example.com" "$(cat tenant.json)" && rm tenant.json
   ```
3. **Call the CMS directly.** Put the CMS's public origin and its local
   listening address in `.env`, then regenerate:

   ```bash
   CMS_ORIGIN=https://cms.example.com
   CMS_LOCAL_ADDRESS=127.0.0.1:8787
   ```

   Calls to that origin then go straight to the local port with
   `CF-Connecting-IP: 127.0.0.1`.
4. **Keep it running**, for example with systemd:

   ```ini
   [Service]
   WorkingDirectory=/var/www/worker-cms-plugins/wedding-planner
   EnvironmentFile=/var/www/worker-cms-plugins/wedding-planner/.env
   Environment=CRON_SECONDS=0
   ExecStart=/var/www/worker-cms-plugins/wedding-planner/scripts/workerd.sh
   Restart=always
   ```

Differences from Cloudflare:

- **Outbound fetches reach public addresses only**, apart from the `CMS_LOCAL_ADDRESS` route.
