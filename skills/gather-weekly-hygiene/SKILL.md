---
name: gather-weekly-hygiene
description: Weekly studio hygiene audit in Gather MCP for ended schedules, overbooking, unassigned role placeholders, and upcoming time off.
---

# Gather Weekly Studio Hygiene Runbook

Follow this structured sequence (or invoke Gather's native `weekly-hygiene` MCP prompt) to clean up schedule drift without unexpected writes.

## 1. Gather Diagnostic Signals (Read-Only)

1. Run `gather_get_workspace_summary` for current-week utilization (`overbooked` and `underutilized` members). For role-specific or multi-week bench discovery, call `gather_find_available_capacity`.
2. Call `gather_list_projects` (default `ACTIVE` + `TENTATIVE`) and identify:
   - Active projects flagged `is_schedule_ended: true` (latest booking ended more than 7 days ago).
   - Active projects with zero upcoming allocations (`upcoming_allocation_count: 0`).
3. Call `gather_get_schedule` for the next 2–5 weeks to spot `>100%` overbookings and unfilled `unassigned_role` bookings.
4. Call `gather_list_time_off` for the upcoming 4 weeks so staffing changes respect vacations and studio holidays.

## 2. Present Findings & Confirm Item-by-Item

Group recommendations into concise action buckets:
- **Projects ready to archive** (`gather_update_project` → `status: "ARCHIVED"`)
- **Projects to pause/resume** (`gather_pause_project` / `gather_resume_project`)
- **Overbooked weeks to rebalance** (`gather_update_allocation` / `gather_create_allocation` with `dry_run: true` previews)
- **Open role placeholders & time-off overlaps** (`gather_update_allocation` / `gather_delete_allocation` with `dry_run: true` previews)

**Never** apply batch mutations silently. Present exact proposed changes and wait for confirmation (using `dry_run: true`, and passing `idempotency_key` on retryable writes and destructive deletes). Use `gather_pause_project`/`gather_resume_project` for real timeline-shifting pauses, and note Gather normalizes completed/closed projects to `ARCHIVED` and omits financials and private time-off notes.
