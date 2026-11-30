'use strict'

const { z } = require('zod')
const { HOLIDAY_TYPES } = require('../../../db/models/holiday')

const dateSchema = z.string().refine((value) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T00:00:00.000Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
}, 'Must be a valid date (YYYY-MM-DD)')

const createHolidaySchema = z.object({
  date: dateSchema,
  name: z.string().trim().min(1).max(255),
  type: z.enum(HOLIDAY_TYPES).optional(),
  // Wajib untuk tipe LOKAL_PER_CABANG, di luar itu berarti berlaku semua cabang.
  branch_id: z.string().trim().min(1).nullable().optional(),
  status: z.boolean().optional()
})

const updateHolidaySchema = createHolidaySchema.partial().refine(
  (payload) => Object.keys(payload).length > 0,
  { message: 'At least one field must be provided' }
)

module.exports = { createHolidaySchema, updateHolidaySchema }
