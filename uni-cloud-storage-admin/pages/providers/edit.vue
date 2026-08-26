<template>
  <view class="edit-page">
    <view class="edit-head">
      <button class="edit-head__back" @click="goBack" aria-label="返回实例列表">
        <uni-icons type="back" size="18" color="#d9e0e0" />
      </button>
      <view class="edit-head__content">
        <text class="edit-head__eyebrow">存储服务配置</text>
        <text class="edit-head__title">{{ isExisting ? '编辑存储实例' : '创建存储实例' }}</text>
        <text class="edit-head__subtitle">密钥仅用于当前提交，服务端不会回显明文</text>
      </view>
      <view v-if="isExisting" class="edit-head__state">
        <status-badge :status="form.configStatus" />
        <text>版本 {{ safeRevision(form.configRevision) }}</text>
      </view>
    </view>

    <view v-if="loadingExisting" class="edit-loading">
      <view class="edit-loading__bar"></view>
      <text>读取实例安全视图…</text>
    </view>

    <template v-else>
      <view v-if="errorMessage" class="edit-alert edit-alert--error">
        <uni-icons type="info-filled" size="18" color="#a5382d" />
        <view>
          <text class="edit-alert__title">操作未完成</text>
          <text class="edit-alert__message">{{ errorMessage }}</text>
        </view>
      </view>

      <view v-if="!canWrite" class="edit-alert edit-alert--notice">
        <uni-icons type="locked-filled" size="18" color="#7d5a20" />
        <view>
          <text class="edit-alert__title">只读模式</text>
          <text class="edit-alert__message">当前账号没有修改存储实例的权限。</text>
        </view>
      </view>

      <view class="edit-layout">
        <view class="edit-main">
          <view class="edit-panel">
            <view class="edit-panel__head">
              <text class="edit-panel__index">01</text>
              <view>
                <text class="edit-panel__title">实例身份</text>
                <text class="edit-panel__subtitle">固定厂商与可审计的实例标识</text>
              </view>
            </view>
            <view class="edit-fields edit-fields--two">
              <uni-forms-item label="实例编号" :error-message="errors.providerId || ''" required>
                <uni-easyinput v-model="form.providerId" :disabled="isExisting || !canWrite" placeholder="例如：生产主存储-01" @input="invalidateTest" />
                <text class="edit-field__hint">用于系统内唯一识别该实例，创建后不可修改。</text>
              </uni-forms-item>
              <uni-forms-item label="实例名称" :error-message="errors.name || ''" required>
                <uni-easyinput v-model="form.name" :disabled="!canWrite" placeholder="例如：生产主存储" @input="invalidateTest" />
              </uni-forms-item>
              <uni-forms-item label="存储厂商" :error-message="errors.provider || ''" required>
                <uni-data-select v-model="form.provider" :localdata="providerSelectOptions" :disabled="isExisting || !canWrite" :clear="false" @change="providerChanged" />
              </uni-forms-item>
              <uni-forms-item label="空间访问方式" :error-message="errors.bucketAccessMode || ''" required>
                <uni-data-select v-model="form.bucketAccessMode" :localdata="accessModeOptions" :disabled="!canWrite" :clear="false" @change="invalidateTest" />
              </uni-forms-item>
            </view>
          </view>

          <view class="edit-panel">
            <view class="edit-panel__head">
              <text class="edit-panel__index">02</text>
              <view>
                <text class="edit-panel__title">存储位置</text>
                <text class="edit-panel__subtitle">{{ currentProvider.label }} 固定配置字段</text>
              </view>
            </view>
            <view class="edit-fields edit-fields--two">
              <uni-forms-item :label="currentProvider.bucketLabel" :error-message="errors.bucket || ''" required>
                <uni-easyinput v-model="form.bucket" :disabled="!canWrite" :placeholder="bucketPlaceholder" @input="invalidateTest" />
                <text class="edit-field__hint">请从云厂商控制台复制完整名称，腾讯云名称需包含账号编号。</text>
              </uni-forms-item>
              <uni-forms-item label="所在区域代码" :error-message="errors.region || ''" required>
                <uni-easyinput v-model="form.region" :disabled="!canWrite" placeholder="例如：cn-hangzhou" @input="invalidateTest" />
                <text class="edit-field__hint">请从云厂商控制台复制该存储空间的完整区域代码。</text>
              </uni-forms-item>
              <uni-forms-item class="edit-field--wide" label="公开访问 / CDN 域名" :error-message="errors.publicDomain || ''">
                <uni-easyinput v-model="form.publicDomain" :disabled="!canWrite" placeholder="https://cdn.example.com" @input="invalidateTest" />
                <text class="edit-field__hint">
                  {{ form.provider === 'qiniu-kodo' ? '七牛官方测试域名可在开发阶段使用 HTTP；其他厂商只接受 HTTPS。' : '公开路由使用该实例时需要 HTTPS 域名；私有实例可留空。' }}
                </text>
              </uni-forms-item>
            </view>

            <button class="advanced-toggle" @click="advancedOpen = !advancedOpen">
              <uni-icons :type="advancedOpen ? 'up' : 'down'" size="14" color="#536166" />
              <text>{{ advancedOpen ? '收起高级设置' : '展开高级设置' }}</text>
              <text class="advanced-toggle__tag">高级</text>
            </button>
            <view v-if="advancedOpen" class="advanced-box">
              <uni-forms-item label="自定义接口地址" :error-message="errors.endpoint || ''">
                <uni-easyinput v-model="form.endpoint" :disabled="!canWrite" placeholder="https://storage.example.com" @input="invalidateTest" />
                <text class="edit-field__hint">仅在专有网络或兼容端点场景填写；必须为安全的 HTTPS 基础地址。</text>
              </uni-forms-item>
              <uni-forms-item
                v-if="form.bucketAccessMode === 'public'"
                label="防盗链来源白名单"
                :error-message="errors.refererWhitelistText || ''"
              >
                <uni-easyinput v-model="form.refererWhitelistText" type="textarea" :disabled="!canWrite" placeholder="每行一个域名，支持 *.example.com" @input="invalidateTest" />
                <view class="http-test-opt-in"><switch :checked="form.allowEmptyReferer" :disabled="!canWrite" color="#a5382d" @change="allowEmptyRefererChanged" /><text class="edit-field__hint">允许用户直接打开文件地址。</text></view>
                <text class="edit-field__hint">需先在云厂商或 CDN 控制台配置相同规则；配置检测会验证声明是否一致。</text>
              </uni-forms-item>
              <uni-forms-item v-if="form.provider === 'qiniu-kodo'" label="七牛开发测试域名" :error-message="errors.allowHttpTestDomain || ''">
                <view class="http-test-opt-in"><switch :checked="form.allowHttpTestDomain" :disabled="!canWrite" color="#a5382d" @change="httpTestDomainChanged" /><view><text class="http-test-opt-in__title">允许官方 HTTP 测试域名</text><text class="edit-field__hint">仅用于本地开发和联调，正式环境应使用 HTTPS 自定义域名。</text></view></view>
              </uni-forms-item>
            </view>
          </view>

          <view class="edit-panel edit-panel--credentials">
            <view class="edit-panel__head">
              <text class="edit-panel__index">03</text>
              <view>
                <text class="edit-panel__title">访问凭证</text>
                <text class="edit-panel__subtitle">每次保存或检测均需重新输入，提交后立即清空</text>
              </view>
              <view v-if="form.credentialHint" class="credential-hint">
                <text>当前凭证</text>
                <text>{{ form.credentialHint }}</text>
              </view>
            </view>
            <view class="edit-fields edit-fields--two">
              <uni-forms-item label="访问密钥标识" :error-message="errors.accessKey || ''" required>
                <uni-easyinput v-model="form.accessKey" type="password" :disabled="!canWrite" :placeholder="currentProvider.accessKeyLabel" :clearable="false" @input="invalidateTest" />
                <text class="edit-field__hint">输入内容默认遮挡；此项对应 {{ currentProvider.accessKeyLabel }}。</text>
              </uni-forms-item>
              <uni-forms-item label="访问密钥" :error-message="errors.secretKey || ''" required>
                <uni-easyinput v-model="form.secretKey" type="password" :disabled="!canWrite" :placeholder="currentProvider.secretKeyLabel" :clearable="false" @input="invalidateTest" />
                <text class="edit-field__hint">输入内容默认遮挡；此项对应 {{ currentProvider.secretKeyLabel }}。</text>
              </uni-forms-item>
            </view>
            <view class="credential-notice">
              <uni-icons type="locked" size="17" color="#9a6d20" />
              <text>页面只显示不可逆的凭证提示。访问密钥不会写入页面缓存，也不会输出到控制台。</text>
            </view>
          </view>

          <view v-if="testResult" class="edit-panel edit-panel--test">
            <view class="test-head">
              <view>
                <text class="edit-panel__title">配置检测结果</text>
                <text class="edit-panel__subtitle">使用随机探针验证权限；页面仅接收安全布尔项和标准错误码</text>
              </view>
              <status-badge :status="testResult.ok ? 'succeeded' : 'failed'" :label="testResult.ok ? '检测通过' : '检测失败'" />
            </view>
            <view class="capability-grid">
              <view v-for="capability in capabilityRows" :key="capability.key" class="capability-row">
                <text class="capability-row__label">{{ capability.label }}</text>
                <status-badge :status="capability.status" :label="capability.resultLabel" compact />
              </view>
            </view>
            <view v-if="testResult.errorCode" class="test-error-code">
              <text>标准错误码</text>
              <text>{{ testResult.errorCode }}</text>
            </view>
          </view>
        </view>

        <view class="edit-aside">
          <view class="protocol-card">
            <text class="protocol-card__code">安全发布流程</text>
            <view class="protocol-step" :class="{ 'protocol-step--done': hasSavedDraft }">
              <text>1</text><view><text>保存禁用草稿</text><text>不会接收新上传任务</text></view>
            </view>
            <view class="protocol-step" :class="{ 'protocol-step--done': testPassed }">
              <text>2</text><view><text>检测并固化草稿</text><text>五项探针通过后保存同一份配置</text></view>
            </view>
            <view class="protocol-step" :class="{ 'protocol-step--done': form.configStatus === 'published' }">
              <text>3</text><view><text>发布实例</text><text>发布后再按健康状态启用</text></view>
            </view>
          </view>
          <view v-if="isExisting" class="revision-card">
            <text class="revision-card__label">当前安全视图</text>
            <text class="revision-card__value">版本 {{ safeRevision(form.configRevision) }}</text>
            <view><text>配置</text><status-badge :status="form.configStatus" compact /></view>
            <view><text>启用</text><status-badge :status="form.enabled" compact /></view>
            <view><text>健康</text><status-badge :status="form.healthStatus" compact /></view>
            <text v-if="form.healthErrorCode" class="revision-card__error">{{ form.healthErrorCode }}</text>
          </view>
        </view>
      </view>

      <view v-if="canWrite" class="edit-actions">
        <view class="edit-actions__note">
          <uni-icons type="info" size="16" color="#697579" />
          <text>{{ actionNote }}</text>
        </view>
        <view class="edit-actions__buttons">
          <button class="edit-action edit-action--ghost" :disabled="busy" @click="saveDraft">{{ saving ? '保存中…' : '保存禁用草稿' }}</button>
          <button class="edit-action edit-action--test" :disabled="busy" @click="testConfiguration">{{ testing ? '检测中…' : '检测配置' }}</button>
          <button class="edit-action edit-action--publish" :disabled="busy || !testPassed" @click="publishProvider">{{ publishing ? '发布中…' : '发布实例' }}</button>
        </view>
      </view>
    </template>
  </view>
