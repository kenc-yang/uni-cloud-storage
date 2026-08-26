<template>
  <view class="detail-page">
    <view class="header"><view><text class="eyebrow">文件上传管理</text><text class="title">上传任务详情</text><text class="sub">查看上传进度、状态和处理时间</text></view><status-badge v-if="record" :status="record.status" :label="statusLabel(record.status)" /></view>
    <view v-if="errorMessage" class="state error"><text>{{ errorMessage }}</text><button size="mini" @click="loadDetail">重试</button></view>
    <view v-else-if="loading" class="state"><uni-load-more status="loading" /></view>
    <view v-else-if="!record" class="state"><text>未找到该上传任务</text></view>
    <template v-else>
      <view class="safety-note">页面只展示安全摘要，不会显示访问凭证、上传地址或原始请求内容。</view>
      <view class="progress-card"><view class="progress-head"><text>{{ progressTitle }}</text><text class="mono">{{ progressSummary }}</text></view><view class="track"><view class="bar" :style="{width:progress+'%'}"></view></view><text class="progress-number">{{ progress }}%</text></view>
      <view class="grid">
        <view class="card"><text class="card-title">上传摘要</text><view class="kv"><text>用户</text><text>{{ show(record.userId) }}</text></view><view class="kv"><text>已上传</text><text>{{ formatBytes(record.uploadedBytes) }}</text></view><view class="kv"><text>{{ progressMetricLabel }}</text><text>{{ progressSummary }}</text></view><view class="kv"><text>重试次数</text><text>{{ numberOrZero(record.retryCount) }}</text></view><view v-if="record.cleanupPending || record.failoverCleanupPending" class="kv"><text>后续处理</text><text class="warning">等待系统清理</text></view></view>
        <view class="card time-card"><text class="card-title">时间状态</text><view class="kv"><text>更新时间</text><text>{{ formatTime(record.updatedAt) }}</text></view><view class="kv"><text>过期时间</text><text>{{ formatTime(record.expiresAt) }}</text></view></view>
      </view>
      <button class="technical-toggle" size="mini" @click="technicalOpen = !technicalOpen">{{ technicalOpen ? '收起技术详情' : '查看技术详情' }}</button>
      <view v-if="technicalOpen" class="card technical-card"><text class="card-title">技术详情</text><view class="kv"><text>任务编号</text><text class="mono wrap">{{ taskId }}</text></view><view class="kv"><text>文件编号</text><text class="mono wrap">{{ show(record.fileId) }}</text></view><view class="kv"><text>上传规则</text><text class="mono">{{ show(record.routeId) }}</text></view><view class="kv"><text>存储实例</text><text class="mono">{{ show(record.providerInstanceId) }}</text></view><view class="kv"><text>总分片</text><text class="mono">{{ numberOrZero(record.totalParts) }}</text></view><view class="kv"><text>存储切换</text><text class="mono">{{ numberOrZero(record.providerFailoverCount) }} 次</text></view><view v-if="record.providerFailoverFrom" class="kv"><text>最近切换来源</text><text class="mono">{{ show(record.providerFailoverFrom) }}</text></view><view class="kv"><text>错误代码</text><text class="mono">{{ show(record.errorCode) }}</text></view></view>
      <view v-if="canCancel && cancellable(record.status)" class="danger-zone"><view><text class="danger-title">取消未完成任务</text><text class="danger-copy">服务端将终止传输并安排清理，操作会进入审计记录。</text></view><button class="danger-button" size="mini" :disabled="cancelling" @click="requestCancel">取消任务</button></view>
    </template>
    <danger-confirm ref="dangerConfirm" @confirm="cancelTask" />
  </view>
</template>

<script>
import { adminRemote } from '../../js_sdk/admin-remote.js'
import { toTaskDiagnostic } from '../../js_sdk/diagnostic-view.js'
import { taskProgressMetricLabel, taskProgressPercent, taskProgressSummary, taskProgressTitle } from '../../js_sdk/task-progress.js'
import PERMISSIONS from '../../js_sdk/permissions.js'
const TERMINAL = ['available','cancelled','expired']
const STATUS_LABELS=Object.freeze({created:'已创建',authorized:'已授权',uploading:'上传中',waiting_network:'等待网络',paused:'已暂停',failed:'失败',completing:'正在完成',available:'上传完成',cancelled:'已取消',expired:'已过期'})

