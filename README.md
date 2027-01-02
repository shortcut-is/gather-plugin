# Gather MCP Plugin (`shortcut-is/gather-plugin`)

Cross-platform plugin bundle connecting **Antigravity (AGY)**, **Claude Code**, **OpenAI Codex**, and **Cursor** to Gather's hosted Streamable HTTP MCP server (`https://gatherplan.app/api/mcp`) with zero-secret **OAuth 2.1 + PKCE**.

## Features

<!-- BEGIN:CONTRACT_FEATURES -->
- **27 Studio Planning Tools (`v1.4.1`)**: Schedule & capacity · People & roles · Projects, phases, and milestones · Clients · Time off & holidays.
<!-- END:CONTRACT_FEATURES -->
- **Native MCP Prompts**: `weekly-hygiene`, `capacity-check`, and `staff-project`.
- **Interactive SEP-1865 MCP App (`ui://gather/schedule-preview.html`)**: Renders inline studio utilization cards and weekly schedule heatmaps in supporting hosts.
- **On-Demand Skills & Self-Describing MCP Guardrails**: `gather-capacity-planning`, `gather-weekly-hygiene`, and `gather-agentic-onboarding` (operational guardrails live in MCP `instructions`, typed tool schemas, and skills rather than always-on global rules).
- **OAuth 2.1 + PKCE (`S256`) & Dynamic Client Registration**: Automatic browser sign-in with workspace studio selector and live Gather role permission enforcement (`VIEWER` read-only, `SCHEDULER` resourcing/projects, `ADMIN` full workspace administration including roles, people, capacity, and custom studio holidays).

---

## Quick Install (Zero-Secret OAuth 2.1)

### Claude Code (Plugin Marketplace)
```bash
/plugin marketplace add shortcut-is/gather-plugin
/plugin install gather@shortcut-gather
```
Or add the HTTP server directly:
```bash
claude mcp add --transport http gather https://gatherplan.app/api/mcp
```

### Antigravity (AGY)
Install from the Antigravity Plugins UI or symlink/install this repository (`plugin.json` + `mcp_config.json`).

### OpenAI Codex
```bash
codex mcp add gather --url https://gatherplan.app/api/mcp
```
Plugin manifest available at `.codex-plugin/plugin.json` (with `codex/plugin.json` preserved for compatibility).

### Cursor
Add to `.cursor/mcp.json` or `~/.cursor/mcp.json`:
```json
{
  "mcpServers": {
    "gather": {
      "url": "https://gatherplan.app/api/mcp"
    }
  }
}
```

---

## Validation

Run the repository manifest validator before releasing:

```bash
node scripts/validate.mjs
```

## OAuth 2.1 vs API Keys

<!-- BEGIN:CONTRACT_AUTH -->
- **Interactive AI Clients (Recommended)**: Use **OAuth 2.1**. Connect with only `https://gatherplan.app/api/mcp`; Gather automatically advertises RFC 9728 / RFC 8414 discovery metadata, registers your client via RFC 7591, opens `/oauth/authorize` for studio & scope approval, and attributes every action to your Gather member account. Manage or revoke your connected apps anytime in **Settings -> You -> Sessions -> Connected AI apps** (workspace admins can also review workspace-wide connections under **Settings -> Workspace -> API & Agents**).
- **Headless Automation / CI**: Workspace Admins on **Studio and Scale** plans can still create scoped `gth_live_…` Workspace API keys under **Settings -> Workspace -> API & Agents -> API keys** (`read`, `schedule:write`, `projects:write`).
<!-- END:CONTRACT_AUTH -->

## Security & Data Boundary

- Gather MCP never exposes billing rates, hourly cost rates, target margins, sold revenue/budget, or private time-off notes.
- Write and destructive delete tools support `dry_run: true` previews and 24-hour retry deduplication via `idempotency_key`.
- Security Policy: [SECURITY.md](SECURITY.md)
- Privacy Policy: https://gatherplan.app/privacy · Terms of Service: https://gatherplan.app/terms

## License

MIT — Shortcut (Toma El Atajo SAPI de CV)
