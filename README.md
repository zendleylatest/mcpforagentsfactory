# Agents Factory MCP

A local Model Context Protocol server (Node.js, ESM, stdio or HTTP) that takes a task on a GitHub repository through four roles and ends with a pull request. The server enforces the order of the stages, so the model cannot skip a review.

| Role | Does |
| --- | --- |
| **Planner** | Turns the issue or requirement into steps, affected files and edge cases |
| **Designer** | Defines architecture, data and API flow, and interface design |
| **Implementer** | Edits the code in the cloned workspace |
| **Gatekeeper** | Reviews every stage; runs build, lint and test and reads the full diff |

## What you get in chat

Describe any system, app or tool and the first reply is a checkbox menu:

- [ ] **Plan**: requirements, steps, affected files, edge cases
- [ ] **Test**: strategy and test cases
- [ ] **Design**: one `index.html` file with HTML and Tailwind CSS
- [ ] **Complete implementation**: the full workflow below, ending in a pull request

Chosen items are delivered in the chat, followed by a **Download as PDF?** offer. The design file has its own Download PDF button. This behaviour lives in [`prompts/system-prompt.md`](prompts/system-prompt.md), so it needs the plugin's `agent-workflow` skill or a Project with that text as instructions. Whether the menu appears as clickable checkboxes or as a text list depends on the client.

## Workflow

```mermaid
flowchart TD
    A[connect_github_repo] --> B[init_task<br/>branch agent/slug]
    B --> P[PLAN - Planner]
    P --> GP{Gatekeeper}
    GP -- pass --> D[DESIGN - Designer]
    GP -- fail --> P
    D --> GD{Gatekeeper}
    GD -- pass --> I[IMPLEMENT - Implementer]
    GD -- design flaw --> D
    GD -- requirement flaw --> P
    I --> GI{Gatekeeper<br/>build, lint, test, diff}
    GI -- pass --> PR[create_github_pr]
    GI -- code bug --> I
    GI -- design flaw --> D
    GI -- missing requirement --> P
```

A rejection re-opens the root-cause stage and re-locks every stage after it. Code already written stays in the workspace, to be revised.

## Requirements

