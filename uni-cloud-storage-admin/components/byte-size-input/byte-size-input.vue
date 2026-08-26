<template>
  <view class="byte-input" :class="{ 'byte-input--invalid': invalid }">
    <uni-easyinput
      class="byte-input__number"
      type="number"
      :value="displayValue"
      :disabled="disabled"
      :placeholder="placeholder"
      @input="onNumberInput"
      @blur="onBlur"
    />
    <picker class="byte-input__unit" mode="selector" :range="unitLabels" :value="unitIndex" @change="onUnitChange">
      <view class="byte-input__unit-label">{{ unitLabels[unitIndex] }}<uni-icons type="down" size="13" color="#5f6b75" /></view>
    </picker>
  </view>
</template>

<script>
const UNITS = Object.freeze([
  { value: 'B', label: 'B', factor: 1 },
  { value: 'KiB', label: 'KB', factor: 1024 },
  { value: 'MiB', label: 'MB', factor: 1024 * 1024 },
  { value: 'GiB', label: 'GB', factor: 1024 * 1024 * 1024 }
])

export default {
  name: 'ByteSizeInput',
  props: {
    value: { type: Number, default: undefined },
    modelValue: { type: Number, default: undefined },
    disabled: { type: Boolean, default: false },
    placeholder: { type: String, default: '输入容量' },
    preferredUnit: { type: String, default: '' }
  },
  data() {
    const bytes = this.resolveValue()
    const unitIndex = this.pickUnit(bytes)
    return {
      unitIndex,
      rawNumber: this.format(bytes, unitIndex),
      invalid: false
    }
  },
  computed: {
    unitLabels() {
      return UNITS.map((unit) => unit.label)
    },
    displayValue() {
      return this.rawNumber
    }
  },
  watch: {
    value(next) {
      if (this.modelValue === undefined) this.syncFromBytes(next)
    },
    modelValue(next) {
      if (next !== undefined) this.syncFromBytes(next)
    }
  },
  methods: {
    resolveValue() {
      return this.modelValue !== undefined ? this.modelValue : this.value
    },
    pickUnit(bytes) {
      const preferred = UNITS.findIndex((unit) => unit.value === this.preferredUnit || unit.label === this.preferredUnit)
      if (preferred >= 0) return preferred
      if (!Number.isSafeInteger(bytes) || bytes < 0) return 2
      for (let index = UNITS.length - 1; index > 0; index -= 1) {
        if (bytes >= UNITS[index].factor && bytes % UNITS[index].factor === 0) return index
      }
      return 0
    },
    format(bytes, index) {
      if (!Number.isSafeInteger(bytes) || bytes < 0) return ''
      return String(bytes / UNITS[index].factor)
    },
    syncFromBytes(bytes) {
      if (!Number.isSafeInteger(bytes) || bytes < 0) return
      const current = this.toBytes(this.rawNumber, this.unitIndex)
      if (current === bytes) return
      this.unitIndex = this.pickUnit(bytes)
      this.rawNumber = this.format(bytes, this.unitIndex)
      this.invalid = false
    },
    toBytes(raw, index) {
      if (raw === '' || raw === null || raw === undefined) return NaN
      const value = Number(raw)
      const bytes = value * UNITS[index].factor
      return value >= 0 && Number.isSafeInteger(bytes) ? bytes : NaN
    },
    emitBytes() {
      const bytes = this.toBytes(this.rawNumber, this.unitIndex)
      this.invalid = !Number.isSafeInteger(bytes)
      const output = this.invalid ? NaN : bytes
      this.$emit('input', output)
      this.$emit('update:modelValue', output)
      this.$emit('change', output)
    },
    onNumberInput(value) {
      this.rawNumber = value
      this.emitBytes()
    },
    onUnitChange(event) {
      const bytes = this.toBytes(this.rawNumber, this.unitIndex)
      this.unitIndex = Number(event.detail.value)
      this.rawNumber = Number.isSafeInteger(bytes) ? this.format(bytes, this.unitIndex) : this.rawNumber
      this.emitBytes()
    },
    onBlur() {
      this.emitBytes()
    }
  }
}
</script>

<style scoped>
.byte-input {
  display: flex;
  width: 100%;
  min-width: 0;
}

.byte-input__number {
  flex: 1;
  min-width: 0;
}

.byte-input__unit {
  width: 84px;
  margin-left: -1px;
}

.byte-input__unit-label {
  box-sizing: border-box;
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: 36px;
  padding: 0 10px;
  color: #2f3b43;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  background: #f4f6f7;
  border: 1px solid #d8dee2;
  border-radius: 0 4px 4px 0;
}

.byte-input--invalid .byte-input__unit-label {
  border-color: #c03d32;
}
</style>
