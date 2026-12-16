# OpenCode Fleet Hub (Español)

[![License: MIT](https://img.shields.io/badge/License-MIT-10b981.svg)](./LICENSE)
[![OpenCode V2](https://img.shields.io/badge/OpenCode-v2.0%2B-38bdf8.svg)](https://opencode.ai)

> **Plano de control ligero y auto-hospedado para [OpenCode V2](https://opencode.ai) multi-servidor.**  
> Gestiona y orquesta todas tus sesiones vivas del TUI en múltiples servidores Linux vía túneles SSH automáticos — desde PC, móvil (PWA) o agentes externos (OpenAI, Claude, Grok, Hermes) con control de acceso granular por usuario (RBAC).

**[Pantallas Demo y Tour Visual →](./DEMO.md)** · *[Read in English →](./README.md)*

![OpenCode Fleet Hub — Bandeja de Flota y PWA Móvil](./assets/hero-demo.svg)

---

## Características principales

- **100% Sesiones nativas del TUI:** Lee y opera directamente sobre la API HTTP/SSE de cada instancia OpenCode V2. Toda sesión abierta por terminal aparece en vivo sin duplicar bases de datos.
- **Cero puertos expuestos en servidores remotos:** Se conecta mediante túneles SSH locales persistentes (`127.0.0.1`), leyendo automáticamente `~/.local/state/opencode/service.json` e iniciando `opencode service` si estaba detenido.
- **Alta guiada por SSH en 3 pasos + Reescaneo:** Genera su propio par de llaves `ed25519`, te entrega el comando exacto para autorizar el nodo remoto y escanea proyectos/sesiones con un clic.
- **Bandeja de Flota y PWA Móvil:** Aprueba o rechaza permisos pendientes con 1 toque, supervisa agentes trabajando en vivo y busca sesiones en toda tu red desde iOS, Android o escritorio.
- **Perfiles de usuario, RBAC granular y supervisión en vivo:** Mantén tu cuenta `admin` con visibilidad y control en tiempo real sobre lo que ejecutan los demás miembros del equipo en sus agentes/sesiones, y crea perfiles restringidos (con contraseña y API Key propia `ocu_...`) limitados a servidores, carpetas o sesiones puntuales.
- **Gateway MCP (`/mcp`) + OpenAPI 3.1 (`/api/v1/openapi.json`):** Conecta Hermes, ChatGPT, Claude o Grok para supervisar u operar tu flota respetando los permisos de cada API Key.

---

## Gestión de Usuarios, Permisos Granulares (RBAC) y Supervisión en Vivo

![Panel de Perfiles de Usuario y Matriz de Permisos](./assets/users-management-demo.svg)

![Vista aislada de usuario restringido y bloqueo en API/MCP](./assets/user-sandbox-view-demo.svg)

### Supervisión en vivo del equipo por parte del Administrador

Como todos los usuarios del Hub, clientes MCP y sesiones TUI trabajan directamente sobre las mismas instancias de OpenCode V2, un usuario `admin` puede supervisar e intervenir en tiempo real en el trabajo del equipo:

- **Actividad global en vivo:** Cuando cualquier miembro del equipo o asistente ejecuta un turno activo, este aparece automáticamente en **Bandeja de Flota → Agentes trabajando ahora** y pulsa en la barra lateral gracias al stream SSE unificado (`/api/v1/events`), mientras que las sesiones recién creadas se suman a la lista del servidor.
- **Seguimiento e intervención directa:** Al abrir cualquier sesión activa, el administrador ve actualizarse automáticamente los mensajes y llamadas a herramientas conforme avanzan los eventos SSE, puede consultar bajo demanda el diff del último turno y puede aprobar o rechazar permisos pendientes (por ejemplo, cuando un asistente no tiene `canApprovePermissions`), enviar instrucciones adicionales, cambiar el rol del agente o interrumpir la ejecución.
- **Alcance actual y limitaciones:** Las sesiones son compartidas a nivel de OpenCode; actualmente el Hub **no** etiqueta ni audita qué usuario del Hub envió cada mensaje individual, no muestra cursores/indicadores de quién está conectado o escribiendo antes de enviar, y refresca los mensajes por eventos SSE de progreso/herramientas/turno en lugar de pintar deltas carácter por carácter.

---

## Instalación rápida

### Con Docker Compose

```bash
git clone https://github.com/jhalmarm/opencode-fleet-hub.git
cd opencode-fleet-hub
docker compose up -d --build
cat data/hub-secrets.json
```

### Con Node.js (20+)

```bash
git clone https://github.com/jhalmarm/opencode-fleet-hub.git
cd opencode-fleet-hub
npm install
npm run build
npm start
```

Abre `http://localhost:3880` e inicia sesión como `admin` con el `hubPassword` generado en `data/hub-secrets.json`.

---

## Licencia

Distribuido bajo la [Licencia MIT](./LICENSE) — Copyright (c) 2026 Jhalmar ([@jhalmarm](https://github.com/jhalmarm)).
