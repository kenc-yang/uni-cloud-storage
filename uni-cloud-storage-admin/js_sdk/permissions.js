'use strict'

const PERMISSIONS = Object.freeze({
  DASHBOARD_READ: 'uni-cloud-storage.dashboard.read',
  PROVIDER_READ: 'uni-cloud-storage.provider.read',
  PROVIDER_WRITE: 'uni-cloud-storage.provider.write',
  PROVIDER_FORCE_DISABLE: 'uni-cloud-storage.provider.force-disable',
  ROUTE_READ: 'uni-cloud-storage.route.read',
  ROUTE_WRITE: 'uni-cloud-storage.route.write',
  FILE_READ: 'uni-cloud-storage.file.read',
  FILE_DELETE: 'uni-cloud-storage.file.delete',
  TASK_READ: 'uni-cloud-storage.task.read',
  TASK_CANCEL: 'uni-cloud-storage.task.cancel',
  CLEANUP_READ: 'uni-cloud-storage.cleanup.read',
  AUDIT_READ: 'uni-cloud-storage.audit.read'
})

export default PERMISSIONS
