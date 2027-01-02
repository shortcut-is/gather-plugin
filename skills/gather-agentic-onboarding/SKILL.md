---
name: gather-agentic-onboarding
description: Autonomously spin up a provisional Gather creative studio workspace via /auth.md, populate roles, team members, clients, projects, and weekly allocations over MCP, and deliver a claim link.
---

# Gather Autonomous Studio Onboarding

Use this skill when a user wants to create and populate a new Gather studio workspace directly from an AI conversation without signing up in the browser first.

## 1. Provision a Provisional Studio

Read https://gatherplan.app/auth.md and call `POST https://gatherplan.app/api/agent-auth/register`:
- Pass `studio_name`, `agent_name`, `timezone` (IANA), and `locale` (`en` or `es`).
- Save `access_token` (`gth_agt_...`), `mcp_endpoint`, `claim_url`, and `claim_code`.

## 2. Populate Studio Over MCP

Send authenticated Streamable HTTP requests to `https://gatherplan.app/api/mcp` with `Authorization: Bearer <access_token>`:
1. Create studio roles with `gather_create_role`.
2. Add team members (including capacities and work days) with `gather_create_person`.
3. Create clients with `gather_create_client` and projects with `gather_create_project`.
4. Book weekly schedules or open role placeholders with `gather_create_allocation`.

## 3. Hand Over the Claim Link

Return a concise summary of what was created and share both `claim_url` and `claim_code` so the human owner can sign in once to claim permanent ownership (starting a 7-day Studio Preview).
