<template>
  <view class="editor-page" @click="dismissFieldHelp">
    <view class="editor-header">
      <view>
        <text class="eyebrow">上传分流规则</text>
        <text class="page-title">{{ isEditing ? '编辑上传路由' : '新建上传路由' }}</text>
        <text class="page-subtitle">保存后仍是草稿，只有点击发布后才会对新上传生效。</text>
      </view>
      <button class="back-action" size="mini" @click="goBack"><uni-icons type="left" size="14" /> 返回列表</button>
    </view>

    <view v-if="pageLoading" class="state-panel"><uni-load-more status="loading" :content-text="{ contentdown: '正在读取路由配置', contentrefresh: '正在读取路由配置', contentnomore: '正在读取路由配置' }" /></view>
    <view v-else-if="pageError" class="state-panel state-panel--error">
      <uni-icons type="info-filled" size="20" color="#bd493d" />
      <view class="state-copy"><text class="state-title">配置读取失败</text><text class="state-message">{{ pageError }}</text></view>
      <button class="back-action" size="mini" @click="initialize">重试</button>
    </view>

    <template v-else>
      <view v-if="!canWrite" class="permission-banner">
        <uni-icons type="locked-filled" size="17" color="#8e6514" />
        当前账号没有上传路由写权限，本页仅供查看。
      </view>

      <view v-if="revisionConflict" class="conflict-banner">
        <view class="conflict-banner__signal">配置<br />已变更</view>
        <view class="conflict-banner__copy">
          <text class="conflict-banner__title">存储实例在编辑期间发生变化</text>
          <text>打开页面后，目标存储配置已从版本 {{ revisionConflict.expectedRevision }} 更新为 {{ revisionConflict.currentRevision }}。请核对当前状态，再次点击“确认新配置并发布”后继续。</text>
        </view>
      </view>

      <view class="editor-layout">
        <view class="form-column">
          <view class="form-section form-section--primary">
            <view class="section-heading"><text class="section-index">01</text><view><text class="section-title">上传用途</text><text class="section-note">选择前台已经登记的业务场景，再用模板快速填写安全默认值</text></view></view>
            <view class="field-grid field-grid--two">
              <view class="field scene-field">
                <text class="field__label">业务场景</text>
                <picker mode="selector" :range="sceneOptions" range-key="name" :value="sceneIndex" :disabled="!canWrite || form.routeType !== 'scene'" @change="changeScene">
                  <view class="picker-field" :class="{ 'picker-field--placeholder': sceneIndex < 0 }">{{ selectedSceneLabel }} <uni-icons type="down" size="13" /></view>
                </picker>
                <uni-easyinput v-if="isCustomScene" v-model="form.matchValue" :disabled="!canWrite" placeholder="高级自定义，例如 user-avatar" />
                <text v-if="errors.matchValue" class="field__error">{{ errors.matchValue }}</text>
              </view>
              <view class="field">
                <text class="field__label">用途模板</text>
                <picker mode="selector" :range="purposeOptions" range-key="label" :value="purposeIndex" :disabled="!canWrite" @change="changePurposePreset">
                  <view class="picker-field" :class="{ 'picker-field--placeholder': purposeIndex === 0 }">{{ purposeOptions[purposeIndex].label }} <uni-icons type="down" size="13" /></view>
                </picker>
                <text class="field__hint">模板仅填写初始值；之后可以按实际业务调整，不会再次覆盖。</text>
              </view>
            </view>
            <view v-if="selectedScene" class="scene-contract-card">
              <view class="scene-contract-card__main">
                <text class="scene-contract-card__name">{{ selectedScene.name }}</text>
                <text class="scene-contract-card__description">{{ selectedScene.description || '开发人员未填写场景说明' }}</text>
              </view>
              <view class="scene-contract-card__id"><text>开发接入标识</text><strong>{{ selectedScene.id }}</strong></view>
            </view>
            <view class="scene-mode-note" :class="{ 'scene-mode-note--strict': sceneCatalog.strict }">
              <uni-icons :type="sceneCatalog.strict ? 'locked-filled' : 'info'" size="14" :color="sceneCatalog.strict ? '#0d6971' : '#9a6a13'" />
              <text>{{ sceneCatalog.strict ? '业务场景由开发人员统一登记，运营人员只需按名称选择。' : '当前为兼容模式；建议开发人员登记业务场景后再交由运营配置。' }}</text>
            </view>
          </view>

          <view class="form-section">
            <view class="section-heading"><text class="section-index">02</text><view><text class="section-title">保存位置与访问方式</text><text class="section-note">选择文件保存到哪个可用实例，以及用户是否需要授权访问</text></view></view>
            <view class="field-grid field-grid--two">
              <view class="field">
                <text class="field__label">存储实例</text>
                <picker mode="selector" :range="providerLabels" :value="providerIndex" :disabled="!canWrite || routeProviders.length === 0" @change="changeProvider">
                  <view class="picker-field" :class="{ 'picker-field--placeholder': providerIndex < 0 }">{{ selectedProviderLabel }} <uni-icons type="down" size="13" /></view>
                </picker>
                <text v-if="routeProviders.length === 0" class="field__error">暂无已发布、已启用且运行正常的存储实例，请先完成实例配置。</text>
                <text v-else-if="selectedProvider && !isSelectedProviderAvailable" class="field__error">当前路由关联的实例已不可用，请重新选择可用实例后保存。</text>
                <text v-else class="field__hint">仅显示已发布、已启用且运行正常的实例；停用实例不会出现在新建路由选项中。</text>
                <text v-if="errors.providerInstanceId" class="field__error">{{ errors.providerInstanceId }}</text>
              </view>
              <view class="field">
                <text class="field__label">文件访问范围</text>
                <radio-group class="radio-line" @change="changeVisibility">
                  <label class="radio-card"><radio value="private" :checked="form.visibility === 'private'" :disabled="!canWrite" color="#0d6971" /><text>需授权访问</text><text class="radio-card__small">适合用户隐私文件</text></label>
                  <label class="radio-card"><radio value="public" :checked="form.visibility === 'public'" :disabled="!canWrite" color="#0d6971" /><text>可公开访问</text><text class="radio-card__small">适合公开图片或资源</text></label>
                </radio-group>
                <text v-if="errors.visibility" class="field__error">{{ errors.visibility }}</text>
              </view>
            </view>
            <view v-if="selectedProvider" class="provider-readout">
              <view><text>存储平台</text><strong>{{ providerPlatformLabel(selectedProvider) }}</strong></view>
              <view><text>配置状态</text><strong>{{ providerConfigStatus(selectedProvider) }}</strong></view>
              <view><text>运行状态</text><strong>{{ providerHealthStatus(selectedProvider) }}</strong></view>
              <view><text>访问方式</text><strong>{{ providerAccessLabel(selectedProvider) }}</strong></view>
            </view>
            <view class="resilience-panel">
              <view class="resilience-panel__heading">
                <view><text class="field__label">备用存储实例（可选）</text><text class="field__hint">主实例容量不足或服务异常时，系统按选择顺序自动切换，最多选择 3 个。</text></view>
                <text class="resilience-panel__count">已选择 {{ form.fallbackProviderInstanceIds.length }} 个</text>
              </view>
              <checkbox-group v-if="fallbackProviders.length" class="fallback-provider-options" @change="changeFallbackProviders">
                <label v-for="provider in fallbackProviders" :key="provider.providerId" class="fallback-provider-option">
                  <checkbox :value="provider.providerId" :checked="form.fallbackProviderInstanceIds.includes(provider.providerId)" :disabled="!canWrite" color="#0d6971" />
                  <text>{{ provider.name || provider.providerId }}</text>
                </label>
              </checkbox-group>
              <text v-else class="field__hint">当前没有其他可作为备用的正常存储实例。</text>
              <text v-if="errors.fallbackProviderInstanceIds" class="field__error">{{ errors.fallbackProviderInstanceIds }}</text>
            </view>
          </view>

          <view class="form-section">
            <view class="section-heading"><text class="section-index">03</text><view><text class="section-title">文件限制</text><text class="section-note">匹配业务场景后，只有符合以下类型和大小的文件才能上传</text></view></view>
            <view class="field-grid field-grid--two">
              <view class="field field--wide">
                <text class="field__label">允许的文件类型</text>
                <checkbox-group class="file-type-options" @change="changeFileTypePresets">
                  <label v-for="preset in fileTypePresets" :key="preset.value" class="file-type-option">
                    <checkbox :value="preset.value" :checked="form.fileTypePresets.includes(preset.value)" :disabled="!canWrite || form.allowAllFiles || isFileTypePresetDisabled(preset)" color="#0d6971" />
                    <text>{{ preset.label }}</text>
                  </label>
                </checkbox-group>
                <text v-if="errors.mimeText" class="field__error">{{ errors.mimeText }}</text>
              </view>
              <view class="field">
                <text class="field__label">允许的文件后缀</text>
                <uni-easyinput v-model="form.customExtensionText" type="textarea" :disabled="!canWrite || form.allowAllFiles" placeholder="例如 jpg, jpeg, png；无需输入点号" />
                <text class="field__hint">多个后缀可用逗号、空格或换行分隔。</text>
                <text v-if="errors.extensionText" class="field__error">{{ errors.extensionText }}</text>
              </view>
              <view class="field">
                <text class="field__label">最大文件大小</text>
                <byte-size-input v-model="form.maxFileSize" :disabled="!canWrite" preferred-unit="MiB" />
                <text v-if="errors.maxFileSize" class="field__error">{{ errors.maxFileSize }}</text>
              </view>
            </view>
          </view>

          <button class="advanced-toggle" @click="advancedOpen = !advancedOpen">
            <view><uni-icons :type="advancedOpen ? 'up' : 'down'" size="15" color="#0d6971" /><text>{{ advancedOpen ? '收起高级设置' : '展开高级设置' }}</text></view>
            <text>匹配、文件安全、性能、路径与限额</text>
          </button>

          <view v-if="advancedOpen" class="form-section advanced-section">
            <view class="section-heading"><text class="section-index">A</text><view><text class="section-title">高级设置</text><text class="section-note">普通业务建议保持默认值；特殊匹配和性能需求可在此调整</text></view></view>

            <view class="advanced-group">
              <text class="advanced-group__title">路由匹配</text>
              <view class="field-grid field-grid--two">
                <view class="field"><view class="field-label-row"><text class="field__label">内部规则编号</text><button class="field-help" size="mini" aria-label="解释内部规则编号" @click.stop="toggleFieldHelp('routeId')">?</button></view><view v-if="activeHelp === 'routeId'" class="field-help-popover" @click.stop>系统用于接口调用、审计和故障排查的唯一编号。新建普通规则时留空即可，由系统自动生成；已创建的编号不能修改。</view><uni-easyinput v-model="form.routeId" :disabled="isEditing || !canWrite" placeholder="留空时由系统自动生成" /><text class="field__hint">仅用于接口、审计和故障排查，运营人员无需填写。</text><text v-if="errors.routeId" class="field__error">{{ errors.routeId }}</text></view>
                <view class="field"><view class="field-label-row"><text class="field__label">路由匹配方式</text><button class="field-help" size="mini" aria-label="解释路由匹配方式" @click.stop="toggleFieldHelp('routeType')">?</button></view><view v-if="activeHelp === 'routeType'" class="field-help-popover" @click.stop>决定系统在什么条件下使用这条规则。普通业务保持“按业务场景”即可；文件大类、后缀和其他情况兜底用于跨场景的特殊匹配。</view><picker mode="selector" :range="routeTypeLabels" :value="routeTypeIndex" :disabled="!canWrite" @change="changeRouteType"><view class="picker-field">{{ routeTypeLabels[routeTypeIndex] }} <uni-icons type="down" size="13" /></view></picker><text v-if="errors.routeType" class="field__error">{{ errors.routeType }}</text></view>
                <view v-if="form.routeType === 'mime'" class="field"><text class="field__label">需要匹配的文件大类</text><picker mode="selector" :range="fileTypeMatchPresets" range-key="label" :value="fileTypeMatchIndex" :disabled="!canWrite" @change="changeFileTypeMatch"><view class="picker-field">{{ fileTypeMatchPresets[fileTypeMatchIndex].label }} <uni-icons type="down" size="13" /></view></picker><uni-easyinput v-if="fileTypeMatchIndex === fileTypeMatchPresets.length - 1" v-model="form.matchValue" :disabled="!canWrite" placeholder="例如 image/png" /></view>
                <view v-else-if="form.routeType !== 'scene'" class="field"><text class="field__label">{{ matchLabel }}</text><uni-easyinput v-model="form.matchValue" :disabled="form.routeType === 'global' || !canWrite" :placeholder="matchPlaceholder" /><text v-if="errors.matchValue" class="field__error">{{ errors.matchValue }}</text></view>
                <view class="field"><text class="field__label">同类规则优先级</text><uni-number-box v-model="form.priority" :min="0" :disabled="!canWrite" /><text class="field__hint">仅在相同匹配方式存在多条候选规则时使用，数字越大越优先。</text><text v-if="errors.priority" class="field__error">{{ errors.priority }}</text></view>
              </view>
            </view>

            <view class="advanced-group">
              <text class="advanced-group__title">文件安全</text>
              <view class="field-grid field-grid--two">
                <view class="field"><view class="field-label-row"><text class="field__label">自定义 MIME 类型</text><button class="field-help" size="mini" aria-label="解释自定义 MIME 类型" @click.stop="toggleFieldHelp('customMime')">?</button></view><view v-if="activeHelp === 'customMime'" class="field-help-popover" @click.stop>MIME 是文件内容类型标识，例如 image/png。只有预设文件类型无法覆盖特殊格式时才需要填写；多个值可分隔输入，并应与允许的文件后缀保持一致。</view><uni-easyinput v-model="form.customMimeText" type="textarea" :disabled="!canWrite || form.allowAllFiles" placeholder="特殊需求时填写，例如 image/png" /><text class="field__hint">通常无需填写；多个值可用逗号、空格或换行分隔。</text></view>
                <view class="field all-files-option"><switch :checked="form.allowAllFiles" :disabled="!canWrite || !canAllowAllFiles" color="#a5382d" @change="changeAllowAllFiles" /><view><text class="field__label">允许全部文件</text><text class="field__hint">仅业务场景和兜底规则可用。启用后不再限制 MIME 和文件后缀，仍受大小与限额保护。</text></view></view>
              </view>
              <view v-if="form.allowAllFiles" class="advanced-warning"><uni-icons type="info-filled" size="16" color="#a5382d" /><text>全部文件会扩大可上传范围。请确认业务已具备内容审核、病毒扫描或其他安全处理。</text></view>
            </view>

            <view class="advanced-group"><text class="advanced-group__title">上传性能</text><view class="field-grid field-grid--three"><view class="field"><text class="field__label">直接上传上限</text><byte-size-input v-model="form.simpleUploadThreshold" :disabled="!canWrite" preferred-unit="MiB" /><text v-if="errors.simpleUploadThreshold" class="field__error">{{ errors.simpleUploadThreshold }}</text></view><view class="field"><text class="field__label">每个分片大小</text><byte-size-input v-model="form.partSize" :disabled="!canWrite" preferred-unit="MiB" /><text v-if="errors.partSize" class="field__error">{{ errors.partSize }}</text></view><view class="field"><text class="field__label">同时上传分片数</text><uni-number-box v-model="form.maxConcurrency" :min="1" :max="6" :disabled="!canWrite" /><text v-if="errors.maxConcurrency" class="field__error">{{ errors.maxConcurrency }}</text></view></view></view>

            <view class="advanced-group"><text class="advanced-group__title">文件存放</text><view class="field"><text class="field__label">目录分类方案</text><picker mode="selector" :range="pathPresets" range-key="label" :value="pathPresetIndex" :disabled="!canWrite" @change="changePathPreset"><view class="picker-field">{{ pathPresets[pathPresetIndex].label }} <uni-icons type="down" size="13" /></view></picker><uni-easyinput v-if="isCustomPath" v-model="form.pathTemplate" :disabled="!canWrite" placeholder="自定义存放路径" /><view v-if="isCustomPath" class="token-list"><button v-for="token in pathPlaceholders" :key="token" class="token" size="mini" :disabled="!canWrite" @click="appendToken(token)">{{ tokenLabel(token) }}</button></view><text v-if="errors.pathTemplate" class="field__error">{{ errors.pathTemplate }}</text></view></view>

            <view class="advanced-group"><text class="advanced-group__title">用户限制与私有访问</text><view class="field-grid field-grid--three"><view class="field"><text class="field__label">每人每日文件数</text><uni-number-box v-model="form.dailyFileLimit" :min="0" :disabled="!canWrite" /><text v-if="errors.dailyFileLimit" class="field__error">{{ errors.dailyFileLimit }}</text></view><view class="field"><text class="field__label">每人每日总容量</text><byte-size-input v-model="form.dailyByteLimit" :disabled="!canWrite" preferred-unit="GiB" /><text v-if="errors.dailyByteLimit" class="field__error">{{ errors.dailyByteLimit }}</text></view><view class="field"><text class="field__label">每人同时上传数</text><uni-number-box v-model="form.maxActiveTasks" :min="0" :disabled="!canWrite" /><text v-if="errors.maxActiveTasks" class="field__error">{{ errors.maxActiveTasks }}</text></view><view v-if="form.visibility === 'private'" class="field"><text class="field__label">授权链接有效时长</text><picker mode="selector" :range="privateLinkTTLPresets" range-key="label" :value="privateLinkTTLIndex" :disabled="!canWrite" @change="changePrivateLinkTTL"><view class="picker-field">{{ privateLinkTTLPresets[privateLinkTTLIndex].label }} <uni-icons type="down" size="13" /></view></picker><uni-number-box v-if="isCustomPrivateLinkTTL" v-model="form.privateUrlTTL" :min="1" :max="3600" :disabled="!canWrite" /><text v-if="errors.privateUrlTTL" class="field__error">{{ errors.privateUrlTTL }}</text></view></view><text class="field__hint">限额为 0 表示不限制。公开资源返回稳定地址，不生成临时授权链接，因此无需设置链接时效。</text></view>

            <view class="technical-readout"><view><text>内部规则编号</text><strong>{{ form.routeId || '保存草稿时自动生成' }}</strong></view><view><text>规则版本</text><strong>{{ routeRevision }}</strong></view><view><text>存储配置版本</text><strong>{{ providerBaselineRevision === null ? '—' : providerBaselineRevision }}</strong></view></view>
          </view>
        </view>

        <view class="summary-column">
          <view class="summary-card">
            <text class="summary-card__eyebrow">发布前检查</text>
            <text class="summary-card__title">规则是否可用</text>
            <view class="check-row"><uni-icons :type="form.pathTemplate.includes('{fileId}') ? 'checkmarkempty' : 'closeempty'" size="14" :color="form.pathTemplate.includes('{fileId}') ? '#62b9aa' : '#dc7b6d'" /><text>存放路径包含文件编号</text></view>
            <view class="check-row"><uni-icons :type="form.partSize >= minPartSize ? 'checkmarkempty' : 'closeempty'" size="14" :color="form.partSize >= minPartSize ? '#62b9aa' : '#dc7b6d'" /><text>大文件分段大小合理</text></view>
            <view class="check-row"><uni-icons :type="form.maxConcurrency >= 1 && form.maxConcurrency <= 6 ? 'checkmarkempty' : 'closeempty'" size="14" :color="form.maxConcurrency >= 1 && form.maxConcurrency <= 6 ? '#62b9aa' : '#dc7b6d'" /><text>同时上传分段数合理</text></view>
            <view class="check-row"><uni-icons :type="form.simpleUploadThreshold >= form.partSize && form.simpleUploadThreshold <= form.maxFileSize ? 'checkmarkempty' : 'closeempty'" size="14" :color="form.simpleUploadThreshold >= form.partSize && form.simpleUploadThreshold <= form.maxFileSize ? '#62b9aa' : '#dc7b6d'" /><text>文件大小设置合理</text></view>
            <view class="summary-divider"></view>
            <view class="summary-line"><text>当前状态</text><strong>{{ routeStatus }}</strong></view>
            <view class="summary-line"><text>规则版本</text><strong>{{ routeRevision }}</strong></view>
            <view class="summary-line"><text>存储配置版本</text><strong>{{ providerBaselineRevision === null ? '—' : providerBaselineRevision }}</strong></view>
          </view>
          <view class="warning-card"><uni-icons type="info" size="16" color="#d5a431" /><text>发布时会再次检查存储配置。如果期间发生变更，会请你核对后再次确认。</text></view>
        </view>
      </view>

      <view class="action-dock">
        <view><text class="action-dock__status">{{ actionStatus }}</text><text v-if="actionError" class="action-dock__error">{{ actionError }}</text></view>
        <view class="action-dock__buttons">
          <button class="secondary-action" :disabled="busy || !canWrite" @click="saveDraft">保存草稿</button>
          <button class="publish-action" :loading="busy === 'publish'" :disabled="busy !== '' || !canWrite || !form.routeId" @click="publishRoute">{{ revisionConflict ? '确认新配置并发布' : '发布路由' }}</button>
        </view>
      </view>

      <danger-confirm ref="dangerConfirm" @confirm="executePublish" />
    </template>
  </view>
