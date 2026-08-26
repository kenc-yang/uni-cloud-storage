<template>
  <view class="log-page">
    <view class="hero"><view><text class="eyebrow">系统维护记录</text><text class="title">清理记录</text><text class="subtitle">追踪过期回收、分片终止与补偿任务结果。</text></view><view class="count"><text>{{ total }}</text><text>日志</text></view></view>
    <view class="filters">
      <view class="filter-grid">
        <uni-data-select v-model="filters.cleanupType" :localdata="cleanupOptions" placeholder="清理类别" />
        <uni-data-select v-model="filters.targetType" :localdata="targetOptions" placeholder="目标类型" />
        <uni-data-select v-model="filters.result" :localdata="resultOptions" placeholder="执行结果" />
        <template v-if="technicalOpen"><uni-easyinput v-model="filters.targetId" placeholder="目标内部编号" clearable /><uni-easyinput v-model="filters.providerInstanceId" placeholder="存储实例编号" clearable /></template>
        <view class="range"><uni-datetime-picker v-model="filters.range" type="datetimerange" range-separator="至" /></view>
      </view>
      <view class="actions"><button class="ghost" size="mini" @click="technicalOpen = !technicalOpen">{{ technicalOpen ? '隐藏技术详情' : '显示技术详情' }}</button><button class="ghost" size="mini" @click="resetFilters">重置</button><button class="primary" size="mini" :disabled="loading" @click="search">查询</button></view>
    </view>
    <view v-if="errorMessage" class="state error"><text>{{ errorMessage }}</text><button size="mini" @click="loadLogs">重试</button></view>
    <view v-else-if="loading" class="state"><uni-load-more status="loading" :content-text="{ contentdown: '正在读取维护日志', contentrefresh: '正在读取维护日志', contentnomore: '正在读取维护日志' }" /></view>
    <view v-else-if="items.length===0" class="state"><text class="state-title">没有清理记录</text><text>当前筛选范围内尚未产生维护结果。</text></view>
    <view v-else class="table-shell">
      <uni-table stripe><uni-tr><uni-th width="170">时间</uni-th><uni-th width="190">维护内容</uni-th><uni-th width="150">处理对象</uni-th><uni-th width="110">结果</uni-th><uni-th v-if="technicalOpen" width="140">存储实例</uni-th><uni-th v-if="technicalOpen" width="170">错误代码</uni-th><uni-th v-if="technicalOpen" width="100" align="right">耗时</uni-th></uni-tr>
        <uni-tr v-for="item in items" :key="item.id"><uni-td>{{ formatTime(item.createdAt) }}</uni-td><uni-td><text class="main">{{ cleanupLabel(item.cleanupType) }}</text><text class="sub">{{ actionLabel(item.action) }}</text></uni-td><uni-td><text class="main">{{ targetLabel(item.targetType) }}</text><text v-if="technicalOpen" class="sub mono wrap">{{ show(item.targetId) }}</text></uni-td><uni-td><status-badge :status="item.result" :label="resultLabel(item.result)" /></uni-td><uni-td v-if="technicalOpen"><text class="mono">{{ show(item.providerInstanceId) }}</text></uni-td><uni-td v-if="technicalOpen"><text class="mono error-code">{{ show(item.errorCode) }}</text></uni-td><uni-td v-if="technicalOpen" align="right"><text class="mono">{{ duration(item.durationMs) }}</text></uni-td></uni-tr>
      </uni-table><view class="pagination"><uni-pagination :current="page" :page-size="pageSize" :total="total" show-icon @change="changePage" /></view>
    </view>
  </view>
</template>

