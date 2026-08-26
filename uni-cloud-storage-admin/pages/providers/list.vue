<template>
  <view class="provider-page">
    <view class="provider-head">
      <view>
        <text class="provider-head__eyebrow">存储服务管理</text>
        <text class="provider-head__title">存储实例</text>
        <text class="provider-head__subtitle">管理云存储连接、运行状态和启停操作</text>
      </view>
      <button v-if="canWrite" class="provider-button provider-button--primary" @click="createProvider">
        <uni-icons type="plusempty" size="17" color="currentColor" />
        <text>新增实例</text>
      </button>
    </view>

    <view class="provider-filter">
      <view class="provider-filter__item">
        <text class="provider-filter__label">厂商</text>
        <uni-data-select v-model="filters.provider" :localdata="providerFilterOptions" :clear="false" />
      </view>
      <view class="provider-filter__item">
        <text class="provider-filter__label">配置状态</text>
        <uni-data-select v-model="filters.configStatus" :localdata="statusFilterOptions" :clear="false" />
      </view>
      <view class="provider-filter__item">
        <text class="provider-filter__label">健康状态</text>
        <uni-data-select v-model="filters.healthStatus" :localdata="healthFilterOptions" :clear="false" />
      </view>
      <view class="provider-filter__item">
        <text class="provider-filter__label">启用状态</text>
        <uni-data-select v-model="filters.enabled" :localdata="enabledFilterOptions" :clear="false" />
      </view>
      <view class="provider-filter__actions">
        <button class="provider-button provider-button--dark" :disabled="loading" @click="applyFilters">查询</button>
        <button class="provider-button provider-button--ghost" :disabled="loading" @click="resetFilters">重置</button>
      </view>
    </view>

    <view v-if="errorMessage" class="provider-alert">
      <uni-icons type="info-filled" size="18" color="#a5382d" />
      <text>{{ errorMessage }}</text>
      <button @click="loadProviders">重试</button>
    </view>

    <view class="provider-sheet">
      <view class="provider-sheet__header">
        <view>
          <text class="provider-sheet__code">{{ total }} 条记录</text>
          <text class="provider-sheet__title">实例清单</text>
        </view>
        <view class="provider-sheet__actions"><button class="provider-button provider-button--ghost" size="mini" @click="technicalOpen = !technicalOpen">{{ technicalOpen ? '隐藏技术详情' : '显示技术详情' }}</button><button class="provider-icon-button" :disabled="loading" @click="loadProviders" aria-label="刷新"><uni-icons type="refreshempty" size="18" color="#334147" /></button></view>
      </view>

      <view v-if="loading && !items.length" class="provider-loading">
        <view v-for="index in 5" :key="index" class="provider-loading__row"></view>
      </view>

      <view v-else-if="!items.length" class="provider-empty">
        <view class="provider-empty__icon"><uni-icons type="cloud-upload" size="29" color="#7d898c" /></view>
        <text class="provider-empty__title">没有匹配的存储实例</text>
        <text class="provider-empty__message">调整筛选条件，或创建第一份禁用草稿。</text>
      </view>

      <template v-else>
        <view class="provider-table-wrap">
          <uni-table stripe emptyText="暂无数据">
            <uni-tr>
              <uni-th width="190" align="left">实例 / 厂商</uni-th>
              <uni-th width="170" align="left">存储空间 / 所在区域</uni-th>
              <uni-th width="120" align="center">访问方式</uni-th>
              <uni-th v-if="technicalOpen" width="130" align="left">凭证标识</uni-th>
              <uni-th v-if="technicalOpen" width="96" align="center">配置状态</uni-th>
              <uni-th v-if="technicalOpen" width="96" align="center">启用状态</uni-th>
              <uni-th width="110" align="center">运行状态</uni-th>
              <uni-th v-if="technicalOpen" width="120" align="center">公开域名状态</uni-th>
              <uni-th v-if="technicalOpen" width="72" align="center">配置版本</uni-th>
              <uni-th width="155" align="left">更新时间</uni-th>
              <uni-th width="280" align="left">操作</uni-th>
            </uni-tr>
            <uni-tr v-for="item in items" :key="rowKey(item)">
              <uni-td>
                <view class="provider-identity">
                  <text class="provider-identity__name">{{ item.name || '未命名实例' }}</text>
                  <text class="provider-identity__meta">{{ providerIdentityMeta(item) }}</text>
                </view>
              </uni-td>
              <uni-td>
                <view class="provider-stack">
                  <text>{{ item.bucket || '—' }}</text>
                  <text class="provider-stack__muted">{{ item.region || '—' }}</text>
                </view>
              </uni-td>
              <uni-td align="center"><text>{{ accessLabel(item) }}</text></uni-td>
              <uni-td v-if="technicalOpen"><text class="provider-mono">{{ item.credentialHint || '未返回' }}</text></uni-td>
              <uni-td v-if="technicalOpen" align="center"><status-badge :status="item.configStatus" compact /></uni-td>
              <uni-td v-if="technicalOpen" align="center"><status-badge :status="item.enabled" compact /></uni-td>
              <uni-td align="center"><status-badge :status="uploadHealth(item).status" :label="uploadHealth(item).label" compact /></uni-td>
              <uni-td v-if="technicalOpen" align="center"><status-badge :status="publicHealth(item).status" :label="publicHealth(item).label" compact /></uni-td>
              <uni-td v-if="technicalOpen" align="center"><text class="provider-revision">版本 {{ safeRevision(item.configRevision) }}</text></uni-td>
              <uni-td><text class="provider-date">{{ formatDate(item.updatedAt) }}</text></uni-td>
              <uni-td>
                <view class="provider-actions">
                  <button v-if="canWrite" class="provider-link" @click="editProvider(item)">编辑草稿</button>
                  <button v-if="canWrite" class="provider-link provider-link--accent" @click="testAndPublish(item)">检测 / 发布</button>
                  <button
                    v-if="canWrite && item.configStatus === 'published'"
                    class="provider-link"
                    :disabled="busyKey === rowKey(item)"
                    @click="toggleEnabled(item)"
                  >{{ item.enabled ? '停用' : '启用' }}</button>
                  <button
                    v-if="canForceDisable && item.configStatus === 'published' && item.enabled"
                    class="provider-link provider-link--danger"
                    :disabled="busyKey === rowKey(item)"
                    @click="confirmForceDisable(item)"
                  >强制停用</button>
                </view>
              </uni-td>
            </uni-tr>
          </uni-table>
        </view>

        <view class="provider-cards">
          <view v-for="item in items" :key="'card-' + rowKey(item)" class="provider-card">
            <view class="provider-card__top">
              <view>
                <text class="provider-card__name">{{ item.name || '未命名实例' }}</text>
                <text v-if="technicalOpen" class="provider-card__id">{{ item.providerId }}</text>
              </view>
              <status-badge :status="item.enabled" compact />
            </view>
            <view class="provider-card__provider">{{ providerLabel(item.provider) }}</view>
            <view class="provider-card__grid">
              <view><text>存储空间</text><text>{{ item.bucket || '—' }}</text></view>
              <view><text>所在区域</text><text>{{ item.region || '—' }}</text></view>
              <view><text>访问方式</text><text>{{ accessLabel(item) }}</text></view>
              <view v-if="technicalOpen"><text>凭证</text><text>{{ item.credentialHint || '未返回' }}</text></view>
              <view v-if="technicalOpen"><text>配置版本</text><text>版本 {{ safeRevision(item.configRevision) }}</text></view>
              <view><text>运行状态</text><status-badge :status="uploadHealth(item).status" :label="uploadHealth(item).label" compact /></view>
              <view v-if="technicalOpen"><text>域名状态</text><status-badge :status="publicHealth(item).status" :label="publicHealth(item).label" compact /></view>
            </view>
            <text class="provider-card__date">更新于 {{ formatDate(item.updatedAt) }}</text>
            <view v-if="canWrite" class="provider-card__actions">
              <button class="provider-link" @click="editProvider(item)">编辑</button>
              <button class="provider-link provider-link--accent" @click="testAndPublish(item)">检测 / 发布</button>
              <button v-if="item.configStatus === 'published'" class="provider-link" @click="toggleEnabled(item)">{{ item.enabled ? '停用' : '启用' }}</button>
              <button v-if="canForceDisable && item.configStatus === 'published' && item.enabled" class="provider-link provider-link--danger" @click="confirmForceDisable(item)">强制停用</button>
            </view>
          </view>
        </view>

        <view class="provider-pagination">
          <uni-pagination :total="total" :current="page" :page-size="pageSize" show-icon @change="changePage" />
        </view>
      </template>
    </view>

    <danger-confirm ref="dangerConfirm" @confirm="forceDisable" />
  </view>