</template>

<script>
import { adminRemote } from '../../js_sdk/admin-remote.js'
import PERMISSIONS from '../../js_sdk/permissions.js'
import {
  MIB,
  MIN_PART_SIZE,
  PATH_PLACEHOLDERS,
  FILE_TYPE_PRESETS,
  FILE_TYPE_MATCH_PRESETS,
  ROUTE_PURPOSE_PRESETS,
  PATH_PRESETS,
  PRIVATE_LINK_TTL_PRESETS,
  createDefaultRoute,
  applyRoutePurposePreset,
  extensionsForFileTypePresets,
  buildRoutePayload,
  validateRoute,
  toRouteForm,
  getProviderRevisionConflict,
  isProviderAvailable
} from '../../js_sdk/route-form.js'
import { providerMeta } from '../../js_sdk/provider-form.js'

export default {
  data() {
    return {
      pageLoading: true,
      pageError: '',
      busy: '',
      actionStatus: '尚未保存',
      actionError: '',
      activeHelp: '',
      routeIdFromQuery: '',
      loadedRoute: null,
      form: createDefaultRoute(),
      errors: {},
      providers: [],
      providerBaselineRevision: null,
      revisionConflict: null,
      sceneCatalog: { strict: false, items: [] },
      forceCustomScene: false,
      forceCustomPath: false,
      forceCustomPrivateLinkTTL: false,
      advancedOpen: false,
      routeTypeLabels: ['按业务场景', '按文件大类', '按文件后缀', '其他情况兜底'],
      purposeOptions: [
        { value: '', label: '请选择用途模板', description: '选择后自动填写推荐限制' },
        ...ROUTE_PURPOSE_PRESETS
      ],
      fileTypePresets: FILE_TYPE_PRESETS,
      fileTypeMatchPresets: FILE_TYPE_MATCH_PRESETS,
      pathPresets: PATH_PRESETS,
      privateLinkTTLPresets: PRIVATE_LINK_TTL_PRESETS,
      pathPlaceholders: PATH_PLACEHOLDERS,
      minPartSize: MIN_PART_SIZE,
      mib: MIB
    }
  },
  computed: {
    canWrite() {
      return typeof this.$hasPermission === 'function' && this.$hasPermission(PERMISSIONS.ROUTE_WRITE)
    },
    isEditing() {
      return Boolean(this.routeIdFromQuery)
    },
    routeTypeIndex() {
      const index = ['scene', 'mime', 'extension', 'global'].indexOf(this.form.routeType)
      return index >= 0 ? index : 0
    },
    purposeIndex() {
      const index = this.purposeOptions.findIndex((item) => item.value === this.form.purposePreset)
      return index >= 0 ? index : 0
    },
    providerIndex() {
      return this.routeProviders.findIndex((provider) => provider.providerId === this.form.providerInstanceId)
    },
    routeProviders() {
      const available = this.providers.filter(isProviderAvailable)
      const current = this.providers.find((provider) => provider.providerId === this.form.providerInstanceId)
      if (!current || available.some((provider) => provider.providerId === current.providerId)) return available
      return [current, ...available]
    },
    fallbackProviders() {
      const selected = new Set(Array.isArray(this.form.fallbackProviderInstanceIds)
        ? this.form.fallbackProviderInstanceIds
        : [])
      return this.providers.filter((provider) => provider.providerId !== this.form.providerInstanceId &&
        (isProviderAvailable(provider) || selected.has(provider.providerId)))
    },
    providerLabels() {
      return this.routeProviders.map((provider) => {
        const state = isProviderAvailable(provider) ? '可用' : `当前不可用：${this.providerUnavailableReason(provider)}`
        return `${provider.name || provider.providerId} · ${state} · 配置版本 ${provider.configRevision}`
      })
    },
    selectedProviderLabel() {
      return this.providerIndex >= 0 ? this.providerLabels[this.providerIndex] : '请选择存储实例'
    },
    selectedProvider() {
      return this.routeProviders[this.providerIndex] || null
    },
    isSelectedProviderAvailable() {
      return isProviderAvailable(this.selectedProvider)
    },
    sceneOptions() {
      const configured = (Array.isArray(this.sceneCatalog.items) ? this.sceneCatalog.items : [])
        .filter((item) => item && item.enabled === true)
        .map((item) => ({ ...item }))
      const current = String(this.form.matchValue || '').trim()
      if (current && !configured.some((item) => item.id === current)) {
        configured.push({
          id: current,
          name: `当前未注册场景 · ${current}`,
          description: '这是旧路由或自定义标识；严格模式下需要改选已注册场景。',
          enabled: false,
          legacy: true
        })
      }
      if (this.sceneCatalog.strict !== true) {
        configured.push({ id: '__custom__', name: '高级自定义标识', description: '', custom: true })
      }
      return configured
    },
    sceneIndex() {
      if (this.isCustomScene) return this.sceneOptions.findIndex((item) => item.custom === true)
      return this.sceneOptions.findIndex((item) => item.id === this.form.matchValue)
    },
    selectedScene() {
      const selected = this.sceneOptions[this.sceneIndex]
      return selected && !selected.custom ? selected : null
    },
    selectedSceneLabel() {
      const selected = this.sceneOptions[this.sceneIndex]
      return selected ? selected.name : '请选择开发人员注册的业务场景'
    },
    isCustomScene() {
      return this.form.routeType === 'scene' && this.forceCustomScene === true
    },
    matchLabel() {
      return { scene: '业务场景标识', mime: '需要匹配的文件大类', extension: '文件后缀', global: '匹配范围' }[this.form.routeType]
    },
    matchPlaceholder() {
      return { scene: '例如 avatar', mime: '请选择文件大类', extension: '例如 mp4，无需输入点号', global: '所有其他文件' }[this.form.routeType]
    },
    fileTypeMatchIndex() {
      const index = this.fileTypeMatchPresets.findIndex((item) => item.value && item.value === this.form.matchValue)
      return index >= 0 ? index : this.fileTypeMatchPresets.length - 1
    },
    pathPresetIndex() {
      if (this.forceCustomPath) return this.pathPresets.length - 1
      const index = this.pathPresets.findIndex((item) => item.value && item.value === this.form.pathTemplate)
      return index >= 0 ? index : this.pathPresets.length - 1
    },
    isCustomPath() {
      return this.pathPresetIndex === this.pathPresets.length - 1
    },
    privateLinkTTLIndex() {
      if (this.forceCustomPrivateLinkTTL) return this.privateLinkTTLPresets.length - 1
      const index = this.privateLinkTTLPresets.findIndex((item) => item.value === this.form.privateUrlTTL)
      return index >= 0 ? index : this.privateLinkTTLPresets.length - 1
    },
    isCustomPrivateLinkTTL() {
      return this.privateLinkTTLIndex === this.privateLinkTTLPresets.length - 1
    },
    canAllowAllFiles() {
      return ['scene', 'global'].includes(this.form.routeType)
    },
    publishConfirmationText() {
      return (this.selectedScene && this.selectedScene.name) || this.form.matchValue || this.form.routeId
    },
    routeStatus() {
      if (!this.loadedRoute) return '尚未保存'
      return this.loadedRoute.enabled ? '已发布' : '草稿'
    },
    routeRevision() {
      return Number.isSafeInteger(this.loadedRoute && this.loadedRoute.configRevision) ? this.loadedRoute.configRevision : 0
    }
  },
  onLoad(options) {
    this.routeIdFromQuery = String(options && options.routeId || '').trim()
    this.initialize()
  },
  onHide() {
    this.activeHelp = ''
  },
  onUnload() {
    this.activeHelp = ''
  },
  methods: {
    toggleFieldHelp(topic) {
      this.activeHelp = this.activeHelp === topic ? '' : topic
    },
    dismissFieldHelp() {
      if (this.activeHelp) this.activeHelp = ''
    },
    async initialize() {
      this.pageLoading = true
      this.pageError = ''
      try {
        const [providers, sceneCatalog] = await Promise.all([
          this.fetchAllProviders(),
          this.fetchSceneCatalog()
        ])
        this.providers = providers
        this.sceneCatalog = sceneCatalog
        if (this.routeIdFromQuery) {
          const route = await this.fetchRoute(this.routeIdFromQuery)
          this.loadedRoute = route
          this.form = toRouteForm(route)
          this.advancedOpen = route.routeType !== 'scene'
          this.actionStatus = route.enabled ? '已发布配置' : '已保存草稿'
          this.captureProviderBaseline()
          this.forceCustomScene = this.form.routeType === 'scene' && this.sceneCatalog.strict !== true &&
            !this.sceneCatalog.items.some((item) => item.id === this.form.matchValue)
        } else if (this.form.routeType === 'scene' && !this.form.matchValue) {
          const firstScene = this.sceneCatalog.items.find((item) => item.enabled === true)
          if (firstScene) this.form.matchValue = firstScene.id
        }
      } catch (error) {
        this.pageError = error && error.message ? error.message : '对象存储管理服务暂不可用'
      } finally {
        this.pageLoading = false
      }
    },
    async fetchAllProviders() {
      const first = await adminRemote.listProviderInstances({ page: 1, pageSize: 100 })
      const items = Array.isArray(first && first.items) ? [...first.items] : []
      const total = Number(first && first.total || items.length)
      for (let page = 2; items.length < total; page += 1) {
        const next = await adminRemote.listProviderInstances({ page, pageSize: 100 })
        const nextItems = Array.isArray(next && next.items) ? next.items : []
        if (nextItems.length === 0) break
        items.push(...nextItems)
      }
      return items
    },
    async fetchSceneCatalog() {
      try {
        const result = await adminRemote.listSceneCatalog()
        return {
          strict: result && result.strict === true,
          items: Array.isArray(result && result.items) ? result.items : []
        }
      } catch (error) {
        if (error && error.code === 'PLATFORM_CAPABILITY_UNAVAILABLE') {
          return { strict: false, items: [] }
        }
        throw error
      }
    },
    async fetchRoute(routeId) {
      const first = await adminRemote.listRoutes({ page: 1, pageSize: 100 })
      let items = Array.isArray(first && first.items) ? [...first.items] : []
      const total = Number(first && first.total || items.length)
      for (let page = 2; items.length < total; page += 1) {
        const next = await adminRemote.listRoutes({ page, pageSize: 100 })
        const nextItems = Array.isArray(next && next.items) ? next.items : []
        if (nextItems.length === 0) break
        items.push(...nextItems)
      }
      const matches = items.filter((route) => route.routeId === routeId)
      const route = matches.find((item) => item.enabled === false) || matches[0]
      if (!route) throw new Error('未找到指定上传路由，请返回列表刷新')
      return route
    },
    captureProviderBaseline() {
      const provider = this.selectedProvider
      this.providerBaselineRevision = provider && Number.isSafeInteger(provider.configRevision)
        ? provider.configRevision
        : null
      this.revisionConflict = null
    },
    changeRouteType(event) {
      const next = ['scene', 'mime', 'extension', 'global'][Number(event.detail.value)]
      if (next !== this.form.routeType) {
        const firstScene = this.sceneCatalog.items.find((item) => item.enabled === true)
        this.form.matchValue = next === 'global' ? '*' : (next === 'scene' && firstScene ? firstScene.id : '')
        this.forceCustomScene = false
      }
      this.form.routeType = next
      if (!['scene', 'global'].includes(next)) this.form.allowAllFiles = false
      if (next === 'mime') this.syncMimeFileCategory()
      delete this.errors.routeType
      delete this.errors.matchValue
    },
    changeScene(event) {
      const selected = this.sceneOptions[Number(event.detail.value)]
      if (!selected) return
      this.forceCustomScene = selected.custom === true
      this.form.matchValue = selected.custom === true ? '' : selected.id
      delete this.errors.matchValue
    },
    changePurposePreset(event) {
      const preset = this.purposeOptions[Number(event.detail.value)]
      if (!preset || !preset.value) {
        this.form.purposePreset = ''
        return
      }
      this.form = applyRoutePurposePreset(this.form, preset.value)
      this.errors = {}
      this.revisionConflict = null
    },
    changeFileTypeMatch(event) {
      const preset = this.fileTypeMatchPresets[Number(event.detail.value)]
      if (preset && preset.value) this.form.matchValue = preset.value
      else if (this.fileTypeMatchPresets.some((item) => item.value === this.form.matchValue)) this.form.matchValue = ''
      this.syncMimeFileCategory()
      delete this.errors.matchValue
    },
    syncMimeFileCategory() {
      if (this.form.routeType !== 'mime') return
      const match = String(this.form.matchValue || '').toLowerCase()
      const category = match.startsWith('image/') ? 'image'
        : match.startsWith('video/') ? 'video'
          : match.startsWith('audio/') ? 'audio'
            : match === 'application/pdf' ? 'document' : ''
      if (!category) return
      this.form.fileTypePresets = [category]
      this.form.extensionMode = 'replace'
      this.form.customExtensionText = extensionsForFileTypePresets([category]).join(', ')
    },
    isFileTypePresetDisabled(preset) {
      if (this.form.routeType !== 'mime') return false
      const match = String(this.form.matchValue || '').toLowerCase()
      if (match.startsWith('image/')) return preset.value !== 'image'
      if (match.startsWith('video/')) return preset.value !== 'video'
      if (match.startsWith('audio/')) return preset.value !== 'audio'
      if (match === 'application/pdf') return preset.value !== 'document'
      return false
    },
    changeFileTypePresets(event) {
      const values = Array.isArray(event.detail.value) ? event.detail.value : []
      this.form.fileTypePresets = values.filter((value) => {
        const preset = this.fileTypePresets.find((item) => item.value === value)
        return preset && !this.isFileTypePresetDisabled(preset)
      })
      this.form.purposePreset = ''
      this.form.extensionMode = 'replace'
      this.form.customExtensionText = extensionsForFileTypePresets(this.form.fileTypePresets).join(', ')
      delete this.errors.mimeText
      delete this.errors.extensionText
    },
    changeAllowAllFiles(event) {
      const enabled = Boolean(event && event.detail && event.detail.value)
      this.form.allowAllFiles = enabled && this.canAllowAllFiles
      if (this.form.allowAllFiles) this.form.purposePreset = ''
      delete this.errors.mimeText
      delete this.errors.extensionText
    },
    changePathPreset(event) {
      const preset = this.pathPresets[Number(event.detail.value)]
      this.forceCustomPath = Boolean(preset && !preset.value)
      if (preset && preset.value) this.form.pathTemplate = preset.value
      delete this.errors.pathTemplate
    },
    changePrivateLinkTTL(event) {
      const preset = this.privateLinkTTLPresets[Number(event.detail.value)]
      this.forceCustomPrivateLinkTTL = Boolean(preset && preset.value === null)
      if (preset && preset.value !== null) this.form.privateUrlTTL = preset.value
      delete this.errors.privateUrlTTL
    },
    changeProvider(event) {
      const provider = this.routeProviders[Number(event.detail.value)]
      this.form.providerInstanceId = provider ? provider.providerId : ''
      this.form.fallbackProviderInstanceIds = (this.form.fallbackProviderInstanceIds || [])
        .filter((providerId) => providerId !== this.form.providerInstanceId)
      this.captureProviderBaseline()
      delete this.errors.providerInstanceId
    },
    changeFallbackProviders(event) {
      this.form.fallbackProviderInstanceIds = Array.isArray(event.detail.value)
        ? event.detail.value.filter((providerId) => providerId !== this.form.providerInstanceId)
        : []
      delete this.errors.fallbackProviderInstanceIds
    },
    changeVisibility(event) {
      this.form.visibility = event.detail.value
      this.revisionConflict = null
      delete this.errors.visibility
      delete this.errors.providerInstanceId
    },
    appendToken(token) {
      const separator = this.form.pathTemplate && !this.form.pathTemplate.endsWith('/') ? '/' : ''
      this.form.pathTemplate = `${this.form.pathTemplate}${separator}{${token}}`
    },
    tokenLabel(token) {
      return {
        scene: '业务场景',
        yyyy: '年',
        MM: '月',
        dd: '日',
        subjectId: '用户标识',
        fileId: '文件编号',
        ext: '文件后缀'
      }[token] || token
    },
    providerConfigStatus(provider) {
      return { published: '已发布', draft: '草稿' }[String(provider.configStatus || '').toLowerCase()] || '未配置'
    },
    providerHealthStatus(provider) {
      return { healthy: '正常', unhealthy: '异常', unchecked: '未检测', unknown: '待检查' }[String(provider.healthStatus || '').toLowerCase()] || '待检查'
    },
    providerAccessLabel(provider) {
      return ['public', 'public-read'].includes(provider.bucketAccessMode) ? '可公开访问' : '需授权访问'
    },
    providerPlatformLabel(provider) {
      return providerMeta(provider && provider.provider).label
    },
    providerUnavailableReason(provider) {
      if (!provider || provider.configStatus !== 'published') return '尚未发布'
      if (provider.enabled !== true) return '已停用'
      if (provider.healthStatus === 'unhealthy') return '运行异常'
      return '尚未通过健康检测'
    },
    validateForm(requirePublishable) {
      this.errors = validateRoute(this.form, this.selectedProvider, {
        requirePublishable,
        allowAutoRouteId: !this.isEditing,
        sceneCatalog: this.sceneCatalog,
        fallbackProviders: this.fallbackProviders
      })
      if (Object.keys(this.errors).length > 0) {
        const advancedFields = new Set([
          'routeId', 'routeType', 'priority',
          'simpleUploadThreshold', 'partSize', 'maxConcurrency', 'pathTemplate',
          'privateUrlTTL', 'dailyFileLimit', 'dailyByteLimit', 'maxActiveTasks'
        ])
        if (Object.keys(this.errors).some((field) => advancedFields.has(field)) || this.form.allowAllFiles) {
          this.advancedOpen = true
        }
        this.actionError = '请修正表单中的校验错误后重试'
        uni.pageScrollTo({ scrollTop: 0, duration: 220 })
        return false
      }
      this.actionError = ''
      return true
    },
    async saveDraft() {
      if (!this.canWrite || !this.validateForm(false)) return null
      this.busy = 'save'
      this.actionError = ''
      try {
        const saved = await adminRemote.saveRoute(buildRoutePayload(this.form))
        this.loadedRoute = saved
        this.form = toRouteForm(saved)
        this.routeIdFromQuery = saved.routeId
        this.actionStatus = '草稿已保存，尚未进入匹配链'
        uni.showToast({ title: '草稿已保存', icon: 'success' })
        this.returnToRouteList()
        return saved
      } catch (error) {
        this.actionError = error && error.message ? error.message : '保存草稿失败'
        return null
      } finally {
        this.busy = ''
      }
    },
    publishRoute() {
      // 发布路由属高危操作(Phase 4 计划:必须二次确认):校验通过后先经
      // danger-confirm 输入路由标识,确认回调里才真正保存并发布。
      if (!this.canWrite || !this.validateForm(true)) return
      if (!this.form.routeId) {
        this.actionError = '请先保存草稿，系统生成内部规则编号后再发布'
        return
      }
      if (!this.$refs.dangerConfirm) return
      this.$refs.dangerConfirm.open({
        title: this.revisionConflict ? '确认新存储配置并发布路由' : '发布上传路由',
        message: `发布后这条规则立即对所有新上传生效。请输入“${this.publishConfirmationText}”确认。`,
        expectedText: this.publishConfirmationText,
        confirmLabel: '确认发布',
        context: { routeId: this.form.routeId }
      })
    },
    async executePublish() {
      if (!this.canWrite) return
      this.busy = 'publish'
      this.actionError = ''
      try {
        const payload = buildRoutePayload(this.form)
        const saved = await adminRemote.saveRoute(payload)
        this.loadedRoute = saved
        this.form = toRouteForm(saved)
        this.routeIdFromQuery = saved.routeId

        const freshProviders = await this.fetchAllProviders()
        this.providers = freshProviders
        const currentProvider = freshProviders.find((provider) => provider.providerId === payload.providerInstanceId)
        if (!currentProvider || !Number.isSafeInteger(currentProvider.configRevision)) {
          throw new Error('目标存储实例已不可用，请刷新实例配置后重试')
        }
        const currentErrors = validateRoute(this.form, currentProvider, {
          requirePublishable: true,
          sceneCatalog: this.sceneCatalog,
          fallbackProviders: this.fallbackProviders
        })
        if (Object.keys(currentErrors).length > 0) {
          this.errors = currentErrors
          throw new Error('目标存储实例当前不满足发布条件')
        }

        const expectedRevision = this.revisionConflict
          ? this.revisionConflict.currentRevision
          : this.providerBaselineRevision
        const conflict = getProviderRevisionConflict(expectedRevision, currentProvider.configRevision)
        if (conflict) {
          this.revisionConflict = conflict
          this.actionStatus = '草稿已保存，因存储配置已变更而暂停发布'
          this.actionError = '请核对实例状态，再次明确确认发布'
          uni.pageScrollTo({ scrollTop: 0, duration: 220 })
          return
        }

        const published = await adminRemote.publishRoute({
          routeId: saved.routeId,
          confirmRevision: currentProvider.configRevision,
          confirmRevisions: Object.fromEntries([
            payload.providerInstanceId,
            ...(Array.isArray(payload.fallbackProviderInstanceIds) ? payload.fallbackProviderInstanceIds : [])
          ].map((providerId) => {
            const provider = freshProviders.find((item) => item.providerId === providerId)
            return [providerId, provider && provider.configRevision]
          }).filter(([, revision]) => Number.isSafeInteger(revision)))
        })
        this.loadedRoute = published
        this.form = toRouteForm(published)
        this.providerBaselineRevision = currentProvider.configRevision
        this.revisionConflict = null
        this.actionStatus = `路由已发布 · 版本 ${published.configRevision}`
        uni.showToast({ title: '路由已发布', icon: 'success' })
        this.returnToRouteList()
      } catch (error) {
        this.actionError = error && error.message ? error.message : '发布路由失败'
      } finally {
        this.busy = ''
      }
    },
    returnToRouteList() {
      uni.redirectTo({
        url: '/uni_modules/uni-cloud-storage-admin/pages/routes/list',
        fail: () => uni.navigateBack()
      })
    },
    goBack() {
      uni.navigateBack()
    }
  }
}
</script>

