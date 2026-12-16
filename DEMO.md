# OpenCode Fleet Hub — Visual Demo & Screen Tour

> All server names, IP addresses, paths, and user accounts shown below use **100% synthetic demo data**.

---

## 1. Unified Fleet Inbox & Mobile PWA Live Session

Manage your entire OpenCode V2 server fleet from one screen at your desk, and approve tool permissions or steer agents from your phone over VPN/LAN.

![OpenCode Fleet Hub — Desktop Fleet Inbox and Mobile PWA](./assets/hero-demo.svg)

### What you see in this view:
- **Left Sidebar (`Servers → Folders → Live TUI Sessions`):**
  - Real-time online indicator, latency (`14ms`), and OpenCode version (`v2.4.4`) per host.
  - Sessions grouped automatically by canonical project directory (`/srv/payments-api`, `/srv/checkout-web`), displaying each session's active agent role (`devops`, `arq`, `qa`, `build`).
  - **Rescan** button to discover newly created TUI projects/sessions immediately, plus **+ New** to spawn a session remotely in any folder.
- **Center Panel (`Fleet Inbox`):**
  - **Pending Permissions:** One-tap **Allow once**, **Allow always**, or **Reject** across all connected hosts without SSHing into any box.
  - **Agents Working Now:** Live pulsing cards for every session currently executing a turn across your fleet.
- **Right Device (`Installable Mobile PWA`):**
  - Responsive drawer navigation, inline permission banner, collapsible reasoning trace, expandable tool call inputs/outputs, syntax-highlighted Markdown replies, and one-tap unified **Diff (`±`)** viewer.

---

## 2. Guided 3-Step SSH Onboarding & Granular Multi-User RBAC

Add remote Linux hosts without opening any OpenCode ports to the network, and delegate strictly scoped access to teammates, QA engineers, or AI assistants.

![OpenCode Fleet Hub — Guided SSH Onboarding and Granular RBAC](./assets/rbac-demo.svg)

### How Guided SSH Onboarding works (Left):
1. **Auto-Generated Keypair:** The Hub generates a dedicated `ed25519` keypair and gives you the exact `authorized_keys` one-liner to copy.
2. **One-Click SSH Probe & Auto-Start:** Enter `user@host` and click **Probe SSH**. If `opencode service` was stopped on the remote host, the Hub starts it automatically, reads `~/.local/state/opencode/service.json`, and establishes an auto-healing `127.0.0.1` SSH tunnel.
3. **Save & Scan:** Hydrates all remote projects and root TUI sessions immediately.

### How Granular RBAC works (Right):
- **Super Admin (`admin`):** Full visibility across every server, folder, session, and user profile.
- **Scoped Profiles (`member`):**
  - Select **only** the servers a user or assistant is allowed to see (unselected servers return `403` and are completely invisible in Web, REST, SSE, and MCP).
  - Restrict access down to **specific project directories** (e.g. `/srv/checkout-web`) or **pinned individual session IDs**.
  - Toggle action permissions per server: **Send prompts**, **Create sessions**, **Approve permissions** — or uncheck all three for a safe **Read-Only** observer profile.
  - Every user gets a personal `ocu_...` **Bearer API Key** so their external MCP client (Claude, ChatGPT, Hermes, Grok) inherits the exact same sandboxed permissions.

---

## 3. Admin User Profiles & Permission Matrix

Create unlimited profiles (`admin` or `member`), manage status (`Enabled` / `Paused`), rotate personal `ocu_...` API keys, and assign per-server, per-folder, and per-session capabilities from a single screen:

![Admin User Profiles and Permission Matrix](./assets/users-management-demo.svg)

---

## 4. What Restricted Users & MCP Bots Actually See (Sandbox Enforcement)

Permissions are enforced **server-side** across the Web UI, real-time SSE stream, REST API, and `/mcp` tools:

- Unassigned servers and folders are **completely omitted** from lists and search results.
- Read-only observers see a locked bar instead of the prompt composer, and admin buttons (`Profiles`, `+ Add SSH Host`, delete server) are hidden.
- Direct REST or MCP calls outside a user's scope return `403 Forbidden` or JSON-RPC `-32000`.

![Restricted User Sandbox View and MCP Enforcement](./assets/user-sandbox-view-demo.svg)

### Live Team Supervision for Administrators

When multiple teammates, assistants, or TUI operators work concurrently across the fleet, `admin` accounts have real-time operational visibility over all of their sessions:

- **What works out of the box today:**
  - **Live Fleet Inbox:** Active turns started by any user (`member`, `admin`, MCP client, or SSH TUI) appear live under **Agents Working Now** and surface any **Pending Permissions** across all servers via `/api/v1/events` (SSE).
  - **Live Session Watch & Co-Piloting:** An admin can open any session a teammate is working in, see messages and tool executions refresh automatically as OpenCode emits SSE events, inspect the latest turn diff, approve permissions that `member` profiles are restricted from approving, send follow-up steering prompts, or interrupt a turn.
- **What is not tracked yet (current limitations):**
  - **No per-user author tags or audit trail:** Prompts and permission replies are forwarded directly to OpenCode without attaching Hub user metadata, so messages do not show *which* Hub user submitted each prompt.
  - **No viewer presence / typing indicators:** There is no indicator showing which Hub users are currently online or viewing the same session.
  - **Event-driven chat refresh:** Open chats reload messages on SSE text/tool/lifecycle events rather than streaming raw token deltas character-by-character.

---

## 5. MCP & REST API Demo Payloads

### Querying Fleet Inbox via MCP (`/mcp`)

```bash
curl -s http://localhost:3880/mcp \
  -H "Authorization: Bearer ocu_your_scoped_key" \
  -H "Content-Type: application/json" \
  -d '{
    "jsonrpc": "2.0",
    "id": 1,
    "method": "tools/call",
    "params": {
      "name": "hub_list_sessions",
      "arguments": { "limit": 5 }
    }
  }'
```

Example response (automatically filtered to the caller's RBAC scope):

```json
[
  {
    "id": "ses_demo01paymentsretry",
    "serverId": "prod-api-01",
    "serverName": "prod-api-01",
    "title": "Fix webhook retry backoff",
    "agent": "devops",
    "location": { "directory": "/srv/payments-api" }
  },
  {
    "id": "ses_demo02checkoute2e",
    "serverId": "prod-api-01",
    "serverName": "prod-api-01",
    "title": "E2E Playwright checkout v2",
    "agent": "qa",
    "location": { "directory": "/srv/checkout-web" }
  }
]
```
