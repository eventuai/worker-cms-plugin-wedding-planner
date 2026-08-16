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

## Development

```bash
npm run typecheck
npm test
npm run dev
```
