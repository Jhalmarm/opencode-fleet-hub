# OpenCode Fleet Hub

[![License: MIT](https://img.shields.io/badge/License-MIT-10b981.svg)](./LICENSE)
[![OpenCode V2](https://img.shields.io/badge/OpenCode-v2.0%2B-38bdf8.svg)](https://opencode.ai)
[![MCP Ready](https://img.shields.io/badge/MCP-JSON--RPC%20HTTP-a855f7.svg)](#unified-mcp--openapi-gateway)

> **Lightweight, self-hosted control plane for [OpenCode V2](https://opencode.ai) across multiple servers.**  
> Manage every live TUI session across your Linux fleet over automatic SSH tunnels — from desktop, mobile (PWA), or external AI agents (OpenAI, Claude, Grok, Hermes) with granular per-user RBAC.

**[Visual Demo & Screen Tour →](./DEMO.md)** · *[Leer documentación en Español →](./README.es.md)*

![OpenCode Fleet Hub — Desktop Fleet Inbox and Mobile PWA](./assets/hero-demo.svg)

---

## Why OpenCode Fleet Hub?

If you run OpenCode across several dev, staging, or DevOps servers, jumping between VPN + SSH + terminal windows (especially from your phone) gets painful fast — and sharing access with an assistant or teammate usually means giving away full server credentials.

**OpenCode Fleet Hub** sits on one host in your network and talks **directly to OpenCode V2's native HTTP/SSE API** on every machine:

- **100% Native TUI Sessions (Zero DB Sync):** Every session started in `opencode` TUI immediately appears live in the Hub, and vice versa. No database cloning or manual session imports.
- **Zero Open Ports on Remote Servers:** Connects over persistent, auto-reconnecting **SSH local port forwards** (`-L 127.0.0.1:ephemeral -> 127.0.0.1:49374`), automatically reading `~/.local/state/opencode/service.json` and starting `opencode service` if stopped.
- **3-Step Guided SSH Onboarding:** Generates a dedicated Hub SSH keypair and gives you the exact one-liner to paste on each remote server, then probes and scans all projects & sessions in one click.
- **Fleet Inbox & Mobile-First PWA:** One unified view of **pending permission approvals**, **agents currently working**, and **global session search** across every server — installable on iOS and Android.
- **Granular RBAC & Live Team Supervision:** Keep `admin` with full fleet visibility — watching in real time as teammates, assistants, or TUI users work across shared OpenCode sessions — while creating restricted accounts (with personal `ocu_...` API keys) scoped to **specific servers, project folders, or individual sessions** and toggleable capabilities (*Send prompts*, *Create sessions*, *Approve permissions*, or *Read-only*).
- **Unified MCP + OpenAPI 3.1 Gateway:** Expose your entire fleet (respecting each user's RBAC scope!) through a single `/mcp` endpoint and `/api/v1/openapi.json` spec for external orchestrators like Hermes, ChatGPT, Claude, or Grok.

---

## Architecture

```text
  [Desktop / Mobile PWA]        [External Agents: Hermes, Claude, OpenAI, Grok]
            │                                         │
            └──────────────┬──────────────────────────┘
                           ▼  HTTPS / HTTP (:3880) · Bearer Auth · SSE · MCP
          ┌─────────────────────────────────────────────────────────┐
          │                   OpenCode Fleet Hub                    │
          │  • React + Tailwind Mobile-First PWA                    │
          │  • RBAC User Store (scrypt + scoped API keys)           │
          │  • Unified SSE Multiplexer (/api/v1/events)             │
          │  • MCP Server (/mcp) + OpenAPI 3.1 (/api/v1/openapi)    │
          │  • Auto-Healing SSH Tunnel Manager                      │
          └───────────┬───────────────────────────────┬─────────────┘
                      │ Local service.json            │ SSH Tunnel (127.0.0.1 only)
                      ▼                               ▼
          [Local OpenCode V2 Services]     [Remote Servers 1..N (OpenCode V2)]
          (auto-discovered per user)       (auto-probed & auto-started via SSH)
```

---

## Quick Start

### Option 1: Docker Compose (30 seconds)

```bash
git clone https://github.com/jhalmarm/opencode-fleet-hub.git
cd opencode-fleet-hub
docker compose up -d --build
```

Retrieve your auto-generated credentials:

```bash
cat data/hub-secrets.json
```

Open `http://localhost:3880` and sign in as `admin` using `hubPassword`.

### Option 2: Node.js (20+) & systemd

```bash
git clone https://github.com/jhalmarm/opencode-fleet-hub.git
cd opencode-fleet-hub
npm install
npm run build
npm start
```

To run as an always-on Linux background service, copy and adjust [`deploy/opencode-hub.service`](./deploy/opencode-hub.service):

```bash
sudo cp deploy/opencode-hub.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now opencode-hub
```

---

## Adding Remote OpenCode Servers

![Guided SSH Onboarding](./assets/rbac-demo.svg)

1. Click **+ Agregar servidor SSH** in the sidebar or Fleet Inbox.
2. Copy the **Step 1** one-liner (auto-generated from the Hub's dedicated `ed25519` public key) and run it on your target server.
3. Enter `user@host` (e.g. `ubuntu@10.0.0.20`), click **Probar SSH**, and hit **Guardar y escanear sesiones**.
4. Whenever you create new projects or TUI sessions on a remote server, hit **Reescanear** (or create new sessions directly from the Hub with **+ Nueva**).

---

## User Profiles & Access Control (RBAC)

Click the **Users / Perfiles** icon as `admin` to create accounts for teammates, QA, or assistants:

![Admin User Profiles and Granular Permission Matrix](./assets/users-management-demo.svg)

### Restricted User Sandbox & MCP Enforcement

Every restriction is enforced server-side across Web, SSE, REST, and `/mcp` — unassigned servers and folders never leak, read-only profiles get a locked view, and out-of-scope API/MCP calls are rejected immediately:

![Restricted User Sandbox View and MCP Enforcement](./assets/user-sandbox-view-demo.svg)

- **Super Admin (`admin`):** Full fleet visibility, live supervision across all team sessions, server onboarding, and user management.
- **Restricted Member (`member`):**
  - Choose **which servers** they can see.
  - Within each server, restrict to **specific project directories** (e.g. `/var/www/app`) or **individual session IDs**.
  - Toggle permissions per server: `canSendPrompt`, `canCreateSession`, `canApprovePermissions` (leave all off for pure read-only monitoring).
  - Issue or rotate a personal `ocu_...` **API Key** that enforces the exact same RBAC rules over REST and MCP.

### Live Team Activity & Admin Supervision

Because all Hub profiles, MCP clients, and terminal TUI users operate directly against the same underlying OpenCode V2 instances, `admin` users can monitor and assist ongoing team work in real time:

- **Fleet-wide live activity:** Whenever any teammate, assistant, or external agent runs an active turn, it immediately surfaces in the admin's **Fleet Inbox → Agents Working Now** and pulses in the server sidebar via the unified SSE stream (`/api/v1/events`), while newly created sessions appear in the server's session list.
- **Live session follow-along & intervention:** Opening an active session lets an admin watch tool calls and completed/updated message steps refresh automatically on SSE events, inspect the latest turn diff on demand, and step in at any moment to approve/reject a pending permission (for example, on hosts where `member` accounts have `canApprovePermissions: false`), send a steering prompt, switch the agent role, or interrupt execution.
- **Current scope & limitations:** Sessions are shared at the OpenCode instance level, so the Hub does **not** currently stamp or display *which* Hub username sent an individual prompt, maintain a per-user action audit log, or show live presence/typing indicators for connected teammates. Message history in an open chat refreshes automatically on OpenCode SSE lifecycle/text/tool events rather than rendering token-by-token character deltas.

---

## Unified MCP & OpenAPI Gateway

Connect external AI assistants or personal agents to orchestrate your fleet:

- **MCP Endpoint (JSON-RPC 2.0 over HTTP):** `POST http://<hub-host>:3880/mcp`
- **OpenAPI 3.1 Specification:** `GET http://<hub-host>:3880/api/v1/openapi.json`
- **Authentication:** `Authorization: Bearer <HUB_API_KEY or user ocu_... key>`

### Available MCP Tools

| Tool | Description |
| :--- | :--- |
| `hub_list_servers` | List allowed OpenCode servers with online status, version, latency, and counts. |
| `hub_inbox` | Unified attention inbox: pending permission requests, forms, and active sessions. |
| `hub_list_projects` | List allowed project directories on a target server. |
| `hub_list_sessions` | Search or list sessions on one server or across the entire fleet. |
| `hub_read_session` | Read recent messages, reasoning, and tool outputs from a session. |
| `hub_send_prompt` | Send a prompt/instruction to an existing OpenCode session. |
| `hub_create_session` | Start a new session in a server directory with a chosen agent/role (`build`, `dev`, `qa`, `arq`, etc.). |
| `hub_interrupt_session` | Interrupt an actively running turn. |
| `hub_reply_permission` | Approve (`once` / `always`) or `reject` a pending tool permission request. |
| `hub_get_diff` | Fetch the unified diff from a session's latest turn. |

---

## Configuration

Copy [`.env.example`](./.env.example) to `.env` if you want to customize ports, paths, or pre-seed secrets:

| Variable | Default | Description |
| :--- | :--- | :--- |
| `HUB_PORT` | `3880` | HTTP listen port |
| `HUB_HOST` | `0.0.0.0` | HTTP bind address |
| `HUB_DATA_DIR` | `./data` | Directory for `servers.json`, `users.json`, `hub-secrets.json`, and SSH keys |
| `HUB_PASSWORD` | *(auto-generated)* | Super Admin password |
| `HUB_API_KEY` | *(auto-generated)* | Super Admin Bearer token (`och_...`) |
| `HUB_SSH_KEY_PATH` | `./data/hub_ed25519` | SSH private key used for remote server tunnels |

---

## License

Released under the [MIT License](./LICENSE) — Copyright (c) 2026 Jhalmar ([@jhalmarm](https://github.com/jhalmarm)).
