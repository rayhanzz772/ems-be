'use strict'

const { z } = require('zod')

const dateSchema = z.string().refine((value) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T00:00:00.000Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
}, 'Must be a valid date (YYYY-MM-DD)')

const periodSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Period must be YYYY-MM')

const timeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/, 'Must be a time (HH:MM)')

const dateTimeSchema = z.string().refine((value) => !Number.isNaN(new Date(value).getTime()), 'Must be a valid ISO datetime')

const optionalText = (max) => z.string().trim().max(max).nullable().optional()
const idSchema = z.string().trim().min(1)

// --- shift ------------------------------------------------------------------

// Basis tanpa refine: zod v4 melarang .partial() pada objek yang sudah punya
// refinement, dan updateShiftSchema membutuhkan .partial().
const shiftFields = z.object({
  name: z.string().trim().min(1).max(255),
  code: z.string().trim().min(1).max(50),
  branch_id: idSchema.nullable().optional(),
  start_time: timeSchema,
  end_time: timeSchema,
  grace_minutes: z.number().int().min(0).max(240).optional(),
  crosses_midnight: z.boolean().optional(),
  work_days: z.array(z.number().int().min(1).max(7)).min(1).max(7).optional(),
  status: z.boolean().optional()
})

const startNotEqualToEnd = (payload) =>
  !(payload.start_time && payload.end_time && payload.start_time === payload.end_time)

const createShiftSchema = shiftFields.refine(startNotEqualToEnd, {
  path: ['end_time'],
  message: 'end_time must differ from start_time; a 24-hour shift is not supported'
})

const updateShiftSchema = shiftFields.partial()
  .refine((payload) => Object.keys(payload).length > 0, { message: 'At least one field must be provided' })
  .refine(startNotEqualToEnd, {
    path: ['end_time'],
    message: 'end_time must differ from start_time; a 24-hour shift is not supported'
  })

const assignShiftSchema = z.object({
  employee_id: idSchema,
  shift_id: idSchema,
  effective_from: dateSchema,
  effective_to: dateSchema.nullable().optional()
}).refine((payload) => !payload.effective_to || payload.effective_to >= payload.effective_from, {
  path: ['effective_to'],
  message: 'effective_to must be on or after effective_from'
})

// --- absensi diri -----------------------------------------------------------

// attendance_date TIDAK diterima dari klien: tanggal bisnis dihitung server dari
// tanggal mulai shift (pelajaran yang sama dengan duration_days cuti di Fase 2).
const checkSchema = z.object({
  note: optionalText(1000)
})

const correctLogSchema = z.object({
  check_in_at: dateTimeSchema.optional(),
  check_out_at: dateTimeSchema.nullable().optional(),
  check_in_note: optionalText(1000),
  check_out_note: optionalText(1000),
  reason: z.string().trim().min(1).max(1000)
})

// --- adjustment -------------------------------------------------------------

const ADJUSTMENT_TYPES = [
  'MISSING_PUNCH',
  'LATE_CLEAR',
  'EARLY_LEAVE_CLEAR',
  'OVERTIME',
  'WORK_FROM_ANYWHERE'
]

const createAdjustmentSchema = z.object({
  employee_id: idSchema.optional(),
  attendance_date: dateSchema,
  type: z.enum(ADJUSTMENT_TYPES),
  requested_from: dateTimeSchema.optional(),
  requested_to: dateTimeSchema.optional(),
  reason: z.string().trim().min(1).max(2000)
}).superRefine((payload, ctx) => {
  if (payload.type !== 'OVERTIME') return
  if (!payload.requested_from || !payload.requested_to) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'OVERTIME requires requested_from and requested_to' })
    return
  }
  if (new Date(payload.requested_to) <= new Date(payload.requested_from)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['requested_to'], message: 'requested_to must be after requested_from' })
  }
})

const decideAdjustmentSchema = z.object({
  status: z.enum(['APPROVED', 'REJECTED']),
  decision_note: z.string().trim().max(2000).optional()
})

// --- rekap ------------------------------------------------------------------

const generateSummarySchema = z.object({
  period: periodSchema,
  employee_id: idSchema.optional()
})

const closeSummarySchema = z.object({
  note: z.string().trim().max(2000).optional()
})

module.exports = {
  dateSchema,
  periodSchema,
  createShiftSchema,
  updateShiftSchema,
  assignShiftSchema,
  checkSchema,
  correctLogSchema,
  createAdjustmentSchema,
  decideAdjustmentSchema,
  generateSummarySchema,
  closeSummarySchema,
  ADJUSTMENT_TYPES
}
