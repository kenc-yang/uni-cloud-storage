<template>
  <view class="ops-page">
    <view class="ops-hero">
      <view>
        <text class="ops-hero__eyebrow">对象存储控制台</text>
        <text class="ops-hero__title">对象存储运行概览</text>
        <text class="ops-hero__subtitle">查看存储服务、上传任务和待处理事项的当前状态</text>
      </view>
      <view class="ops-hero__actions">
        <button class="ops-button ops-button--ghost" :disabled="loading" @click="loadDashboard">
          <uni-icons type="refreshempty" size="16" color="currentColor" />
          <text>{{ loading ? '刷新中' : '刷新数据' }}</text>
        </button>
        <button v-if="canReadProviders" class="ops-button ops-button--primary" @click="openProviders">
          <text>管理存储实例</text>
          <uni-icons type="right" size="15" color="currentColor" />
        </button>
      </view>
    </view>

    <view v-if="errorMessage" class="ops-alert ops-alert--error">
      <uni-icons type="info-filled" size="18" color="#a5382d" />
      <view class="ops-alert__content">
        <text class="ops-alert__title">概览数据加载失败</text>
        <text class="ops-alert__message">{{ errorMessage }}</text>
      </view>
      <button class="ops-alert__retry" @click="loadDashboard">重试</button>
    </view>

    <view v-if="loading && !loaded" class="ops-loading">
      <view v-for="index in 6" :key="index" class="ops-loading__block"></view>
    </view>

    <template v-else>
      <view class="ops-metrics">
        <view class="metric-card metric-card--primary">
          <text class="metric-card__code">存储实例</text>
          <text class="metric-card__value">{{ providerSummary.total }}</text>
          <text class="metric-card__label">实例总数</text>
          <view class="metric-card__split">
            <text>健康 {{ providerSummary.healthy }}</text>
            <text>异常 {{ providerSummary.unhealthy }}</text>
          </view>
        </view>
        <view class="metric-card">
          <text class="metric-card__code">近 24 小时任务</text>
          <text class="metric-card__value">{{ task24h.succeeded }}</text>
          <text class="metric-card__label">成功任务</text>
          <view class="metric-card__split metric-card__split--danger">
            <text>失败 {{ task24h.failed }}</text>
          </view>
        </view>
        <view class="metric-card">
          <text class="metric-card__code">正在上传</text>
          <text class="metric-card__value">{{ activeTasks }}</text>
          <text class="metric-card__label">活跃上传任务</text>
          <view class="metric-card__rule"></view>
        </view>
        <view class="metric-card">
          <text class="metric-card__code">待清理队列</text>
          <text class="metric-card__value">{{ pendingCleanup }}</text>
          <text class="metric-card__label">待清理项目</text>
          <view class="metric-card__rule metric-card__rule--amber"></view>
        </view>
      </view>

      <view v-if="!hasDashboardData" class="ops-empty">
        <view class="ops-empty__mark">∅</view>
        <text class="ops-empty__title">暂无运行数据</text>
        <text class="ops-empty__message">当前服务空间尚未返回对象存储统计；创建实例或产生任务后可在此查看。</text>
      </view>

      <view v-else class="ops-grid">
        <view class="ops-panel ops-panel--wide">
          <view class="ops-panel__header">
            <view>
              <text class="ops-panel__code">运行状态</text>
              <text class="ops-panel__title">各项服务状态</text>
            </view>
            <text class="ops-panel__hint">数据来自当前服务空间</text>
          </view>
          <view class="state-columns">
            <view v-for="category in statusCategories" :key="category.key" class="state-column">
              <view class="state-column__head">
                <text>{{ category.label }}</text>
                <text class="state-column__total">{{ category.items.length }} 种状态</text>
              </view>
              <view v-if="category.items.length" class="state-column__list">
                <view v-for="item in category.items" :key="item.status" class="state-row">
                  <status-badge :status="item.status" :label="item.label" compact />
                  <text class="state-row__count">{{ item.count }}</text>
                </view>
              </view>
              <text v-else class="state-column__empty">暂无状态计数</text>
            </view>
          </view>
        </view>

        <view class="ops-panel">
          <view class="ops-panel__header">
            <view>
              <text class="ops-panel__code">近期异常</text>
              <text class="ops-panel__title">最近异常类型</text>
            </view>
            <button v-if="recentErrors.length" class="technical-toggle" size="mini" @click="showErrorCodes = !showErrorCodes">{{ showErrorCodes ? '隐藏错误代码' : '显示错误代码' }}</button>
          </view>
          <view v-if="recentErrors.length" class="error-list">
            <view v-for="item in recentErrors" :key="item.code" class="error-row">
              <view class="error-row__bar" :style="{ width: errorWidth(item.count) }"></view>
              <view class="error-row__label"><text>{{ errorLabel(item.code) }}</text><text v-if="showErrorCodes" class="error-row__raw">{{ item.code }}</text></view>
              <text class="error-row__count">{{ item.count }}</text>
            </view>
          </view>
          <view v-else class="ops-inline-empty">
            <uni-icons type="checkbox-filled" size="20" color="#4d7665" />
            <text>近期没有异常记录</text>
          </view>
        </view>
      </view>
    </template>
  </view>
