# Payroll regulation configuration

Payroll never invents a tax rate, PTKP value, BPJS percentage, or threshold. All numbers live in `payroll_regulations`, one version per `kind` and `effective_from`, created through `POST /api/v1/payroll/regulations` with `payroll.config.manage`.

The engine selects the latest version with `effective_from <= period.end_date`, then freezes that config into every `payroll_item` (`regulations_snapshot`). Changing a regulation never changes an existing payslip.

**Before calculation:** seed at least one version for `PPH21`. If a `REGULATED` component exists and no regulation is configured, `/payroll/runs/calculate` fails with `409` and no rows are written. An empty config is rejected by the schema.

## `PPH21` — TER method

```json
{
  "method": "TER",
  "tables": [
    {
      "npwp": true,
      "brackets": [
        { "up_to": 5000000, "rate": 0 },
        { "up_to": null, "rate": 5 }
      ]
    },
    {
      "npwp": false,
      "brackets": [
        { "up_to": 5000000, "rate": 0 },
        { "up_to": null, "rate": 10 }
      ]
    }
  ]
}
```

- `up_to` is the monthly taxable income ceiling in rupiah; `null` means no ceiling.
- `rate` is a percentage number (`5` = 5%), not a fraction.
- The `npwp` flag is read from `salary_structures.has_npwp`. Default `true`.
- Tax base = taxable earnings − employee BPJS deductions.
- Values above are illustrative structure only. Fill them from the authoritative regulation and record the source in `source_label` / `source_url`.

## `PPH21` — GROSS method

```json
{
  "method": "GROSS",
  "ptkp_annual": "54000000",
  "no_npwp_multiplier": 2,
  "progressive": [
    { "up_to": "60000000", "rate": 0 },
    { "up_to": "300000000", "rate": 5 },
    { "up_to": null, "rate": 15 }
  ]
}
```

- Annual gross = monthly taxable base × 12; minus `ptkp_annual`; progressive brackets applied; result × `no_npwp_multiplier` (when `has_npwp` is false) ÷ 12.
- Amounts are strings to avoid JSON float precision; rates are percentage numbers.

## `BPJS`

```json
{
  "schemes": [
    { "code": "KESEHATAN", "employee_percentage": 1, "company_percentage": 2, "salary_basis": "BASE", "cap": "12000000" },
    { "code": "JHT", "employee_percentage": 2, "company_percentage": 3.7, "salary_basis": "BASE", "cap": null }
  ]
}
```

- Employee share becomes a `DEDUCTION` line; company share becomes a separate `COMPANY` line and never enters net pay.
- `cap` is a monthly salary ceiling in rupiah; `null` means uncapped.
- `salary_basis` currently accepts `BASE` only; `GROSS` is reserved and currently resolves to the same base. Do not encode unapproved schemes.

## Documented assumptions

1. One company, one currency (IDR), Asia/Jakarta. No conversion, no per-branch tax rules.
2. Prorata denominator is `attendance_summaries.work_days` (effective working days, holidays removed), not calendar days.
3. Paid leave does not reduce pay. Approved leave types with `requires_balance = false` are treated as unpaid unless `payroll_configurations.unpaid_leave_type_codes` lists the leave type names explicitly.
4. Overtime comes from closed attendance summaries (`overtime_hours`, `holiday_worked_hours`). The hourly rate comes from a `PER_HOUR` component. Missing rate → warning, no payment. No built-in multiplier.
5. Money arithmetic uses integer cents; rounding mode from `payroll_configurations.rounding_mode`.
6. PPh 21 and BPJS use the configuration version effective on the period end date. The company-side BPJS is stored but not deducted from employee net pay.
7. NPWP status lives on the salary structure, not the employee master. If your HR data does not track it, leave the default `true` and supply only the `npwp: true` table.