<script>
import { adminRemote } from '../../js_sdk/admin-remote.js'
import { toCleanupDiagnostic } from '../../js_sdk/diagnostic-view.js'
const CLEANUP_LABELS=Object.freeze({expired_task:'回收过期上传任务',expired_grant:'回收过期上传授权',unclaimed_grant:'回收未认领上传授权',multipart_abort:'终止未完成分片上传',file_completion:'补全文件状态',file_deletion:'删除文件',cancelled_task_cleanup:'清理已取消任务',failover_provider_cleanup:'清理故障切换残留'})
const TARGET_LABELS=Object.freeze({upload_task:'上传任务',upload_grant:'上传授权',file:'文件',multipart_upload:'分片上传'})
const RESULT_LABELS=Object.freeze({succeeded:'成功',success:'成功',failed:'失败',skipped:'无需处理'})
const ACTION_LABELS=Object.freeze({abort:'终止上传',cancel:'取消任务',delete:'删除文件',complete:'补全状态'})
const EMPTY_FILTERS=()=>({cleanupType:'',targetType:'',targetId:'',result:'',providerInstanceId:'',range:[]})
export default{
  data(){return{filters:EMPTY_FILTERS(),items:[],total:0,page:1,pageSize:20,loading:false,errorMessage:'',technicalOpen:false,cleanupOptions:Object.entries(CLEANUP_LABELS).map(([value,text])=>({value,text})),targetOptions:Object.entries(TARGET_LABELS).map(([value,text])=>({value,text})),resultOptions:[{value:'succeeded',text:'成功'},{value:'failed',text:'失败'},{value:'skipped',text:'无需处理'}]}},
  onLoad(){this.loadLogs()},methods:{
    compact(input){return Object.fromEntries(Object.entries(input).filter(([,value])=>value!==''&&value!==undefined))},rangeInput(){const range=Array.isArray(this.filters.range)?this.filters.range:[];const from=range[0]?new Date(range[0]).getTime():undefined;const to=range[1]?new Date(range[1]).getTime():undefined;return{from:Number.isFinite(from)?from:undefined,to:Number.isFinite(to)?to:undefined}},
    async loadLogs(){this.loading=true;this.errorMessage='';try{const result=await adminRemote.listCleanupLogs(this.compact({...this.filters,range:undefined,...this.rangeInput(),page:this.page,pageSize:this.pageSize}));this.items=(Array.isArray(result&&result.items)?result.items:[]).map(toCleanupDiagnostic);this.total=Number.isSafeInteger(result&&result.total)?result.total:this.items.length}catch(error){this.items=[];this.total=0;this.errorMessage=error&&error.message?error.message:'清理记录加载失败'}finally{this.loading=false}},
    search(){this.page=1;this.loadLogs()},resetFilters(){this.filters=EMPTY_FILTERS();this.search()},changePage(event){this.page=event.current;this.loadLogs()},show(value){return value===undefined||value===null||value===''?'—':value},cleanupLabel(value){return CLEANUP_LABELS[value]||'其他维护任务'},targetLabel(value){return TARGET_LABELS[value]||'其他对象'},resultLabel(value){return RESULT_LABELS[value]||'未知结果'},actionLabel(value){return value?ACTION_LABELS[value]||'执行维护处理':'系统自动处理'},formatTime(value){return value?new Date(value).toLocaleString():'—'},duration(value){return Number.isFinite(value)&&value>=0?`${value} 毫秒`:'—'}
  }
}
</script>

<style scoped>
.log-page{min-height:100vh;padding:28px;background:#eef1f3;color:#1c272d;box-sizing:border-box;font-family:"DIN Alternate","Microsoft YaHei",sans-serif}.hero{display:flex;justify-content:space-between;align-items:flex-end;padding:26px 28px;background:#172127;color:#fff;border-left:6px solid #e59b2f}.eyebrow,.title,.subtitle,.count text,.main,.sub{display:block}.eyebrow{font:700 12px Consolas,monospace;color:#e59b2f;letter-spacing:2px}.title{margin-top:5px;font-size:28px;font-weight:800}.subtitle{margin-top:8px;color:#aebac0;font-size:13px}.count{text-align:right;color:#aebac0}.count text:first-child{font:700 30px Consolas,monospace;color:#fff}.filters{margin-top:18px;padding:18px;background:#fff;border:1px solid #d8dee2}.filter-grid{display:grid;grid-template-columns:repeat(4,minmax(160px,1fr));gap:12px}.range{grid-column:span 2}.actions{display:flex;justify-content:flex-end;gap:10px;margin-top:14px}.actions button{margin:0;border-radius:2px;font-weight:700}.primary{background:#cc7b17;color:#fff;border:1px solid #cc7b17}.ghost{background:#fff;border:1px solid #aeb9bf;color:#46545c}.state{min-height:180px;margin-top:18px;display:flex;flex-direction:column;justify-content:center;align-items:center;gap:12px;background:#fff;border:1px dashed #bdc7cc;color:#718087}.state-title{font-weight:800;color:#344149}.error{border-color:#daa9a5;color:#913a32}.table-shell{margin-top:18px;background:#fff;border-top:3px solid #34464f;overflow-x:auto}.table-shell .uni-table{min-width:1160px}.mono{font-family:Consolas,monospace}.main{color:#27373f}.sub{margin-top:4px;color:#7b878d;font-size:12px}.wrap{max-width:200px;word-break:break-all}.error-code{color:#924139}.pagination{display:flex;justify-content:flex-end;padding:16px;border-top:1px solid #e5e9eb}
@media(max-width:760px){.log-page{padding:14px}.hero{padding:20px;align-items:flex-start}.filter-grid{grid-template-columns:1fr}.range{grid-column:span 1}.actions button{flex:1}.table-shell{margin-left:-14px;margin-right:-14px}.pagination{position:sticky;left:0;width:100vw;justify-content:center;box-sizing:border-box}}
</style>
