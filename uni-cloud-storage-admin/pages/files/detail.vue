<template>
  <view class="detail-page">
    <view class="detail-header">
      <view><text class="eyebrow">文件存储清单</text><text class="title">文件详情</text><text class="subtitle">{{ record ? show(record.originalFilename) : '查看文件属性和处理状态' }}</text></view>
      <status-badge v-if="record" :status="record.status" :label="statusLabel(record.status)" />
    </view>
    <view v-if="errorMessage" class="state state--error"><text>{{ errorMessage }}</text><button size="mini" @click="loadDetail">重试</button></view>
    <view v-else-if="loading" class="state"><uni-load-more status="loading" /></view>
    <view v-else-if="!record" class="state"><text>未找到该文件记录</text></view>
    <template v-else>
      <view class="notice">默认展示业务所需信息；内部编号、校验值和云端位置可在技术详情中查看。</view>
      <view class="detail-grid">
        <view class="card"><text class="card-title">业务归属</text><view class="kv"><text>用户编号</text><text class="mono">{{ show(record.userId) }}</text></view><view class="kv"><text>业务场景</text><text>{{ show(record.scene) }}</text></view><view class="kv"><text>存储实例</text><text class="mono">{{ show(record.providerInstanceId) }}</text></view><view class="kv"><text>访问方式</text><text>{{ visibilityLabel(record.visibility) }}</text></view></view>
        <view class="card"><text class="card-title">文件属性</text><view class="kv"><text>文件名</text><text>{{ show(record.originalFilename) }}</text></view><view class="kv"><text>文件类型</text><text>{{ fileTypeLabel(record.mimeType, record.extension) }}</text></view><view class="kv"><text>文件后缀</text><text>{{ show(record.extension) }}</text></view><view class="kv"><text>文件大小</text><text class="mono">{{ formatBytes(record.size) }}</text></view></view>
        <view class="card"><text class="card-title">时间轴</text><view class="kv"><text>创建</text><text>{{ formatTime(record.createdAt) }}</text></view><view class="kv"><text>完成</text><text>{{ formatTime(record.completedAt) }}</text></view><view class="kv"><text>认领</text><text>{{ formatTime(record.claimedAt) }}</text></view><view class="kv"><text>更新</text><text>{{ formatTime(record.updatedAt) }}</text></view></view>
      </view>
      <button class="technical-toggle" size="mini" @click="technicalOpen = !technicalOpen">{{ technicalOpen ? '收起技术详情' : '查看技术详情' }}</button>
      <view v-if="technicalOpen" class="physical-card"><text class="card-title">技术详情</text><view class="kv"><text>文件编号</text><text class="mono wrap">{{ fileId }}</text></view><view class="kv"><text>校验方式</text><text>{{ checksumLabel(record.checksumAlgorithm) }}</text></view><view class="kv"><text>校验值</text><text class="mono wrap">{{ show(record.checksumValue) }}</text></view><view class="kv"><text>云端校验标识</text><text class="mono wrap">{{ show(record.etag) }}</text></view><view class="kv"><text>未通过原因代码</text><text class="mono">{{ show(record.rejectionCode) }}</text></view><template v-if="record.physicalLocation"><view class="kv"><text>存储空间</text><text class="mono wrap">{{ show(record.physicalLocation.bucket) }}</text></view><view class="kv"><text>云端文件路径</text><text class="mono wrap">{{ show(record.physicalLocation.objectKey) }}</text></view></template></view>
      <view v-if="canDelete && record.status !== 'deleted'" class="danger-zone"><view><text class="danger-title">危险操作</text><text class="danger-copy">删除后无法通过控制台恢复，需要输入文件编号末 6 位确认。</text></view><button class="danger-button" size="mini" :disabled="deleting" @click="requestDelete">删除文件</button></view>
    </template>
    <danger-confirm ref="dangerConfirm" @confirm="deleteFile" />
  </view>
</template>

<script>
import { adminRemote } from '../../js_sdk/admin-remote.js'
import { toFileDiagnostic } from '../../js_sdk/diagnostic-view.js'
import PERMISSIONS from '../../js_sdk/permissions.js'
const STATUS_LABELS=Object.freeze({pending:'等待处理',processing:'处理中',available:'可用',deleting:'删除中',deleted:'已删除',missing:'文件缺失',rejected:'未通过校验'})
const VISIBILITY_LABELS=Object.freeze({public:'公开访问',private:'仅授权访问'})
const MIME_LABELS=Object.freeze({'image/jpeg':'JPEG 图片','image/png':'PNG 图片','image/gif':'GIF 图片','image/webp':'WebP 图片','video/mp4':'MP4 视频','audio/mpeg':'MP3 音频','application/pdf':'PDF 文档','application/zip':'ZIP 压缩包','text/plain':'文本文件'})
const CHECKSUM_LABELS=Object.freeze({md5:'MD5 校验',sha1:'SHA-1 校验',sha256:'SHA-256 校验','sha-1':'SHA-1 校验','sha-256':'SHA-256 校验'})