</template>

<script>
import { adminRemote } from '../../js_sdk/admin-remote.js'
import PERMISSIONS from '../../js_sdk/permissions.js'

const CATEGORY_LABELS = Object.freeze({
  providers: '存储实例',
  routes: '上传路由',
  files: '文件记录',
  tasks: '上传任务'
})
const SUMMARY_FIELDS = Object.freeze(['total', 'healthy', 'unhealthy'])
const STATUS_LABELS = Object.freeze({
  providers: Object.freeze({ draft: '草稿', published: '已发布' }),
  routes: Object.freeze({ enabled: '已发布', disabled: '草稿' }),
  files: Object.freeze({
    pending: '等待处理',
    processing: '处理中',
    available: '可用',
    deleting: '删除中',
    deleted: '已删除',
    missing: '文件缺失',
    rejected: '未通过校验'
  }),
  tasks: Object.freeze({
    created: '已创建',
    authorized: '已授权',
    uploading: '上传中',
    waiting_network: '等待网络',
    paused: '已暂停',
    failed: '失败',
    completing: '正在完成',
    available: '上传完成',
    cancelled: '已取消',
    expired: '已过期'
  })
})
const ERROR_LABELS = Object.freeze({
  AUTH_REQUIRED: '需要登录后操作',
  PERMISSION_DENIED: '当前账号没有操作权限',
  CONFIG_INVALID: '配置内容无效',
  STORAGE_UNAVAILABLE: '存储服务暂不可用',
  NETWORK_ERROR: '网络连接异常',
  QUOTA_EXCEEDED: '用户上传限额已用完',
  FILE_TOO_LARGE: '文件超过大小限制',
  FILE_TYPE_NOT_ALLOWED: '文件类型不允许',
  ROUTE_NOT_FOUND: '没有可用的上传规则'
})

function count(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : 0
}

function safeObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {}
}

function displayStatus(category, value) {
  const labels = STATUS_LABELS[category] || {}
  return labels[value] || '其他状态'
}

export default {
  data() {
    return {
      dashboard: {},
      loading: false,
      loaded: false,
      errorMessage: '',
      showErrorCodes: false
    }
  },
  computed: {
    canReadProviders() {
      return this.hasPermission(PERMISSIONS.PROVIDER_READ)
    },
    hasDashboardData() {
      return Object.keys(safeObject(this.dashboard)).length > 0
    },
    providerSummary() {
      const providers = safeObject(this.dashboard.providers)
      return {
        total: Number.isSafeInteger(this.dashboard.providerTotal) ? count(this.dashboard.providerTotal) : count(providers.total),
        healthy: Number.isSafeInteger(this.dashboard.providerHealthy) ? count(this.dashboard.providerHealthy) : count(providers.healthy),
        unhealthy: Number.isSafeInteger(this.dashboard.providerUnhealthy) ? count(this.dashboard.providerUnhealthy) : count(providers.unhealthy)
      }
    },
    task24h() {
      const value = safeObject(this.dashboard.task24h)
      return {
        succeeded: Number.isSafeInteger(this.dashboard.tasksSucceeded24h) ? count(this.dashboard.tasksSucceeded24h) : count(value.succeeded),
        failed: Number.isSafeInteger(this.dashboard.tasksFailed24h) ? count(this.dashboard.tasksFailed24h) : count(value.failed)
      }
    },
    activeTasks() {
      return count(this.dashboard.activeTasks)
    },
    pendingCleanup() {
      return count(this.dashboard.pendingCleanup)
    },
    statusCategories() {
      return Object.keys(CATEGORY_LABELS).map((key) => {
        const source = safeObject(this.dashboard[key])
        const items = Object.keys(source)
          .filter((status) => !SUMMARY_FIELDS.includes(status) && Number.isSafeInteger(source[status]) && source[status] >= 0)
          .map((status) => ({ status, label: displayStatus(key, status), count: source[status] }))
          .sort((a, b) => b.count - a.count || a.status.localeCompare(b.status))
        return { key, label: CATEGORY_LABELS[key], items }
      })
    },
    recentErrors() {
      const source = this.dashboard.recentErrorCodes
      if (Array.isArray(source)) {
        return source.map((item) => ({
          code: item && typeof (item.code || item.errorCode) === 'string' ? (item.code || item.errorCode) : '',
          count: count(item && item.count)
        })).filter((item) => item.code && item.count >= 0).slice(0, 8)
      }
      return Object.keys(safeObject(source))
        .filter((code) => /^[A-Z][A-Z0-9_]{0,63}$/.test(code) && Number.isSafeInteger(source[code]) && source[code] >= 0)
        .map((code) => ({ code, count: source[code] }))
        .sort((a, b) => b.count - a.count || a.code.localeCompare(b.code))
        .slice(0, 8)
    },
    maxErrorCount() {
      return this.recentErrors.reduce((maximum, item) => Math.max(maximum, item.count), 0)
    }
  },
  onLoad() {
    this.loadDashboard()
  },
  methods: {
    errorLabel(code) {
      return ERROR_LABELS[code] || '其他异常'
    },
    hasPermission(permission) {
      return typeof this.$hasPermission === 'function' && this.$hasPermission(permission) === true
    },
    async loadDashboard() {
      if (this.loading) return
      this.loading = true
      this.errorMessage = ''
      try {
        const result = await adminRemote.getDashboard({})
        this.dashboard = safeObject(result)
        this.loaded = true
      } catch (error) {
        this.errorMessage = error && error.message ? error.message : '对象存储管理服务暂不可用'
      } finally {
        this.loading = false
      }
    },
    errorWidth(value) {
      if (!this.maxErrorCount) return '0%'
      return `${Math.max(8, Math.round((value / this.maxErrorCount) * 100))}%`
    },
    openProviders() {
      uni.navigateTo({ url: '/uni_modules/uni-cloud-storage-admin/pages/providers/list' })
    }
  }
}
</script>

