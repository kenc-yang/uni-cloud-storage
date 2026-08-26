'use strict'

const { StorageError } = require('../contracts/errors')

const SCENE_ID_PATTERN = /^[a-z][a-z0-9._-]{1,63}$/
const DEFAULT_SCENES = Object.freeze([
  Object.freeze({
    id: 'default',
    name: '默认业务文件',
    description: '兼容未单独划分业务场景的通用上传。正式项目建议替换为更明确的场景。',
    enabled: true
  })
])

function invalid() {
  return new StorageError('CONFIG_INVALID', 'Storage scene catalog is invalid')
}

function text(value, maxLength) {
  const normalized = typeof value === 'string' ? value.trim() : ''
  return normalized && normalized.length <= maxLength ? normalized : ''
}

function normalizeItem(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalid()
  const id = text(value.id, 64)
  const name = text(value.name, 64)
  const description = value.description === undefined ? '' : text(value.description, 240)
  if (!SCENE_ID_PATTERN.test(id) || !name || (value.description !== undefined && !description)) throw invalid()
  return Object.freeze({ id, name, description, enabled: value.enabled !== false })
}

function normalizeConfig(config) {
  if (config && config.__loadError === true) return { error: invalid() }
  const source = config && typeof config === 'object' && !Array.isArray(config) ? config : {}
  if (source.strict !== undefined && typeof source.strict !== 'boolean') return { error: invalid() }
  if (source.scenes !== undefined && !Array.isArray(source.scenes)) return { error: invalid() }
  try {
    const items = (Array.isArray(source.scenes) ? source.scenes : DEFAULT_SCENES).map(normalizeItem)
    if (items.length < 1 || items.length > 100) throw invalid()
    const ids = new Set(items.map((item) => item.id))
    if (ids.size !== items.length) throw invalid()
    if (source.strict === true && !items.some((item) => item.enabled)) throw invalid()
    return Object.freeze({ strict: source.strict === true, items: Object.freeze(items) })
  } catch (error) {
    return { error: error && error.code === 'CONFIG_INVALID' ? error : invalid() }
  }
}

class SceneCatalogService {
  constructor({ config } = {}) {
    this.state = normalizeConfig(config)
  }

  _state() {
    if (this.state.error) throw this.state.error
    return this.state
  }

  describe() {
    const state = this._state()
    return {
      strict: state.strict,
      items: state.items.map((item) => ({ ...item }))
    }
  }

  get(sceneId) {
    const id = typeof sceneId === 'string' ? sceneId.trim() : ''
    return this._state().items.find((item) => item.id === id) || null
  }

  requireUploadScene(sceneId) {
    const state = this._state()
    if (!state.strict) return this.get(sceneId)
    const item = this.get(sceneId)
    if (!item || item.enabled !== true) {
      throw new StorageError('ROUTE_NOT_FOUND', 'Business scene is not registered')
    }
    return item
  }

  requireRouteScene(sceneId) {
    const state = this._state()
    if (!state.strict) return this.get(sceneId)
    const item = this.get(sceneId)
    if (!item || item.enabled !== true) {
      throw new StorageError('CONFIG_INVALID', 'Business scene is not registered')
    }
    return item
  }
}

module.exports = {
  SceneCatalogService,
  SCENE_ID_PATTERN,
  DEFAULT_SCENES
}
