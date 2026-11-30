'use strict'

const Controller = require('./controller')
const router = require('express').Router()
const authMiddleware = require('../../middleware/authMiddleware')
const requirePermission = require('../../middleware/permissionMiddleware')
const limiter = require('../../utils/limiter')

router.use(limiter)
router.use(authMiddleware)

// --- konfigurasi & regulasi -------------------------------------------------
router.get('/configurations', requirePermission(['payroll.config.manage', 'payroll.read']), Controller.getConfigurations)
router.get('/configurations/:id/detail', requirePermission(['payroll.config.manage', 'payroll.read']), Controller.getConfigurationById)
router.put('/configurations/:id/update', requirePermission('payroll.config.manage'), Controller.updateConfiguration)

router.get('/regulations', requirePermission(['payroll.config.manage', 'payroll.read']), Controller.getRegulations)
router.post('/regulations/create', requirePermission('payroll.config.manage'), Controller.createRegulation)
router.put('/regulations/:id/update', requirePermission('payroll.config.manage'), Controller.updateRegulation)
router.delete('/regulations/:id/delete', requirePermission('payroll.config.manage'), Controller.deleteRegulation)

// --- komponen & struktur gaji ------------------------------------------------
router.get('/components', requirePermission('payroll.read'), Controller.getComponents)
router.get('/components/:id/detail', requirePermission('payroll.read'), Controller.getComponentById)
router.post('/components/create', requirePermission('payroll.component.manage'), Controller.createComponent)
router.put('/components/:id/update', requirePermission('payroll.component.manage'), Controller.updateComponent)
router.delete('/components/:id/delete', requirePermission('payroll.component.manage'), Controller.deleteComponent)

router.get('/structures', requirePermission('payroll.read'), Controller.getStructures)
router.get('/structures/:id/detail', requirePermission('payroll.read'), Controller.getStructureById)
router.get('/structures/:id/history', requirePermission('payroll.read'), Controller.getStructureHistory)
router.post('/structures/create', requirePermission('payroll.structure.manage'), Controller.createStructure)
router.put('/structures/:id/update', requirePermission('payroll.structure.manage'), Controller.updateStructure)
router.post('/structures/:id/components', requirePermission('payroll.structure.manage'), Controller.assignStructureComponents)

// --- periode & variable pay --------------------------------------------------
router.get('/periods', requirePermission('payroll.read'), Controller.getPeriods)
router.get('/periods/:id/detail', requirePermission('payroll.read'), Controller.getPeriodById)
router.post('/periods/create', requirePermission('payroll.period.manage'), Controller.createPeriod)
router.put('/periods/:id/update', requirePermission('payroll.period.manage'), Controller.updatePeriod)
router.patch('/periods/:id/status', requirePermission('payroll.period.manage'), Controller.updatePeriodStatus)

router.get('/variable-pay', requirePermission('payroll.read'), Controller.getVariablePay)
router.post('/variable-pay/create', requirePermission('payroll.variable.manage'), Controller.createVariablePay)
router.patch('/variable-pay/:id/decision', requirePermission('payroll.variable.approve'), Controller.decideVariablePay)

// --- run & workflow ----------------------------------------------------------
router.post('/runs/preview', requirePermission('payroll.run.create'), Controller.previewRun)
router.post('/runs/calculate', requirePermission('payroll.run.create'), Controller.calculateRun)
router.get('/runs', requirePermission('payroll.read'), Controller.getRuns)
router.get('/runs/:id/detail', requirePermission('payroll.read'), Controller.getRunById)
router.get('/runs/:id/items', requirePermission('payroll.read'), Controller.getRunItems)
router.get('/runs/:id/export', requirePermission('payroll.export'), Controller.exportRun)
router.get('/runs/:id/disbursement', requirePermission('payroll.export'), Controller.exportDisbursement)
router.post('/runs/:id/recalculate', requirePermission('payroll.run.create'), Controller.recalculateRun)
router.patch('/runs/:id/submit', requirePermission('payroll.run.create'), Controller.submitRun)
router.patch('/runs/:id/approve', requirePermission('payroll.run.approve'), Controller.approveRun)
router.patch('/runs/:id/reject', requirePermission('payroll.run.approve'), Controller.rejectRun)
router.patch('/runs/:id/finalize', requirePermission('payroll.run.finalize'), Controller.finalizeRun)
router.patch('/runs/:id/pay', requirePermission('payroll.run.pay'), Controller.payRun)
router.patch('/runs/:id/void', requirePermission('payroll.run.void'), Controller.voidRun)
router.patch('/runs/:id/reopen', requirePermission('payroll.run.reopen'), Controller.reopenRun)

router.get('/approvals', requirePermission('payroll.read'), Controller.getApprovals)
router.get('/payments', requirePermission('payroll.read'), Controller.getPayments)

// --- catatan & slip gaji -----------------------------------------------------
router.get('/records', requirePermission('payroll.read'), Controller.getRecords)
router.get('/records/:id/detail', requirePermission('payroll.read'), Controller.getRecordById)

router.get('/my-history', requirePermission('payroll.payslip.read_self'), Controller.getMyHistory)
router.get('/my-payslips', requirePermission('payroll.payslip.read_self'), Controller.getMyPayslips)
router.get('/payslips/:id/detail', requirePermission('payroll.payslip.read_self'), Controller.getPayslipById)
router.get('/payslips/:id/export', requirePermission('payroll.payslip.read_self'), Controller.exportPayslip)

// --- laporan -----------------------------------------------------------------
router.get('/reports/summary', requirePermission('payroll.read'), Controller.getSummaryReport)
router.get('/reports/employee-history', requirePermission(['payroll.read', 'payroll.payslip.read_self']), Controller.getEmployeeHistory)
router.get('/reports/export', requirePermission('payroll.export'), Controller.exportReport)

module.exports = router
