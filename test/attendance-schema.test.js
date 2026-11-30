'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')

const {
  createShiftSchema,
  updateShiftSchema,
  assignShiftSchema,
  createAdjustmentSchema,
  periodSchema
} = require('../src/modules/attendance/schema')

const validShift = {
  name: 'Night', code: 'NGT', start_time: '22:00', end_time: '06:00', work_days: [1, 2, 3, 4, 5]
}

test('shift 24 jam ditolak: start_time sama dengan end_time', () => {
  assert.equal(createShiftSchema.safeParse(validShift).success, true)
  const result = createShiftSchema.safeParse({ ...validShift, end_time: '22:00' })
  assert.equal(result.success, false)
  assert.equal(result.error.issues[0].path[0], 'end_time')
})

test('update shift tetap menolak jam yang sama dan tetap butuh satu field', () => {
  assert.equal(updateShiftSchema.safeParse({ start_time: '20:00' }).success, true)
  assert.equal(updateShiftSchema.safeParse({}).success, false)
  assert.equal(
    updateShiftSchema.safeParse({ start_time: '22:00', end_time: '22:00' }).success,
    false
  )
})

test('work_days di luar 1..7 dan array kosong ditolak', () => {
  assert.equal(createShiftSchema.safeParse({ ...validShift, work_days: [8] }).success, false)
  assert.equal(createShiftSchema.safeParse({ ...validShift, work_days: [] }).success, false)
})

test('penugasan shift dengan rentang terbalik ditolak', () => {
  assert.equal(
    assignShiftSchema.safeParse({
      employee_id: 'e1', shift_id: 's1', effective_from: '2026-11-01', effective_to: '2026-10-01'
    }).success,
    false
  )
  assert.equal(
    assignShiftSchema.safeParse({ employee_id: 'e1', shift_id: 's1', effective_from: '2026-11-01' }).success,
    true
  )
})

test('OVERTIME wajib punya requested_from dan requested_to', () => {
  const base = { attendance_date: '2026-11-09', reason: 'Project cut-off' }
  assert.equal(createAdjustmentSchema.safeParse({ ...base, type: 'OVERTIME' }).success, false)
  assert.equal(createAdjustmentSchema.safeParse({ ...base, type: 'MISSING_PUNCH' }).success, true)
  assert.equal(
    createAdjustmentSchema.safeParse({
      ...base,
      type: 'OVERTIME',
      requested_from: '2026-11-09T17:00:00+07:00',
      requested_to: '2026-11-09T19:00:00+07:00'
    }).success,
    true
  )
  assert.equal(
    createAdjustmentSchema.safeParse({
      ...base,
      type: 'OVERTIME',
      requested_from: '2026-11-09T19:00:00+07:00',
      requested_to: '2026-11-09T17:00:00+07:00'
    }).success,
    false
  )
})

test('periode hanya menerima YYYY-MM yang nyata', () => {
  assert.equal(periodSchema.safeParse('2026-11').success, true)
  assert.equal(periodSchema.safeParse('2026-13').success, false)
  assert.equal(periodSchema.safeParse('2026-11-09').success, false)
})
