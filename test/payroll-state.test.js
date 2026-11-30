'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')

const {
  RUN_STATUS,
  assertRunTransition,
  assertPayslipOwnership,
  isEditable
} = require('../src/modules/payroll/state')

const base = {
  actorUserId: 'user-2',
  createdBy: 'user-1',
  approvedBy: 'user-3',
  reason: 'Verified by HR'
}

const steps = [
  ['DRAFT', 'calculate', 'CALCULATED'],
  ['CALCULATED', 'submit', 'PENDING_APPROVAL'],
  ['PENDING_APPROVAL', 'approve', 'APPROVED'],
  ['APPROVED', 'finalize', 'FINALIZED'],
  ['FINALIZED', 'pay', 'PAID']
]

test('alur persetujuan lengkap mengikuti status yang ditentukan', () => {
  for (const [from, action, to] of steps) {
    assert.equal(assertRunTransition({ ...base, from, action }), to)
  }
})

test('reject mengembalikan run ke DRAFT untuk dihitung ulang', () => {
  assert.equal(assertRunTransition({
    ...base, from: 'PENDING_APPROVAL', action: 'reject'
  }), RUN_STATUS.REJECTED)
  assert.equal(isEditable(RUN_STATUS.REJECTED), true)
})

test('pembuat tidak boleh menyetujui atau memfinalisasi runnya sendiri', () => {
  assert.throws(
    () => assertRunTransition({ ...base, from: 'PENDING_APPROVAL', action: 'approve', actorUserId: 'user-1' }),
    (err) => err.code === 403
  )
  assert.throws(
    () => assertRunTransition({ ...base, from: 'APPROVED', action: 'finalize', actorUserId: 'user-1' }),
    (err) => err.code === 403
  )
})

test('approver tidak boleh menandai lunas run yang disetujuinya', () => {
  assert.throws(
    () => assertRunTransition({ ...base, from: 'FINALIZED', action: 'pay', actorUserId: 'user-3' }),
    (err) => err.code === 403
  )
})

test('reject, void, dan reopen wajib alasan', () => {
  for (const [from, action] of [
    ['PENDING_APPROVAL', 'reject'], ['FINALIZED', 'void'], ['FINALIZED', 'reopen']
  ]) {
    assert.throws(
      () => assertRunTransition({ ...base, reason: '', from, action }),
      (err) => err.code === 400
    )
  }
})

test('payroll final tidak bisa dihitung ulang dan bersifat terminal setelah dibayar', () => {
  assert.equal(isEditable(RUN_STATUS.FINALIZED), false)
  assert.throws(
    () => assertRunTransition({ ...base, from: 'FINALIZED', action: 'calculate' }),
    (err) => err.code === 409
  )
  assert.throws(
    () => assertRunTransition({ ...base, from: 'PAID', action: 'reopen' }),
    (err) => err.code === 409
  )
})

test('reopen membuka jalur hitung ulang dengan jejak audit', () => {
  assert.equal(assertRunTransition({ ...base, from: 'FINALIZED', action: 'reopen' }), RUN_STATUS.REOPENED)
  assert.equal(assertRunTransition({
    ...base, from: 'REOPENED', action: 'calculate'
  }), RUN_STATUS.CALCULATED)
})

test('void mengubah status tetapi tidak menghapus baris', () => {
  assert.equal(assertRunTransition({ ...base, from: 'CALCULATED', action: 'void' }), RUN_STATUS.VOIDED)
})

test('slip gaji orang lain ditolak 404, bukan data kosong', () => {
  assert.equal(assertPayslipOwnership('emp-1', 'emp-1'), true)
  assert.throws(
    () => assertPayslipOwnership('emp-1', 'emp-2'),
    (err) => err.code === 404
  )
  assert.throws(
    () => assertPayslipOwnership(null, 'emp-2'),
    (err) => err.code === 403
  )
})