export default {
  data(){return{taskId:'',record:null,loading:false,cancelling:false,errorMessage:'',technicalOpen:false}},
  computed:{canCancel(){return typeof this.$hasPermission==='function'&&this.$hasPermission(PERMISSIONS.TASK_CANCEL)},progress(){return taskProgressPercent(this.record)},progressSummary(){return taskProgressSummary(this.record)},progressTitle(){return taskProgressTitle(this.record)},progressMetricLabel(){return taskProgressMetricLabel(this.record)}},
  onLoad(options){this.taskId=decodeURIComponent((options&&options.taskId)||'');this.loadDetail()},
  methods:{
    async loadDetail(){if(!this.taskId){this.errorMessage='缺少任务编号';return}this.loading=true;this.errorMessage='';try{const result=await adminRemote.listTasks({taskId:this.taskId,page:1,pageSize:1});const item=Array.isArray(result&&result.items)?result.items[0]:null;this.record=item?toTaskDiagnostic(item):null}catch(error){this.record=null;this.errorMessage=error&&error.message?error.message:'任务详情加载失败'}finally{this.loading=false}},
    cancellable(status){return !TERMINAL.includes(status)}, requestCancel(){this.$refs.dangerConfirm.open({title:'确认取消上传任务',message:'请输入“取消任务”继续。',expectedText:'取消任务',confirmLabel:'确认取消',context:{taskId:this.taskId}})},
    async cancelTask(payload){if(!payload||payload.taskId!==this.taskId||this.cancelling)return;this.cancelling=true;try{await adminRemote.cancelTaskAsAdmin({taskId:this.taskId});uni.showToast({title:'任务已取消',icon:'success'});await this.loadDetail()}catch(error){uni.showToast({title:error&&error.message?error.message:'取消失败',icon:'none'})}finally{this.cancelling=false}},
    numberOrZero(value){return Number.isSafeInteger(value)&&value>=0?value:0},statusLabel(value){return STATUS_LABELS[value]||'未知状态'},show(value){return value===undefined||value===null||value===''?'—':value},formatTime(value){return value?new Date(value).toLocaleString():'—'},formatBytes(value){if(!Number.isFinite(value)||value<0)return '—';if(value<1024)return `${value} B`;const units=['KB','MB','GB','TB'];let amount=value/1024,index=0;while(amount>=1024&&index<units.length-1){amount/=1024;index+=1}return `${amount.toFixed(amount>=10?1:2)} ${units[index]}`}
  }
}
</script>

<style scoped>
.detail-page{min-height:100vh;padding:28px;background:#edf1f2;color:#1c272d;box-sizing:border-box;font-family:"DIN Alternate","Microsoft YaHei",sans-serif}.header{display:flex;justify-content:space-between;align-items:flex-start;padding:26px 28px;background:#172127;color:#fff;border-left:6px solid #e59b2f}.eyebrow,.title,.sub,.card-title,.danger-title,.danger-copy{display:block}.eyebrow{font:700 12px Consolas,monospace;color:#e59b2f;letter-spacing:2px}.title{margin-top:5px;font-size:28px;font-weight:800}.sub{margin-top:8px;color:#b3bec3}.mono{font-family:Consolas,monospace}.safety-note{margin-top:16px;padding:13px 16px;background:#e8f0f3;border-left:4px solid #477285;color:#365765;font-size:13px}.progress-card{position:relative;margin-top:16px;padding:22px;background:#fff;border-top:3px solid #34464f}.progress-head{display:flex;justify-content:space-between}.track{height:7px;margin-top:14px;background:#e4e9eb}.bar{height:100%;background:#d58a27}.progress-number{position:absolute;right:22px;bottom:14px;font:700 12px Consolas,monospace;color:#91601e}.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;margin-top:16px}.card{padding:20px;background:#fff;border:1px solid #d7dee2}.time-card{grid-column:1/-1}.card-title{margin-bottom:12px;font-size:13px;font-weight:800;letter-spacing:1px}.kv{display:grid;grid-template-columns:120px 1fr;gap:16px;padding:9px 0;border-top:1px solid #edf0f2}.kv>text:first-child{color:#75828a}.kv>text:last-child{text-align:right}.wrap{word-break:break-all}.warning{color:#a86412;font-weight:700}.danger-zone{display:flex;justify-content:space-between;align-items:center;gap:20px;margin-top:24px;padding:20px;background:#fff1ef;border:1px solid #e0aaa4}.danger-title{font-weight:800;color:#8d2e26}.danger-copy{margin-top:6px;color:#8e6662;font-size:13px}.danger-button{margin:0;background:#a53d33;color:#fff;border:0;border-radius:2px}.state{min-height:220px;display:flex;justify-content:center;align-items:center;gap:12px}.error{color:#903a31}
.technical-toggle{margin:16px 0 0;padding:0 10px;color:#536269;font-size:11px;background:#fff;border:1px solid #ccd5d8;border-radius:2px}.technical-toggle::after{border:0}.technical-card{margin-top:10px;border-top:3px solid #62747d}
@media(max-width:760px){.detail-page{padding:14px}.header{padding:20px;gap:14px}.grid{grid-template-columns:1fr}.time-card{grid-column:auto}.kv{grid-template-columns:90px 1fr}.danger-zone{align-items:flex-start;flex-direction:column}.danger-button{width:100%}}
</style>
