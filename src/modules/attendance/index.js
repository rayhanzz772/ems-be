'use strict'

const Controller = require('./controller')
const router = require('express').Router()
const authMiddleware = require('../../middleware/authMiddleware')
const requirePermission = require('../../middleware/permissionMiddleware')
const limiter = require('../../utils/limiter')

router.use(limiter)
router.use(authMiddleware)

router.get('/logs', requirePermission('attendance.read'), Controller.getAttendanceLogs)
router.get('/logs/:id/detail', requirePermission('attendance.read'), Controller.getAttendanceLogById)

// Self-service: karyawan biasa hanya punya read_self dan record_self.
router.post('/check-in', requirePermission('attendance.record_self'), Controller.checkIn)
router.post('/check-out', requirePermission('attendance.record_self'), Controller.checkOut)
router.get('/my', requirePermission('attendance.read_self'), Controller.getMyAttendance)

router.patch('/logs/:id/correct', requirePermission('attendance.update'), Controller.correctAttendanceLog)

router.post('/adjustments', requirePermission('attendance.adjust.request'), Controller.createAttendanceAdjustment)
router.get('/adjustments', requirePermission(['attendance.read', 'attendance.adjust.request']), Controller.getAttendanceAdjustments)
router.patch('/adjustments/:id/decision', requirePermission('attendance.adjust.decide'), Controller.decideAttendanceAdjustment)

router.get('/summaries', requirePermission('attendance.read'), Controller.getAttendanceSummaries)
router.get('/summaries/:id/detail', requirePermission('attendance.read'), Controller.getAttendanceSummaryById)
router.post('/summaries/generate', requirePermission('attendance.summary.close'), Controller.generateAttendanceSummaries)
router.patch('/summaries/:id/close', requirePermission('attendance.summary.close'), Controller.closeAttendanceSummary)

router.get('/reports/late', requirePermission('attendance.read'), Controller.reportLate)
router.get('/reports/summary-export', requirePermission('attendance.export'), Controller.exportSummary)

router.get('/shifts', requirePermission('shift.read'), Controller.getShifts)
router.post('/shifts/create', requirePermission('shift.create'), Controller.createShift)
router.put('/shifts/:id/update', requirePermission('shift.update'), Controller.updateShift)
router.delete('/shifts/:id/delete', requirePermission('shift.delete'), Controller.deleteShift)
router.get('/employee-shifts', requirePermission('shift.read'), Controller.getEmployeeShifts)
router.post('/employee-shifts/assign', requirePermission('shift.assign'), Controller.assignEmployeeShift)

module.exports = router
