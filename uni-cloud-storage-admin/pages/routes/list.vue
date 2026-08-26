<template>
  <view class="route-page">
    <view class="route-page__header">
      <view>
        <text class="eyebrow">上传规则管理</text>
        <view class="title-row">
          <text class="page-title">上传路由</text>
          <text class="route-count">{{ total }} 条规则</text>
        </view>
        <text class="page-subtitle">按业务查看文件保存位置、访问方式和上传限制。</text>
      </view>
      <button v-if="canWrite" class="primary-action" size="mini" @click="createRoute">
        <uni-icons type="plusempty" size="15" color="#071013" /> 新建路由
      </button>
    </view>

    <view class="operator-note"><uni-icons type="info" size="15" color="#0d6971" /><text>普通规则按前台业务场景自动匹配；特殊的文件类型、后缀和兜底规则可在高级设置中配置。</text></view>

    <view class="toolbar">
      <view class="toolbar__filters">
        <picker mode="selector" :range="typeFilterLabels" :value="typeFilterIndex" @change="changeTypeFilter">
          <view class="filter-select">类型：{{ typeFilterLabels[typeFilterIndex] }} <uni-icons type="down" size="12" /></view>
        </picker>
        <picker mode="selector" :range="statusFilterLabels" :value="statusFilterIndex" @change="changeStatusFilter">
          <view class="filter-select">状态：{{ statusFilterLabels[statusFilterIndex] }} <uni-icons type="down" size="12" /></view>
        </picker>
      </view>
      <button class="ghost-action" size="mini" :disabled="loading" @click="loadRoutes">
        <uni-icons type="refreshempty" size="14" color="#44515a" /> 刷新
      </button>
    </view>

    <view v-if="errorMessage" class="state-panel state-panel--error">
      <uni-icons type="info-filled" size="20" color="#bd493d" />
      <view class="state-panel__copy">
        <text class="state-panel__title">路由读取失败</text>
        <text class="state-panel__message">{{ errorMessage }}</text>
      </view>
      <button class="ghost-action" size="mini" @click="loadRoutes">重试</button>
    </view>

    <view v-else-if="loading" class="state-panel">
      <uni-load-more status="loading" :content-text="{ contentdown: '正在读取上传路由', contentrefresh: '正在读取上传路由', contentnomore: '正在读取上传路由' }" />
    </view>

    <view v-else-if="routes.length === 0" class="state-panel state-panel--empty">
      <view class="empty-glyph"><uni-icons type="paperplane" size="30" color="#77858d" /></view>
      <text class="state-panel__title">当前筛选条件下没有路由</text>
      <text class="state-panel__message">路由发布前保持草稿状态，不会参与客户端上传匹配。</text>
      <button v-if="canWrite" class="primary-action" size="mini" @click="createRoute">创建第一条路由</button>
    </view>

    <view v-else class="route-groups">
      <view v-for="group in visibleGroups" :key="group.type" class="route-group">
        <view class="route-group__heading">
          <view class="route-group__order">0{{ group.order }}</view>
          <view>
            <text class="route-group__title">{{ groupLabel(group.type) }}</text>
            <text class="route-group__meta">{{ group.items.length }} 条 · {{ groupDescription(group.type) }}</text>
          </view>
        </view>

        <view class="route-grid">
          <view v-for="route in group.items" :key="routeKey(route)" class="route-card">
            <view class="route-card__topline">
              <view class="route-card__identity">
                <text class="route-card__match">{{ routeDisplayName(route) }}</text>
                <text class="route-purpose">{{ routePurpose(route) }}</text>
              </view>
              <view class="route-card__badges">
                <text class="badge" :class="route.enabled ? 'badge--live' : 'badge--draft'">{{ configStatus(route) }}</text>
              </view>
            </view>

            <view class="route-card__axis">
              <view class="metric metric--wide">
                <text class="metric__label">存储位置</text>
                <text class="metric__value metric__value--small">{{ providerName(route.providerInstanceId) }}</text>
              </view>
              <view class="metric">
                <text class="metric__label">访问范围</text>
                <text class="metric__value metric__value--small">{{ visibilityLabel(route.visibility) }}</text>
              </view>
              <view class="metric">
                <text class="metric__label">最大文件</text>
                <text class="metric__value metric__value--small">{{ formatBytes(route.maxFileSize) }}</text>
              </view>
            </view>

            <view class="policy-row">
              <view class="policy-block">
                <text class="policy-block__label">允许的文件</text>
                <text class="policy-block__value">{{ allowedFileTypeLabels(route) }}</text>
                <text class="policy-block__value">文件后缀：{{ extensionSummary(route.allowedExtensions) }}</text>
              </view>
            </view>

            <view v-if="isTechnicalOpen(route)" class="technical-panel">
              <view class="spec-grid">
                <view class="spec"><text>内部规则编号</text><strong>{{ route.routeId }}</strong></view>
                <view class="spec"><text>匹配方式</text><strong>{{ groupLabel(route.routeType) }}</strong></view>
                <view class="spec"><text>优先级</text><strong>{{ route.priority }}</strong></view>
                <view class="spec"><text>配置版本</text><strong>{{ revision(route) }}</strong></view>
                <view class="spec"><text>直接上传上限</text><strong>{{ formatBytes(route.simpleUploadThreshold) }}</strong></view>
                <view class="spec"><text>每个分片</text><strong>{{ formatBytes(route.partSize) }}</strong></view>
                <view class="spec"><text>并发分片</text><strong>{{ route.maxConcurrency }} 个</strong></view>
                <view class="spec"><text>备用实例</text><strong>{{ fallbackSummary(route) }}</strong></view>
              </view>
              <view class="technical-line"><text>用户限额</text><strong>{{ limitValue(route.dailyFileLimit, ' 个文件') }} · {{ limitBytes(route.dailyByteLimit) }} · 同时 {{ limitValue(route.maxActiveTasks, ' 个任务') }}</strong></view>
              <view class="technical-line"><text>存放方式</text><strong>{{ pathDisplay(route.pathTemplate) }}</strong></view>
            </view>

            <view class="route-card__footer">
              <button class="text-action text-action--muted" size="mini" @click="toggleTechnical(route)">{{ isTechnicalOpen(route) ? '收起技术详情' : '查看技术详情' }}</button>
              <button v-if="canWrite" class="text-action" size="mini" @click="editRoute(route)">编辑规则 <uni-icons type="right" size="12" color="#0d6971" /></button>
            </view>
          </view>
        </view>
      </view>
    </view>

    <view v-if="!loading && !errorMessage && total > pageSize" class="pagination-bar">
      <text>第 {{ page }} 页 / 共 {{ Math.ceil(total / pageSize) }} 页</text>
      <uni-pagination :total="total" :current="page" :page-size="pageSize" show-icon @change="changePage" />
    </view>
  </view>
