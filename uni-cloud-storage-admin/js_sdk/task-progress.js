'use strict'

function numberOrZero(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : 0
}

function isCompletedSimpleUpload(task) {
  return Boolean(task && task.uploadMode === 'simple' && task.status === 'available')
}

export function taskProgressPercent(task) {
  if (isCompletedSimpleUpload(task)) return 100
  const totalParts = numberOrZero(task && task.totalParts)
  if (totalParts <= 0) return 0
  return Math.min(100, Math.round(numberOrZero(task && task.confirmedPartCount) / totalParts * 100))
}

export function taskProgressSummary(task) {
  const totalParts = numberOrZero(task && task.totalParts)
  const displayTotalParts = task && task.uploadMode === 'simple' ? Math.max(1, totalParts) : totalParts
  const confirmedParts = isCompletedSimpleUpload(task)
    ? displayTotalParts
    : numberOrZero(task && task.confirmedPartCount)
  return `${confirmedParts} / ${displayTotalParts}`
}

export function taskProgressTitle(task) {
  return task && task.uploadMode === 'simple' ? '单次直传确认进度' : '分片确认进度'
}

export function taskProgressMetricLabel(task) {
  return task && task.uploadMode === 'simple' ? '直传确认' : '已确认分片'
}
