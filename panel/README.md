# Agents Factory admin panel

A private web panel (Node.js, Express, MongoDB) where you describe apps, set checklists and send commands. Your laptop picks the commands up and reports every step back, and the panel animates the flow between Planner, Designer, Implementer and Gatekeeper.

The laptop only makes outbound requests, so no tunnel or open port is needed.

## Run it

Node.js 22.9 or later, Express, and MongoDB through Mongoose.

In [MongoDB Atlas](https://www.mongodb.com/atlas): create a cluster, add a database user (**Database Access**), allow the panel's IP address (**Network Access**), and copy the string from **Connect > Drivers**.

```bash
cd panel
npm ci
npm run setup     # writes .env with a random password, session secret and agent key
# now paste your connection string after MONGODB_URI= in panel/.env
npm start         # http://127.0.0.1:8080
```

The password and `AGENT_KEY` are in `panel/.env`. Change the password there if you like (12+ characters).

## Put it online

Any host that runs Node works, with three requirements:

- **HTTPS.** The session cookie is `Secure`, so sign-in fails over plain HTTP on a public address.
- **Access to Atlas.** Add the host's outgoing IP under Network Access. Data lives in Atlas, so no disk is needed.
- **The environment variables** `MONGODB_URI`, `ADMIN_PASSWORD`, `SESSION_SECRET`, `AGENT_KEY`.

On a platform (Render, Railway and similar): root directory `panel`, build `npm ci`, start `npm start`.
On a VPS: run `npm start` under a process manager such as pm2 or systemd, behind nginx or Caddy for HTTPS.

## Structure

```
panel/
  server.js          entry point
  src/app.js         Express app
  src/config/        environment, database connection
  src/models/        Mongoose models and queries
  src/controllers/   request handling
  src/routes/        URL to controller
  src/middleware/    authentication, JSON and security headers, errors
  src/utils/         validation, sessions
  public/            the page, script and styles
```

## Deploy on Vercel

`vercel.json` serves `public/` at `/` and sends `/api/*` to `api/index.js`. From the `panel` folder:

```bash
npx vercel login
npx vercel                          # creates the project
npx vercel env add MONGODB_URI production
npx vercel env add ADMIN_PASSWORD production
npx vercel env add SESSION_SECRET production
npx vercel env add AGENT_KEY production
npx vercel --prod
```

If you import the GitHub repository instead, set **Root Directory** to `panel`. Vercel has no fixed outgoing IP, so Atlas **Network Access** must allow `0.0.0.0/0`; use a long, random database password.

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

## Test

`npm run test:panel` from the repository root runs the real panel and MCP server against a fake GitHub. It starts a temporary local `mongod` (or uses `TEST_MONGODB_URI`, in a throwaway database name); it never reads your `.env`.