</template>

<script>
import { adminRemote } from '../../js_sdk/admin-remote.js'
import PERMISSIONS from '../../js_sdk/permissions.js'
import { PROVIDER_OPTIONS, providerMeta } from '../../js_sdk/provider-form.js'

function safeItems(result) {
  return result && Array.isArray(result.items) ? result.items : []
}

export default {
  data() {
    return {
      items: [],
      total: 0,
      page: 1,
      pageSize: 20,
      technicalOpen: false,
      loading: false,
      initialized: false,
      errorMessage: '',
      busyKey: '',
      filters: {
        provider: '',
        configStatus: '',
        healthStatus: '',
        enabled: ''
      },
      providerFilterOptions: [{ value: '', text: '全部厂商' }].concat(PROVIDER_OPTIONS.map((item) => ({ value: item.value, text: item.label }))),
      statusFilterOptions: [
        { value: '', text: '全部状态' },
        { value: 'draft', text: '草稿' },
        { value: 'published', text: '已发布' }
      ],
      healthFilterOptions: [
        { value: '', text: '全部健康状态' },
        { value: 'unchecked', text: '未检测' },
        { value: 'healthy', text: '健康' },
        { value: 'unhealthy', text: '异常' }
      ],
      enabledFilterOptions: [
        { value: '', text: '全部启用状态' },
        { value: 'enabled', text: '已启用' },
        { value: 'disabled', text: '已停用' }
      ]
    }
  },
  computed: {
    canWrite() {
      return this.hasPermission(PERMISSIONS.PROVIDER_WRITE)
    },
    canForceDisable() {
      return this.hasPermission(PERMISSIONS.PROVIDER_FORCE_DISABLE)
    }
  },
  onShow() {
    this.loadProviders()
  },
  methods: {
    hasPermission(permission) {
      return typeof this.$hasPermission === 'function' && this.$hasPermission(permission) === true
    },
    async loadProviders() {
      if (this.loading) return
      this.loading = true
      this.errorMessage = ''
      const input = { page: this.page, pageSize: this.pageSize }
      if (this.filters.provider) input.provider = this.filters.provider
      if (this.filters.configStatus) input.configStatus = this.filters.configStatus
      if (this.filters.healthStatus) input.healthStatus = this.filters.healthStatus
      if (this.filters.enabled === 'enabled') input.enabled = true
      if (this.filters.enabled === 'disabled') input.enabled = false
      try {
        const result = await adminRemote.listProviderInstances(input)
        this.items = safeItems(result)
        this.total = Number.isSafeInteger(result && result.total) && result.total >= 0 ? result.total : this.items.length
      } catch (error) {
        this.errorMessage = error && error.message ? error.message : '存储实例加载失败'
      } finally {
        this.loading = false
        this.initialized = true
      }
    },
    applyFilters() {
      this.page = 1
      this.loadProviders()
    },
    resetFilters() {
      this.filters = { provider: '', configStatus: '', healthStatus: '', enabled: '' }
      this.page = 1
      this.loadProviders()
    },
    changePage(event) {
      const next = Number(event && event.current)
      this.page = Number.isSafeInteger(next) && next > 0 ? next : 1
      this.loadProviders()
    },
    providerLabel(provider) {
      return providerMeta(provider).label
    },
    providerIdentityMeta(item) {
      const label = this.providerLabel(item && item.provider)
      return this.technicalOpen ? `${label} · ${item && item.providerId || '—'}` : label
    },
    accessLabel(item) {
      return item && ['public', 'public-read'].includes(item.bucketAccessMode) ? '可公开访问' : '需授权访问'
    },
    safeRevision(value) {
      return Number.isSafeInteger(value) && value >= 0 ? value : 0
    },
    formatDate(value) {
      if (!Number.isFinite(value) || value <= 0) return '未返回'
      const date = new Date(value)
      if (Number.isNaN(date.getTime())) return '未返回'
      const pad = (number) => String(number).padStart(2, '0')
      return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
    },
    uploadHealth(item) {
      const status = item && typeof item.uploadHealthStatus === 'string'
        ? item.uploadHealthStatus
        : (item && typeof item.healthStatus === 'string' ? item.healthStatus : 'unchecked')
      return { status, label: '' }
    },
    publicHealth(item) {
      if (!item || !item.publicDomain) return { status: 'disabled', label: '未配置' }
      if (typeof item.publicDomainHealthStatus === 'string') return { status: item.publicDomainHealthStatus, label: '' }
      return { status: 'unchecked', label: '未单独返回' }
    },
    rowKey(item) {
      return `${item.providerId || 'unknown'}:${item.configStatus || 'unknown'}:${item.configRevision || 0}`
    },
    navigateToEdit(item, action) {
      const query = item
        ? `?providerId=${encodeURIComponent(item.providerId || '')}&status=${encodeURIComponent(item.configStatus || '')}&action=${encodeURIComponent(action || 'edit')}`
        : ''
      uni.navigateTo({
        url: `/uni_modules/uni-cloud-storage-admin/pages/providers/edit${query}`,
        success: (navigation) => {
          if (item && navigation.eventChannel) navigation.eventChannel.emit('providerRecord', item)
        }
      })
    },
    createProvider() {
      this.navigateToEdit(null, 'create')
    },
    editProvider(item) {
      this.navigateToEdit(item, 'edit')
    },
    testAndPublish(item) {
      this.navigateToEdit(item, 'publish')
    },
    async toggleEnabled(item) {
      const key = this.rowKey(item)
      if (this.busyKey) return
      this.busyKey = key
      try {
        await adminRemote.setProviderEnabled({ providerId: item.providerId, enabled: item.enabled !== true })
        uni.showToast({ title: item.enabled ? '实例已停用' : '实例已启用', icon: 'success' })
        await this.loadProviders()
      } catch (error) {
        uni.showToast({ title: error && error.message ? error.message : '启停操作失败', icon: 'none' })
      } finally {
        this.busyKey = ''
      }
    },
    confirmForceDisable(item) {
      if (!this.canForceDisable || !this.$refs.dangerConfirm) return
      this.$refs.dangerConfirm.open({
        title: '强制停用存储实例',
        message: '强制停用会阻止新任务，并尝试取消该实例下的非终态任务。该操作会写入审计记录。',
        expectedText: item.name || item.providerId,
        confirmLabel: '强制停用',
        context: { providerId: item.providerId, rowKey: this.rowKey(item) }
      })
    },
    async forceDisable(payload) {
      if (!this.canForceDisable || !payload || !payload.providerId || this.busyKey) return
      this.busyKey = payload.rowKey || payload.providerId
      try {
        const result = await adminRemote.forceDisableProvider({ providerId: payload.providerId, confirm: true })
        const cancelled = Number.isSafeInteger(result && result.cancelledTasks) ? result.cancelledTasks : 0
        const failed = Number.isSafeInteger(result && result.failedTasks) ? result.failedTasks : 0
        uni.showToast({ title: `已停用，取消 ${cancelled}，失败 ${failed}`, icon: failed ? 'none' : 'success' })
        await this.loadProviders()
      } catch (error) {
        uni.showToast({ title: error && error.message ? error.message : '强制停用失败', icon: 'none' })
      } finally {
        this.busyKey = ''
      }
    }
  }
}
</script>

