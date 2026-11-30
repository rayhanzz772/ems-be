# Payroll API

All routes are under `/api/v1/payroll`, use the standard `api()` envelope, and require the JWT cookie plus a granular permission. Full OpenAPI paths are served at `/api-docs/openapi.json`.

## Prerequisites

1. Run migrations `20261130000001…00003` and seeders `20261130000001…00002`.
2. Fill `payroll_regulations` (see [`payroll-regulations.md`](./payroll-regulations.md)). Calculation is blocked until PPh 21 config exists.
3. Attendance summary for the payroll month must be `CLOSED` (`/api/v1/attendance/summaries/:id/close`).
4. Each employee needs an `ACTIVE` salary structure overlapping the period, with components assigned via `POST /structures/:id/components`.

## Permissions

| Key | Holder |
|---|---|
| `payroll.read`, `payroll.export` | HR, ADMIN |
| `payroll.config.manage` | ADMIN |
| `payroll.component.manage`, `payroll.structure.manage`, `payroll.period.manage` | HR, ADMIN |
| `payroll.run.create`, `payroll.run.approve`, `payroll.run.finalize`, `payroll.run.pay`, `payroll.run.void` | HR, ADMIN |
| `payroll.variable.manage`, `payroll.variable.approve` | HR, ADMIN |
| `payroll.payslip.read_self` | all roles |

Approval is permission-based, not role-name-based. Segregation of duties is enforced server-side: creator ≠ approver/finalizer and approver ≠ payer.

## Workflow

```
POST /runs/preview            → breakdown only, no writes (OPEN attendance allowed)
POST /runs/calculate          → DRAFT → CALCULATED, rows frozen
PATCH /runs/:id/submit        → CALCULATED → PENDING_APPROVAL
PATCH /runs/:id/approve       → PENDING_APPROVAL → APPROVED (creator cannot approve)
PATCH /runs/:id/reject        → PENDING_APPROVAL → REJECTED, reason required
PATCH /runs/:id/finalize      → APPROVED → FINALIZED (immutable)
PATCH /runs/:id/pay           → FINALIZED → PAID, records a payment row
PATCH /runs/:id/void          → VOIDED, reason required, rows kept
PATCH /runs/:id/reopen        → REOPENED, reason required, then recalculate
```

`POST /runs/:id/recalculate` is allowed only in `DRAFT`, `CALCULATED`, `REJECTED`, or `REOPENED`. Duplicate active runs for the same period are rejected with `409`. `payroll_items` and `payroll_item_lines` have no update or delete endpoint.

## Endpoint groups

- `GET/PUT /configurations…` — single global `DEFAULT` configuration (IDR, monthly, cutoff, overtime codes, late policy, rounding).
- `GET/POST/PUT/DELETE /regulations…` — versioned PPh 21/BPJS rules with source and effective date.
- `GET/POST/PUT/DELETE /components…` — salary components: `EARNING`/`DEDUCTION`, `FIXED`/`PERCENTAGE_OF_BASE`/`PER_HOUR`/`PER_DAY`/`VARIABLE`/`REGULATED`.
- `GET/POST/PUT /structures…`, `POST /structures/:id/components`, `GET /structures/:id/history` — effective-dated structures; overlapping ranges are rejected.
- `GET/POST/PUT/PATCH /periods…` — pay periods with `OPEN`/`CLOSED` status.
- `GET/POST/PATCH /variable-pay…` — approved one-off payments/deductions, each absorbed by at most one run.
- `GET /runs`, `GET /runs/:id/detail`, `GET /runs/:id/items`, `GET /runs/:id/export`, `GET /approvals`, `GET /payments`, `GET /records`.
- `GET /runs/:id/disbursement` — CSV for manual bank bulk transfer: employee code, name, bank name, account number, account holder, net pay. Only `FINALIZED`/`PAID` runs. Rekening comes from the item's `structure_snapshot`, so a changed bank account requires `reopen` + `recalculate`. Missing rekening returns `409` listing employee codes. Requires `payroll.export`. See [`payroll-fe-handoff.md`](./payroll-fe-handoff.md) for the FE implementation checklist.
- `GET /my-payslips`, `GET /my-history`, `GET /payslips/:id/detail`, `GET /payslips/:id/export?format=pdf|csv` — own data only. Another employee's payslip returns `404`.
- `GET /reports/summary?period=YYYY-MM`, `GET /reports/employee-history?employee_id=`, `GET /reports/export?type=gross|net|tax|bpjs|overtime|payment`.

## Calculation rules

- Gross = basic salary + all earnings (including overtime and holiday-worked hours).
- Deductions = tax + employee BPJS + percentage/fixed deductions + unpaid absence + unpaid leave + approved late deduction.
- Net = gross − deductions. Company BPJS is stored as its own line but excluded from net pay.
- Prorata uses effective working days from the closed attendance summary and structure/employment dates.
- All arithmetic uses integer cents; `DECIMAL(14,2)` in PostgreSQL. A run's totals equal the sum of its lines.
- Snapshots of structure, attendance, and regulations are stored on each item; later edits never change a finalized payslip.

## Failure modes

| Symptom | Cause / fix |
|---|---|
| `409 attendance period not closed` | Generate and close the attendance summary first. |
| `409 No PPh21/BPJS regulation is configured` | Create a regulation with authoritative values and source. |
| `409 No active salary structure` | Create an `ACTIVE` structure overlapping the period. |
| `409 An active payroll run already exists` | Recalculate the existing run or void it first. |
| `403 Creator cannot approve…` | Another authorised user must approve. |
| `404 Payslip not found` on own payslip | Only `FINALIZED`/`PAID` runs expose payslips. |