<style scoped>
.editor-page {
  --ink: #172126;
  --muted: #66747c;
  --line: #d7dee1;
  --signal: #e8b846;
  --active: #0d6971;
  min-height: 100vh;
  box-sizing: border-box;
  padding: 26px 26px 108px;
  color: var(--ink);
  background: #e9edef;
  font-family: "DIN Alternate", "Bahnschrift", "Microsoft YaHei", sans-serif;
}

.editor-header,
.section-heading,
.permission-banner,
.conflict-banner,
.provider-readout,
.radio-line,
.token-list,
.action-dock,
.action-dock__buttons,
.state-panel,
.check-row,
.summary-line,
.warning-card {
  display: flex;
  align-items: center;
}

.editor-header { justify-content: space-between; gap: 20px; margin-bottom: 20px; }
.eyebrow { display: block; color: var(--active); font-size: 10px; font-weight: 700; letter-spacing: 2px; }
.page-title { display: block; margin-top: 5px; font-size: 29px; font-weight: 700; }
.page-subtitle { display: block; margin-top: 5px; color: var(--muted); font-size: 12px; }
.back-action { margin: 0; color: #445159; background: #f8f9f9; border: 1px solid #cbd3d6; border-radius: 3px; }
.back-action::after { border: 0; }
.state-panel { justify-content: center; gap: 12px; min-height: 220px; background: #fff; border: 1px solid var(--line); }
.state-panel--error { justify-content: flex-start; min-height: 90px; padding: 20px; border-left: 4px solid #bd493d; }
.state-copy { display: flex; flex: 1; flex-direction: column; }
.state-title { font-size: 14px; font-weight: 700; }
.state-message { margin-top: 3px; color: var(--muted); font-size: 11px; }

.permission-banner { gap: 8px; margin-bottom: 14px; padding: 11px 13px; color: #75500b; font-size: 12px; background: #fff3ce; border-left: 4px solid var(--signal); }
.conflict-banner { align-items: stretch; margin-bottom: 14px; color: #f5f7f7; background: #29343a; border: 1px solid #111a1e; }
.conflict-banner__signal { display: flex; align-items: center; padding: 12px 15px; color: #271f0c; font-size: 9px; font-weight: 800; letter-spacing: 1px; line-height: 1.35; background: var(--signal); }
.conflict-banner__copy { padding: 12px 15px; color: #bbc5c9; font-size: 11px; line-height: 1.55; }
.conflict-banner__title { display: block; margin-bottom: 2px; color: #fff; font-size: 13px; font-weight: 700; }

.editor-layout { display: grid; grid-template-columns: minmax(0, 1fr) 260px; gap: 16px; align-items: start; }
.form-column { display: flex; flex-direction: column; gap: 14px; }
.form-section { padding: 18px; background: #fff; border: 1px solid var(--line); border-top: 3px solid #344148; }
.form-section--primary { border-top-color: var(--active); }
.section-heading { gap: 11px; margin-bottom: 17px; }
.section-index { color: var(--active); font-size: 20px; font-weight: 700; font-variant-numeric: tabular-nums; }
.section-title { display: block; font-size: 14px; font-weight: 700; }
.section-note { display: block; margin-top: 2px; color: var(--muted); font-size: 10px; }
.field-grid { display: grid; gap: 16px; }
.field-grid--two { grid-template-columns: 1fr 1fr; }
.field-grid--three { grid-template-columns: repeat(3, 1fr); }
.field { position: relative; min-width: 0; }
.field--wide { grid-column: 1 / -1; }
.field__label { display: block; margin-bottom: 7px; color: #3b484f; font-size: 11px; font-weight: 700; }
.field-label-row { display: flex; align-items: center; gap: 6px; min-height: 20px; margin-bottom: 4px; }
.field-label-row .field__label { margin-bottom: 0; }
.field-help { display: inline-flex; align-items: center; justify-content: center; width: 18px; min-width: 18px; height: 18px; margin: 0; padding: 0; color: #0d6971; font-family: Consolas, monospace; font-size: 10px; font-weight: 800; line-height: 18px; background: #e4f0ef; border: 1px solid #9ebfbc; border-radius: 50%; }
.field-help::after { border: 0; }
.field-help-popover { position: absolute; z-index: 30; top: 27px; left: 0; box-sizing: border-box; width: min(330px, calc(100vw - 80px)); margin: 0; padding: 10px 12px; color: #35545a; font-size: 10px; line-height: 1.55; background: #edf6f5; border: 1px solid #b8d3cf; border-left: 3px solid var(--active); box-shadow: 0 10px 24px rgba(24, 51, 54, .18); animation: help-popover-in .12s ease-out; }
.field-help-popover::before { position: absolute; top: -5px; left: 42px; width: 8px; height: 8px; content: ''; background: #edf6f5; border-top: 1px solid #b8d3cf; border-left: 1px solid #b8d3cf; transform: rotate(45deg); }
@keyframes help-popover-in { from { opacity: 0; transform: translateY(-3px); } to { opacity: 1; transform: translateY(0); } }
.field__hint { display: block; margin-top: 5px; color: #7a878e; font-size: 9px; line-height: 1.45; }
.field__error { display: block; margin-top: 5px; color: #b73e34; font-size: 10px; }
.picker-field { box-sizing: border-box; display: flex; align-items: center; justify-content: space-between; min-height: 36px; padding: 0 10px; overflow: hidden; color: #2d3a40; font-size: 12px; text-overflow: ellipsis; white-space: nowrap; background: #fff; border: 1px solid #d1d8dc; border-radius: 4px; }
.picker-field--placeholder { color: #9aa4a9; }
.scene-field { padding: 13px; background: #f7f9f9; border: 1px solid #d7dee1; }
.scene-contract-card { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 16px; align-items: center; margin-top: 9px; padding: 12px 13px; color: #ecf2f2; background: #243137; border-left: 3px solid var(--signal); }
.scene-contract-card__name, .scene-contract-card__description, .scene-contract-card__id text, .scene-contract-card__id strong { display: block; }
.scene-contract-card__name { font-size: 12px; font-weight: 800; }
.scene-contract-card__description { margin-top: 4px; color: #aebbc0; font-size: 10px; line-height: 1.5; }
.scene-contract-card__id { min-width: 170px; padding-left: 14px; border-left: 1px solid #4a585e; }
.scene-contract-card__id text { color: #87979d; font-size: 8px; letter-spacing: 1px; }
.scene-contract-card__id strong { margin-top: 4px; color: #fff0bd; font-family: Consolas, monospace; font-size: 11px; }
.scene-mode-note { display: flex; align-items: center; gap: 6px; margin-top: 8px; padding: 8px 10px; color: #765611; font-size: 9px; line-height: 1.45; background: #fff6dc; border-left: 3px solid #d9a83a; }
.scene-mode-note--strict { color: #20565b; background: #e7f3f2; border-left-color: var(--active); }
.radio-line { gap: 8px; }
.radio-card { display: grid; grid-template-columns: 23px 1fr; flex: 1; padding: 7px 9px; background: #f5f7f7; border: 1px solid #d7dde0; }
.radio-card radio { grid-row: 1 / 3; }
.radio-card text { font-size: 11px; font-weight: 700; }
.radio-card__small { color: var(--muted); font-size: 9px; }
.file-type-options { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 8px; }
.file-type-option { display: flex; align-items: center; gap: 5px; padding: 8px 9px; color: #3b484f; font-size: 11px; font-weight: 700; background: #f5f7f7; border: 1px solid #d7dde0; }
.file-type-option checkbox { transform: scale(.8); }
.provider-readout { display: grid; grid-template-columns: repeat(4, 1fr); margin-top: 15px; background: #253137; border-left: 3px solid var(--signal); }
.provider-readout view { min-width: 0; padding: 9px 10px; border-right: 1px solid #435057; }
.provider-readout view:last-child { border-right: 0; }
.provider-readout text { display: block; color: #8f9da3; font-size: 8px; letter-spacing: .7px; }
.provider-readout strong { display: block; margin-top: 3px; overflow: hidden; color: #f5f7f7; font-size: 10px; text-overflow: ellipsis; white-space: nowrap; text-transform: uppercase; }
.resilience-panel { margin-top: 12px; padding: 13px; background: #f4f8f7; border: 1px solid #cfdcda; border-left: 3px solid var(--active); }
.resilience-panel__heading { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; margin-bottom: 10px; }
.resilience-panel__heading .field__label { margin-bottom: 2px; }
.resilience-panel__heading .field__hint { margin-top: 0; }
.resilience-panel__count { flex-shrink: 0; padding: 3px 7px; color: #315e61; font-size: 9px; background: #dcebea; border-radius: 2px; }
.token-list { flex-wrap: wrap; gap: 5px; margin-top: 8px; }
.token { margin: 0; padding: 0 7px; color: #405058; font-family: Consolas, monospace; font-size: 9px; background: #eef2f3; border: 1px solid #d0d8db; border-radius: 2px; }
.token::after { border: 0; }
.advanced-toggle { box-sizing: border-box; display: flex; align-items: center; justify-content: space-between; width: 100%; margin: 0; padding: 14px 16px; color: #425158; font-size: 10px; background: #f8faf9; border: 1px solid #cbd6d6; border-left: 4px solid var(--active); border-radius: 3px; }
.advanced-toggle view { display: flex; align-items: center; gap: 8px; color: #183f43; font-size: 12px; font-weight: 700; }
.advanced-toggle::after { border: 0; }
.advanced-section { border-top-color: #708086; }
.advanced-group { padding: 16px 0; border-top: 1px solid #e0e6e8; }
.advanced-group:first-of-type { padding-top: 0; border-top: 0; }
.advanced-group__title { display: block; margin-bottom: 13px; color: #0d6971; font-size: 11px; font-weight: 800; letter-spacing: .6px; }
.all-files-option { display: flex; align-items: flex-start; gap: 10px; padding: 12px; background: #fff7e5; border: 1px solid #ead6a4; }
.all-files-option .field__label { margin-bottom: 2px; }
.advanced-warning { display: flex; align-items: flex-start; gap: 8px; margin-top: 10px; padding: 10px 12px; color: #7b3028; font-size: 10px; line-height: 1.5; background: #fff0ed; border-left: 3px solid #a5382d; }
.fallback-provider-options { display: flex; flex-wrap: wrap; gap: 8px; }
.fallback-provider-option { display: flex; align-items: center; gap: 6px; padding: 8px 10px; color: #3b484f; font-size: 10px; background: #f5f7f7; border: 1px solid #d7dde0; }
.technical-readout { display: grid; grid-template-columns: 2fr 1fr 1fr; margin-top: 5px; background: #253137; border-left: 3px solid var(--signal); }
.technical-readout view { min-width: 0; padding: 10px 12px; border-right: 1px solid #435057; }
.technical-readout text, .technical-readout strong { display: block; }
.technical-readout text { color: #8f9da3; font-size: 8px; letter-spacing: .7px; }
.technical-readout strong { margin-top: 4px; overflow: hidden; color: #f5f7f7; font-family: Consolas, monospace; font-size: 10px; text-overflow: ellipsis; white-space: nowrap; }

.summary-column { position: sticky; top: 16px; display: flex; flex-direction: column; gap: 10px; }
.summary-card { padding: 17px; color: #f1f4f4; background: #202b30; border-top: 3px solid var(--signal); box-shadow: 0 8px 22px rgba(23, 33, 38, .13); }
.summary-card__eyebrow { display: block; color: #8e9ca2; font-size: 8px; letter-spacing: 1.4px; }
.summary-card__title { display: block; margin: 4px 0 15px; font-size: 17px; font-weight: 700; }
.check-row { gap: 7px; margin: 8px 0; color: #c9d1d4; font-size: 10px; }
.summary-divider { height: 1px; margin: 14px 0 10px; background: #445158; }
.summary-line { justify-content: space-between; margin-top: 7px; color: #95a2a8; font-size: 9px; }
.summary-line strong { color: #fff; font-size: 10px; }
.warning-card { align-items: flex-start; gap: 8px; padding: 12px; color: #6b5728; font-size: 10px; line-height: 1.5; background: #fff4d4; border: 1px solid #e4ce92; }

.action-dock { position: fixed; z-index: 9; right: 317px; bottom: 20px; left: 281px; justify-content: space-between; gap: 18px; box-sizing: border-box; padding: 12px 15px; background: rgba(25, 35, 40, .97); border-top: 2px solid var(--signal); box-shadow: 0 10px 30px rgba(12, 20, 24, .28); }
.action-dock__status { display: block; color: #d9e0e2; font-size: 11px; }
.action-dock__error { display: block; margin-top: 2px; color: #f09a8c; font-size: 9px; }
.action-dock__buttons { gap: 8px; }
.secondary-action, .publish-action { min-width: 112px; margin: 0; font-size: 12px; font-weight: 700; border-radius: 3px; }
.secondary-action { color: #e7ecee; background: #3b494f; border: 1px solid #64737a; }
.publish-action { color: #171d1f; background: var(--signal); border: 1px solid #c18e1a; }
.secondary-action::after, .publish-action::after { border: 0; }

@media (max-width: 980px) {
  .editor-layout { grid-template-columns: 1fr; }
  .summary-column { position: static; display: grid; grid-template-columns: 1fr 1fr; }
  .action-dock { right: 41px; }
}

@media (max-width: 767px) {
  .action-dock { right: 26px; left: 26px; }
}

@media (max-width: 640px) {
  .editor-page { padding: 14px 14px 140px; }
  .editor-header { align-items: flex-start; flex-direction: column; }
  .page-title { font-size: 24px; }
  .field-grid--two, .field-grid--three, .summary-column { grid-template-columns: 1fr; }
  .file-type-options { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .provider-readout { grid-template-columns: 1fr 1fr; }
  .resilience-panel__heading { flex-direction: column; gap: 7px; }
  .technical-readout { grid-template-columns: 1fr; }
  .scene-contract-card { grid-template-columns: 1fr; }
  .scene-contract-card__id { padding: 10px 0 0; border-top: 1px solid #4a585e; border-left: 0; }
  .provider-readout view { border-bottom: 1px solid #435057; }
  .provider-readout view:nth-child(2n) { border-right: 0; }
  .action-dock { right: 14px; bottom: 12px; left: 14px; width: auto; align-items: stretch; flex-direction: column; }
  .action-dock__buttons { display: grid; grid-template-columns: 1fr 1fr; }
}
</style>