</template>

<script>
import { adminRemote } from '../../js_sdk/admin-remote.js'
import PERMISSIONS from '../../js_sdk/permissions.js'
import {
  PROVIDER_OPTIONS,
  clearProviderSecrets,
  createProviderEditModel,
  providerMeta,
  toProviderDraftInput,
  toProviderEditModel,
  toProviderTestInput,
  validateProviderEditModel
} from '../../js_sdk/provider-form.js'

const CAPABILITIES = Object.freeze([
  { key: 'upload', label: '上传探针' },
  { key: 'head', label: '对象查询' },
  { key: 'multipart', label: '分片上传' },
  { key: 'delete', label: '探针删除' },
  { key: 'publicAccess', label: '访问策略校验' }
])

function scrubPayload(payload) {
  if (!payload || !payload.credentials || typeof payload.credentials !== 'object') return
  for (const key of Object.keys(payload.credentials)) payload.credentials[key] = ''
}

function safeTestResult(result) {
  const source = result && typeof result === 'object' && !Array.isArray(result) ? result : {}
  const capabilities = source.capabilities && typeof source.capabilities === 'object' && !Array.isArray(source.capabilities)
    ? Object.fromEntries(Object.entries(source.capabilities).filter(([key, value]) => /^[A-Za-z][A-Za-z0-9]{0,63}$/.test(key) && typeof value === 'boolean'))
    : {}
  return {
    ok: source.ok === true,
    errorCode: typeof source.errorCode === 'string' ? source.errorCode : '',
    capabilities
  }
}

