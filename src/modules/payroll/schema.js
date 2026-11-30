'use strict'

const { z } = require('zod')

const dateSchema = z.string().refine((value) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T00:00:00.000Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
}, 'Must be a valid date (YYYY-MM-DD)')

const idSchema = z.string().trim().min(1)
const text = (max) => z.string().trim().max(max)
const money = z.number().finite().min(0)
const reason = z.string().trim().min(1).max(2000)
const optionalReason = reason.nullable().optional()
const nonEmpty = (schema) => schema.refine(
  (payload) => Object.keys(payload).length > 0,
  { message: 'At least one field must be provided' }
)

// --- konfigurasi & regulasi --------------------------------------------------

const configFields = {
  name: z.string().trim().min(1).max(100),
  pay_frequency: z.enum(['MONTHLY', 'WEEKLY', 'DAILY']),
  cutoff_day: z.number().int().min(1).max(31),
  currency: z.string().trim().length(3),
  standard_working_hours: z.number().finite().min(1).max(24),
  working_days: z.array(z.number().int().min(1).max(7)).min(1).max(7),
  overtime_enabled: z.boolean(),
  overtime_component_code: z.string().trim().min(1).max(50),
  holiday_overtime_component_code: z.string().trim().min(1).max(50),
  unpaid_leave_component_code: z.string().trim().min(1).max(50),
  unpaid_leave_type_codes: z.array(z.string().trim().min(1)).nullable(),
  enable_late_deduction: z.boolean(),
  late_deduction_per_minute: money.nullable(),
  rounding_mode: z.enum(['HALF_UP', 'HALF_EVEN']),
  status: z.boolean()
}

const createConfigurationSchema = z.object(configFields)
const updateConfigurationSchema = nonEmpty(z.object(configFields).partial())

const regulationConfigSchema = z.record(z.string(), z.unknown()).refine(
  (value) => Object.keys(value).length > 0,
  { message: 'config must not be empty' }
)

const createRegulationSchema = z.object({
  kind: z.enum(['PPH21', 'BPJS']),
  effective_from: dateSchema,
  // Engine tidak tahu tarif; kontraknya didokumentasikan di
  // docs/payroll-regulations.md. Validasi bentuk dasar terjadi di sini.
  config: regulationConfigSchema,
  source_label: z.string().trim().min(1).max(255),
  source_url: z.string().trim().max(1000).nullable().optional(),
  note: text(5000).nullable().optional(),
  status: z.boolean().optional()
})

const updateRegulationSchema = nonEmpty(z.object({
  effective_from: dateSchema,
  config: regulationConfigSchema,
  source_label: z.string().trim().min(1).max(255),
  source_url: z.string().trim().max(1000).nullable(),
  note: text(5000).nullable(),
  status: z.boolean()
}).partial())

// --- komponen & struktur -----------------------------------------------------

const COMPONENT_TYPES = ['EARNING', 'DEDUCTION']
const CALCULATION_TYPES = ['FIXED', 'PERCENTAGE_OF_BASE', 'PER_HOUR', 'PER_DAY', 'VARIABLE', 'REGULATED']

const componentFields = {
  code: z.string().trim().min(1).max(50),
  name: z.string().trim().min(1).max(255),
  type: z.enum(COMPONENT_TYPES),
  calculation_type: z.enum(CALCULATION_TYPES),
  value: money.nullable(),
  basis: z.enum(['BASE', 'GROSS']).nullable(),
  is_taxable: z.boolean(),
  bpjs_scheme: z.string().trim().max(30).nullable(),
  bpjs_borne_by: z.enum(['EMPLOYEE', 'COMPANY', 'BOTH']).nullable(),
  bpjs_percentage: z.number().finite().min(0).max(100).nullable(),
  display_order: z.number().int().min(0),
  status: z.boolean()
}

const createComponentSchema = z.object({
  ...componentFields,
  value: componentFields.value.optional(),
  basis: componentFields.basis.optional(),
  is_taxable: componentFields.is_taxable.optional(),
  bpjs_scheme: componentFields.bpjs_scheme.optional(),
  bpjs_borne_by: componentFields.bpjs_borne_by.optional(),
  bpjs_percentage: componentFields.bpjs_percentage.optional(),
  display_order: componentFields.display_order.optional(),
  status: componentFields.status.optional()
})

const updateComponentSchema = nonEmpty(z.object(componentFields).partial())

const structureFields = {
  employee_id: idSchema,
  effective_from: dateSchema,
  effective_to: dateSchema.nullable(),
  base_salary: money,
  currency: z.string().trim().length(3),
  pay_frequency: z.enum(['MONTHLY', 'WEEKLY', 'DAILY']),
  has_npwp: z.boolean(),
  status: z.enum(['DRAFT', 'ACTIVE', 'ARCHIVED']),
  bank_name: text(255).nullable(),
  bank_account_number: text(255).nullable(),
  bank_account_holder: text(255).nullable()
}