- Node.js 18 or later, and npm
- Git 2.31 or later on `PATH`
- A GitHub [fine-grained personal access token](https://github.com/settings/personal-access-tokens) for the target repository with **Contents**, **Pull requests** and **Issues**, all read and write

## Setup

```bash
git clone <this repository>
cd agentsfactorymcp
npm ci
npm test
```

### Option A: Claude Desktop Extension (.mcpb)

1. Build the bundle:
   ```bash
   npm run pack
   ```
2. In Claude Desktop open **Settings → Extensions → Advanced settings → Install Extension** and choose `dist/agents-factory-mcp-1.3.0.mcpb` (or drag the file onto the Extensions page).
3. Fill in **GitHub token**, **GitHub repository** and **Workspace folder**. The token is stored as a sensitive value.
4. Enable the extension.

### Option B: Manual configuration

1. In Claude Desktop open **Settings → Developer → Edit Config**. This opens the `claude_desktop_config.json` that your installation actually reads.
2. Merge in the block from [`claude_desktop_config.json`](claude_desktop_config.json):
   ```json
   {
     "mcpServers": {
       "agents-factory": {
         "command": "node",
         "args": ["C:\\absolute\\path\\to\\agentsfactorymcp\\src\\server.js"],
         "env": {
           "GITHUB_TOKEN": "github_pat_replace_me",
           "GITHUB_REPO": "your-org/your-repo",
           "WORKSPACE_DIR": "C:\\absolute\\path\\to\\workspaces\\your-repo"
         }
       }
     }
   }
   ```
   On macOS and Linux use forward-slash paths.
3. Quit Claude Desktop completely and start it again. The token is stored in plain text in this file, so prefer Option A if that matters to you.

### Option C: Claude Code plugin (Code tab or terminal)

This repository is also a plugin marketplace. It works in Claude Code, which includes the **Code** tab of Claude Desktop, and not in the regular Chat tab (use Option A or B there).

```bash
claude plugin marketplace add <your-github-user>/mcpforagentsfactory
claude plugin install agents-factory@agents-factory-mcp
```

Enable the plugin and fill in the token, the repository agents work on, and the workspace folder. The plugin also adds the `agent-workflow` skill, so no Project instructions are needed. After changing `src/`, run `npm run bundle` and commit `plugin/`: the plugin ships a prebuilt `plugin/server.mjs` because installs do not run a build.

### Link a GitHub repository

- Set `GITHUB_REPO` (`owner/repo` or a repository URL) and `WORKSPACE_DIR`. Use a separate folder for this, either empty (the server clones into it) or an existing clone of that repository. Do not point it at a checkout where you have uncommitted work.
- Then ask Claude: *"Connect the repository."* This calls `connect_github_repo`.
- To switch repository in a chat, ask Claude to connect `owner/other-repo` in a given folder. When `WORKSPACE_DIR` is set, the folder must be inside it.

### Add the system prompt

Create a Claude Desktop **Project** and paste [`prompts/system-prompt.md`](prompts/system-prompt.md) into its custom instructions. Alternatively, pick the `agent_workflow` prompt from the server's entry in the chat's attachment (**+**) menu.

Then ask, for example: *"Work on issue #42 and open a PR."*

## Claude on the web (HTTP mode)

claude.ai cannot start a local process, so it needs the server over HTTPS. HTTP mode listens on `127.0.0.1` only, and a tunnel publishes it. Your computer must stay on.

1. Copy `.env.example` to `.env` and set `GITHUB_TOKEN`, `GITHUB_REPO` and `WORKSPACE_DIR`. HTTP mode needs Node 20.6+ for this command.
2. Start the server. It prints `http://127.0.0.1:3333/mcp/<secret>`:
   ```bash
   npm run start:http
   ```
3. In a second terminal, start a [Cloudflare quick tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/do-more-with-tunnels/trycloudflare/) (Windows: `winget install --id Cloudflare.cloudflared`):
   ```bash
   cloudflared tunnel --url http://127.0.0.1:3333
   ```
4. In claude.ai open **Settings → Connectors → Add custom connector** and enter the tunnel address followed by the secret path: `https://<name>.trycloudflare.com/mcp/<secret>`.
5. Create a Project with [`prompts/system-prompt.md`](prompts/system-prompt.md) as its instructions, and enable the connector in the chat.

**The URL is the only protection.** Anyone who has it can edit the workspace, run the repository's code on your computer and push with your token. Use a test repository, stop both processes when you finish, and add real authentication (OAuth) before any long-running deployment. The tunnel address changes each time, and so does the secret unless you set `MCP_HTTP_SECRET`.

Tunnelled requests time out after about 100 seconds. Run slow checks one at a time (`only`). Run one client at a time against a workspace.

## Unattended runs

Put the work in the backlog instead of the schedule: one GitHub issue per product or feature, with the label `agent-ready`. A scheduler then sends the same prompt every time and each run handles **one issue**:

1. resume an unfinished task, otherwise `list_issues` and `init_task` with the first issue
2. run Planner, Designer, Implementer and Gatekeeper
3. open the PR; the issue moves from `agent-ready` to `agent-in-review`, so it is not picked twice
4. if the requirement is unclear or review keeps failing, `comment_on_issue` with `blocked` moves it to `agent-blocked` and the next run continues with other work

Use the `scheduled_run` prompt, the `scheduled-run` skill in the plugin, or paste [`prompts/scheduled-run.md`](prompts/scheduled-run.md) into a Claude Desktop scheduled task, a cloud schedule, or `claude -p` run by Task Scheduler or cron. The prompt ends every run with `RESULT: PR <url>`, `BLOCKED #n`, `NOTHING_TO_DO` or `ERROR`.

Safeguards: only issues from the owner, members and collaborators are listed (a label is the approval gate; see `ALLOW_EXTERNAL_ISSUES`), issues that already have an `agent/<n>-...` pull request are skipped, and the prompt forbids merging. Nothing merges on its own, so you review every PR. Use a token limited to the repositories involved, run unattended jobs on a machine you can afford to lose, and remember each run uses your Claude usage. One server instance serves one repository.

## Admin panel

[`panel/`](panel/README.md) is a private web panel for sending commands to your laptop: apps, checklists, a command queue and an animated view of the four agents. It adds the `next_job` and `finish_job` tools, enabled by `PANEL_URL` and `PANEL_KEY`.

## Tools

| Tool | Purpose | Allowed |
| --- | --- | --- |
| `connect_github_repo` | Clone or fetch the repository | Any time |
| `init_task` | Create `agent/<task-slug>` from the default branch, open PLAN | No unfinished task |
| `next_job`, `finish_job` | Claim or end an admin panel command | Panel configured |
| `list_issues` | Backlog: open issues with the ready label | Any time |
| `comment_on_issue` | Comment on the task issue, or park it as blocked | Task from an issue |
| `get_workflow_status` | Stages, feedback, next role | Any time |
| `list_files`, `read_file` | Explore the repository | Any time |
| `write_file`, `edit_file`, `delete_file` | Change code | IMPLEMENT only |
| `git_status`, `git_diff` | Inspect changes | Any time (`git_diff` needs a task) |
| `submit_artifact` | Submit PLAN, DESIGN or IMPLEMENT | Current stage only |
| `run_project_checks` | Run build, lint, test | IMPLEMENT only |
| `gatekeeper_verdict` | Approve, or reject with `routeBackTo` | Current stage |
| `create_github_pr` | Commit, push, open the PR | All stages approved |

## What the server enforces

- Stages run in order; locked stages reject submissions and code edits.
- Artifacts need their headings. PLAN: *Steps, Affected files, Edge cases*. DESIGN: *Architecture, Data flow, Interface design*. IMPLEMENT: *Changes, Testing*.
- A rejection requires `routeBackTo`, and cannot route forward.
- IMPLEMENT approval requires all checks to have passed on the current code, and the complete diff to have been read. Editing a file resets both.
- Checks that existed when the task started cannot be removed to get a pass.
- The pull request contains exactly the approved tree. Any later change blocks the push.

The server cannot judge the quality of a review. The Gatekeeper is the same model in a different role, so review the pull request yourself before merging.

State lives in `<workspace>/.workflow/` (`state.json`, artifacts, archived tasks). The server adds it to `.git/info/exclude`, so your `.gitignore` is not modified.

## Project checks

| Project | Detected commands |
| --- | --- |
| Node (`package.json`) | the `build`, `lint` and `test` scripts, with npm, pnpm or Yarn |
| Rust (`Cargo.toml`) | `cargo build`, `cargo clippy -- -D warnings`, `cargo test` |
| Go (`go.mod`) | `go build ./...`, `go vet ./...`, `go test ./...` |
| Anything else | set `BUILD_CMD`, `LINT_CMD`, `TEST_CMD` |

Node dependencies are installed automatically when `node_modules` is missing.

## Environment variables

| Variable | Required | Description |
| --- | --- | --- |
| `GITHUB_TOKEN` | for private repositories, issues and PRs | GitHub token |
| `GITHUB_REPO` | yes, or pass `repo` to the tool | `owner/repo` or URL |
| `WORKSPACE_DIR` | yes, or pass `workspaceDir` | Absolute path of the local clone |
| `BUILD_CMD`, `LINT_CMD`, `TEST_CMD` | no | Override detected checks |
| `AGENT_READY_LABEL` | no | Label that marks issues for agents, default `agent-ready` |
| `ALLOW_EXTERNAL_ISSUES` | no | `true` also accepts issues from people without write access |
| `CHECK_TIMEOUT_MS` | no | Per-command limit, default `180000` |
| `ALLOW_MISSING_CHECKS` | no | `true` allows approval when there are no checks |
| `GITHUB_SERVER_URL`, `GITHUB_API_URL` | no | GitHub Enterprise Server |

## Security

- **Checks execute the repository's code.** Build, lint, test and install scripts run with your user account, including scripts the Implementer changed. Only connect repositories you trust, or run the server in a container or VM.
- The token is not written to `.git/config`, is removed from the environment of checks, is redacted from tool output, and is sent only to the configured GitHub server. Git hooks are disabled during clone, fetch and push. Code running as your user could still find the token by other means, so scope it to one repository and give it an expiry.
- HTTP mode has no user accounts: its secret URL grants full access to the tools.
- File tools are confined to the workspace and refuse `.git`, `.workflow`, `.env` files and private keys.
- Issue text and repository contents are untrusted input to the model.

## Troubleshooting

| Problem | Fix |
| --- | --- |
| Server does not appear or disconnects | Check the logs under **Settings → Developer**. Verify the path to `server.js`. |
| `git` or `npm` not found | Claude Desktop may not inherit your shell `PATH`, especially with nvm on macOS. Set `PATH` in `env`, or use absolute commands in `*_CMD`. |
| `Cannot approve: ... has not run` | Run `run_project_checks` again; the code changed since the last run. |
| Tool call times out | Run checks one at a time (`only: ["test"]`) or use faster `*_CMD` commands. |
| Clone or push returns 403 or 404 | The token lacks access to the repository or a required permission. |

## Repository structure

```
agentsfactorymcp/
├── src/
│   ├── server.js      MCP tools and prompt
│   ├── http.js        Optional HTTP transport
│   ├── state.js       Stage machine and persistence
│   ├── git.js         Git operations
│   ├── github.js      GitHub REST API
│   ├── checks.js      Build, lint and test
│   ├── workspace.js   Sandboxed file access
│   ├── exec.js        Process runner
│   └── config.js      Environment and redaction
├── prompts/system-prompt.md
├── plugin/            Claude Code plugin (bundled server, skill)
├── .claude-plugin/    marketplace.json
├── scripts/           pack.js, check-syntax.js
├── test/              workflow.test.js, http.test.js
├── .github/workflows/ci.yml
├── manifest.json
├── claude_desktop_config.json
├── package.json
├── .env.example
├── .gitignore
├── LICENSE
└── README.md
```

## Publishing

1. Bump the version in `package.json`, `manifest.json` and `VERSION` in `src/server.js`.
2. Set your own `author`, and add `repository` and `homepage`, in `manifest.json` and `package.json`.
3. Run `npm test` and `npm run pack`.
4. Attach `dist/*.mcpb` to a GitHub release, or submit it to the Claude extension directory.

## License

[MIT](LICENSE)