export default {
  data() {
    return {
      form: createProviderEditModel(),
      errors: {},
      errorMessage: '',
      loadingExisting: false,
      isExisting: false,
      requestedProviderId: '',
      requestedStatus: '',
      requestedAction: 'edit',
      advancedOpen: false,
      saving: false,
      testing: false,
      publishing: false,
      testResult: null,
      testPassed: false,
      hasSavedDraft: false,
      providerSelectOptions: PROVIDER_OPTIONS.map((item) => ({ value: item.value, text: item.label })),
      accessModeOptions: [
        { value: 'private', text: '私有空间' },
        { value: 'public', text: '公开读取' }
      ],
      fallbackTimer: null,
      recordReceived: false
    }
  },
  computed: {
    canWrite() {
      return this.hasPermission(PERMISSIONS.PROVIDER_WRITE)
    },
    currentProvider() {
      return providerMeta(this.form.provider)
    },
    bucketPlaceholder() {
      return this.form.provider === 'tencent-cos' ? 'example-1250000000' : 'example-bucket'
    },
    busy() {
      return this.saving || this.testing || this.publishing
    },
    capabilityRows() {
      const values = this.testResult && this.testResult.capabilities ? this.testResult.capabilities : {}
      return CAPABILITIES.map((item) => {
        const privateAccessCheck = item.key === 'publicAccess' && this.form.bucketAccessMode === 'private'
        const label = privateAccessCheck ? '私有访问校验' : item.label
        if (values[item.key] === true) {
          return {
            ...item,
            label,
            status: 'succeeded',
            resultLabel: privateAccessCheck ? '匿名访问已拒绝' : '通过'
          }
        }
        if (values[item.key] === false) return { ...item, label, status: 'failed', resultLabel: '失败' }
        return { ...item, label, status: 'unchecked', resultLabel: '未返回' }
      })
    },
    actionNote() {
      if (this.testPassed) return '检测通过，同一份配置已保存为草稿，可以发布。'
      // 列表页「检测 / 发布」快捷入口(action=publish)落地为明确的流程提示
      if (this.requestedAction === 'publish') return '检测 / 发布流程：重新输入访问凭证并通过五项检测后，发布按钮才会解锁。'
      if (this.hasSavedDraft) return '草稿处于停用状态；重新输入凭证并检测后才能发布。'
      return '保存不会直接启用实例；检测通过后发布按钮才会解锁。'
    }
  },
  onLoad(options = {}) {
    this.requestedProviderId = typeof options.providerId === 'string' ? decodeURIComponent(options.providerId) : ''
    this.requestedStatus = typeof options.status === 'string' ? decodeURIComponent(options.status) : ''
    this.requestedAction = typeof options.action === 'string' ? decodeURIComponent(options.action) : 'edit'
    if (!this.requestedProviderId) {
      this.form.providerId = `provider-${Date.now().toString(36)}`
      return
    }

    this.loadingExisting = true
    const eventChannel = typeof this.getOpenerEventChannel === 'function' ? this.getOpenerEventChannel() : null
    if (eventChannel && typeof eventChannel.on === 'function') {
      eventChannel.on('providerRecord', (record) => {
        this.recordReceived = true
        this.applyRecord(record)
      })
    }
    this.fallbackTimer = setTimeout(() => {
      if (!this.recordReceived) this.loadProviderById()
    }, 120)
  },
  onUnload() {
    if (this.fallbackTimer) clearTimeout(this.fallbackTimer)
    clearProviderSecrets(this.form)
  },
  methods: {
    hasPermission(permission) {
      return typeof this.$hasPermission === 'function' && this.$hasPermission(permission) === true
    },
    safeRevision(value) {
      return Number.isSafeInteger(value) && value >= 0 ? value : 0
    },
    applyRecord(record) {
      this.form = toProviderEditModel(record)
      this.isExisting = !!this.form.providerId
      this.hasSavedDraft = this.form.configStatus === 'draft'
      this.testPassed = false
      this.testResult = null
      this.loadingExisting = false
      this.errorMessage = ''
      if (this.form.endpoint) this.advancedOpen = true
    },
    async loadProviderById() {
      this.errorMessage = ''
      try {
        let page = 1
        let total = 1
        let match = null
        while (!match && (page - 1) * 100 < total && page <= 20) {
          const input = { page, pageSize: 100 }
          if (this.requestedStatus) input.configStatus = this.requestedStatus
          const result = await adminRemote.listProviderInstances(input)
          const items = result && Array.isArray(result.items) ? result.items : []
          match = items.find((item) => item && item.providerId === this.requestedProviderId) || null
          total = Number.isSafeInteger(result && result.total) && result.total >= 0 ? result.total : items.length
          page += 1
        }
        if (!match) throw new Error('未找到指定存储实例')
        this.applyRecord(match)
      } catch (error) {
        this.errorMessage = error && error.message ? error.message : '实例安全视图加载失败'
        this.loadingExisting = false
      }
    },
    providerChanged() {
      this.form.allowHttpTestDomain = false
      this.invalidateTest()
      this.errors = {}
    },
    allowEmptyRefererChanged(event) {
      this.form.allowEmptyReferer = !!(event && event.detail && event.detail.value === true)
      this.invalidateTest()
    },

    httpTestDomainChanged(event) {
      this.form.allowHttpTestDomain = !!(event && event.detail && event.detail.value === true)
      this.invalidateTest()
      if (this.errors.allowHttpTestDomain) {
        this.errors = { ...this.errors, allowHttpTestDomain: undefined }
      }
    },
    invalidateTest() {
      this.testPassed = false
      this.testResult = null
    },
    validate() {
      this.errors = validateProviderEditModel(this.form)
      return Object.keys(this.errors).length === 0
    },
    async saveDraft() {
      if (!this.canWrite || this.busy || !this.validate()) return
      this.saving = true
      this.errorMessage = ''
      this.testPassed = false
      this.testResult = null
      const confirmed = await this.confirmAction(
        '确认保存新凭证',
        '保存后将覆盖该实例的禁用草稿凭证，已发布配置不会立即变化。',
        '确认保存'
      )
      if (!confirmed) {
        this.saving = false
        return
      }
      const payload = toProviderDraftInput(this.form)
      clearProviderSecrets(this.form)
      try {
        const result = await adminRemote.saveProviderDraft(payload)
        this.applyRecord(result)
        this.hasSavedDraft = true
        uni.showToast({ title: '禁用草稿已保存', icon: 'success' })
        this.returnToProviderList()
      } catch (error) {
        this.errorMessage = error && error.message ? error.message : '草稿保存失败，请重新输入凭证'
      } finally {
        scrubPayload(payload)
        this.saving = false
      }
    },
    async testConfiguration() {
      if (!this.canWrite || this.busy || !this.validate()) return
      this.testing = true
      this.errorMessage = ''
      this.testPassed = false
      const confirmed = await this.confirmAction(
        '确认检测并保存',
        '检测通过后，当前配置与新凭证将保存为禁用草稿；检测失败不会覆盖草稿。',
        '开始检测'
      )
      if (!confirmed) {
        this.testing = false
        return
      }
      const testPayload = toProviderTestInput(this.form)
      const draftPayload = toProviderDraftInput(this.form)
      clearProviderSecrets(this.form)
      try {
        const checked = safeTestResult(await adminRemote.testProviderConfiguration(testPayload))
        this.testResult = checked
        if (!checked.ok) return

        const saved = await adminRemote.saveProviderDraft(draftPayload)
        const savedModel = toProviderEditModel(saved)
        this.form = savedModel
        this.isExisting = true
        this.hasSavedDraft = true
        this.testPassed = true
        this.testResult = checked
        uni.showToast({ title: '检测通过，草稿已固化', icon: 'success' })
      } catch (error) {
        const errorCode = error && typeof error.code === 'string'
          ? error.code
          : (error && typeof error.errCode === 'string' ? error.errCode : '')
        if (this.testResult && this.testResult.ok) {
          this.testResult = {
            ...this.testResult,
            ok: false,
            errorCode
          }
        }
        this.errorMessage = errorCode === 'CONFIG_INVALID'
          ? '探针已通过，但凭证加密配置无效；本地调试请为云对象配置 UCSP_STORAGE_KEYRING'
          : (error && error.message ? error.message : '配置检测失败，请重新输入凭证')
      } finally {
        scrubPayload(testPayload)
        scrubPayload(draftPayload)
        this.testing = false
      }
    },
    async publishProvider() {
      if (!this.canWrite || this.busy || !this.testPassed || !this.form.providerId) return
      this.publishing = true
      this.errorMessage = ''
      const confirmed = await this.confirmAction(
        '确认发布存储实例',
        '发布会原子替换当前生效配置，并允许健康实例接收新的上传任务。',
        '确认发布'
      )
      if (!confirmed) {
        this.publishing = false
        return
      }
      try {
        const result = await adminRemote.publishProvider({ providerId: this.form.providerId })
        this.applyRecord(result)
        this.testPassed = false
        this.hasSavedDraft = false
        uni.showToast({ title: '实例已发布并启用', icon: 'success' })
        this.returnToProviderList()
      } catch (error) {
        this.errorMessage = error && error.message ? error.message : '实例发布失败'
      } finally {
        this.publishing = false
      }
    },
    goBack() {
      clearProviderSecrets(this.form)
      uni.navigateBack()
    },
    returnToProviderList() {
      clearProviderSecrets(this.form)
      uni.redirectTo({
        url: '/uni_modules/uni-cloud-storage-admin/pages/providers/list',
        fail: () => uni.navigateBack()
      })
    },
    confirmAction(title, content, confirmText) {
      return new Promise((resolve) => {
        uni.showModal({
          title,
          content,
          confirmText,
          cancelText: '取消',
          success: (result) => resolve(result && result.confirm === true),
          fail: () => resolve(false)
        })
      })
    }
  }
}
</script>