</template>

<script>
import { adminRemote } from '../../js_sdk/admin-remote.js'
import PERMISSIONS from '../../js_sdk/permissions.js'
import {
  MATCH_ORDER,
  PATH_PRESETS,
  groupRoutes,
  fileTypeLabelsForRoute,
  fileTypeMatchLabel
} from '../../js_sdk/route-form.js'

export default {
  data() {
    return {
      loading: false,
      loadedOnce: false,
      errorMessage: '',
      routes: [],
      providers: [],
      sceneCatalog: [],
      openTechnicalKeys: {},
      total: 0,
      page: 1,
      pageSize: 20,
      typeFilterIndex: 0,
      statusFilterIndex: 0,
      typeFilterLabels: ['全部方式', '按业务场景', '按文件大类', '按文件后缀', '其他情况兜底'],
      statusFilterLabels: ['全部状态', '生效中', '草稿']
    }
  },
  computed: {
    canWrite() {
      return typeof this.$hasPermission === 'function' && this.$hasPermission(PERMISSIONS.ROUTE_WRITE)
    },
    visibleGroups() {
      return groupRoutes(this.routes).filter((group) => group.items.length > 0)
    }
  },
  onShow() {
    if (this.loadedOnce) this.loadRoutes()
  },
  onLoad() {
    this.loadRoutes()
  },
  methods: {
    async loadRoutes() {
      this.loading = true
      this.errorMessage = ''
      try {
        const routeInput = { page: this.page, pageSize: this.pageSize }
        const type = ['', ...MATCH_ORDER][this.typeFilterIndex]
        if (type) routeInput.routeType = type
        if (this.statusFilterIndex === 1) routeInput.enabled = true
        if (this.statusFilterIndex === 2) routeInput.enabled = false
        const [routePage, providerPage, sceneCatalog] = await Promise.all([
          adminRemote.listRoutes(routeInput),
          adminRemote.listProviderInstances({ page: 1, pageSize: 100 }),
          adminRemote.listSceneCatalog().catch(() => ({ items: [] }))
        ])
        this.routes = Array.isArray(routePage && routePage.items) ? routePage.items : []
        this.total = Number(routePage && routePage.total || 0)
        this.providers = Array.isArray(providerPage && providerPage.items) ? providerPage.items : []
        this.sceneCatalog = Array.isArray(sceneCatalog && sceneCatalog.items) ? sceneCatalog.items : []
        this.loadedOnce = true
      } catch (error) {
        this.routes = []
        this.total = 0
        this.errorMessage = error && error.message ? error.message : '对象存储管理服务暂不可用'
      } finally {
        this.loading = false
      }
    },
    changeTypeFilter(event) {
      this.typeFilterIndex = Number(event.detail.value)
      this.page = 1
      this.loadRoutes()
    },
    changeStatusFilter(event) {
      this.statusFilterIndex = Number(event.detail.value)
      this.page = 1
      this.loadRoutes()
    },
    changePage(event) {
      this.page = Number(event.current)
      this.loadRoutes()
    },
    createRoute() {
      uni.navigateTo({ url: './edit' })
    },
    editRoute(route) {
      uni.navigateTo({ url: `./edit?routeId=${encodeURIComponent(route.routeId)}` })
    },
    routeKey(route) {
      return `${route.routeId}:${route.enabled ? 'published' : 'draft'}:${route.configRevision || 0}`
    },
    groupLabel(type) {
      return { scene: '业务场景规则', mime: '文件类型高级规则', extension: '文件后缀高级规则', global: '其他情况兜底' }[type] || type
    },
    groupDescription(type) {
      return {
        scene: '优先根据上传业务匹配',
        mime: '再根据图片、视频等文件大类匹配',
        extension: '再根据文件后缀匹配',
        global: '前面都不符合时使用'
      }[type] || ''
    },
    providerName(providerId) {
      const provider = this.providers.find((item) => item.providerId === providerId)
      return provider ? (provider.name || provider.providerId) : providerId
    },
    configStatus(route) {
      return route.enabled ? '已发布' : '草稿'
    },
    revision(route) {
      return Number.isSafeInteger(route.configRevision) ? route.configRevision : 0
    },
    formatBytes(value) {
      const bytes = Number(value)
      if (!Number.isFinite(bytes) || bytes < 0) return '—'
      const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB']
      let amount = bytes
      let index = 0
      while (amount >= 1024 && index < units.length - 1) {
        amount /= 1024
        index += 1
      }
      return `${amount >= 10 || Number.isInteger(amount) ? amount.toFixed(0) : amount.toFixed(1)} ${units[index]}`
    },
    matchDisplay(route) {
      if (route.routeType === 'mime') return fileTypeMatchLabel(route.matchValue)
      if (route.routeType === 'extension') return `${String(route.matchValue || '').toUpperCase()} 文件`
      if (route.routeType === 'global') return '其他未匹配文件'
      return route.matchValue || '—'
    },
    routeDisplayName(route) {
      if (route.routeType !== 'scene') return this.matchDisplay(route)
      const scene = this.sceneCatalog.find((item) => item && item.id === route.matchValue)
      return scene ? scene.name : (route.matchValue || '未命名业务场景')
    },
    routePurpose(route) {
      if (route.routeType === 'scene') {
        const scene = this.sceneCatalog.find((item) => item && item.id === route.matchValue)
        return scene && scene.description ? scene.description : `业务标识：${route.matchValue || '—'}`
      }
      return '高级匹配规则'
    },
    visibilityLabel(visibility) {
      return visibility === 'private' ? '需授权访问' : '可公开访问'
    },
    allowedFileTypeLabels(route) {
      const labels = fileTypeLabelsForRoute(route)
      return labels.length > 0 ? labels.join('、') : '未配置'
    },
    extensionSummary(values) {
      if (!Array.isArray(values) || values.length === 0) return '未配置'
      if (values.includes('*')) return '全部后缀'
      const shown = values.slice(0, 5).map((item) => String(item).toUpperCase()).join('、')
      return values.length > 5 ? `${shown}等 ${values.length} 种` : shown
    },
    pathDisplay(pathTemplate) {
      const preset = PATH_PRESETS.find((item) => item.value && item.value === pathTemplate)
      return preset ? preset.label.replace('（推荐）', '') : '高级自定义'
    },
    limitValue(value, suffix) {
      return Number(value) === 0 ? '不限' : `${value}${suffix}`
    },
    limitBytes(value) {
      return Number(value) === 0 ? '总容量不限' : this.formatBytes(value)
    },
    fallbackSummary(route) {
      const values = Array.isArray(route.fallbackProviderInstanceIds) ? route.fallbackProviderInstanceIds : []
      return values.length === 0 ? '未设置' : `${values.length} 个`
    },
    isTechnicalOpen(route) {
      return this.openTechnicalKeys[this.routeKey(route)] === true
    },
    toggleTechnical(route) {
      const key = this.routeKey(route)
      this.openTechnicalKeys = { ...this.openTechnicalKeys, [key]: !this.openTechnicalKeys[key] }
    }
  }
}
</script>

