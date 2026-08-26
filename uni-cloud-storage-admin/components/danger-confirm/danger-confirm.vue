<template>
  <uni-popup ref="popup" type="center" :mask-click="false">
    <view class="danger-confirm" role="dialog" aria-modal="true">
      <view class="danger-confirm__rail" aria-hidden="true"></view>
      <view class="danger-confirm__body">
        <view class="danger-confirm__eyebrow">HIGH-RISK OPERATION</view>
        <text class="danger-confirm__title">{{ title }}</text>
        <text class="danger-confirm__message">{{ message }}</text>

        <view class="danger-confirm__prompt">
          <text>请输入</text>
          <text class="danger-confirm__expected">{{ expectedText }}</text>
          <text>以确认</text>
        </view>
        <uni-easyinput
          v-model="confirmation"
          :placeholder="expectedText"
          :clearable="true"
          :focus="true"
          trim="none"
          @confirm="confirm"
        />
        <text v-if="showMismatch" class="danger-confirm__error">输入内容必须与确认文本完全一致</text>

        <view class="danger-confirm__actions">
          <button class="danger-confirm__button danger-confirm__button--cancel" @click="cancel">取消</button>
          <button class="danger-confirm__button danger-confirm__button--danger" :disabled="!matches" @click="confirm">
            {{ confirmLabel }}
          </button>
        </view>
      </view>
    </view>
  </uni-popup>
</template>

<script>
export default {
  name: 'DangerConfirm',
  data() {
    return {
      title: '确认危险操作',
      message: '此操作可能影响正在执行的任务，请确认操作对象。',
      expectedText: '',
      confirmLabel: '确认执行',
      confirmation: '',
      showMismatch: false,
      emitPayload: {}
    }
  },
  computed: {
    matches() {
      return this.expectedText.length > 0 && this.confirmation === this.expectedText
    }
  },
  methods: {
    open(options = {}) {
      const source = options && typeof options === 'object' && !Array.isArray(options) ? options : {}
      this.title = typeof source.title === 'string' && source.title ? source.title : '确认危险操作'
      this.message = typeof source.message === 'string' && source.message
        ? source.message
        : '此操作可能影响正在执行的任务，请确认操作对象。'
      this.expectedText = typeof source.expectedText === 'string' ? source.expectedText : ''
      this.confirmLabel = typeof source.confirmLabel === 'string' && source.confirmLabel ? source.confirmLabel : '确认执行'
      this.emitPayload = source.context && typeof source.context === 'object' && !Array.isArray(source.context)
        ? Object.assign({}, source.context)
        : {}
      this.confirmation = ''
      this.showMismatch = false
      this.$nextTick(() => {
        if (this.$refs.popup && typeof this.$refs.popup.open === 'function') this.$refs.popup.open()
      })
    },
    clear() {
      this.confirmation = ''
      this.expectedText = ''
      this.showMismatch = false
      this.emitPayload = {}
    },
    cancel() {
      if (this.$refs.popup && typeof this.$refs.popup.close === 'function') this.$refs.popup.close()
      this.clear()
      this.$emit('close')
    },
    confirm() {
      if (!this.matches) {
        this.showMismatch = true
        return
      }
      const payload = Object.assign({}, this.emitPayload)
      if (this.$refs.popup && typeof this.$refs.popup.close === 'function') this.$refs.popup.close()
      this.clear()
      this.$emit('confirm', payload)
    }
  }
}
</script>

<style scoped>
.danger-confirm {
  position: relative;
  display: flex;
  width: min(520px, calc(100vw - 32px));
  overflow: hidden;
  border: 1px solid #d9d1c5;
  border-radius: 6px;
  background: #fffdf9;
  box-shadow: 0 24px 70px rgba(22, 29, 32, .3);
  box-sizing: border-box;
}

.danger-confirm__rail {
  flex: 0 0 7px;
  background: repeating-linear-gradient(-45deg, #b43d2f 0, #b43d2f 10px, #e7a93d 10px, #e7a93d 20px);
}

.danger-confirm__body {
  flex: 1;
  min-width: 0;
  padding: 30px 30px 26px;
}

.danger-confirm__eyebrow {
  margin-bottom: 10px;
  color: #a5382d;
  font-family: "Bahnschrift", monospace;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: .16em;
}

.danger-confirm__title,
.danger-confirm__message,
.danger-confirm__prompt,
.danger-confirm__error {
  display: block;
}

.danger-confirm__title {
  color: #172126;
  font-family: "Bahnschrift", "Noto Sans SC", sans-serif;
  font-size: 23px;
  font-weight: 700;
  line-height: 1.25;
}

.danger-confirm__message {
  margin-top: 12px;
  color: #5f696d;
  font-size: 14px;
  line-height: 1.75;
}

.danger-confirm__prompt {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  margin: 22px 0 9px;
  color: #667176;
  font-size: 13px;
}

.danger-confirm__expected {
  color: #172126;
  font-family: "Bahnschrift", monospace;
  font-weight: 700;
}

.danger-confirm__error {
  margin-top: 8px;
  color: #a5382d;
  font-size: 12px;
}

.danger-confirm__actions {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  margin-top: 24px;
}

.danger-confirm__button {
  min-width: 104px;
  height: 38px;
  margin: 0;
  border-radius: 3px;
  font-size: 13px;
  line-height: 38px;
}

.danger-confirm__button::after {
  border: 0;
}

.danger-confirm__button--cancel {
  border: 1px solid #cbd1d2;
  background: #fff;
  color: #334147;
}

.danger-confirm__button--danger {
  background: #a5382d;
  color: #fff;
}

.danger-confirm__button--danger[disabled] {
  background: #dccbc6;
  color: #fff;
}

@media (max-width: 520px) {
  .danger-confirm__body {
    padding: 24px 20px 20px;
  }

  .danger-confirm__actions {
    flex-direction: column-reverse;
  }

  .danger-confirm__button {
    width: 100%;
  }
}
</style>
