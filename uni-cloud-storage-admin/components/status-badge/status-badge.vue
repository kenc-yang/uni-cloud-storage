<template>
  <view class="status-badge" :class="['status-badge--' + tone, compact ? 'status-badge--compact' : '']">
    <view class="status-badge__dot" aria-hidden="true"></view>
    <text class="status-badge__label">{{ displayLabel }}</text>
  </view>
</template>

<script>
const LABELS = Object.freeze({
  enabled: '已启用',
  disabled: '已停用',
  created: '已创建',
  authorized: '已授权',
  healthy: '健康',
  unhealthy: '异常',
  unchecked: '未检测',
  draft: '草稿',
  published: '已发布',
  succeeded: '成功',
  success: '成功',
  failed: '失败',
  pending: '待处理',
  processing: '处理中',
  available: '可用',
  uploading: '上传中',
  completing: '完成中',
  waiting_network: '等待网络',
  paused: '已暂停',
  cancelled: '已取消',
  expired: '已过期',
  rejected: '已拒绝',
  deleting: '删除中',
  deleted: '已删除',
  missing: '缺失',
  skipped: '无需处理',
  public: '公开',
  private: '私有'
})

const POSITIVE = Object.freeze(['enabled', 'healthy', 'published', 'succeeded', 'success', 'available'])
const NEGATIVE = Object.freeze(['unhealthy', 'failed', 'rejected', 'missing'])
const ATTENTION = Object.freeze(['unchecked', 'draft', 'pending', 'processing', 'uploading', 'completing', 'waiting_network', 'paused', 'deleting'])

export default {
  name: 'StatusBadge',
  props: {
    status: {
      type: [String, Boolean],
      default: 'unchecked'
    },
    label: {
      type: String,
      default: ''
    },
    compact: {
      type: Boolean,
      default: false
    }
  },
  computed: {
    normalizedStatus() {
      if (this.status === true) return 'enabled'
      if (this.status === false) return 'disabled'
      return typeof this.status === 'string' ? this.status.toLowerCase().trim() : 'unchecked'
    },
    tone() {
      if (POSITIVE.includes(this.normalizedStatus)) return 'positive'
      if (NEGATIVE.includes(this.normalizedStatus)) return 'negative'
      if (ATTENTION.includes(this.normalizedStatus)) return 'attention'
      return 'neutral'
    },
    displayLabel() {
      return this.label || LABELS[this.normalizedStatus] || this.normalizedStatus || '未知'
    }
  }
}
</script>

<style scoped>
.status-badge {
  --badge-color: #60707a;
  --badge-bg: #edf1f2;
  display: inline-flex;
  align-items: center;
  min-height: 28px;
  padding: 0 10px;
  border: 1px solid color-mix(in srgb, var(--badge-color) 24%, transparent);
  border-radius: 3px;
  background: var(--badge-bg);
  color: var(--badge-color);
  font-family: "Bahnschrift", "Noto Sans SC", sans-serif;
  font-size: 12px;
  font-weight: 650;
  letter-spacing: .04em;
  white-space: nowrap;
  box-sizing: border-box;
}

.status-badge--compact {
  min-height: 22px;
  padding: 0 7px;
  font-size: 11px;
}

.status-badge--positive {
  --badge-color: #176b4d;
  --badge-bg: #e4f2eb;
}

.status-badge--negative {
  --badge-color: #a5382d;
  --badge-bg: #f8e9e5;
}

.status-badge--attention {
  --badge-color: #89591b;
  --badge-bg: #f8eed7;
}

.status-badge__dot {
  width: 6px;
  height: 6px;
  margin-right: 7px;
  border-radius: 50%;
  background: currentColor;
  box-shadow: 0 0 0 3px color-mix(in srgb, currentColor 12%, transparent);
}

.status-badge__label {
  line-height: 1;
}
</style>
