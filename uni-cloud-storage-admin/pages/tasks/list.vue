<template>
  <view class="ops-page">
    <view class="ops-hero"><view><text class="eyebrow">文件上传管理</text><text class="title">上传任务</text><text class="subtitle">查看上传进度、处理状态和失败情况。</text></view><view class="counter"><text>{{ total }}</text><text>任务</text></view></view>
    <view class="filter-panel">
      <view class="filter-grid">
        <uni-easyinput v-model="filters.userId" placeholder="用户编号" clearable />
        <uni-data-select v-model="filters.status" :localdata="statusOptions" placeholder="全部状态" />
        <view class="range"><uni-datetime-picker v-model="filters.range" type="datetimerange" range-separator="至" /></view>
        <template v-if="advancedFiltersOpen"><uni-easyinput v-model="filters.taskId" placeholder="任务编号" clearable /><uni-easyinput v-model="filters.fileId" placeholder="文件编号" clearable /><uni-easyinput v-model="filters.routeId" placeholder="上传规则编号" clearable /><uni-easyinput v-model="filters.providerInstanceId" placeholder="存储实例编号" clearable /></template>
      </view>
      <view class="actions"><button class="ghost" size="mini" @click="advancedFiltersOpen = !advancedFiltersOpen">{{ advancedFiltersOpen ? '收起更多筛选' : '更多筛选' }}</button><button class="ghost" size="mini" @click="resetFilters">重置</button><button class="primary" size="mini" :disabled="loading" @click="search">查询</button></view>
    </view>
    <view v-if="errorMessage" class="state error"><text>{{ errorMessage }}</text><button size="mini" @click="loadTasks">重试</button></view>
    <view v-else-if="loading" class="state"><uni-load-more status="loading" :content-text="{ contentdown: '正在读取任务状态', contentrefresh: '正在读取任务状态', contentnomore: '正在读取任务状态' }" /></view>
    <view v-else-if="items.length === 0" class="state"><text class="state-title">没有匹配的上传任务</text><text>当前筛选范围内没有活动或历史任务。</text></view>
    <view v-else class="task-grid">
      <view v-for="item in items" :key="item.taskId" class="task-card">
        <view class="task-card__top"><text class="task-name">{{ item.userId ? `用户 ${item.userId}` : '系统上传任务' }}</text><status-badge :status="item.status" :label="statusLabel(item.status)" /></view>
        <view class="progress-line"><view class="progress-line__bar" :style="{ width: progress(item) + '%' }"></view></view>
        <view class="metric-row"><view><text class="metric-value">{{ formatBytes(item.uploadedBytes) }}</text><text class="metric-label">已上传</text></view><view><text class="metric-value">{{ partSummary(item) }}</text><text class="metric-label">{{ partMetricLabel(item) }}</text></view><view><text class="metric-value">{{ numberOrZero(item.retryCount) }}</text><text class="metric-label">重试</text></view></view>
        <view class="task-meta"><text>最近更新 {{ formatTime(item.updatedAt) }}</text><text v-if="item.errorCode">上传失败，可在技术详情中查看原因代码</text></view>
        <view class="task-actions"><button class="link-button" size="mini" @click="openDetail(item.taskId)">查看详情</button><button v-if="canCancel && cancellable(item.status)" class="cancel-button" size="mini" @click="requestCancel(item.taskId)">取消任务</button></view>
      </view>
      <view class="pagination"><uni-pagination :current="page" :page-size="pageSize" :total="total" show-icon @change="changePage" /></view>
    </view>
    <danger-confirm ref="dangerConfirm" @confirm="cancelTask" />
  </view>
</template>

<script>
import { adminRemote } from '../../js_sdk/admin-remote.js'
import { toTaskDiagnostic } from '../../js_sdk/diagnostic-view.js'
import { taskProgressMetricLabel, taskProgressPercent, taskProgressSummary } from '../../js_sdk/task-progress.js'
import PERMISSIONS from '../../js_sdk/permissions.js'

const EMPTY_FILTERS = () => ({ taskId: '', fileId: '', userId: '', routeId: '', providerInstanceId: '', status: '', range: [] })
const TERMINAL = ['available', 'cancelled', 'expired']
const STATUS_LABELS = Object.freeze({ created: '已创建', authorized: '已授权', uploading: '上传中', waiting_network: '等待网络', paused: '已暂停', failed: '失败', completing: '正在完成', available: '上传完成', cancelled: '已取消', expired: '已过期' })

