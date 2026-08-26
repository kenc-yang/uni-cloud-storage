<template>
  <view class="ops-page">
    <view class="ops-hero">
      <view>
        <text class="ops-eyebrow">文件存储清单</text>
        <text class="ops-title">文件记录</text>
        <text class="ops-subtitle">按业务、用户和状态查找已上传文件。</text>
      </view>
      <view class="ops-counter"><text class="ops-counter__value">{{ total }}</text><text>条记录</text></view>
    </view>

    <view class="filter-panel">
      <view class="filter-grid">
        <uni-easyinput v-model="filters.userId" placeholder="用户编号" clearable />
        <uni-easyinput v-model="filters.scene" placeholder="业务场景" clearable />
        <uni-data-select v-model="filters.status" :localdata="statusOptions" placeholder="全部状态" />
        <uni-data-select v-model="filters.visibility" :localdata="visibilityOptions" placeholder="全部可见性" />
        <view class="range-field"><uni-datetime-picker v-model="filters.range" type="datetimerange" range-separator="至" /></view>
        <template v-if="advancedFiltersOpen"><uni-easyinput v-model="filters.fileId" placeholder="文件编号" clearable /><uni-easyinput v-model="filters.providerInstanceId" placeholder="存储实例编号" clearable /></template>
      </view>
      <view class="filter-actions">
        <button class="button button--ghost" size="mini" @click="advancedFiltersOpen = !advancedFiltersOpen">{{ advancedFiltersOpen ? '收起更多筛选' : '更多筛选' }}</button>
        <button class="button button--ghost" size="mini" @click="resetFilters">重置</button>
        <button class="button button--primary" size="mini" :disabled="loading" @click="search">查询</button>
      </view>
    </view>

    <view v-if="errorMessage" class="state-panel state-panel--error">
      <text>{{ errorMessage }}</text><button size="mini" @click="loadFiles">重试</button>
    </view>
    <view v-else-if="loading" class="state-panel"><uni-load-more status="loading" :content-text="{ contentdown: '正在读取文件索引', contentrefresh: '正在读取文件索引', contentnomore: '正在读取文件索引' }" /></view>
    <view v-else-if="items.length === 0" class="state-panel state-panel--empty">
      <text class="state-title">没有匹配的文件</text><text>调整筛选条件后重新查询。</text>
    </view>
    <view v-else class="table-shell">
      <uni-table stripe empty-text="暂无数据">
        <uni-tr>
          <uni-th width="120" align="left">状态</uni-th>
          <uni-th width="160" align="left">用户 / 场景</uni-th><uni-th width="180" align="left">文件</uni-th>
          <uni-th width="120" align="right">大小</uni-th>
          <uni-th width="170" align="left">更新时间</uni-th><uni-th width="90" align="center">操作</uni-th>
        </uni-tr>
        <uni-tr v-for="item in items" :key="item.fileId">
          <uni-td><status-badge :status="item.status" :label="statusLabel(item.status)" /></uni-td>
          <uni-td><text class="cell-main">{{ item.userId || '—' }}</text><text class="cell-sub">{{ item.scene || '—' }} · {{ visibilityLabel(item.visibility) }}</text></uni-td>
          <uni-td><text class="cell-main ellipsis">{{ item.originalFilename || '未命名' }}</text><text class="cell-sub">{{ fileTypeLabel(item.mimeType, item.extension) }}</text></uni-td>
          <uni-td align="right"><text class="mono">{{ formatBytes(item.size) }}</text></uni-td>
          <uni-td><text>{{ formatTime(item.updatedAt) }}</text></uni-td>
          <uni-td align="center"><button class="table-link" size="mini" @click="openDetail(item.fileId)">详情</button></uni-td>
        </uni-tr>
      </uni-table>
      <view class="pagination-row"><uni-pagination :current="page" :page-size="pageSize" :total="total" show-icon @change="changePage" /></view>
    </view>
  </view>
</template>

<script>
import { adminRemote } from '../../js_sdk/admin-remote.js'
import { toFileDiagnostic } from '../../js_sdk/diagnostic-view.js'

const EMPTY_FILTERS = () => ({ fileId: '', userId: '', scene: '', providerInstanceId: '', status: '', visibility: '', range: [] })
const STATUS_LABELS = Object.freeze({ pending: '等待处理', processing: '处理中', available: '可用', deleting: '删除中', deleted: '已删除', missing: '文件缺失', rejected: '未通过校验' })
const VISIBILITY_LABELS = Object.freeze({ public: '公开访问', private: '仅授权访问' })
const MIME_LABELS = Object.freeze({ 'image/jpeg': 'JPEG 图片', 'image/png': 'PNG 图片', 'image/gif': 'GIF 图片', 'image/webp': 'WebP 图片', 'video/mp4': 'MP4 视频', 'audio/mpeg': 'MP3 音频', 'application/pdf': 'PDF 文档', 'application/zip': 'ZIP 压缩包', 'text/plain': '文本文件' })

