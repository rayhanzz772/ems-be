'use strict'

const Controller = require('./controller')
const router = require('express').Router()
const authMiddleware = require('../../middleware/authMiddleware')
const requirePermission = require('../../middleware/permissionMiddleware')
const limiter = require('../../utils/limiter')

router.use(limiter)
router.use(authMiddleware)

router.get('/', requirePermission('holiday.read'), Controller.getHolidays)
router.get('/:id/detail', requirePermission('holiday.read'), Controller.getHolidayById)
router.post('/create', requirePermission('holiday.manage'), Controller.createHoliday)
router.put('/:id/update', requirePermission('holiday.manage'), Controller.updateHoliday)
router.delete('/:id/delete', requirePermission('holiday.manage'), Controller.deleteHoliday)

module.exports = router
