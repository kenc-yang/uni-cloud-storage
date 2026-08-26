'use strict'

const { ERROR_CODES, TASK_STATES } = require('../contracts/constants')
const { StorageError } = require('../contracts/errors')

const TRANSITIONS = Object.freeze({
  [TASK_STATES.CREATED]: Object.freeze({
    authorize: TASK_STATES.AUTHORIZED,
    cancel: TASK_STATES.CANCELLED,
    expire: TASK_STATES.EXPIRED
  }),
  [TASK_STATES.AUTHORIZED]: Object.freeze({
    start: TASK_STATES.UPLOADING,
    cancel: TASK_STATES.CANCELLED,
    expire: TASK_STATES.EXPIRED
  }),
  [TASK_STATES.UPLOADING]: Object.freeze({
    pause: TASK_STATES.PAUSED,
    wait_network: TASK_STATES.WAITING_NETWORK,
    complete_parts: TASK_STATES.COMPLETING,
    fail: TASK_STATES.FAILED,
    cancel: TASK_STATES.CANCELLED,
    expire: TASK_STATES.EXPIRED
  }),
  [TASK_STATES.WAITING_NETWORK]: Object.freeze({
    resume: TASK_STATES.UPLOADING,
    cancel: TASK_STATES.CANCELLED,
    expire: TASK_STATES.EXPIRED
  }),
  [TASK_STATES.PAUSED]: Object.freeze({
    resume: TASK_STATES.UPLOADING,
    cancel: TASK_STATES.CANCELLED,
    expire: TASK_STATES.EXPIRED
  }),
  [TASK_STATES.FAILED]: Object.freeze({
    retry: TASK_STATES.UPLOADING,
    cancel: TASK_STATES.CANCELLED,
    expire: TASK_STATES.EXPIRED
  }),
  [TASK_STATES.COMPLETING]: Object.freeze({
    verify: TASK_STATES.AVAILABLE,
    fail: TASK_STATES.FAILED
  }),
  [TASK_STATES.AVAILABLE]: Object.freeze({}),
  [TASK_STATES.CANCELLED]: Object.freeze({}),
  [TASK_STATES.EXPIRED]: Object.freeze({})
})

function transitionTask(current, event) {
  const stateTransitions = Object.prototype.hasOwnProperty.call(TRANSITIONS, current)
    ? TRANSITIONS[current]
    : undefined

  if (!stateTransitions || !Object.prototype.hasOwnProperty.call(stateTransitions, event)) {
    throw new StorageError(
      ERROR_CODES.TASK_STATE_INVALID,
      'Task transition is not allowed',
      false,
      { current, event }
    )
  }

  return stateTransitions[event]
}

module.exports = {
  transitionTask
}