<style scoped>
.ops-page {
  --ink: #172126;
  --muted: #667277;
  --line: #dbe0df;
  --paper: #f4f3ee;
  --panel: #fffefb;
  --signal: #d49a32;
  min-height: 100vh;
  padding: 28px;
  background-color: var(--paper);
  background-image: linear-gradient(rgba(23, 33, 38, .035) 1px, transparent 1px), linear-gradient(90deg, rgba(23, 33, 38, .035) 1px, transparent 1px);
  background-size: 24px 24px;
  color: var(--ink);
  font-family: "Bahnschrift", "Noto Sans SC", sans-serif;
  box-sizing: border-box;
}

.ops-hero {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 28px;
  padding: 30px 32px;
  border-left: 6px solid var(--signal);
  background: #192328;
  color: #f8f5ec;
  box-shadow: 0 14px 34px rgba(19, 28, 32, .12);
}

.ops-hero__eyebrow,
.ops-hero__title,
.ops-hero__subtitle,
.metric-card__code,
.metric-card__value,
.metric-card__label,
.ops-panel__code,
.ops-panel__title,
.ops-empty text {
  display: block;
}

.ops-hero__eyebrow,
.metric-card__code,
.ops-panel__code {
  font-family: "Bahnschrift", monospace;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: .16em;
}