export default {
  data() { return { filters: EMPTY_FILTERS(), items: [], total: 0, page: 1, pageSize: 20, loading: false, cancelling: false, errorMessage: '', advancedFiltersOpen: false, statusOptions: Object.entries(STATUS_LABELS).map(([value, text]) => ({ value, text })) } },
  computed: { canCancel() { return typeof this.$hasPermission === 'function' && this.$hasPermission(PERMISSIONS.TASK_CANCEL) } },
  onLoad() { this.loadTasks() },
  methods: {
    compact(input) { return Object.fromEntries(Object.entries(input).filter(([, value]) => value !== '' && value !== undefined)) },
    rangeInput() { const range=Array.isArray(this.filters.range)?this.filters.range:[]; const from=range[0]?new Date(range[0]).getTime():undefined; const to=range[1]?new Date(range[1]).getTime():undefined; return { from:Number.isFinite(from)?from:undefined, to:Number.isFinite(to)?to:undefined } },
    async loadTasks() { this.loading=true; this.errorMessage=''; try { const result=await adminRemote.listTasks(this.compact({ ...this.filters, range:undefined, ...this.rangeInput(), page:this.page, pageSize:this.pageSize })); this.items=(Array.isArray(result&&result.items)?result.items:[]).map(toTaskDiagnostic); this.total=Number.isSafeInteger(result&&result.total)?result.total:this.items.length } catch(error){this.items=[];this.total=0;this.errorMessage=error&&error.message?error.message:'任务列表加载失败'} finally{this.loading=false} },
    search(){this.page=1;this.loadTasks()}, resetFilters(){this.filters=EMPTY_FILTERS();this.search()}, changePage(event){this.page=event.current;this.loadTasks()},
    openDetail(taskId){uni.navigateTo({url:`/uni_modules/uni-cloud-storage-admin/pages/tasks/detail?taskId=${encodeURIComponent(taskId)}`})},
    cancellable(status){return !TERMINAL.includes(status)},
    requestCancel(taskId){this.$refs.dangerConfirm.open({title:'确认取消上传任务',message:'取消会终止未完成传输，并触发服务端清理。请输入“取消任务”继续。',expectedText:'取消任务',confirmLabel:'确认取消',context:{taskId}})},
    async cancelTask(payload){if(!payload||!payload.taskId||this.cancelling)return;this.cancelling=true;try{await adminRemote.cancelTaskAsAdmin({taskId:payload.taskId});uni.showToast({title:'任务已取消',icon:'success'});await this.loadTasks()}catch(error){uni.showToast({title:error&&error.message?error.message:'取消失败',icon:'none'})}finally{this.cancelling=false}},
    progress(item){return taskProgressPercent(item)},
    partSummary(item){return taskProgressSummary(item)}, partMetricLabel(item){return taskProgressMetricLabel(item)}, numberOrZero(value){return Number.isSafeInteger(value)&&value>=0?value:0},statusLabel(value){return STATUS_LABELS[value]||'未知状态'},
    formatBytes(value){if(!Number.isFinite(value)||value<0)return '—';if(value<1024)return `${value} B`;const units=['KB','MB','GB','TB'];let amount=value/1024,index=0;while(amount>=1024&&index<units.length-1){amount/=1024;index+=1}return `${amount.toFixed(amount>=10?1:2)} ${units[index]}`}, formatTime(value){return value?new Date(value).toLocaleString():'—'}
  }
}

</script>

<style scoped>
.ops-page{min-height:100vh;padding:28px;background:#edf1f2;color:#1c272d;box-sizing:border-box;font-family:"DIN Alternate","Microsoft YaHei",sans-serif}.ops-hero{display:flex;justify-content:space-between;align-items:flex-end;padding:26px 28px;background:#172127;color:#fff;border-left:6px solid #e59b2f;box-shadow:0 12px 28px rgba(23,33,39,.16)}.eyebrow,.title,.subtitle,.counter text,.metric-value,.metric-label{display:block}.eyebrow{font:700 12px Consolas,monospace;color:#e59b2f;letter-spacing:2px}.title{margin-top:5px;font-size:28px;font-weight:800}.subtitle{margin-top:8px;color:#aebac0;font-size:13px}.counter{text-align:right;color:#b2bec3}.counter text:first-child{font:700 30px Consolas,monospace;color:#fff}.filter-panel{margin-top:18px;padding:18px;background:#fff;border:1px solid #d8dee2}.filter-grid{display:grid;grid-template-columns:repeat(4,minmax(160px,1fr));gap:12px}.range{grid-column:span 2}.actions{display:flex;justify-content:flex-end;gap:10px;margin-top:14px}.actions button{margin:0;border-radius:2px;font-weight:700}.primary{background:#cc7b17;color:#fff;border:1px solid #cc7b17}.ghost{background:#fff;border:1px solid #aeb9bf;color:#46545c}.state{min-height:180px;margin-top:18px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;background:#fff;border:1px dashed #bdc7cc;color:#718087}.error{border-color:#daa9a5;color:#913a32}.state-title{font-weight:800;color:#344149}.task-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;margin-top:18px}.task-card{padding:20px;background:#fff;border:1px solid #d5dde1;border-top:3px solid #34464f}.task-card__top,.metric-row,.task-actions{display:flex;justify-content:space-between;align-items:center;gap:12px}.mono{font-family:Consolas,monospace}.task-id{overflow:hidden;text-overflow:ellipsis;color:#2f5e72}.progress-line{height:5px;margin:18px 0;background:#e6eaec}.progress-line__bar{height:100%;background:#d58a27;transition:width .25s ease}.metric-row>view{flex:1;border-left:2px solid #e5e9eb;padding-left:10px}.metric-value{font:700 17px Consolas,monospace}.metric-label{margin-top:4px;font-size:11px;color:#7c898f}.task-meta{display:grid;gap:7px;margin-top:18px;padding-top:14px;border-top:1px solid #e7ebed;color:#68767d;font-size:12px}.task-actions{justify-content:flex-end;margin-top:16px}.task-actions button{margin:0;border-radius:2px}.link-button{color:#92500a;background:#fff7e9;border:1px solid #e8c38f}.cancel-button{color:#903a31;background:#fff2f0;border:1px solid #dfa9a4}.pagination{grid-column:1/-1;display:flex;justify-content:flex-end;padding:12px 0}
.task-name{overflow:hidden;color:#263840;font-size:15px;font-weight:800;text-overflow:ellipsis;white-space:nowrap}
@media(max-width:760px){.ops-page{padding:14px}.ops-hero{padding:20px;align-items:flex-start;gap:16px}.filter-grid,.task-grid{grid-template-columns:1fr}.range{grid-column:span 1}.actions button{flex:1}.metric-row{align-items:stretch}.metric-value{font-size:14px}.task-actions button{flex:1}.pagination{justify-content:center}}
</style>