<style scoped>
.route-page {
  --ink: #172126;
  --muted: #66747c;
  --line: #d9dfe2;
  --panel: #ffffff;
  --steel: #f1f4f5;
  --signal: #e8b846;
  --active: #0d6971;
  min-height: 100vh;
  box-sizing: border-box;
  padding: 26px;
  color: var(--ink);
  background-color: #e9edef;
  background-image: linear-gradient(rgba(25, 40, 46, .035) 1px, transparent 1px), linear-gradient(90deg, rgba(25, 40, 46, .035) 1px, transparent 1px);
  background-size: 24px 24px;
  font-family: "DIN Alternate", "Bahnschrift", "Microsoft YaHei", sans-serif;
}

.route-page__header,
.title-row,
.toolbar,
.toolbar__filters,
.match-strip,
.match-step,
.route-card__topline,
.route-card__badges,
.route-group__heading,
.route-card__footer,
.pagination-bar,
.state-panel {
  display: flex;
  align-items: center;
}

.route-page__header { justify-content: space-between; gap: 24px; margin-bottom: 20px; }
.eyebrow { color: var(--active); font-size: 11px; font-weight: 700; letter-spacing: 2px; }
.title-row { gap: 12px; margin-top: 6px; }
.page-title { font-size: 30px; font-weight: 700; letter-spacing: -.6px; }
.route-count { padding: 3px 8px; color: #4c5a61; font-size: 12px; background: #dbe1e3; border-radius: 2px; }
.page-subtitle { display: block; margin-top: 6px; color: var(--muted); font-size: 13px; }

.primary-action,
.ghost-action,
.text-action { margin: 0; border-radius: 3px; }
.primary-action { color: #071013; font-weight: 700; background: var(--signal); border: 1px solid #c79524; }
.ghost-action { color: #44515a; background: #f8f9f9; border: 1px solid #cbd3d6; }
.text-action { padding: 0; color: var(--active); font-weight: 700; background: transparent; border: 0; }
.primary-action::after, .ghost-action::after, .text-action::after { border: 0; }
.operator-note { display: flex; align-items: center; gap: 8px; margin-bottom: 16px; padding: 11px 13px; color: #31565a; font-size: 11px; background: #edf6f5; border-left: 4px solid var(--active); }

.match-strip { position: sticky; z-index: 5; top: 0; flex-wrap: wrap; gap: 0; min-height: 48px; padding: 0 14px; background: #172126; box-shadow: 0 4px 12px rgba(16, 26, 31, .16); }
.match-strip__label { margin-right: 16px; color: #aab5ba; font-size: 10px; letter-spacing: 1.4px; }
.match-step { position: relative; height: 48px; }
.match-step__number { margin-right: 6px; color: var(--signal); font-size: 10px; }
.match-step__name { color: #f4f7f7; font-size: 12px; font-weight: 600; }
.match-step__arrow { margin: 0 12px; }
.match-strip__hint { margin-left: auto; color: #9dabb0; font-size: 11px; }

.toolbar { justify-content: space-between; gap: 16px; margin: 16px 0; }
.toolbar__filters { gap: 8px; }
.filter-select { min-width: 116px; padding: 8px 10px; color: #45535b; font-size: 12px; background: #fff; border: 1px solid #ccd4d7; border-radius: 3px; }

.state-panel { justify-content: center; gap: 12px; min-height: 240px; padding: 28px; background: var(--panel); border: 1px solid var(--line); }
.state-panel--error { min-height: 100px; justify-content: flex-start; border-left: 4px solid #bd493d; }
.state-panel--empty { flex-direction: column; text-align: center; }
.state-panel__copy { display: flex; flex: 1; flex-direction: column; }
.state-panel__title { color: #263239; font-size: 15px; font-weight: 700; }
.state-panel__message { margin-top: 4px; color: var(--muted); font-size: 12px; }
.empty-glyph { display: flex; align-items: center; justify-content: center; width: 64px; height: 64px; margin-bottom: 5px; background: #edf1f2; border: 1px dashed #bac4c8; border-radius: 50%; }

.route-groups { display: flex; flex-direction: column; gap: 20px; }
.route-group { overflow: hidden; background: rgba(255, 255, 255, .7); border: 1px solid var(--line); }
.route-group__heading { gap: 12px; padding: 12px 16px; background: #f6f8f8; border-bottom: 1px solid var(--line); }
.route-group__order { color: var(--active); font-size: 22px; font-weight: 700; font-variant-numeric: tabular-nums; }
.route-group__title { display: block; font-size: 14px; font-weight: 700; }
.route-group__meta { display: block; margin-top: 2px; color: var(--muted); font-size: 11px; }
.route-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 1px; background: var(--line); }
.route-card { min-width: 0; padding: 16px; background: var(--panel); }
.route-card__topline { justify-content: space-between; gap: 12px; margin-bottom: 14px; }
.route-card__identity { min-width: 0; }
.route-card__match { display: block; overflow: hidden; font-size: 18px; font-weight: 700; text-overflow: ellipsis; white-space: nowrap; }
.route-purpose { display: block; margin-top: 3px; overflow: hidden; color: var(--muted); font-size: 10px; text-overflow: ellipsis; white-space: nowrap; }
.route-id { display: block; margin-top: 2px; overflow: hidden; color: var(--muted); font-family: Consolas, monospace; font-size: 10px; text-overflow: ellipsis; white-space: nowrap; }
.route-card__badges { flex-shrink: 0; gap: 5px; }
.badge { padding: 3px 6px; font-size: 9px; font-weight: 700; letter-spacing: .6px; border-radius: 2px; }
.badge--live { color: #dff8f4; background: #11656a; }
.badge--draft { color: #594511; background: #f3d88f; }
.badge--neutral { color: #4e5b62; background: #e9edef; }

.route-card__axis { display: grid; grid-template-columns: minmax(120px, 1.6fr) 110px 100px; background: #263238; border-left: 3px solid var(--signal); }
.metric { min-width: 0; padding: 9px 10px; border-right: 1px solid #445159; }
.metric:last-child { border-right: 0; }
.metric__label { display: block; color: #95a3aa; font-size: 8px; letter-spacing: .8px; }
.metric__value { display: block; margin-top: 3px; overflow: hidden; color: #f5f7f7; font-size: 16px; font-weight: 700; text-overflow: ellipsis; white-space: nowrap; }
.metric__value--small { font-size: 11px; }

.spec-grid { display: grid; grid-template-columns: repeat(4, 1fr); margin-top: 12px; border: 1px solid #e2e6e8; }
.spec { min-width: 0; padding: 8px 9px; border-right: 1px solid #e2e6e8; }
.spec:last-child { border-right: 0; }
.spec text { display: block; color: var(--muted); font-size: 9px; }
.spec strong { display: block; margin-top: 3px; overflow: hidden; color: #27343a; font-size: 12px; text-overflow: ellipsis; white-space: nowrap; }
.policy-row { display: grid; grid-template-columns: 1fr; gap: 14px; padding: 12px 0; }
.policy-block__label { display: block; color: #7c898f; font-size: 9px; letter-spacing: .7px; }
.policy-block__value { display: block; margin-top: 3px; overflow: hidden; color: #3a474e; font-size: 10px; text-overflow: ellipsis; white-space: nowrap; }
.route-card__footer { justify-content: space-between; gap: 12px; padding-top: 10px; border-top: 1px dashed #d8dee1; }
.text-action--muted { color: #65747b; font-weight: 500; }
.technical-panel { margin: 2px 0 12px; padding: 11px; background: #f5f7f7; border: 1px solid #dde3e5; }
.technical-panel .spec-grid { margin-top: 0; background: #fff; }
.technical-line { display: grid; grid-template-columns: 90px minmax(0, 1fr); gap: 12px; margin-top: 8px; color: #65747b; font-size: 9px; }
.technical-line strong { overflow: hidden; color: #314047; font-family: Consolas, monospace; font-weight: 500; text-overflow: ellipsis; white-space: nowrap; }
.path-preview { min-width: 0; overflow: hidden; color: #6c7a81; font-family: Consolas, monospace; font-size: 9px; text-overflow: ellipsis; white-space: nowrap; }
.pagination-bar { justify-content: space-between; gap: 16px; margin-top: 18px; padding: 12px 14px; color: var(--muted); font-size: 11px; background: #fff; border: 1px solid var(--line); }

@media (max-width: 980px) {
  .route-grid { grid-template-columns: 1fr; }
  .match-strip__hint { display: none; }
}

@media (max-width: 640px) {
  .route-page { padding: 14px; }
  .route-page__header { align-items: flex-start; flex-direction: column; }
  .page-title { font-size: 25px; }
  .match-strip { position: static; padding: 8px 10px; }
  .match-strip__label { width: 100%; margin-bottom: 3px; }
  .match-step { height: 30px; }
  .match-step__arrow { margin: 0 5px; }
  .toolbar { align-items: stretch; flex-direction: column; }
  .toolbar__filters { display: grid; grid-template-columns: 1fr 1fr; }
  .filter-select { min-width: 0; }
  .route-card__axis { grid-template-columns: minmax(0, 1fr); }
  .metric:nth-child(2) { border-right: 0; }
  .metric { border-right: 0; border-bottom: 1px solid #445159; }
  .metric:last-child { border-bottom: 0; }
  .spec-grid { grid-template-columns: 1fr 1fr; }
  .spec:nth-child(2) { border-right: 0; }
  .spec:nth-child(-n+2) { border-bottom: 1px solid #e2e6e8; }
  .policy-row { grid-template-columns: 1fr; gap: 8px; }
  .pagination-bar { align-items: flex-start; flex-direction: column; }
}
</style>
