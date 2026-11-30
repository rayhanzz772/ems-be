'use strict'

const { HttpStatusCode } = require('axios')

/**
 * Mesin status payroll — murni, tanpa db. Dipakai controller dan diuji langsung.
 *
 * DRAFT → CALCULATED → PENDING_APPROVAL → APPROVED → FINALIZED → PAID
 *                              ↘ REJECTED → DRAFT (hitung ulang)
 * VOIDED dan REOPENED adalah jalur terkontrol: wajib alasan dan audit.
 */

const RUN_STATUS = {
  DRAFT: 'DRAFT',
  CALCULATED: 'CALCULATED',
  PENDING_APPROVAL: 'PENDING_APPROVAL',
  APPROVED: 'APPROVED',
  REJECTED: 'REJECTED',
  FINALIZED: 'FINALIZED',
  PAID: 'PAID',
  VOIDED: 'VOIDED',
  REOPENED: 'REOPENED'
}

const TRANSITIONS = {
  calculate: { from: ['DRAFT', 'CALCULATED', 'REJECTED', 'REOPENED'], to: RUN_STATUS.CALCULATED },
  submit: { from: ['CALCULATED'], to: RUN_STATUS.PENDING_APPROVAL },
  approve: { from: ['PENDING_APPROVAL'], to: RUN_STATUS.APPROVED },
  reject: { from: ['PENDING_APPROVAL'], to: RUN_STATUS.REJECTED },
  finalize: { from: ['APPROVED'], to: RUN_STATUS.FINALIZED },
  pay: { from: ['FINALIZED'], to: RUN_STATUS.PAID },
  void: { from: ['DRAFT', 'CALCULATED', 'PENDING_APPROVAL', 'APPROVED', 'FINALIZED'], to: RUN_STATUS.VOIDED },
  reopen: { from: ['APPROVED', 'FINALIZED'], to: RUN_STATUS.REOPENED }
}

const fail = (message, code = HttpStatusCode.Conflict) => {
  throw { code, message }
}

/**
 * Validasi satu transisi. Melempar object { code, message } bila ditolak.
 * Mengembalikan status tujuan bila diizinkan.
 */
const assertRunTransition = ({
  from,
  action,
  actorUserId,
  createdBy,
  approvedBy,
  reason = null
} = {}) => {
  const rule = TRANSITIONS[action]
  if (!rule) fail(`Unknown payroll action: ${action}`, HttpStatusCode.BadRequest)
  if (!rule.from.includes(from)) {
    fail(`Cannot ${action} a payroll run in status ${from || 'UNKNOWN'}`)
  }

  // Pemisahan tugas: pembuat tidak boleh menyetujui/menfinalisasi karyanya.
  if (['approve', 'finalize'].includes(action) && actorUserId && actorUserId === createdBy) {
    fail(`Creator cannot ${action} their own payroll run`, HttpStatusCode.Forbidden)
  }
  // Yang menandai lunas bukan approver yang sama.
  if (action === 'pay' && actorUserId && actorUserId === approvedBy) {
    fail('Approver cannot mark their own approved run as paid', HttpStatusCode.Forbidden)
  }
  if (['reject', 'void', 'reopen'].includes(action) && !String(reason || '').trim()) {
    fail(`${action} requires a reason`, HttpStatusCode.BadRequest)
  }
  return rule.to
}

/** Status yang masih boleh dihitung ulang (belum dikunci). */
const isEditable = (status) =>
  [RUN_STATUS.DRAFT, RUN_STATUS.CALCULATED, RUN_STATUS.REJECTED, RUN_STATUS.REOPENED].includes(status)

/** Gerbang IDOR untuk slip gaji: bukan miliknya → 404, bukan 200 kosong. */
const assertPayslipOwnership = (requesterEmployeeId, itemEmployeeId) => {
  if (!requesterEmployeeId) {
    fail('User is not linked to an employee record', HttpStatusCode.Forbidden)
  }
  if (requesterEmployeeId !== itemEmployeeId) {
    fail('Payslip not found', HttpStatusCode.NotFound)
  }
  return true
}

module.exports = {
  RUN_STATUS, TRANSITIONS, assertRunTransition, isEditable, assertPayslipOwnership
}
