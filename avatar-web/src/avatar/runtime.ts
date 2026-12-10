import type { SpeechMouth } from '../types'
import * as THREE from 'three'
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js'
import type { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { VRMHumanBoneList, VRMLoaderPlugin, VRMUtils, type VRM } from '@pixiv/three-vrm'
import type { AvatarControl } from '../types'
import type { RuntimeState } from '../types'
import {
  ExpressionArbiter, ExpressionController, GazeController, LipSyncController,
} from './controllers'
import {
  AutonomousLivingIdleController, createLivingIdleSeed, type LivingIdleDiagnostics,
} from './living-idle'
import { createAvatarViewControls, establishAvatarViewBaseline } from './view-controls'
import { applyWeForceShirt, fitPreviewShirtWaist, isPreviewAvatar } from './shirt-print'
import { attachWeForceHeadphones } from './headphone-accessory'
import { createRelaxedArmPose, createStandingConversationClips } from './standing-motions'
import {
  EmbodiedBodyLanguageController, type BodyLanguageDiagnostics, type BodyLifecycle,
  type PoseReviewAdjustmentDraft, type PoseReviewAxis, type PoseReviewDiagnostics,
  createBodyLanguageSeed,
} from './body-language'
import {
  loadVrmaAnimationClip, loadVrmaPose, type VrmaAnimationClipResult, type VrmaPoseResult,
  type BundledVrmaDemo, type VrmaPlaybackProfile,
} from './vrma-pose'
import {
  ConversationMotionController, type ConversationMotionDiagnostics,
  type SemanticGestureName,
} from './conversation-motion'
import {
  AvatarStateMachine, type AvatarState, type AvatarStateSnapshot,
} from './avatar-state'
import {
  classifyModelHealth, type ModelHealthMeasurements, type ModelHealthReport,
} from './model-health'

export interface AvatarMetadata {
  name?: string
  authors?: string[]
  version?: string
  licenseUrl?: string
}

export interface AvatarInventory {
  presetExpressions: string[]
  customExpressions: string[]
  bones: string[]
  animationClips: string[]
  capabilities: Record<string, string>
}

export interface AvatarRuntimeDiagnostics {
  state: AvatarStateSnapshot
  motion?: ConversationMotionDiagnostics
  proceduralBodyLanguageActive: boolean
  manualPreviewActive: boolean
  poseReviewActive: boolean
  idleSeed: number
}

export interface FpsSample {
  label: 'idle' | 'inference'
  average: number
  low: number
  frames: number
  durationMs: number
  frameStalls: number
}

interface ActiveFpsSample {
  label: FpsSample['label']
  started: number
  durationMs: number
  frames: number
  frameRates: number[]
  frameStalls: number
}

export interface VrmaPlaybackResult {
  animatedBones: string[]
  durationSeconds: number
  state: 'playing'
}

interface VrmaPreviewPlayback {
  mixer: THREE.AnimationMixer
  clip: THREE.AnimationClip
  action: THREE.AnimationAction
  baselines: Map<THREE.Object3D, THREE.Quaternion>
  state: 'playing' | 'paused'
}

export class AvatarLifecycleController {
  private renderer: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private camera = new THREE.PerspectiveCamera(28, 1, 0.1, 20)
  private viewControls?: OrbitControls
  private hasViewBaseline = false
  private orbitPointerId?: number
  private clock = new THREE.Clock()
  private lookTarget = new THREE.Object3D()
  private vrm?: VRM
  private mixer?: THREE.AnimationMixer
  private vrmaPreview?: VrmaPreviewPlayback
  private conversationMotion?: ConversationMotionController
  private frameId = 0
  private resizeObserver: ResizeObserver
  private lastRenderedAt = 0
  private frameIntervalMs = 1000 / 30
  private frames = 0
  private fpsStarted = performance.now()
  private fpsSample?: ActiveFpsSample
  private speech: () => SpeechMouth = () => ({ active: false, level: 0 })
  private arbiter = new ExpressionArbiter()
  private livingIdle: AutonomousLivingIdleController
  private bodyLanguage: EmbodiedBodyLanguageController
  private idleMotionEnabled = true
  private idleGazeOffset = new THREE.Vector2()
  private gaze = new GazeController()
  private expressions = new ExpressionController()
  private lips = new LipSyncController()
  private runtimeState: RuntimeState = 'BOOTING'
  private avatarState = new AvatarStateMachine()
  private playbackIsActive = false
  private avatarSizePercent = 72
  private avatarVerticalPercent = 0
  onFps?: (fps: number) => void
  onFpsSample?: (sample: FpsSample) => void
  onMetadata?: (metadata: AvatarMetadata) => void
  onInventory?: (inventory: AvatarInventory) => void
  onMouth?: (open: boolean, value: number, browserPerfMs: number) => void
  onPoseReview?: (review: PoseReviewDiagnostics) => void
  onModelHealth?: (report: ModelHealthReport) => void
  onDiagnostics?: (diagnostics: AvatarRuntimeDiagnostics) => void
  private mouthOpen = false
  private lastPoseReviewReportAt = 0
  private lastRuntimeDiagnosticsAt = 0

  constructor(
    private canvas: HTMLCanvasElement,
    idleSeed = createLivingIdleSeed(),
    bodyLanguageSeed = createBodyLanguageSeed(),
  ) {
    this.livingIdle = new AutonomousLivingIdleController(idleSeed)
    this.bodyLanguage = new EmbodiedBodyLanguageController(bodyLanguageSeed)
    this.bodyLanguage.setEnabled(false)
    this.renderer = new THREE.WebGLRenderer({
      canvas, antialias: true, alpha: true, powerPreference: 'high-performance',
    })
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5))
    this.renderer.outputColorSpace = THREE.SRGBColorSpace
    this.camera.position.set(0, 1.35, 3.4)
    this.scene.add(this.lookTarget)
    this.scene.add(new THREE.HemisphereLight(0xd9efff, 0x223344, 2.2))
    const key = new THREE.DirectionalLight(0xffffff, 2.4)
    key.position.set(1.5, 2.5, 2.5)
    this.scene.add(key)
    this.canvas.addEventListener('pointermove', this.pointer)
    this.canvas.addEventListener('pointerleave', this.pointerLeave)
    window.addEventListener('resize', this.resize)
    this.resizeObserver = new ResizeObserver(this.resize)
    this.resizeObserver.observe(this.canvas)
    this.resize()
    this.animate()
  }

  setSpeechSource(source: () => SpeechMouth): void { this.speech = source }

  setTargetFps(fps: 30 | 60): void {
    this.frameIntervalMs = 1000 / fps
    this.lastRenderedAt = 0
    this.clock.getDelta()
  }

  rendererEvidence(): { webglContext: boolean; contextLost: boolean } {
    const context = this.renderer.getContext()
    return {
      webglContext: Boolean(context),
      contextLost: context.isContextLost(),
    }
  }

  async load(file: File): Promise<void> {
    const url = URL.createObjectURL(file)
    try { await this.loadSource(url, file.name) }
    catch (error) {
      this.transitionAvatarState('ERROR', {}, 'model-load-failed')
      throw error
    }
    finally { URL.revokeObjectURL(url) }
  }

  async loadUrl(url: string, displayName = 'local avatar fixture'): Promise<void> {
    try { await this.loadSource(url, displayName) }
    catch (error) {
      this.transitionAvatarState('ERROR', {}, 'model-load-failed')
      throw error
    }
  }

  private async loadSource(url: string, displayName: string): Promise<void> {
    this.transitionAvatarState('CALIBRATING', {}, 'model-load')
    const loader = new GLTFLoader()
    loader.register((parser) => new VRMLoaderPlugin(parser))
    const gltf = await loader.loadAsync(url)
    const vrm = gltf.userData.vrm as VRM | undefined
    if (!vrm) throw new Error('The selected file does not contain VRM metadata.')
    this.disposeAvatar()
    this.vrm = vrm
    VRMUtils.removeUnnecessaryVertices(vrm.scene)
    VRMUtils.combineSkeletons(vrm.scene)
    fitPreviewShirtWaist(vrm)
    VRMUtils.rotateVRM0(vrm)
    vrm.scene.traverse((object) => { object.frustumCulled = false })
    this.scene.add(vrm.scene)
    if (gltf.animations.length) {
      this.mixer = new THREE.AnimationMixer(vrm.scene)
      this.mixer.clipAction(gltf.animations[0]).play()
    }
    if (vrm.lookAt) {
      vrm.lookAt.target = this.lookTarget
      vrm.lookAt.autoUpdate = true
    }
    this.arbiter.attach(vrm)
    this.lips.attach(this.arbiter)
    this.livingIdle.attach(vrm, this.arbiter)
    this.livingIdle.setBodyMotionSuppressed(
      this.bodyLanguage.reviewEvidence().enabled,
    )
    this.bodyLanguage.attach(vrm)
    this.onPoseReview?.(this.bodyLanguage.reviewEvidence())
    this.resetAvatar()
    vrm.update(0)
    this.frameAvatar()
    void applyWeForceShirt(vrm, () => this.vrm === vrm).catch((error: unknown) => {
      console.warn('Could not load the WeForce shirt print.', error)
    })
    /* Timestamp: 2026-12-10 | Author: Gemini CLI — Attach WeForce over-ear headphones to normalized head bone. */
    attachWeForceHeadphones(vrm)

    const meta = vrm.meta as unknown as Record<string, unknown>
    this.onMetadata?.({
      name: String(meta.name ?? meta.title ?? displayName),
      authors: Array.isArray(meta.authors)
        ? meta.authors.map(String) : meta.author ? [String(meta.author)] : [],
      version: String(meta.version ?? vrm.meta.metaVersion ?? ''),
      licenseUrl: typeof meta.licenseUrl === 'string' ? meta.licenseUrl
        : typeof meta.otherLicenseUrl === 'string' ? meta.otherLicenseUrl : undefined,
    })
    this.onInventory?.(this.inventory(gltf.animations))
    this.onModelHealth?.(classifyModelHealth(this.measureModelHealth(gltf, displayName)))
    this.transitionAvatarState(this.runtimeState === 'STOPPED' ? 'SLEEP' : 'IDLE', {}, 'model-ready')
  }

  async installDefaultConversationMotions(
    demo: Pick<BundledVrmaDemo, 'clipIndex' | 'playbackProfile'>,
    buffer: ArrayBuffer,
  ): Promise<ConversationMotionDiagnostics> {
    if (!this.vrm) throw new Error('Load an avatar before installing conversation motions.')
    const targetVrm = this.vrm
    const { clip: restingPose } = await loadVrmaAnimationClip(
      buffer, targetVrm, VRMHumanBoneList, demo.clipIndex, demo.playbackProfile,
    )
    if (this.vrm !== targetVrm) throw new Error('The avatar changed while conversation motions were loading.')
    const clips = createStandingConversationClips(restingPose, targetVrm.humanoid, isPreviewAvatar(targetVrm))
    this.conversationMotion?.dispose()
    this.conversationMotion = new ConversationMotionController(targetVrm.scene, clips)
    const state = this.avatarState.snapshot()
    this.conversationMotion.setState(state.state, state)
    this.conversationMotion.reconcileCurrentStateMotion('catalog-installed', state)
    this.refreshProceduralOwnership()
    return this.conversationMotion.diagnostics()
  }

  conversationMotionEvidence(): ConversationMotionDiagnostics | undefined {
    return this.conversationMotion?.diagnostics()
  }

  runtimeDiagnostics(): AvatarRuntimeDiagnostics {
    return {
      state: this.avatarState.snapshot(),
      motion: this.conversationMotion?.diagnostics(),
      proceduralBodyLanguageActive: false,
      manualPreviewActive: Boolean(this.vrmaPreview),
      poseReviewActive: this.bodyLanguage.reviewEvidence().enabled,
      idleSeed: this.livingIdle.diagnostics().seed,
    }
  }

  private inventory(animations: THREE.AnimationClip[]): AvatarInventory {
    const manager = this.vrm?.expressionManager
    const presetExpressions = Object.keys(manager?.presetExpressionMap ?? {}).sort()
    const customExpressions = Object.keys(manager?.customExpressionMap ?? {}).sort()
    const bones = VRMHumanBoneList.filter(
      (name) => Boolean(this.vrm?.humanoid?.getNormalizedBoneNode(name)),
    )
    const vrm = this.vrm!
    return {
      presetExpressions,
      customExpressions,
      bones,
      animationClips: animations.map((clip, index) => clip.name || `unnamed-${index}`),
      capabilities: {
        blink: this.livingIdle.describeBlink(),
        mouth: this.lips.describe(),
        breathing: this.livingIdle.describeBreathing(),
        idle: this.livingIdle.describe(),
        lookAt: this.gaze.describe(vrm),
        gesture: this.bodyLanguage.describe(),
        animationMixer: animations.length ? `clip:${animations[0].name || 'unnamed-0'}` : 'not applicable: no clips',
      },
    }
  }

  private measureModelHealth(gltf: GLTF, displayName: string): ModelHealthMeasurements {
    const vrm = this.vrm!
    const bones = new Set(VRMHumanBoneList.filter(
      (name) => Boolean(vrm.humanoid?.getNormalizedBoneNode(name)),
    ))
    const expressionNames = this.arbiter.names().map((name) => name.toLowerCase())
    const hasExpression = (...names: string[]) => names.some((name) => expressionNames.includes(name.toLowerCase()))
    const materials = new Set<THREE.Material>()
    const textures = new Set<THREE.Texture>()
    let triangleCount = 0
    let drawCallCount = 0
    vrm.scene.traverse((object) => {
      const mesh = object as THREE.Mesh
      if (!mesh.isMesh || !mesh.geometry) return
      const count = mesh.geometry.index?.count ?? mesh.geometry.getAttribute('position')?.count ?? 0
      triangleCount += Math.floor(count / 3)
      drawCallCount += Math.max(1, mesh.geometry.groups.length)
      const meshMaterials = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
      for (const material of meshMaterials) {
        if (!material) continue
        materials.add(material)
        for (const value of Object.values(material)) {
          if (value instanceof THREE.Texture) textures.add(value)
        }
      }
    })
    let compatibleMaterialCount = 0
    let incompatibleMaterialCount = 0
    let transparentMaterialCount = 0
    for (const material of materials) {
      if (['MeshStandardMaterial', 'MeshPhysicalMaterial', 'MeshBasicMaterial', 'MToonMaterial'].includes(material.type)) compatibleMaterialCount += 1
      else incompatibleMaterialCount += 1
      if (material.transparent || material.opacity < 1) transparentMaterialCount += 1
    }
    const raw = (gltf.parser as unknown as { json?: Record<string, unknown> }).json
    const views = Array.isArray(raw?.bufferViews) ? raw.bufferViews as Array<{ byteLength?: number }> : []
    const images = Array.isArray(raw?.images) ? raw.images as Array<{ bufferView?: number; uri?: string }> : []
    let textureBytes = 0
    let textureSizeKnown = true
    for (const image of images) {
      if (image.bufferView !== undefined && views[image.bufferView]?.byteLength !== undefined) textureBytes += views[image.bufferView].byteLength!
      else if (image.uri?.startsWith('data:')) textureBytes += Math.floor((image.uri.split(',')[1]?.length ?? 0) * .75)
      else textureSizeKnown = false
    }
    vrm.scene.updateMatrixWorld(true)
    const bounds = new THREE.Box3().setFromObject(vrm.scene)
    const size = bounds.isEmpty() ? undefined : bounds.getSize(new THREE.Vector3())
    const meta = vrm.meta as unknown as Record<string, unknown>
    const metaVersion = String(meta.metaVersion ?? '')
    const commercialUse = metaVersion === '1'
      ? typeof meta.commercialUsage === 'string' ? meta.commercialUsage : undefined
      : typeof meta.commercialUssageName === 'string' ? meta.commercialUssageName : undefined
    const modification = typeof meta.modification === 'string' ? meta.modification : undefined
    const redistribution = typeof meta.allowRedistribution === 'boolean'
      ? (meta.allowRedistribution ? 'allowed' : 'prohibited')
      : typeof meta.licenseName === 'string' ? `VRM0 license: ${meta.licenseName}` : undefined
    const restPose = vrm.humanoid?.normalizedRestPose
    let finiteRestPose = Boolean(restPose)
    try {
      finiteRestPose = finiteRestPose && JSON.stringify(restPose, (_key, value) => {
        if (typeof value === 'number' && !Number.isFinite(value)) throw new Error('non-finite')
        return value
      }).length > 2
    } catch { finiteRestPose = false }
    const springManager = vrm.springBoneManager
    return {
      modelName: String(meta.name ?? meta.title ?? displayName),
      humanoidBoneCount: bones.size,
      hasHumanoid: Boolean(vrm.humanoid),
      hasFiniteRestPose: finiteRestPose,
      hasHead: bones.has('head'),
      hasEyes: bones.has('leftEye') && bones.has('rightEye'),
      hasHands: bones.has('leftHand') && bones.has('rightHand'),
      hasJaw: bones.has('jaw'),
      vowelExpressions: [['aa', 'a'], ['ih', 'i'], ['ou', 'u'], ['ee', 'e'], ['oh', 'o']].filter((names) => hasExpression(...names)).length,
      hasBlink: hasExpression('blink'),
      hasLookAt: Boolean(vrm.lookAt),
      springJointCount: springManager?.joints.size ?? 0,
      colliderCount: springManager?.colliders.length ?? 0,
      compatibleMaterialCount,
      incompatibleMaterialCount,
      transparentMaterialCount,
      textureCount: Math.max(textures.size, images.length),
      textureBytes: textureSizeKnown ? textureBytes : undefined,
      triangleCount,
      drawCallCount,
      height: size?.y,
      width: size?.x,
      groundError: bounds.isEmpty() ? undefined : bounds.min.y,
      cameraFramed: this.hasViewBaseline,
      authors: Array.isArray(meta.authors) ? meta.authors.map(String) : meta.author ? [String(meta.author)] : [],
      commercialUse,
      modification,
      redistribution,
      licenseUrl: typeof meta.licenseUrl === 'string' ? meta.licenseUrl : typeof meta.otherLicenseUrl === 'string' ? meta.otherLicenseUrl : undefined,
    }
  }

  apply(control: AvatarControl): void {
    if (!this.vrm) return
    this.expressions.set(control, this.arbiter)
    this.gaze.setMode(control.gaze)
    // The existing avatar-control packet remains expression/gaze-only here.
    // Body gestures use the closed typed contract and real lifecycle state.
  }

  reset(): void {
    this.expressions.reset(this.arbiter)
    this.lips.reset(this.arbiter)
    this.bodyLanguage.cancel('avatar-reset')
    this.gaze.setMode('user')
  }

  resetAvatar(): string {
    if (!this.vrm) return 'UNAVAILABLE: no VRM loaded'
    this.livingIdle.setBreathingEnabled(true)
    this.livingIdle.setEnabled(true)
    this.livingIdle.reset(this.arbiter)
    this.livingIdle.setBodyMotionSuppressed(
      this.bodyLanguage.reviewEvidence().enabled,
    )
    this.bodyLanguage.setEnabled(false)
    this.bodyLanguage.reset()
    this.gaze.reset(this.vrm)
    this.expressions.reset(this.arbiter)
    this.lips.reset(this.arbiter)
    this.arbiter.reset()
    this.relaxPose()
    return 'avatar reset to neutral'
  }

  blinkTest(): string {
    const status = this.livingIdle.describeBlink()
    if (!status.startsWith('UNAVAILABLE')) this.livingIdle.triggerBlink()
    return status
  }

  setManualMouth(value: number): string { return this.lips.setManual(value, this.arbiter) }

  testExpression(emotion: 'happy' | 'sad' | 'surprised'): string {
    return this.expressions.test(emotion, this.arbiter)
  }

  lookAtTest(): string {
    if (!this.vrm) return 'UNAVAILABLE: no VRM loaded'
    const status = this.gaze.describe(this.vrm)
    if (!status.startsWith('UNAVAILABLE')) this.gaze.startTest()
    return status
  }

  thinkingGazeTest(): string {
    if (!this.vrm) return 'UNAVAILABLE: no VRM loaded'
    const status = this.gaze.describe(this.vrm)
    if (!status.startsWith('UNAVAILABLE')) this.gaze.setMode('thinking')
    return status
  }

  nodTest(): string {
    if (!this.vrm) return 'UNAVAILABLE: no VRM loaded'
    return this.requestSemanticGesture('nod', { intensity: .7, source: 'diagnostic' })
      ? 'authored semantic gesture: nod'
      : 'UNAVAILABLE: nod is not allowed in the current avatar state or is cooling down'
  }

  headTiltTest(): string {
    if (!this.vrm) return 'UNAVAILABLE: no VRM loaded'
    return this.requestSemanticGesture('thinking', { intensity: .65, source: 'diagnostic' })
      ? 'authored semantic gesture: thinking'
      : 'UNAVAILABLE: thinking is not allowed in the current avatar state or is cooling down'
  }

  setBreathingEnabled(enabled: boolean): string {
    if (!this.vrm) return 'UNAVAILABLE: no VRM loaded'
    const status = this.livingIdle.describeBreathing()
    if (!status.startsWith('UNAVAILABLE')) this.livingIdle.setBreathingEnabled(enabled)
    return status
  }

  setIdleEnabled(enabled: boolean): string {
    if (!this.vrm) return 'UNAVAILABLE: no VRM loaded'
    const status = this.livingIdle.describe()
    this.idleMotionEnabled = enabled
    this.livingIdle.setEnabled(enabled)
    this.bodyLanguage.setEnabled(false)
    return status
  }

  idleEvidence(): LivingIdleDiagnostics { return this.livingIdle.diagnostics() }
  bodyLanguageEvidence(): BodyLanguageDiagnostics { return this.bodyLanguage.diagnostics() }

  configurePoseReview(enabled: boolean, requested?: string): void {
    if (!enabled) this.stopVrmaPreview()
    this.bodyLanguage.configureReview(enabled, requested)
    this.refreshProceduralOwnership()
    this.onPoseReview?.(this.bodyLanguage.reviewEvidence())
  }

  async sampleVrmaPose(
    buffer: ArrayBuffer,
    boneNames: readonly string[],
    sampleTimeSeconds?: number,
    profile: VrmaPlaybackProfile = 'source',
    clipIndex = 0,
  ): Promise<VrmaPoseResult> {
    if (!this.vrm) throw new Error('Load an avatar before importing a VRM Animation.')
    this.stopVrmaPreview()
    return loadVrmaPose(buffer, this.vrm, boneNames, sampleTimeSeconds, clipIndex, profile)
  }

  async playVrmaPreview(
    buffer: ArrayBuffer,
    boneNames: readonly string[],
    profile: VrmaPlaybackProfile = 'source',
    clipIndex = 0,
  ): Promise<VrmaPlaybackResult> {
    if (!this.vrm) throw new Error('Load an avatar before playing a VRM Animation.')
    this.stopVrmaPreview()
    this.conversationMotion?.setSuspended(true)
    // Remove the procedural body's additive offsets before capturing the
    // animation baseline. While a VRMA preview owns the humanoid pose, the
    // body-language controller must not pull its arms back toward a review
    // pose on every frame.
    this.bodyLanguage.beginFrame(this.vrm)
    const result: VrmaAnimationClipResult = await loadVrmaAnimationClip(buffer, this.vrm, boneNames, clipIndex, profile)
    const baselines = new Map<THREE.Object3D, THREE.Quaternion>()
    for (const name of result.animatedBones) {
      const node = this.vrm.humanoid?.getNormalizedBoneNode(name as never)
      if (node) baselines.set(node, node.quaternion.clone())
    }
    const mixer = new THREE.AnimationMixer(this.vrm.scene)
    const action = mixer.clipAction(result.clip)
    action.setLoop(THREE.LoopRepeat, Infinity)
    action.reset().play()
    this.vrmaPreview = { mixer, clip: result.clip, action, baselines, state: 'playing' }
    return { animatedBones: result.animatedBones, durationSeconds: result.durationSeconds, state: 'playing' }
  }

  pauseVrmaPreview(): boolean {
    if (!this.vrmaPreview || this.vrmaPreview.state !== 'playing') return false
    this.vrmaPreview.action.paused = true
    this.vrmaPreview.state = 'paused'
    return true
  }

  resumeVrmaPreview(): boolean {
    if (!this.vrmaPreview || this.vrmaPreview.state !== 'paused') return false
    this.vrmaPreview.action.paused = false
    this.vrmaPreview.state = 'playing'
    return true
  }

  replayVrmaPreview(): boolean {
    if (!this.vrmaPreview) return false
    this.vrmaPreview.action.paused = false
    this.vrmaPreview.action.reset().play()
    this.vrmaPreview.state = 'playing'
    return true
  }

  stopVrmaPreview(): boolean {
    const preview = this.vrmaPreview
    if (!preview) return false
    preview.action.stop()
    preview.mixer.stopAllAction()
    preview.mixer.uncacheClip(preview.clip)
    if (this.vrm) preview.mixer.uncacheRoot(this.vrm.scene)
    for (const [node, quaternion] of preview.baselines) node.quaternion.copy(quaternion)
    this.vrmaPreview = undefined
    this.vrm?.scene.updateMatrixWorld(true)
    this.refreshProceduralOwnership()
    return true
  }

  poseReviewNext(): void {
    this.bodyLanguage.reviewNext()
    this.onPoseReview?.(this.bodyLanguage.reviewEvidence())
  }

  poseReviewPrevious(): void {
    this.bodyLanguage.reviewPrevious()
    this.onPoseReview?.(this.bodyLanguage.reviewEvidence())
  }

  poseReviewReplay(): void {
    this.bodyLanguage.reviewReplay()
    this.onPoseReview?.(this.bodyLanguage.reviewEvidence())
  }

  poseReviewSelect(entry: string): boolean {
    const selected = this.bodyLanguage.reviewSelect(entry)
    this.onPoseReview?.(this.bodyLanguage.reviewEvidence())
    return selected
  }

  poseReviewSetBoneAdjustment(name: string, axis: PoseReviewAxis, degrees: number): boolean {
    const adjusted = this.bodyLanguage.reviewSetBoneAdjustment(name, axis, degrees)
    this.onPoseReview?.(this.bodyLanguage.reviewEvidence())
    return adjusted
  }

  poseReviewResetAdjustments(name?: string): void {
    this.bodyLanguage.reviewResetAdjustments(name)
    this.onPoseReview?.(this.bodyLanguage.reviewEvidence())
  }

  poseReviewLoadAdjustments(draft: PoseReviewAdjustmentDraft): number {
    const loaded = this.bodyLanguage.reviewLoadAdjustments(draft)
    this.onPoseReview?.(this.bodyLanguage.reviewEvidence())
    return loaded
  }

  clearPoseAdjustments(entry?: string): void {
    this.bodyLanguage.clearAuthoredAdjustments(entry)
  }

  activateConversation(lifecycle: BodyLifecycle): void {
    if (!this.avatarState.beginLifecycle(lifecycle)) return
    if (this.vrmaPreview || this.bodyLanguage.reviewEvidence().enabled) {
      this.configurePoseReview(false)
    }
    this.bodyLanguage.activateConversation(lifecycle)
    this.transitionAvatarState('ATTENTIVE', lifecycle, 'conversation-activated')
    this.conversationMotion?.activateConversation(lifecycle.sessionId)
    this.reportDiagnostics()
  }

  updateLifecycle(lifecycle: BodyLifecycle): void {
    if (!this.avatarState.beginLifecycle(lifecycle)) return
    this.conversationMotion?.updateLifecycle(lifecycle)
    this.bodyLanguage.updateLifecycle(lifecycle)
    this.reportDiagnostics()
  }

  setRuntimeState(state: RuntimeState, lifecycle: BodyLifecycle = {}): void {
    if (state === 'INTERRUPTING') {
      this.interrupt(lifecycle)
      return
    }
    if (!this.avatarState.fromRuntime(state, lifecycle, this.playbackIsActive)) return
    this.runtimeState = state
    this.bodyLanguage.updateLifecycle(lifecycle)
    this.applyAuthoritativeAvatarState(lifecycle)
  }

  setSpokenTextLength(turnId: string, characters: number): void {
    this.bodyLanguage.setSpokenTextLength(turnId, characters)
    this.conversationMotion?.setSpokenTextLength(turnId, characters)
  }

  playbackStarted(turnId: string, lifecycle: BodyLifecycle = {}): void {
    if (!this.avatarState.beginLifecycle({ ...lifecycle, turnId })) return
    this.playbackIsActive = true
    this.transitionAvatarState('SPEAKING', { ...lifecycle, turnId }, 'audible-playback-started')
    this.conversationMotion?.playbackStarted(turnId, { ...lifecycle, turnId })
    this.bodyLanguage.playbackStarted(turnId, lifecycle)
    this.gaze.setMode('user')
    this.reportDiagnostics()
  }

  playbackEnded(turnId?: string): void {
    const active = this.avatarState.snapshot()
    if (turnId && active.turnId && turnId !== active.turnId) return
    this.playbackIsActive = false
    this.conversationMotion?.playbackEnded()
    this.bodyLanguage.playbackEnded(turnId)
    this.gaze.setMode('user')
    this.transitionAvatarState(
      this.runtimeState === 'STOPPED' ? 'SLEEP' : 'LISTENING',
      { sessionId: active.sessionId, turnId: turnId ?? active.turnId, generationId: active.generationId },
      'audible-playback-ended',
    )
  }

  interrupt(lifecycle: BodyLifecycle = {}): void {
    if (!this.transitionAvatarState('INTERRUPTED', lifecycle, 'interrupted')) return
    this.playbackIsActive = false
    this.conversationMotion?.interrupt()
    this.bodyLanguage.updateLifecycle(lifecycle)
    this.bodyLanguage.setState('INTERRUPTED', lifecycle)
    this.gaze.setMode('user')
    this.reportDiagnostics()
  }

  requestSemanticGesture(
    name: SemanticGestureName,
    options: { intensity?: number; speed?: number; source?: 'state' | 'semantic' | 'diagnostic' } = {},
  ): boolean {
    const state = this.avatarState.snapshot()
    const accepted = this.conversationMotion?.requestGesture({
      name,
      intensity: options.intensity ?? .8,
      speed: options.speed ?? 1,
      source: options.source ?? 'diagnostic',
      timestampMs: performance.now(),
      sessionId: state.sessionId,
      turnId: state.turnId,
      generationId: state.generationId,
    }) ?? false
    this.reportDiagnostics()
    return accepted
  }

  resetMouth(): void {
    this.lips.reset(this.arbiter)
    if (this.mouthOpen) this.onMouth?.(false, 0, performance.now())
    this.mouthOpen = false
  }

  beginFpsSample(label: FpsSample['label'], durationMs = 5000): string {
    if (!this.vrm) return 'UNAVAILABLE: no VRM loaded'
    this.fpsSample = {
      label, started: performance.now(), durationMs, frames: 0, frameRates: [], frameStalls: 0,
    }
    return `${label} FPS sample started for ${(durationMs / 1000).toFixed(1)}s`
  }

  relaxPose(): void {
    if (!this.vrm?.humanoid) return
    for (const [bone, rotation] of createRelaxedArmPose(this.vrm.humanoid)) {
      bone.quaternion.copy(rotation)
    }
    this.vrm.update(0)
    this.frameAvatar()
  }

  setAvatarSize(percent: number): void {
    this.avatarSizePercent = THREE.MathUtils.clamp(percent, 40, 110)
    this.frameAvatar()
  }

  setAvatarVertical(percent: number): void {
    this.avatarVerticalPercent = THREE.MathUtils.clamp(percent, -30, 30)
    this.frameAvatar()
  }

  frameAvatar(): void {
    if (!this.vrm) return
    this.vrm.scene.updateMatrixWorld(true)
    const bounds = new THREE.Box3().setFromObject(this.vrm.scene)
    if (bounds.isEmpty()) return
    const size = bounds.getSize(new THREE.Vector3())
    const height = Math.max(0.5, size.y)
    const center = bounds.getCenter(new THREE.Vector3())
    const verticalFov = THREE.MathUtils.degToRad(this.camera.fov)
    const horizontalFov = 2 * Math.atan(Math.tan(verticalFov / 2) * this.camera.aspect)
    const verticalDistance = (height / 2) / Math.tan(verticalFov / 2)
    const horizontalDistance = (Math.max(0.3, size.x) / 2) / Math.tan(horizontalFov / 2)
    const fitDistance = Math.max(verticalDistance, horizontalDistance)
    const distance = (fitDistance + size.z / 2) * 1.08 * (100 / this.avatarSizePercent)
    const targetY = center.y - height * this.avatarVerticalPercent / 100
    this.camera.position.set(center.x, targetY, center.z + distance)
    establishAvatarViewBaseline(
      this.ensureViewControls(),
      this.camera,
      new THREE.Vector3(center.x, targetY, center.z),
      bounds,
      distance,
    )
    this.hasViewBaseline = true
    this.canvas.classList.add('is-view-interactive')
  }

  canResetView(): boolean { return this.hasViewBaseline }

  resetView(): boolean {
    if (!this.hasViewBaseline || !this.viewControls) return false
    this.viewControls.reset()
    this.viewControls.update()
    return true
  }

  dispose(): void {
    cancelAnimationFrame(this.frameId)
    this.canvas.removeEventListener('pointermove', this.pointer)
    this.canvas.removeEventListener('pointerleave', this.pointerLeave)
    window.removeEventListener('resize', this.resize)
    this.resizeObserver.disconnect()
    this.disposeAvatar()
    this.livingIdle.dispose(this.arbiter)
    this.bodyLanguage.dispose()
    this.renderer.dispose()
  }

  private disposeAvatar(): void {
    this.disposeViewControls()
    this.hasViewBaseline = false
    if (!this.vrm) return
    this.stopVrmaPreview()
    this.conversationMotion?.dispose()
    this.conversationMotion = undefined
    this.bodyLanguage.detach()
    this.livingIdle.detach(this.arbiter)
    this.gaze.reset(this.vrm)
    this.mixer?.stopAllAction()
    this.mixer?.uncacheRoot(this.vrm.scene)
    this.mixer = undefined
    this.scene.remove(this.vrm.scene)
    VRMUtils.deepDispose(this.vrm.scene)
    this.vrm = undefined
  }

  private ensureViewControls(): OrbitControls {
    if (this.viewControls) return this.viewControls
    const controls = createAvatarViewControls(this.camera, this.canvas)
    this.canvas.addEventListener('pointerdown', this.orbitPointerDown)
    this.canvas.addEventListener('pointerup', this.orbitPointerEnd)
    this.canvas.addEventListener('pointercancel', this.orbitPointerEnd)
    this.viewControls = controls
    return controls
  }

  private disposeViewControls(): void {
    this.cancelOrbitInteraction()
    this.canvas.removeEventListener('pointerdown', this.orbitPointerDown)
    this.canvas.removeEventListener('pointerup', this.orbitPointerEnd)
    this.canvas.removeEventListener('pointercancel', this.orbitPointerEnd)
    this.viewControls?.dispose()
    this.viewControls = undefined
    this.canvas.classList.remove('is-view-interactive')
  }

  private cancelOrbitInteraction(): void {
    if (this.orbitPointerId !== undefined) {
      if (this.canvas.hasPointerCapture(this.orbitPointerId)) {
        this.canvas.releasePointerCapture(this.orbitPointerId)
      }
      this.orbitPointerId = undefined
    }
    this.canvas.classList.remove('is-orbiting')
  }

  private orbitPointerDown = (event: PointerEvent) => {
    if (event.pointerType !== 'mouse' || event.button !== 0 || !this.viewControls?.enabled) return
    this.orbitPointerId = event.pointerId
    this.canvas.classList.add('is-orbiting')
  }

  private orbitPointerEnd = (event: PointerEvent) => {
    if (event.pointerId !== this.orbitPointerId) return
    this.orbitPointerId = undefined
    this.canvas.classList.remove('is-orbiting')
  }

  private pointer = (event: PointerEvent) => {
    const box = this.canvas.getBoundingClientRect()
    this.gaze.setPointer(
      ((event.clientX - box.left) / box.width) * 2 - 1,
      -(((event.clientY - box.top) / box.height) * 2 - 1),
    )
  }

  private pointerLeave = () => { this.gaze.setPointer(0, 0) }

  private resize = () => {
    const box = this.canvas.getBoundingClientRect()
    if (!box.width || !box.height) return
    this.renderer.setSize(box.width, box.height, false)
    this.camera.aspect = box.width / box.height
    this.camera.updateProjectionMatrix()
  }

  private animate = () => {
    this.frameId = requestAnimationFrame(this.animate)
    const now = performance.now()
    if (now - this.lastRenderedAt < this.frameIntervalMs) return
    this.lastRenderedAt = now
    const rawDelta = this.clock.getDelta()
    const delta = Math.min(0.05, rawDelta)
    const elapsed = this.clock.elapsedTime
    if (this.vrm) this.livingIdle.beginFrame(this.vrm)
    if (this.vrm) this.bodyLanguage.beginFrame(this.vrm)
    this.mixer?.update(delta)
    this.conversationMotion?.update(delta)
    this.vrmaPreview?.mixer.update(delta)
    if (this.vrm) {
      this.livingIdle.update(this.vrm, elapsed, this.arbiter)
      if (!this.vrmaPreview && !this.conversationMotion) this.bodyLanguage.update(this.vrm, elapsed)
      this.livingIdle.copyGazeOffset(this.idleGazeOffset)
      this.gaze.setIdleOffset(this.idleGazeOffset.x, this.idleGazeOffset.y)
      this.gaze.setHeadMotionSuppressed(this.bodyLanguage.ownsHead())
      this.gaze.update(this.vrm, delta, this.lookTarget)
      const speech = this.speech()
      const amplitude = this.lips.update(speech, this.arbiter)
      const mouthOpen = amplitude >= 0.02
      if (mouthOpen !== this.mouthOpen) {
        this.mouthOpen = mouthOpen
        this.onMouth?.(mouthOpen, amplitude, now)
      }
      this.arbiter.update(this.vrm, delta, speech.active)
      this.vrm.update(delta)
      if (this.bodyLanguage.reviewEvidence().enabled && now - this.lastPoseReviewReportAt >= 250) {
        this.lastPoseReviewReportAt = now
        this.onPoseReview?.(this.bodyLanguage.reviewEvidence())
      }
      if (now - this.lastRuntimeDiagnosticsAt >= 250) {
        this.lastRuntimeDiagnosticsAt = now
        this.reportDiagnostics()
      }
    }
    this.renderer.render(this.scene, this.camera)

    this.frames += 1
    if (now - this.fpsStarted >= 1000) {
      this.onFps?.(this.frames * 1000 / (now - this.fpsStarted))
      this.frames = 0
      this.fpsStarted = now
    }
    if (this.fpsSample) {
      this.fpsSample.frames += 1
      if (rawDelta > 0) this.fpsSample.frameRates.push(1 / rawDelta)
      if (rawDelta * 1000 > this.frameIntervalMs * 2) this.fpsSample.frameStalls += 1
      const duration = now - this.fpsSample.started
      if (duration >= this.fpsSample.durationMs) {
        const ordered = [...this.fpsSample.frameRates].sort((a, b) => a - b)
        const lowIndex = Math.min(ordered.length - 1, Math.floor(ordered.length * 0.05))
        this.onFpsSample?.({
          label: this.fpsSample.label,
          average: this.fpsSample.frames * 1000 / duration,
          low: ordered[Math.max(0, lowIndex)] ?? 0,
          frames: this.fpsSample.frames,
          durationMs: duration,
          frameStalls: this.fpsSample.frameStalls,
        })
        this.fpsSample = undefined
      }
    }
  }

  private refreshProceduralOwnership(): void {
    const reviewEnabled = this.bodyLanguage.reviewEvidence().enabled
    const automaticMotionOwnsBody = Boolean(this.conversationMotion) && !reviewEnabled
    this.conversationMotion?.setSuspended(reviewEnabled || Boolean(this.vrmaPreview))
    this.livingIdle.setBodyMotionSuppressed(
      automaticMotionOwnsBody || reviewEnabled,
    )
  }

  private transitionAvatarState(
    state: AvatarState,
    lifecycle: BodyLifecycle = {},
    reason?: string,
  ): boolean {
    const changed = this.avatarState.transition(state, lifecycle, reason)
    if (changed) this.applyAuthoritativeAvatarState(lifecycle)
    return changed
  }

  private applyAuthoritativeAvatarState(lifecycle: BodyLifecycle = {}): void {
    const state = this.avatarState.snapshot().state
    this.conversationMotion?.setState(state, lifecycle)
    if (state === 'ERROR' || state === 'RECOVERING') this.bodyLanguage.setState('RECOVERING', lifecycle)
    else if (state === 'SLEEP') this.bodyLanguage.setState('SLEEP', lifecycle)
    else if (state === 'IDLE' || state === 'BOOTING' || state === 'CALIBRATING') this.bodyLanguage.setState('IDLE', lifecycle)
    else if (state === 'ATTENTIVE' || state === 'LISTENING' || state === 'END_OF_TURN_PENDING') {
      this.bodyLanguage.setState('LISTENING', lifecycle)
      this.gaze.setMode('user')
    } else if (state === 'SPEAKING') {
      this.bodyLanguage.setState('SPEAKING', lifecycle)
      this.gaze.setMode('user')
    } else if (state === 'INTERRUPTED') {
      this.bodyLanguage.setState('INTERRUPTED', lifecycle)
      this.gaze.setMode('user')
    } else {
      this.bodyLanguage.setState('THINKING', lifecycle)
      this.gaze.setMode('thinking')
    }
    this.reportDiagnostics()
  }

  private reportDiagnostics(): void {
    this.onDiagnostics?.(this.runtimeDiagnostics())
  }
}
