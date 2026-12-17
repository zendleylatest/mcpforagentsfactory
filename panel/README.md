# Agents Factory admin panel

A private web panel (Cloudflare Worker + D1) where you describe apps, set checklists and send commands. Your laptop picks the commands up and reports every step back, and the panel animates the flow between Planner, Designer, Implementer and Gatekeeper.

The laptop only makes outbound requests, so no tunnel or open port is needed.

## Deploy (once)

Needs a free Cloudflare account. Run these in this `panel` folder:

```bash
npm ci
npx wrangler login
npx wrangler d1 create agents-factory      # copy the database_id into wrangler.jsonc
npm run db:remote
npx wrangler deploy                        # prints your panel URL
npx wrangler secret put ADMIN_PASSWORD     # 12+ characters; use a long passphrase
npx wrangler secret put SESSION_SECRET     # 32+ random characters
npx wrangler secret put AGENT_KEY          # 32+ random characters, different
```

Random value: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`

The API stays disabled until all three secrets are set.

## Connect the laptop

1. Install the extension (`.mcpb`) or plugin, version 1.3.0 or later.
2. Settings: **GitHub token** (with access to every app repository: Contents, Pull requests and Issues read/write), **Workspace folder** (a new folder; one clone per app is made inside), **Admin panel URL** and **agent key**. Leave **GitHub repository** empty.
3. In Claude Desktop create a scheduled task whose prompt is the text of [`../prompts/panel-run.md`](../prompts/panel-run.md). Run it once by hand and allow the agents-factory tools permanently, or later runs will wait for your approval.

## Use

1. **New app**: name, `owner/repo` (the repository must exist and have at least one commit), description, and checklists (one item per line).
2. **Command**: choose the app, write what you want, send.
3. The next scheduled run claims it. One command runs at a time.
4. **Cancel** stops it at the agents' next step. **Run again** re-queues it, with an optional note answering a blocked question. **Pause** holds an app's commands.

## Limits

- The laptop must be on with Claude Desktop open. A command waits for the next scheduled run, and every run uses Claude usage, even when the queue is empty.
- The animation shows one Claude switching roles; each arrow is an artifact or verdict passed between them.
- Checklist items are judged by the Gatekeeper (the same model). The server only insists that each is marked passed with evidence. Review every pull request.
- The panel password protects command execution on your laptop. Keep it long and private. There is one owner account.

## Local development

```bash
cp .dev.vars.example .dev.vars
npm run db:local
npm run dev
```

The end-to-end test (real Worker and MCP server, fake GitHub): `npm run test:panel` from the repository root.