<style scoped>
.edit-page {
  --ink: #172126;
  --muted: #697579;
  --line: #dbe0df;
  --paper: #f2f2ed;
  --panel: #fffefb;
  --signal: #d49a32;
  min-height: 100vh;
  padding: 28px 28px calc(104px + env(safe-area-inset-bottom));
  background-color: var(--paper);
  background-image: linear-gradient(90deg, rgba(24, 34, 39, .028) 1px, transparent 1px);
  background-size: 32px 100%;
  color: var(--ink);
  font-family: "Bahnschrift", "Noto Sans SC", sans-serif;
  box-sizing: border-box;
}

.edit-head { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: 18px; padding: 25px 28px; background: #1d292e; color: #f8f5ed; box-shadow: 0 14px 32px rgba(23,33,38,.12); }
.edit-head__back { display: flex; align-items: center; justify-content: center; width: 40px; height: 40px; margin: 0; padding: 0; border: 1px solid #48565b; border-radius: 3px; background: transparent; }
.edit-head__back::after, .advanced-toggle::after, .edit-action::after { border: 0; }
.edit-head__eyebrow, .edit-head__title, .edit-head__subtitle, .edit-panel__title, .edit-panel__subtitle, .credential-hint text, .protocol-card__code, .protocol-step text, .revision-card text, .edit-alert text { display: block; }
.edit-head__eyebrow, .protocol-card__code { color: #e1ad47; font-family: "Bahnschrift", monospace; font-size: 10px; font-weight: 700; letter-spacing: .17em; }
.edit-head__title { margin-top: 6px; font-size: 26px; font-weight: 700; }
.edit-head__subtitle { margin-top: 6px; color: #aeb9bb; font-size: 12px; }
.edit-head__state { display: flex; align-items: center; gap: 12px; color: #c1cbcc; font-family: "Bahnschrift", monospace; font-size: 12px; }

.edit-loading { display: flex; align-items: center; gap: 14px; margin-top: 18px; padding: 28px; border: 1px solid var(--line); background: var(--panel); color: var(--muted); font-size: 13px; }
.edit-loading__bar { width: 42px; height: 4px; background: var(--signal); animation: loading-scale 1s ease-in-out infinite alternate; transform-origin: left; }
@keyframes loading-scale { from { transform: scaleX(.25); } to { transform: scaleX(1); } }
.edit-alert { display: flex; align-items: flex-start; gap: 11px; margin-top: 14px; padding: 14px 16px; border: 1px solid; }
.edit-alert--error { border-color: #e4c1b9; background: #fff2ee; }
.edit-alert--notice { border-color: #e3d2ac; background: #fff8e7; }
.edit-alert__title { font-size: 13px; font-weight: 700; }
.edit-alert__message { margin-top: 3px; color: #6f6460; font-size: 12px; }

.edit-layout { display: grid; grid-template-columns: minmax(0, 1fr) 270px; align-items: start; gap: 16px; margin-top: 16px; }
.edit-main { min-width: 0; }
.edit-panel { margin-bottom: 14px; border: 1px solid var(--line); background: var(--panel); }
.edit-panel__head, .test-head { display: flex; align-items: center; gap: 13px; padding: 18px 20px; border-bottom: 1px solid var(--line); }
.edit-panel__index { display: flex; align-items: center; justify-content: center; width: 34px; height: 34px; flex: 0 0 34px; background: #27353a; color: #fff; font-family: "Bahnschrift", monospace; font-size: 12px; font-weight: 700; }
.edit-panel__title { font-size: 16px; font-weight: 700; }
.edit-panel__subtitle { margin-top: 3px; color: var(--muted); font-size: 11px; }
.edit-fields { padding: 20px 20px 4px; }
.edit-fields--two { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); column-gap: 18px; }
.edit-field--wide { grid-column: span 2; }
.edit-field__hint { display: block; margin-top: 7px; color: #7b8789; font-size: 11px; line-height: 1.55; }
.http-test-opt-in { display: flex; align-items: flex-start; gap: 12px; padding: 12px 14px; border: 1px solid #e0c6a3; background: #fff7eb; }
.http-test-opt-in__title { display: block; color: #7a3d25; font-size: 12px; font-weight: 700; line-height: 1.45; }
.http-test-opt-in .edit-field__hint { margin-top: 3px; color: #826b5b; }

.advanced-toggle { display: flex; align-items: center; gap: 8px; width: calc(100% - 40px); height: 42px; margin: 0 20px 18px; padding: 0 12px; border: 1px dashed #c3cac9; border-radius: 2px; background: #f6f6f2; color: #536166; font-size: 12px; text-align: left; }
.advanced-toggle__tag { margin-left: auto; color: #a27a2e; font-family: "Bahnschrift", monospace; font-size: 9px; letter-spacing: .13em; }
.advanced-box { margin: -5px 20px 20px; padding: 16px 16px 0; border-left: 3px solid var(--signal); background: #f2f2ee; }

.edit-panel--credentials { border-top: 3px solid #c9922f; }
.credential-hint { margin-left: auto; padding: 8px 10px; border: 1px solid #cfd5d3; background: #f2f4f1; text-align: right; }
.credential-hint text:first-child { color: #899294; font-size: 9px; text-transform: uppercase; }
.credential-hint text:last-child { margin-top: 3px; font-family: "Bahnschrift", monospace; font-size: 11px; font-weight: 700; }
.credential-notice { display: flex; align-items: flex-start; gap: 9px; margin: 0 20px 20px; padding: 12px 13px; background: #fff6df; color: #725b2d; font-size: 11px; line-height: 1.6; }

.edit-panel--test { border-top: 3px solid #486e5e; }
.test-head { justify-content: space-between; }
.capability-grid { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); }
.capability-row { padding: 18px 14px; border-right: 1px solid var(--line); text-align: center; }
.capability-row:last-child { border-right: 0; }
.capability-row__label { display: block; margin-bottom: 10px; color: #687579; font-size: 11px; }
.test-error-code { display: flex; justify-content: space-between; gap: 12px; padding: 12px 18px; border-top: 1px solid #e5c8c1; background: #fff2ee; color: #8f392f; font-family: "Bahnschrift", monospace; font-size: 11px; }

.edit-aside { position: sticky; top: 18px; }
.protocol-card, .revision-card { border: 1px solid var(--line); background: #fffefb; }
.protocol-card { padding: 20px; }
.protocol-step { display: grid; grid-template-columns: 28px minmax(0, 1fr); gap: 10px; margin-top: 18px; opacity: .58; }
.protocol-step > text { display: flex; align-items: center; justify-content: center; width: 26px; height: 26px; border: 1px solid #8a9698; border-radius: 50%; font-family: "Bahnschrift", monospace; font-size: 11px; }
.protocol-step > view > text:first-child { font-size: 12px; font-weight: 700; }
.protocol-step > view > text:last-child { margin-top: 3px; color: #778286; font-size: 10px; line-height: 1.5; }
.protocol-step--done { opacity: 1; }
.protocol-step--done > text { border-color: #47715f; background: #47715f; color: #fff; }
.revision-card { margin-top: 12px; padding: 18px; }
.revision-card__label { color: #879194; font-size: 10px; letter-spacing: .1em; }
.revision-card__value { margin: 7px 0 16px; font-family: "Bahnschrift", monospace; font-size: 29px; font-weight: 700; }
.revision-card > view { display: flex; align-items: center; justify-content: space-between; margin-top: 9px; color: #6f7a7e; font-size: 11px; }
.revision-card__error { margin-top: 13px; padding: 8px; background: #fff0ec; color: #9a392f; font-family: "Bahnschrift", monospace; font-size: 10px; }

.edit-actions { position: fixed; z-index: 20; right: 329px; bottom: 18px; left: 283px; display: flex; align-items: center; justify-content: flex-end; gap: 24px; min-height: 64px; padding: 10px 16px calc(10px + env(safe-area-inset-bottom)); border: 1px solid #cbd2d0; border-top: 2px solid var(--signal); background: rgba(250,250,246,.97); box-shadow: 0 12px 32px rgba(23,33,38,.16); backdrop-filter: blur(10px); box-sizing: border-box; }
.edit-actions__note { display: flex; align-items: center; gap: 7px; margin-right: auto; color: #697579; font-size: 11px; }
.edit-actions__buttons { display: flex; gap: 9px; }
.edit-action { height: 40px; margin: 0; padding: 0 17px; border-radius: 3px; font-size: 12px; font-weight: 700; line-height: 40px; }
.edit-action--ghost { border: 1px solid #bfc7c6; background: #fff; color: #405056; }
.edit-action--test { background: #d19a35; color: #202b2f; }
.edit-action--publish { background: #26353a; color: #fff; }
.edit-action[disabled] { background: #d9ddda; color: #91999a; }

@media (max-width: 980px) {
  .edit-layout { grid-template-columns: 1fr; }
  .edit-aside { position: static; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
  .revision-card { margin-top: 0; }
  .capability-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .capability-row:nth-child(3) { border-right: 0; }
  .capability-row:nth-child(-n+3) { border-bottom: 1px solid var(--line); }
  .edit-actions { right: 43px; }
}

@media (max-width: 767px) {
  .edit-actions { right: 28px; left: 28px; }
}

@media (max-width: 720px) {
  .edit-page { padding: 14px 14px calc(176px + env(safe-area-inset-bottom)); }
  .edit-head { grid-template-columns: auto minmax(0, 1fr); padding: 20px 16px; }
  .edit-head__state { grid-column: 2; }
  .edit-head__title { font-size: 22px; }
  .edit-fields--two { grid-template-columns: 1fr; }
  .edit-field--wide { grid-column: auto; }
  .credential-hint { width: 100%; margin-top: 10px; margin-left: 0; text-align: left; box-sizing: border-box; }
  .edit-panel__head { align-items: flex-start; flex-wrap: wrap; }
  .capability-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .capability-row, .capability-row:nth-child(3) { border-right: 1px solid var(--line); border-bottom: 1px solid var(--line); }
  .capability-row:nth-child(2n) { border-right: 0; }
  .capability-row:last-child { border-bottom: 0; }
  .edit-aside { grid-template-columns: 1fr; }
  .edit-actions { right: 14px; bottom: 12px; left: 14px; width: auto; align-items: stretch; flex-direction: column; gap: 8px; padding: 10px 14px calc(10px + env(safe-area-inset-bottom)); }
  .edit-actions__note { margin: 0; }
  .edit-actions__buttons { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .edit-action { width: 100%; padding: 0 6px; }
}

@media (max-width: 430px) {
  .edit-actions__buttons { grid-template-columns: 1fr; }
  .edit-page { padding-bottom: calc(252px + env(safe-area-inset-bottom)); }
  .test-head { align-items: flex-start; flex-direction: column; }
  .capability-grid { grid-template-columns: 1fr; }
  .capability-row, .capability-row:nth-child(2n), .capability-row:nth-child(3) { border-right: 0; border-bottom: 1px solid var(--line); }
}
</style>