.ops-hero__eyebrow { color: #e6b44d; }
.ops-hero__title { margin-top: 8px; font-size: 30px; font-weight: 700; letter-spacing: .02em; }
.ops-hero__subtitle { margin-top: 9px; color: #aeb9bb; font-size: 14px; }
.ops-hero__actions { display: flex; gap: 10px; flex-shrink: 0; }

.ops-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  height: 40px;
  margin: 0;
  padding: 0 17px;
  border-radius: 3px;
  font-size: 13px;
  font-weight: 650;
  line-height: 40px;
}
.ops-button::after { border: 0; }
.ops-button--ghost { border: 1px solid #4e5b60; background: transparent; color: #dce3e3; }
.ops-button--primary { background: #dda53d; color: #202a2e; }

.ops-alert {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-top: 18px;
  padding: 14px 16px;
  border: 1px solid #e6c3ba;
  background: #fff3ef;
}
.ops-alert__content { flex: 1; min-width: 0; }
.ops-alert__title, .ops-alert__message { display: block; }
.ops-alert__title { color: #842f27; font-size: 13px; font-weight: 700; }
.ops-alert__message { margin-top: 3px; color: #7a5d58; font-size: 12px; }
.ops-alert__retry { margin: 0; border: 0; background: transparent; color: #842f27; font-size: 12px; }
.ops-alert__retry::after { border: 0; }

.ops-loading, .ops-metrics { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 14px; margin-top: 18px; }
.ops-loading__block { height: 166px; background: linear-gradient(100deg, #e7e8e4 20%, #f5f5f1 45%, #e7e8e4 70%); background-size: 220% 100%; animation: pulse 1.4s linear infinite; }
@keyframes pulse { to { background-position-x: -220%; } }

.metric-card {
  position: relative;
  min-height: 166px;
  padding: 21px 22px;
  overflow: hidden;
  border: 1px solid var(--line);
  background: var(--panel);
  box-sizing: border-box;
}
.metric-card::before { content: ''; position: absolute; top: 0; right: 0; width: 34px; height: 4px; background: #738087; }
.metric-card--primary { background: #233137; color: #f8f5ec; border-color: #233137; }
.metric-card--primary::before { background: var(--signal); }
.metric-card__code { color: #869297; }
.metric-card--primary .metric-card__code { color: #aeb9bb; }
.metric-card__value { margin-top: 18px; font-size: 42px; font-weight: 700; line-height: 1; font-variant-numeric: tabular-nums; }
.metric-card__label { margin-top: 8px; color: var(--muted); font-size: 13px; }
.metric-card--primary .metric-card__label { color: #c9d1d1; }
.metric-card__split { display: flex; gap: 16px; margin-top: 15px; color: #96aaa3; font-size: 12px; }
.metric-card__split--danger { color: #a5382d; }
.metric-card__rule { width: 40px; height: 3px; margin-top: 17px; background: #5b786d; }
.metric-card__rule--amber { background: var(--signal); }

.ops-empty { margin-top: 18px; padding: 54px 24px; border: 1px dashed #bdc5c5; background: rgba(255,255,255,.56); text-align: center; }
.ops-empty__mark { color: #9ca6a7; font-size: 36px; }
.ops-empty__title { margin-top: 8px; font-size: 18px; font-weight: 700; }
.ops-empty__message { max-width: 480px; margin: 8px auto 0; color: var(--muted); font-size: 13px; line-height: 1.7; }

.ops-grid { display: grid; grid-template-columns: minmax(0, 2fr) minmax(290px, .8fr); gap: 14px; margin-top: 14px; }
.ops-panel { border: 1px solid var(--line); background: var(--panel); }
.ops-panel__header { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; padding: 20px 22px 17px; border-bottom: 1px solid var(--line); }
.ops-panel__code { color: #8a691f; }
.ops-panel__title { margin-top: 5px; font-size: 17px; font-weight: 700; }
.ops-panel__hint { color: #899295; font-size: 11px; }
.state-columns { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); }
.state-column { min-height: 220px; padding: 18px; border-right: 1px solid var(--line); box-sizing: border-box; }
.state-column:last-child { border-right: 0; }
.state-column__head { display: flex; justify-content: space-between; gap: 8px; padding-bottom: 11px; border-bottom: 2px solid #2c393e; font-size: 13px; font-weight: 700; }
.state-column__total { color: #949c9e; font-size: 10px; font-weight: 400; }
.state-column__list { margin-top: 8px; }
.state-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 8px 0; }
.state-row__count { font-family: "Bahnschrift", monospace; font-size: 14px; font-weight: 700; font-variant-numeric: tabular-nums; }
.state-column__empty { display: block; padding: 24px 0; color: #a1a8aa; font-size: 12px; text-align: center; }

.error-list { padding: 14px 20px 20px; }
.error-row { position: relative; display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 12px; margin-top: 10px; padding: 11px 12px; overflow: hidden; background: #f2f1ec; }
.error-row__bar { position: absolute; inset: 0 auto 0 0; background: rgba(165,56,45,.1); }
.error-row__label, .error-row__count { position: relative; z-index: 1; font-size: 12px; }
.error-row__label { display: flex; min-width: 0; flex-direction: column; }
.error-row__raw { margin-top: 3px; overflow: hidden; color: #7c6a67; font-family: Consolas, monospace; font-size: 9px; text-overflow: ellipsis; }
.error-row__count { font-weight: 700; }
.technical-toggle { margin: 0; padding: 0 8px; color: #526168; font-size: 9px; background: #f4f6f6; border: 1px solid #d5dcde; border-radius: 2px; }
.technical-toggle::after { border: 0; }
.ops-inline-empty { display: flex; align-items: center; gap: 9px; padding: 28px 22px; color: #6f797c; font-size: 13px; }

@media (max-width: 1080px) {
  .ops-metrics, .ops-loading { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .ops-grid { grid-template-columns: 1fr; }
}

@media (max-width: 760px) {
  .ops-page { padding: 14px; }
  .ops-hero { align-items: stretch; flex-direction: column; padding: 24px 20px; }
  .ops-hero__title { font-size: 25px; }
  .ops-hero__actions { flex-wrap: wrap; }
  .ops-button { flex: 1; min-width: 135px; }
  .state-columns { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .state-column:nth-child(2) { border-right: 0; }
  .state-column:nth-child(-n+2) { border-bottom: 1px solid var(--line); }
}

@media (max-width: 480px) {
  .ops-metrics, .ops-loading, .state-columns { grid-template-columns: 1fr; }
  .state-column { min-height: 0; border-right: 0; border-bottom: 1px solid var(--line); }
  .state-column:nth-child(3) { border-bottom: 1px solid var(--line); }
  .ops-alert { align-items: flex-start; flex-wrap: wrap; }
}
</style>