const createStructureSchema = z.object({
  ...structureFields,
  effective_to: structureFields.effective_to.optional(),
  currency: structureFields.currency.optional(),
  pay_frequency: structureFields.pay_frequency.optional(),
  has_npwp: structureFields.has_npwp.optional(),
  status: structureFields.status.optional(),
  bank_name: structureFields.bank_name.optional(),
  bank_account_number: structureFields.bank_account_number.optional(),
  bank_account_holder: structureFields.bank_account_holder.optional()
}).refine((payload) => !payload.effective_to || payload.effective_to >= payload.effective_from, {
  path: ['effective_to'],
  message: 'effective_to must be on or after effective_from'
})

const updateStructureSchema = nonEmpty(z.object({
  effective_from: dateSchema,
  effective_to: dateSchema.nullable(),
  base_salary: money,
  currency: z.string().trim().length(3),
  pay_frequency: z.enum(['MONTHLY', 'WEEKLY', 'DAILY']),
  has_npwp: z.boolean(),
  status: z.enum(['DRAFT', 'ACTIVE', 'ARCHIVED']),
  bank_name: text(255).nullable(),
  bank_account_number: text(255).nullable(),
  bank_account_holder: text(255).nullable()
}).partial()).refine(
  (payload) => !payload.effective_to || !payload.effective_from || payload.effective_to >= payload.effective_from,
  { path: ['effective_to'], message: 'effective_to must be on or after effective_from' }
)

const assignComponentsSchema = z.object({
  components: z.array(z.object({
    component_id: idSchema,
    value_override: money.nullable().optional()
  })).min(1).max(100)
}).superRefine((payload, ctx) => {
  const seen = new Set()
  for (const [index, row] of payload.components.entries()) {
    if (seen.has(row.component_id)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['components', index, 'component_id'],
        message: 'Duplicate component_id'
      })
    }
    seen.add(row.component_id)
  }
})

// --- periode, run, workflow --------------------------------------------------

const periodFields = {
  name: z.string().trim().min(1).max(100),
  start_date: dateSchema,
  end_date: dateSchema,
  pay_date: dateSchema,
  note: text(2000).nullable()
}

const createPeriodSchema = z.object({
  ...periodFields,
  note: periodFields.note.optional()
}).refine((payload) => payload.end_date >= payload.start_date, {
  path: ['end_date'],
  message: 'end_date must be on or after start_date'
})

const updatePeriodSchema = nonEmpty(z.object(periodFields).partial())

const SCOPE_TYPES = ['ALL', 'BRANCH', 'DEPARTMENT', 'EMPLOYEE_LIST']

const createRunSchema = z.object({
  period_id: idSchema,
  scope_type: z.enum(SCOPE_TYPES).optional(),
  scope_value: z.string().trim().max(255).nullable().optional(),
  employee_ids: z.array(idSchema).max(500).optional(),
  notes: text(2000).nullable().optional()
}).superRefine((payload, ctx) => {
  const needsValue = ['BRANCH', 'DEPARTMENT', 'EMPLOYEE_LIST'].includes(payload.scope_type)
  if (needsValue && !payload.scope_value && !payload.employee_ids?.length) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['scope_value'],
      message: 'scope_value or employee_ids is required for this scope_type'
    })
  }
})

const submitSchema = z.object({ note: optionalReason })
const approveSchema = z.object({ note: optionalReason })
const decisionSchema = z.object({ reason, note: optionalReason })
const finalizeSchema = z.object({ note: optionalReason })

const paySchema = z.object({
  payment_date: dateSchema,
  payment_method: z.string().trim().min(1).max(50),
  bank_reference: text(255).nullable().optional(),
  note: text(2000).nullable().optional()
})

const recalculateSchema = z.object({
  employee_ids: z.array(idSchema).max(500).optional(),
  note: optionalReason
})

const variablePaySchema = z.object({
  employee_id: idSchema,
  period_id: idSchema,
  component_id: idSchema.nullable().optional(),
  type: z.enum(['BONUS', 'COMMISSION', 'REIMBURSEMENT', 'ALLOWANCE_ADHOC', 'PENALTY', 'OTHER_DEDUCTION', 'OTHER_EARNING']),
  amount: money,
  quantity: z.number().finite().min(0).nullable().optional(),
  note: text(2000).nullable().optional()
})

const variableDecisionSchema = z.object({
  status: z.enum(['APPROVED', 'REJECTED']),
  note: optionalReason
}).superRefine((payload, ctx) => {
  if (payload.status === 'REJECTED' && !String(payload.note || '').trim()) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['note'],
      message: 'note is required when rejecting variable pay'
    })
  }
})

module.exports = {
  dateSchema,
  periodSchema: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Period must be YYYY-MM'),
  idSchema,
  createConfigurationSchema,
  updateConfigurationSchema,
  createRegulationSchema,
  updateRegulationSchema,
  createComponentSchema,
  updateComponentSchema,
  createStructureSchema,
  updateStructureSchema,
  assignComponentsSchema,
  createPeriodSchema,
  updatePeriodSchema,
  createRunSchema,
  submitSchema,
  approveSchema,
  decisionSchema,
  finalizeSchema,
  paySchema,
  recalculateSchema,
  variablePaySchema,
  variableDecisionSchema,
  COMPONENT_TYPES,
  CALCULATION_TYPES,
  SCOPE_TYPES
}
