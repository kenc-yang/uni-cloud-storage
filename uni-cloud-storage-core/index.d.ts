export type StorageErrorCode =
  | 'AUTH_REQUIRED'
  | 'UPLOAD_GRANT_INVALID'
  | 'ROUTE_NOT_FOUND'
  | 'FILE_TYPE_NOT_ALLOWED'
  | 'FILE_TOO_LARGE'
  | 'QUOTA_EXCEEDED'
  | 'TOO_MANY_ACTIVE_TASKS'
  | 'RATE_LIMITED'
  | 'STORAGE_UNAVAILABLE'
  | 'NETWORK_ERROR'
  | 'TASK_EXPIRED'
  | 'LOCAL_FILE_MISSING'
  | 'LOCAL_FILE_CHANGED'
  | 'PERMISSION_DENIED'
  | 'UPLOAD_VERIFY_FAILED'
  | 'CONFIG_INVALID'
  | 'TASK_STATE_INVALID'
  | 'PLATFORM_CAPABILITY_UNAVAILABLE'

export type TaskState =
  | 'created'
  | 'authorized'
  | 'uploading'
  | 'waiting_network'
  | 'paused'
  | 'failed'
  | 'completing'
  | 'available'
  | 'cancelled'
  | 'expired'

export type NetworkPolicy = 'any' | 'wifi-only'
export type UploadMode = 'simple' | 'multipart'
export type UploadBodyMode = 'raw-file' | 'raw-slice' | 'multipart-form'

export interface ProgressEvent {
  taskId: string
  requestId?: string
  partNumber?: number | null
  uploadedBytes: number
  totalBytes: number
  percent: number
  speedBps?: number
  estimatedRemainingMs?: number
  completedParts?: number
  totalParts?: number
  status: TaskState
  canPause: boolean
  canResume: boolean
  canRetry: boolean
}

export interface StatusEvent {
  taskId: string
  status: TaskState
}

export class StorageClientError extends Error {
  constructor(
    code: StorageErrorCode,
    message: string,
    options?: {
      retryable?: boolean
      taskId?: string
      details?: unknown
    }
  )
  readonly name: 'StorageClientError'
  readonly code: StorageErrorCode
  readonly retryable: boolean
  readonly taskId?: string
  readonly details?: unknown
  toJSON(): {
    code: StorageErrorCode
    message: string
    retryable: boolean
    taskId?: string
  }
}

export interface UploadOptions {
  source: unknown
  scene: string
  fileName?: string
  mimeType?: string
  networkPolicy?: NetworkPolicy
  idempotencyKey?: string
  onProgress?: (event: ProgressEvent) => void
  onStatus?: (event: StatusEvent) => void
  onError?: (error: StorageClientError) => void
}

export interface GrantUploadOptions extends UploadOptions {
  grantToken: string
}

export interface AdminUploadOptions extends UploadOptions {}

export interface FileDescriptor {
  fileId: string
  taskId?: string
  scene: string
  originalFilename: string
  mimeType: string
  extension?: string
  size: number
  visibility: 'public' | 'private'
  status: 'pending' | 'processing' | 'available' | 'rejected' | 'deleting' | 'deleted' | 'missing'
  accessUrl?: string
  createdAt: number
  completedAt?: number
}

export interface TaskDescriptor {
  taskId: string
  fileId: string
  scene: string
  status: TaskState
  uploadMode: UploadMode
  partSize?: number
  maxConcurrency: number
  totalParts: number
  confirmedPartNumbers?: number[]
  errorCode?: StorageErrorCode
  errorMessage?: string
  errorRetryable?: boolean
  retryCount: number
  expiresAt: number
  createdAt: number
  updatedAt: number
}

export interface PlatformCapabilities {
  verified: boolean
  persistentResume: boolean
  continuesWhenKilled: boolean
  supportsSeekableUri: boolean
  requiresFileReselection?: boolean
}

export interface UploadRequest {
  requestId: string
  partNumber: number | null
  offset: number
  length: number
  method: 'PUT' | 'POST'
  url: string
  headers: Record<string, string>
  bodyMode: UploadBodyMode
  formFields: Record<string, string>
  fileFieldName: string | null
  expiresAt: number
}

export interface UploadPlan {
  taskId: string
  fileId: string
  mode: UploadMode
  partSize: number | null
  maxConcurrency: number
  requests: UploadRequest[]
  hasMore: boolean
  expiresAt: number
}

export interface LocalFileInfo {
  source?: string
  fileName: string
  mimeType: string
  extension: string
  size: number
  lastModified?: number
  sampleFingerprint?: string
}

export interface PartTransferResult {
  requestId: string
  partNumber: number | null
  success: boolean
  error?: StorageClientError
}

export interface TransferBatchInput {
  taskId: string
  source: unknown
  expectedSize?: number
  expectedLastModified?: number
  expectedSampleFingerprint?: string
  requests: UploadRequest[]
  maxConcurrency: number
  networkPolicy: NetworkPolicy
}

export interface TransferCallbacks {
  onProgress(event: ProgressEvent): void
  onStatus(event: StatusEvent): void
  onError(error: unknown): void
}

export interface PlatformTransport {
  getCapabilities(): PlatformCapabilities
  inspectSource(source: unknown): Promise<LocalFileInfo>
  transferBatch(
    input: TransferBatchInput,
    callbacks: TransferCallbacks
  ): Promise<PartTransferResult[]>
  pause(taskId: string): Promise<void>
  cancel(taskId: string): Promise<void>
}