export default {
  data() { return { fileId: '', record: null, loading: false, deleting: false, errorMessage: '', technicalOpen: false } },
  computed: { canDelete() { return typeof this.$hasPermission === 'function' && this.$hasPermission(PERMISSIONS.FILE_DELETE) } },
  onLoad(options) { this.fileId = decodeURIComponent((options && options.fileId) || ''); this.loadDetail() },
  methods: {
    async loadDetail() {
      if (!this.fileId) { this.errorMessage = '缺少文件编号'; return }
      this.loading = true; this.errorMessage = ''
      try {
        const input = { fileId: this.fileId, page: 1, pageSize: 1 }
        if (this.canDelete) input.includePhysicalLocation = true
        const result = await adminRemote.listFiles(input)
        const item = Array.isArray(result && result.items) ? result.items[0] : null
        this.record = item ? toFileDiagnostic(item, { canSeePhysicalLocation: this.canDelete }) : null
      } catch (error) { this.record = null; this.errorMessage = error && error.message ? error.message : '文件详情加载失败' }
      finally { this.loading = false }
    },
    requestDelete() {
      this.$refs.dangerConfirm.open({ title: '确认删除文件', message: `请输入文件编号末 6 位：${this.fileId.slice(-6)}`, expectedText: this.fileId.slice(-6), confirmLabel: '永久删除', context: { fileId: this.fileId } })
    },
    async deleteFile(payload) {
      if (!payload || payload.fileId !== this.fileId || this.deleting) return
      this.deleting = true
      try { await adminRemote.deleteFileAsAdmin({ fileId: this.fileId }); uni.showToast({ title: '删除已提交', icon: 'success' }); await this.loadDetail() }
      catch (error) { uni.showToast({ title: error && error.message ? error.message : '删除失败', icon: 'none' }) }
      finally { this.deleting = false }
    },
    statusLabel(value) { return STATUS_LABELS[value] || '未知状态' },
    visibilityLabel(value) { return VISIBILITY_LABELS[value] || '未设置访问方式' },
    fileTypeLabel(mimeType, extension) { const mime=typeof mimeType==='string'?mimeType.toLowerCase():'';if(MIME_LABELS[mime])return MIME_LABELS[mime];if(mime.startsWith('image/'))return '图片文件';if(mime.startsWith('video/'))return '视频文件';if(mime.startsWith('audio/'))return '音频文件';if(mime.startsWith('text/'))return '文本文件';const suffix=typeof extension==='string'?extension.replace(/^\./,'').toUpperCase():'';return suffix?`${suffix} 文件`:'其他文件' },
    checksumLabel(value) { const normalized=typeof value==='string'?value.toLowerCase():'';return CHECKSUM_LABELS[normalized]||'未提供校验方式' },
    show(value) { return value === undefined || value === null || value === '' ? '—' : value },
    formatTime(value) { return value ? new Date(value).toLocaleString() : '—' },
    formatBytes(value) { if (!Number.isFinite(value)) return '—'; if (value < 1024) return `${value} B`; const units=['KB','MB','GB','TB']; let amount=value/1024; let index=0; while(amount>=1024&&index<units.length-1){amount/=1024;index+=1} return `${amount.toFixed(amount>=10?1:2)} ${units[index]}` }
  }
}
</script>

<style scoped>
.detail-page{min-height:100vh;padding:28px;background:#eef1f3;color:#1b252b;box-sizing:border-box;font-family:"DIN Alternate","Microsoft YaHei",sans-serif}.detail-header{display:flex;justify-content:space-between;align-items:flex-start;padding:25px 28px;background:#172127;color:#fff;border-left:6px solid #e59b2f}.eyebrow,.title,.subtitle,.card-title,.danger-title,.danger-copy{display:block}.eyebrow{font:700 12px Consolas,monospace;letter-spacing:2px;color:#e59b2f}.title{margin-top:6px;font-size:28px;font-weight:800}.subtitle{margin-top:8px;color:#b8c1c6}.mono{font-family:Consolas,monospace}.notice{margin-top:16px;padding:13px 16px;background:#fff7e8;border-left:4px solid #d88a22;color:#704811;font-size:13px}.detail-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;margin-top:16px}.card,.physical-card{padding:20px;background:#fff;border:1px solid #d8dee2}.card-title{margin-bottom:12px;color:#34434b;font-size:13px;font-weight:800;letter-spacing:1px;text-transform:uppercase}.kv{display:grid;grid-template-columns:110px 1fr;gap:16px;padding:9px 0;border-top:1px solid #edf0f2}.kv>text:first-child{color:#76838a}.kv>text:last-child{text-align:right}.wrap{word-break:break-all}.physical-card{margin-top:16px;border-top:3px solid #50636c}.danger-zone{display:flex;justify-content:space-between;align-items:center;gap:20px;margin-top:24px;padding:20px;background:#fff1ef;border:1px solid #e0aaa4}.danger-title{font-weight:800;color:#8d2e26}.danger-copy{margin-top:6px;color:#8e6662;font-size:13px}.danger-button{margin:0;background:#a53d33;color:#fff;border:0;border-radius:2px}.state{min-height:220px;display:flex;justify-content:center;align-items:center;gap:12px}.state--error{color:#903a31}
.technical-toggle{margin:16px 0 0;padding:0 10px;color:#536269;font-size:11px;background:#fff;border:1px solid #ccd5d8;border-radius:2px}.technical-toggle::after{border:0}
@media(max-width:760px){.detail-page{padding:14px}.detail-header{padding:20px;gap:14px}.detail-grid{grid-template-columns:1fr}.kv{grid-template-columns:90px 1fr}.danger-zone{align-items:flex-start;flex-direction:column}.danger-button{width:100%}}
</style>