export default {
  data() {
    return {
      filters: EMPTY_FILTERS(), items: [], total: 0, page: 1, pageSize: 20,
      loading: false, errorMessage: '', advancedFiltersOpen: false,
      statusOptions: Object.entries(STATUS_LABELS).map(([value, text]) => ({ value, text })),
      visibilityOptions: Object.entries(VISIBILITY_LABELS).map(([value, text]) => ({ value, text }))
    }
  },
  onLoad() { this.loadFiles() },
  methods: {
    compact(input) { return Object.fromEntries(Object.entries(input).filter(([, value]) => value !== '' && value !== undefined)) },
    rangeInput() {
      const range = Array.isArray(this.filters.range) ? this.filters.range : []
      const from = range[0] ? new Date(range[0]).getTime() : undefined
      const to = range[1] ? new Date(range[1]).getTime() : undefined
      return { from: Number.isFinite(from) ? from : undefined, to: Number.isFinite(to) ? to : undefined }
    },
    async loadFiles() {
      this.loading = true; this.errorMessage = ''
      try {
        const result = await adminRemote.listFiles(this.compact({ ...this.filters, range: undefined, ...this.rangeInput(), page: this.page, pageSize: this.pageSize }))
        this.items = (Array.isArray(result && result.items) ? result.items : []).map(item => toFileDiagnostic(item))
        this.total = Number.isSafeInteger(result && result.total) ? result.total : this.items.length
      } catch (error) { this.items = []; this.total = 0; this.errorMessage = error && error.message ? error.message : '文件记录加载失败' }
      finally { this.loading = false }
    },
    search() { this.page = 1; this.loadFiles() },
    resetFilters() { this.filters = EMPTY_FILTERS(); this.search() },
    changePage(event) { this.page = event.current; this.loadFiles() },
    openDetail(fileId) { uni.navigateTo({ url: `/uni_modules/uni-cloud-storage-admin/pages/files/detail?fileId=${encodeURIComponent(fileId)}` }) },
    statusLabel(value) { return STATUS_LABELS[value] || '未知状态' },
    visibilityLabel(value) { return VISIBILITY_LABELS[value] || '未设置访问方式' },
    fileTypeLabel(mimeType, extension) {
      const mime = typeof mimeType === 'string' ? mimeType.toLowerCase() : ''
      if (MIME_LABELS[mime]) return MIME_LABELS[mime]
      if (mime.startsWith('image/')) return '图片文件'
      if (mime.startsWith('video/')) return '视频文件'
      if (mime.startsWith('audio/')) return '音频文件'
      if (mime.startsWith('text/')) return '文本文件'
      const suffix = typeof extension === 'string' ? extension.replace(/^\./, '').toUpperCase() : ''
      return suffix ? `${suffix} 文件` : '其他文件'
    },
    formatBytes(value) {
      if (!Number.isFinite(value) || value < 0) return '—'
      if (value < 1024) return `${value} B`
      const units = ['KB', 'MB', 'GB', 'TB']; let amount = value / 1024; let unit = 0
      while (amount >= 1024 && unit < units.length - 1) { amount /= 1024; unit += 1 }
      return `${amount.toFixed(amount >= 10 ? 1 : 2)} ${units[unit]}`
    },
    formatTime(value) { return value ? new Date(value).toLocaleString() : '—' }
  }
}
</script>

<style scoped>
.ops-page{min-height:100vh;padding:28px;background:#eef1f3;color:#182128;box-sizing:border-box;font-family:"DIN Alternate","Microsoft YaHei",sans-serif}.ops-hero{display:flex;justify-content:space-between;align-items:flex-end;padding:26px 28px;background:#172127;color:#f7f4ec;border-left:6px solid #e59b2f;box-shadow:0 12px 28px rgba(23,33,39,.16)}.ops-eyebrow,.ops-title,.ops-subtitle{display:block}.ops-eyebrow{font:700 12px/1.4 Consolas,monospace;letter-spacing:2px;color:#e59b2f}.ops-title{margin-top:5px;font-size:28px;font-weight:800;letter-spacing:1px}.ops-subtitle{margin-top:8px;color:#aebac0;font-size:13px}.ops-counter{display:flex;gap:8px;align-items:baseline;color:#aebac0}.ops-counter__value{font:700 30px/1 Consolas,monospace;color:#fff}.filter-panel{margin-top:18px;padding:18px;background:#fff;border:1px solid #d8dee2}.filter-grid{display:grid;grid-template-columns:repeat(4,minmax(160px,1fr));gap:12px}.range-field{grid-column:span 2}.filter-actions{display:flex;justify-content:flex-end;gap:10px;margin-top:14px}.button{margin:0;border-radius:2px;font-weight:700}.button--primary{background:#cc7b17;color:#fff;border:1px solid #cc7b17}.button--ghost{background:#fff;color:#46545c;border:1px solid #aeb9bf}.state-panel{margin-top:18px;min-height:180px;display:flex;flex-direction:column;justify-content:center;align-items:center;gap:12px;background:#fff;border:1px dashed #bcc6cb;color:#69777f}.state-panel--error{border-color:#d6a3a0;color:#8d342e}.state-title{font-size:17px;font-weight:700;color:#303d44}.table-shell{margin-top:18px;background:#fff;border-top:3px solid #26343c;overflow-x:auto}.table-shell .uni-table{min-width:1240px}.mono{font-family:Consolas,"SFMono-Regular",monospace}.id-cell{font-size:12px;color:#2d596e}.cell-main,.cell-sub{display:block}.cell-main{color:#26343c}.cell-sub{margin-top:4px;font-size:12px;color:#7a878e}.ellipsis{max-width:170px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.table-link{margin:0 auto;padding:0 10px;color:#9a5609;background:#fff7e9;border:1px solid #e7bc7e;border-radius:2px}.pagination-row{display:flex;justify-content:flex-end;padding:16px;border-top:1px solid #e3e8eb}
@media(max-width:760px){.ops-page{padding:14px}.ops-hero{align-items:flex-start;gap:18px;padding:20px}.ops-counter{flex-direction:column;align-items:flex-end}.ops-subtitle{line-height:1.6}.filter-grid{grid-template-columns:1fr}.range-field{grid-column:span 1}.filter-actions .button{flex:1}.table-shell{margin-left:-14px;margin-right:-14px}.pagination-row{justify-content:center;position:sticky;left:0;width:100vw;box-sizing:border-box}}
</style>
