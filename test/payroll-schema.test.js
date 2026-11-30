'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')

const schema = require('../src/modules/payroll/schema')
const { dateOnly } = require('../src/modules/payroll/service')
const { buildLineRows } = require('../src/modules/payroll/controller')

test('struktur gaji menolak effective_to sebelum effective_from', () => {
  const result = schema.createStructureSchema.safeParse({
    employee_id: 'emp-1',
    effective_from: '2026-11-10',
    effective_to: '2026-11-01',
    base_salary: 10000000
  })
  assert.equal(result.success, false)
})

test('run dengan scope EMPLOYEE_LIST wajib menyertakan employee_ids', () => {
  const result = schema.createRunSchema.safeParse({
    period_id: 'period-1',
    scope_type: 'EMPLOYEE_LIST'
  })
  assert.equal(result.success, false)
  const valid = schema.createRunSchema.safeParse({
    period_id: 'period-1',
    scope_type: 'EMPLOYEE_LIST',
    employee_ids: ['emp-1']
  })
  assert.equal(valid.success, true)
})

test('komponen hanya menerima tipe dan metode hitung yang dikenal', () => {
  assert.equal(schema.createComponentSchema.safeParse({
    code: 'X', name: 'X', type: 'EARNING', calculation_type: 'MAGIC'
  }).success, false)
  assert.equal(schema.createComponentSchema.safeParse({
    code: 'X', name: 'X', type: 'EARNING', calculation_type: 'PERCENTAGE_OF_BASE', value: 5, basis: 'GROSS'
  }).success, true)
})

test('regulasi menolak config kosong', () => {
  assert.equal(schema.createRegulationSchema.safeParse({
    kind: 'PPH21', effective_from: '2026-01-01', config: {}, source_label: 'This should be provided by admin'
  }).success, false)
})

test('penolakan variable pay wajib mencantumkan catatan', () => {
  assert.equal(schema.variableDecisionSchema.safeParse({ status: 'REJECTED' }).success, false)
  assert.equal(schema.variableDecisionSchema.safeParse({ status: 'APPROVED' }).success, true)
})

test('baris payroll_item_lines selalu membawa item_id', () => {
  const rows = buildLineRows('item-1', [{
    component_id: null,
    component_code: 'BASIC_SALARY',
    label: 'Basic Salary',
    side: 'EARNING',
    amount_cents: 100000000,
    quantity: 22,
    rate: '10000000.00',
    source: 'STRUCTURE',
    display_order: 0
  }])
  assert.equal(rows.length, 1)
  assert.equal(rows[0].item_id, 'item-1')
  assert.ok(rows[0].id)
  assert.equal(rows[0].amount, '1000000.00')
})

test('dateOnly menerima Date dan string tanpa memotong jadi nama hari', () => {
  assert.equal(dateOnly(new Date('2023-05-10T00:00:00.000Z')), '2023-05-10')
  assert.equal(dateOnly('2026-11-30'), '2026-11-30')
  assert.equal(dateOnly(null), null)
})

test('update schema menolak payload kosong', () => {
  assert.equal(schema.updateComponentSchema.safeParse({}).success, false)
  assert.equal(schema.updateRegulationSchema.safeParse({}).success, false)
})