export interface LocalTaskRecord {
  taskId: string
  fileId?: string
  scene?: string
  source?: string
  fileName?: string
  mimeType?: string
  extension?: string
  size?: number
  lastModified?: number
  sampleFingerprint?: string
  networkPolicy: NetworkPolicy
  status?: TaskState
  uploadMode?: UploadMode
  partSize?: number
  maxConcurrency?: number
  totalParts?: number
  completedPartNumbers: number[]
  errorCode?: StorageErrorCode
  errorRetryable?: boolean
  retryCount?: number
  expiresAt?: number
  createdAt?: number
  updatedAt?: number
}

export interface TaskStore {
  getTask(taskId: string): Promise<LocalTaskRecord | null>
  updateTask(record: LocalTaskRecord): Promise<LocalTaskRecord>
  deleteTask(taskId: string): Promise<void>
  listTasks(filter?: TaskListFilter): Promise<LocalTaskRecord[]>
}

export interface StorageRemote {
  createUploadTask(input: Record<string, unknown>): Promise<unknown>
  createAdminUploadTask(input: Record<string, unknown>): Promise<unknown>
  createGrantUploadTask(input: Record<string, unknown>): Promise<unknown>
  getUploadPlan(input: Record<string, unknown>): Promise<UploadPlan>
  completeUpload(input: Record<string, unknown>): Promise<unknown>
  pauseTask(input: { taskId: string }): Promise<unknown>
  resumeTask(input: { taskId: string }): Promise<unknown>
  cancelTask(input: { taskId: string }): Promise<unknown>
  getTask(input: { taskId: string }): Promise<unknown>
  getFile(input: { fileId: string }): Promise<unknown>
  getAccessUrl(input: { fileId: string; expiresIn?: number; imageStyle?: ImageStyle }): Promise<AccessUrlResult>
  getAccessUrls?(input: { fileIds: string[]; expiresIn?: number; imageStyle?: ImageStyle }): Promise<AccessUrlBatchResult>
  deleteFile(input: { fileId: string }): Promise<unknown>
}

export interface StorageClientDependencies {
  remote: StorageRemote
  transport: PlatformTransport
  taskStore: TaskStore
  clock?: () => number
}

export function defineStorageScenes<T extends Record<string, string>>(definitions: T): Readonly<T>

export type RuntimePlatform =
  | 'h5'
  | 'web'
  | 'app-android'
  | 'android'
  | 'app-ios'
  | 'ios'
  | 'mp-weixin'
  | 'weixin'
  | 'unsupported'

export interface RuntimeStorageOptions {
  platform?: RuntimePlatform
  bridge?: Record<string, unknown>
  nativeModule?: Record<string, unknown>
  transport?: PlatformTransport
  taskStore?: TaskStore
  remote?: StorageRemote
  clock?: () => number
}

export interface AccessUrlResult {
  url: string
  expiresAt: number | null
}

export interface ImageStyle {
  resize?: { width?: number; height?: number }
  quality?: number
  format?: 'jpg' | 'png' | 'webp'
}

export type AccessUrlBatchItem =
  | { fileId: string; url: string; expiresAt: number | null }
  | { fileId: string; errorCode: StorageErrorCode }

export interface AccessUrlBatchResult {
  items: AccessUrlBatchItem[]
}

export interface TaskListFilter {
  status?: TaskState
  scene?: string
}

export class UploadTaskController {
  constructor(input: {
    taskId: string
    driver: {
      pause(taskId: string): Promise<void>
      resume(taskId: string): Promise<void>
      cancel(taskId: string): Promise<void>
    }
  })
  readonly taskId: string
  readonly result: Promise<FileDescriptor>
  on(event: 'progress', listener: (event: ProgressEvent) => void): () => boolean
  on(event: 'status', listener: (event: StatusEvent) => void): () => boolean
  on(event: 'error', listener: (error: StorageClientError) => void): () => boolean
  off(event: 'progress' | 'status' | 'error', listener: (...args: unknown[]) => unknown): boolean
  pause(): Promise<void>
  resume(): Promise<void>
  cancel(): Promise<void>
}

export interface StorageClient {
  upload(options: UploadOptions): Promise<UploadTaskController>
  uploadAsAdmin(options: AdminUploadOptions): Promise<UploadTaskController>
  uploadWithGrant(options: GrantUploadOptions): Promise<UploadTaskController>
  pause(taskId: string): Promise<void>
  resume(taskId: string): Promise<UploadTaskController>
  cancel(taskId: string): Promise<void>
  getTask(taskId: string): Promise<TaskDescriptor>
  listTasks(filter?: TaskListFilter): Promise<LocalTaskRecord[]>
  getFile(fileId: string): Promise<FileDescriptor>
  getAccessUrl(fileId: string, options?: { expiresIn?: number; imageStyle?: ImageStyle }): Promise<AccessUrlResult>
  getAccessUrls(fileIds: string[], options?: { expiresIn?: number; imageStyle?: ImageStyle }): Promise<AccessUrlBatchResult>
  deleteFile(fileId: string): Promise<void>
  getCapabilities(): PlatformCapabilities
}

export const ERROR_CODES: Readonly<Record<string, StorageErrorCode>>
export function validateUploadPlan(plan: UploadPlan, options?: { now?: number }): UploadPlan
export function createStorageClient(options: StorageClientDependencies): StorageClient
export function createRuntimeStorage(options?: RuntimeStorageOptions): StorageClient
export function createUniCloudRemote(options?: {
  uniCloud?: {
    importObject(name: string): unknown
  }
  objectName?: string
}): StorageRemote
export function createUniStorageTaskStore(options?: {
  storage?: {
    getStorageSync(key: string): unknown
    setStorageSync(key: string, value: unknown): void
  }
  key?: string
}): TaskStore
export const storage: StorageClient
export default storage
