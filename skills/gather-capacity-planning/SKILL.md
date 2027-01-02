---
name: gather-capacity-planning
description: Check creative team availability, weekly capacity, and project schedules, then preview and apply assignments safely with dry_run and idempotency_key via Gather MCP.
---

# Gather Capacity Planning

Use this workflow for studio capacity forecasting, staffing upcoming work, and timeline adjustments in Gather via MCP (`https://gatherplan.app/api/mcp`).

## 1. Establish Studio Pulse & Entities

1. Call `gather_get_workspace_summary` to inspect the workspace timezone, `today`, team `headcount`, `projects_by_status`, and current-week utilization (`overbooked` and `underutilized` members).
2. Resolve exact entity IDs before planning changes:
   - People: `gather_list_people` (note `weekly_capacity_hours`, `work_days`, `country_code`, and `role`)
   - Projects & phases: `gather_list_projects` or `gather_get_project`
   - Clients & roles: `gather_list_clients`, `gather_list_roles`
3. When any list returns `has_more: true`, paginate with `offset: next_offset` before concluding.

## 2. Forecast Capacity & Staff Projects

1. Use `gather_find_available_capacity` for bench availability discovery with `role`, `start_date`, `end_date`, and `min_free_hours_per_week` (`every_week` vs `average`).
2. Inspect individual or project timelines via `gather_get_schedule` (`person` or `project` filters unlock up to 52-week windows).
3. Account for holidays and time off with `gather_list_time_off` — both public statutory holidays (scoped by `country_code`) and custom studio closures reduce effective weekly capacity.

## 3. Execute Safe Writes (`dry_run` + `idempotency_key`)

- Always call `dry_run: true` first on write and destructive tools (`gather_create_allocation`, `gather_update_allocation`, `gather_delete_allocation`, `gather_pause_project`, `gather_resume_project`, `gather_create_phase`, `gather_delete_phase`, `gather_create_project`, `gather_create_time_off`, `gather_delete_time_off`, `gather_create_custom_holiday`, `gather_delete_custom_holiday`).
- Review any `overbooked` warnings (`>100%` weekly utilization) or schedule shifts with the user before re-running with `dry_run: false`.
- Include a stable `idempotency_key` on retryable creation/state-shift mutations AND on all 4 destructive delete tools (`gather_delete_allocation`, `gather_delete_phase`, `gather_delete_time_off`, `gather_delete_custom_holiday`) so network retries within 24 hours safely replay the original result (`idempotent_replay: true`) without duplicating bookings/projects or failing on already-deleted records.
- For placeholder staffing gaps before hiring, create allocations with `placeholder_role` and backfill once assigned (unassigned bookings appear under `unassigned_role` in `gather_get_schedule`).
- Use `gather_pause_project` and `gather_resume_project` for real pauses so open allocations and phases shift across working days cleanly; Gather normalizes completed/closed projects to `ARCHIVED` (`ACTIVE`, `TENTATIVE`, `PAUSED`, `ARCHIVED`).
- Boundary: Gather MCP omits financials (rates, margins, revenue, cost) and private time-off notes; never extrapolate or fabricate financial figures.