<style scoped>
.provider-page {
  --ink: #172126;
  --muted: #697579;
  --line: #dce1df;
  --paper: #f2f2ed;
  --panel: #fffefb;
  --signal: #d29a35;
  min-height: 100vh;
  padding: 28px;
  background: var(--paper);
  color: var(--ink);
  font-family: "Bahnschrift", "Noto Sans SC", sans-serif;
  box-sizing: border-box;
}

.provider-head { display: flex; align-items: flex-end; justify-content: space-between; gap: 24px; padding-bottom: 22px; border-bottom: 3px solid #28363b; }
.provider-head__eyebrow, .provider-head__title, .provider-head__subtitle, .provider-sheet__code, .provider-sheet__title, .provider-identity text, .provider-stack text, .provider-card text { display: block; }
.provider-head__eyebrow, .provider-sheet__code { color: #8b671d; font-family: "Bahnschrift", monospace; font-size: 11px; font-weight: 700; letter-spacing: .16em; }
.provider-head__title { margin-top: 7px; font-size: 30px; font-weight: 700; }
.provider-head__subtitle { margin-top: 7px; color: var(--muted); font-size: 13px; }

.provider-button { display: inline-flex; align-items: center; justify-content: center; gap: 7px; height: 40px; margin: 0; padding: 0 18px; border-radius: 3px; font-size: 13px; font-weight: 650; line-height: 40px; }
.provider-button::after, .provider-icon-button::after, .provider-link::after, .provider-alert button::after { border: 0; }
.provider-button--primary { background: #243238; color: #fff; }
.provider-button--dark { background: #2b393e; color: #fff; }
.provider-button--ghost { border: 1px solid #c7cecd; background: transparent; color: #47555a; }

.provider-filter { display: grid; grid-template-columns: repeat(4, minmax(140px, 1fr)) auto; gap: 12px; margin-top: 18px; padding: 18px; border: 1px solid var(--line); background: #e9ebe7; }
.provider-filter__label { display: block; margin-bottom: 7px; color: #59666a; font-size: 11px; font-weight: 700; letter-spacing: .06em; }
.provider-filter__actions { display: flex; align-items: flex-end; gap: 8px; }

.provider-alert { display: flex; align-items: center; gap: 10px; margin-top: 14px; padding: 13px 15px; border: 1px solid #e6c3ba; background: #fff3ef; color: #7d3e36; font-size: 13px; }
.provider-alert text { flex: 1; }
.provider-alert button { margin: 0; background: transparent; color: #8b3026; font-size: 12px; }

.provider-sheet { margin-top: 14px; border: 1px solid var(--line); background: var(--panel); box-shadow: 0 12px 28px rgba(24,33,37,.05); }
.provider-sheet__header { display: flex; align-items: center; justify-content: space-between; padding: 18px 20px; border-bottom: 1px solid var(--line); }
.provider-sheet__actions { display: flex; align-items: center; gap: 8px; }
.provider-sheet__title { margin-top: 4px; font-size: 18px; font-weight: 700; }
.provider-icon-button { display: flex; align-items: center; justify-content: center; width: 38px; height: 38px; margin: 0; padding: 0; border: 1px solid #cbd1d0; border-radius: 3px; background: #fff; }

.provider-table-wrap { width: 100%; overflow-x: auto; }
.provider-identity__name { font-size: 13px; font-weight: 700; }
.provider-identity__meta, .provider-stack__muted { margin-top: 4px; color: #7c878a; font-size: 11px; }
.provider-stack { font-size: 12px; }
.provider-mono, .provider-revision, .provider-date { font-family: "Bahnschrift", monospace; font-size: 11px; }
.provider-mono { color: #415157; }
.provider-revision { display: inline-block; padding: 3px 6px; background: #edf0ee; font-weight: 700; }
.provider-date { color: #6f7b7e; }
.provider-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 3px 10px; }
.provider-link { min-width: 0; height: 30px; margin: 0; padding: 0; border: 0; background: transparent; color: #4b5a5f; font-size: 11px; line-height: 30px; }
.provider-link--accent { color: #946718; font-weight: 700; }
.provider-link--danger { color: #a5382d; }

.provider-loading { padding: 12px 20px 24px; }
.provider-loading__row { height: 44px; margin-top: 10px; background: linear-gradient(100deg, #eff0ed 20%, #fafaf7 45%, #eff0ed 70%); background-size: 220% 100%; animation: provider-pulse 1.4s linear infinite; }
@keyframes provider-pulse { to { background-position-x: -220%; } }
.provider-empty { padding: 66px 20px; text-align: center; }
.provider-empty__icon { display: flex; align-items: center; justify-content: center; width: 58px; height: 58px; margin: 0 auto; border: 1px solid #cbd1d0; border-radius: 50%; }
.provider-empty__title, .provider-empty__message { display: block; }
.provider-empty__title { margin-top: 15px; font-size: 16px; font-weight: 700; }
.provider-empty__message { margin-top: 7px; color: var(--muted); font-size: 12px; }

.provider-cards { display: none; padding: 12px; }
.provider-card { padding: 18px; border: 1px solid var(--line); background: #fff; }
.provider-card + .provider-card { margin-top: 10px; }
.provider-card__top { display: flex; justify-content: space-between; gap: 12px; }
.provider-card__name { font-size: 16px; font-weight: 700; }
.provider-card__id { margin-top: 4px; color: #7b8689; font-family: "Bahnschrift", monospace; font-size: 11px; }
.provider-card__provider { display: inline-block; margin-top: 13px; padding: 5px 8px; background: #26343a; color: #fff; font-size: 11px; }
.provider-card__grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; margin-top: 17px; }
.provider-card__grid > view > text:first-child { margin-bottom: 5px; color: #879093; font-size: 10px; text-transform: uppercase; }
.provider-card__grid > view > text:last-child { overflow: hidden; font-family: "Bahnschrift", monospace; font-size: 12px; text-overflow: ellipsis; }
.provider-card__date { margin-top: 17px; color: #828c8f; font-size: 11px; }
.provider-card__actions { display: flex; flex-wrap: wrap; gap: 14px; margin-top: 12px; padding-top: 10px; border-top: 1px solid var(--line); }
.provider-pagination { display: flex; justify-content: flex-end; padding: 18px 20px; border-top: 1px solid var(--line); }

@media (max-width: 1120px) {
  .provider-filter { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .provider-filter__actions { grid-column: span 2; }
}

@media (max-width: 760px) {
  .provider-page { padding: 14px; }
  .provider-head { align-items: stretch; flex-direction: column; }
  .provider-head__title { font-size: 25px; }
  .provider-button--primary { width: 100%; }
  .provider-filter { grid-template-columns: 1fr; padding: 14px; }
  .provider-filter__actions { grid-column: auto; }
  .provider-filter__actions .provider-button { flex: 1; }
  .provider-table-wrap { display: none; }
  .provider-cards { display: block; }
  .provider-pagination { justify-content: center; }
}

@media (max-width: 420px) {
  .provider-card__grid { grid-template-columns: 1fr; }
  .provider-alert { align-items: flex-start; flex-wrap: wrap; }
}
</style>
