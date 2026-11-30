'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')

const { buildDisbursementRows } = require('../src/modules/payroll/controller')

const item = (overrides = {}) => ({
  employee_id: 'emp-1',
  net_pay: '10250000.00',
  employee: { employee_code: 'EMP22', first_name: 'A', last_name: 'B' },
  structure_snapshot: {
    bank_name: 'BCA',
    bank_account_number: '1234567890',
    bank_account_holder: 'A B'
  },
  ...overrides
})

test('baris disbursement memakai rekening dari snapshot dan nominal rupiah', () => {
  const { rows, missing } = buildDisbursementRows([item()])
  assert.deepEqual(missing, [])
  assert.equal(rows.length, 1)
  assert.equal(rows[0].employee_code, 'EMP22')
  assert.equal(rows[0].name, 'A B')
  assert.equal(rows[0].bank_name, 'BCA')
  assert.equal(rows[0].bank_account_number, '1234567890')
  assert.equal(rows[0].bank_account_holder, 'A B')
  assert.equal(rows[0].net, 10250000)
})

test('rekening kosong ditandai per employee_code, bukan dibungkam', () => {
  const { rows, missing } = buildDisbursementRows([
    item(),
    item({
      employee_id: 'emp-2',
      employee: { employee_code: 'EMP23', first_name: 'C', last_name: 'D' },
      structure_snapshot: {}
    })
  ])
  assert.equal(rows.length, 1)
  assert.deepEqual(missing, ['EMP23'])
})
