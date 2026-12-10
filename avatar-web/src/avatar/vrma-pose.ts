import * as THREE from 'three'
import { type VRM, type VRMHumanBoneName } from '@pixiv/three-vrm'
import {
  createVRMAnimationClip, VRMAnimationLoaderPlugin, type VRMAnimation,
} from '@pixiv/three-vrm-animation'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'

export const OFFICIAL_VRMA_DEMO = {
  fileName: 'three-vrm-v3.5.5-test.vrma',
  publicUrl: '/animations/three-vrm-v3.5.5-test.vrma',
  sha256: '38d0fd12d61e896f1a970b5e358ebb41a96c8d5ee8e284496ea18f0ba1f04e7b',
  packageVersion: '3.5.5',
  sourceRevision: 'ff42fae4fcee1fcbca2cd262c7f5f8cbddeaf5ab',
  sourceUrl: 'https://github.com/pixiv/three-vrm/blob/v3.5.5/packages/three-vrm-animation/examples/models/test.vrma',
  license: 'MIT',
  licenseUrl: 'https://github.com/pixiv/three-vrm/blob/v3.5.5/LICENSE',
  licenseReference: 'pixiv/three-vrm v3.5.5 test.vrma; MIT; ff42fae4fcee1fcbca2cd262c7f5f8cbddeaf5ab',
} as const

export const DEFAULT_FULL_BODY_VRMA_DEMO = {
  id: 'restrained-clasped',
  displayName: 'Restrained hands clasped',
  fileName: 'desktop-homunculus-idle-maid.vrma',
  publicUrl: '/animations/desktop-homunculus-idle-maid.vrma',
  sha256: '2330a46dca367be234f5b18acf71166513ee1891dbaa7b92224869c570019249',
  sourceRevision: '30d11a5ad72f97f405117086839acd0ea87e1c49',
  sourceUrl: 'https://github.com/not-elm/desktop-homunculus/blob/30d11a5ad72f97f405117086839acd0ea87e1c49/mods/assets/vrma/idle-maid.vrma',
  license: 'CC-BY-4.0',
  licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
  licenseReference: 'Desktop Homunculus idle-maid.vrma; notelm; CC-BY-4.0; 30d11a5ad72f97f405117086839acd0ea87e1c49',
  playbackProfile: 'restrained-clasped',
  clipIndex: 0,
  clipName: 'idle-maid',
  category: 'idle',
  description: 'Restrained hands-clasped derivative; exaggerated body posing is damped at retarget time',
} as const

export interface BundledVrmaDemo {
  id: string
  displayName: string
  fileName: string
  publicUrl: string
  sha256: string
  clipIndex: number
  clipName: string
  category: 'idle' | 'speaking' | 'gesture' | 'posture'
  playbackProfile: VrmaPlaybackProfile
  license: string
  licenseReference: string
  description: string
}

const QUATERNIUS_LICENSE_REFERENCE = 'Quaternius Universal Animation Library; CC0-1.0; free Standard editions downloaded 2026-08-12'

export const CONVERSATION_VRMA_DEMOS: readonly BundledVrmaDemo[] = [
  DEFAULT_FULL_BODY_VRMA_DEMO,
  {
    id: 'neutral-idle', displayName: 'Neutral standing idle',
    fileName: 'quaternius-ual1-conversation.vrma', publicUrl: '/animations/quaternius-ual1-conversation.vrma',
    sha256: 'e021d096c7717c61e7cec1ab0e61f374085ff8983f7375844ae8cea81547d50d',
    clipIndex: 0, clipName: 'Idle_Loop', category: 'idle', playbackProfile: 'source', license: 'CC0-1.0',
    licenseReference: QUATERNIUS_LICENSE_REFERENCE,
    description: 'Restrained neutral full-body standing loop.',
  },
  {
    id: 'talking-idle', displayName: 'Conversational talking loop',
    fileName: 'quaternius-ual1-conversation.vrma', publicUrl: '/animations/quaternius-ual1-conversation.vrma',
    sha256: 'e021d096c7717c61e7cec1ab0e61f374085ff8983f7375844ae8cea81547d50d',
    clipIndex: 1, clipName: 'Idle_Talking_Loop', category: 'speaking', playbackProfile: 'source', license: 'CC0-1.0',
    licenseReference: QUATERNIUS_LICENSE_REFERENCE,
    description: 'Full-body loop authored for a standing speaker.',
  },
  {
    id: 'interact', displayName: 'Small interaction gesture',
    fileName: 'quaternius-ual1-conversation.vrma', publicUrl: '/animations/quaternius-ual1-conversation.vrma',
    sha256: 'e021d096c7717c61e7cec1ab0e61f374085ff8983f7375844ae8cea81547d50d',
    clipIndex: 2, clipName: 'Interact', category: 'gesture', playbackProfile: 'source', license: 'CC0-1.0',
    licenseReference: QUATERNIUS_LICENSE_REFERENCE,
    description: 'Short authored whole-body interaction gesture.',
  },
  {
    id: 'chest-open', displayName: 'Open posture',
    fileName: 'quaternius-ual2-conversation.vrma', publicUrl: '/animations/quaternius-ual2-conversation.vrma',
    sha256: '0fb1a5f3b1650c8d07dc127cecdc25e2c3cd3d03dffaa66229820257c51dca1b',
    clipIndex: 0, clipName: 'Chest_Open', category: 'posture', playbackProfile: 'source', license: 'CC0-1.0',
    licenseReference: QUATERNIUS_LICENSE_REFERENCE,
    description: 'Brief chest-and-shoulder opening posture.',
  },
  {
    id: 'folded-arms', displayName: 'Folded-arms idle',
    fileName: 'quaternius-ual2-conversation.vrma', publicUrl: '/animations/quaternius-ual2-conversation.vrma',
    sha256: '0fb1a5f3b1650c8d07dc127cecdc25e2c3cd3d03dffaa66229820257c51dca1b',
    clipIndex: 1, clipName: 'Idle_FoldArms_Loop', category: 'idle', playbackProfile: 'source', license: 'CC0-1.0',
    licenseReference: QUATERNIUS_LICENSE_REFERENCE,
    description: 'Standing idle with clearly authored arm placement.',
  },
  {
    id: 'alternate-idle', displayName: 'Alternate neutral stance',
    fileName: 'quaternius-ual2-conversation.vrma', publicUrl: '/animations/quaternius-ual2-conversation.vrma',
    sha256: '0fb1a5f3b1650c8d07dc127cecdc25e2c3cd3d03dffaa66229820257c51dca1b',
    clipIndex: 4, clipName: 'Idle_Lantern_Loop', category: 'idle', playbackProfile: 'source', license: 'CC0-1.0',
    licenseReference: QUATERNIUS_LICENSE_REFERENCE,
    description: 'Alternative standing posture without combat or locomotion content.',
  },
  {
    id: 'agreement', displayName: 'Agreement / yes',
    fileName: 'quaternius-ual2-conversation.vrma', publicUrl: '/animations/quaternius-ual2-conversation.vrma',
    sha256: '0fb1a5f3b1650c8d07dc127cecdc25e2c3cd3d03dffaa66229820257c51dca1b',
    clipIndex: 3, clipName: 'Yes', category: 'gesture', playbackProfile: 'source', license: 'CC0-1.0',
    licenseReference: QUATERNIUS_LICENSE_REFERENCE,
    description: 'Authored affirmative head-and-body response.',
  },
  {
    id: 'disagreement', displayName: 'Disagreement / head shake',
    fileName: 'quaternius-ual2-conversation.vrma', publicUrl: '/animations/quaternius-ual2-conversation.vrma',
    sha256: '0fb1a5f3b1650c8d07dc127cecdc25e2c3cd3d03dffaa66229820257c51dca1b',
    clipIndex: 2, clipName: 'Idle_No_Loop', category: 'gesture', playbackProfile: 'source', license: 'CC0-1.0',
    licenseReference: QUATERNIUS_LICENSE_REFERENCE,
    description: 'Measured alternating head and neck yaw distinguishes this authored response from a neutral idle.',
  },
  {
    id: 'explanation', displayName: 'Explanation / presentation',
    fileName: 'quaternius-ual2-conversation.vrma', publicUrl: '/animations/quaternius-ual2-conversation.vrma',
    sha256: '0fb1a5f3b1650c8d07dc127cecdc25e2c3cd3d03dffaa66229820257c51dca1b',
    clipIndex: 5, clipName: 'Idle_Rail_Call', category: 'gesture', playbackProfile: 'source', license: 'CC0-1.0',
    licenseReference: QUATERNIUS_LICENSE_REFERENCE,
    description: 'Measured shoulder, upper-arm, forearm, hand, and torso movement provides a deliberate presentation beat.',
  },
] as const

export type VrmaPoseDraft = Record<string, [number, number, number]>
export type VrmaPlaybackProfile = 'source' | 'restrained-clasped'

// The authenticated source clip has useful authored arm/hand contact, but its
// maid-style whole-body pose is not suitable as this product's neutral demo.
// These model-independent weights operate on the already-retargeted normalized
// humanoid rotations: 0 is neutral, 1 is the source motion. Arms, hands and
// fingers are intentionally absent so their authored clasp remains intact.
const RESTRAINED_CLASPED_WEIGHTS: Readonly<Partial<Record<VRMHumanBoneName, number>>> = {
  hips: 0.08,
  spine: 0.2,
  chest: 0.18,
  upperChest: 0.18,
  neck: 0.28,
  head: 0.35,
  leftUpperLeg: 0.12,
  leftLowerLeg: 0.12,
  leftFoot: 0.12,
  leftToes: 0.12,
  rightUpperLeg: 0.12,
  rightLowerLeg: 0.12,
  rightFoot: 0.12,
  rightToes: 0.12,
}

export interface VrmaPoseResult {
  draft: VrmaPoseDraft
  sampledBones: string[]
  durationSeconds: number
  sampleTimeSeconds: number
  clipIndex: number
  retargeter: '@pixiv/three-vrm-animation:createVRMAnimationClip'
}

export interface VrmaAnimationClipResult {
  clip: THREE.AnimationClip
  animatedBones: string[]
  durationSeconds: number
  retargeter: '@pixiv/three-vrm-animation:createVRMAnimationClip'
}

export function eulerDegreesFromQuaternion(quaternion: THREE.Quaternion): [number, number, number] {
  const euler = new THREE.Euler().setFromQuaternion(quaternion, 'XYZ')
  return [
    THREE.MathUtils.radToDeg(euler.x),
    THREE.MathUtils.radToDeg(euler.y),
    THREE.MathUtils.radToDeg(euler.z),
  ]
}

export function vrmaDraftFromSamples(
  samples: ReadonlyMap<string, THREE.Quaternion>,
  boneNames: readonly string[],
  epsilonDegrees = 0.05,
): VrmaPoseDraft {
  const draft: VrmaPoseDraft = {}
  for (const bone of boneNames) {
    const quaternion = samples.get(bone)
    if (!quaternion) continue
    const degrees = eulerDegreesFromQuaternion(quaternion)
    if (!degrees.every(Number.isFinite) || Math.hypot(...degrees) < epsilonDegrees) continue
    draft[bone] = degrees
  }
  return draft
}

function parseVrma(buffer: ArrayBuffer): Promise<{ animations: VRMAnimation[] }> {
  const loader = new GLTFLoader()
  loader.register((parser) => new VRMAnimationLoaderPlugin(parser))
  return loader.parseAsync(buffer, '').then((gltf) => {
    const animations = gltf.userData.vrmAnimations as VRMAnimation[] | undefined
    if (!animations?.length) {
      throw new Error('This file is not a supported VRM Animation (.vrma).')
    }
    return { animations }
  })
}

// Official target-model retargeting path. The source VRMA is parsed by
// VRMAnimationLoaderPlugin and createVRMAnimationClip creates normalized tracks
// for this exact loaded VRM. We sample only humanoid quaternion tracks and
// restore the live rig synchronously before returning.
export async function loadVrmaPose(
  buffer: ArrayBuffer,
  targetVrm: VRM,
  boneNames: readonly string[],
  requestedTime?: number,
  clipIndex = 0,
  profile: VrmaPlaybackProfile = 'source',
): Promise<VrmaPoseResult> {
  const { animations } = await parseVrma(buffer)
  const animation = animations[clipIndex]
  if (!animation) throw new Error(`VRM Animation clip ${clipIndex} is unavailable.`)
  return sampleRetargetedVrmaPose(animation, targetVrm, boneNames, requestedTime, clipIndex, profile)
}

export async function loadVrmaAnimationClip(
  buffer: ArrayBuffer,
  targetVrm: VRM,
  boneNames: readonly string[],
  clipIndex = 0,
  profile: VrmaPlaybackProfile = 'source',
): Promise<VrmaAnimationClipResult> {
  const { animations } = await parseVrma(buffer)
  const animation = animations[clipIndex]
  if (!animation) throw new Error(`VRM Animation clip ${clipIndex} is unavailable.`)
  return createRetargetedVrmaAnimationClip(animation, targetVrm, boneNames, profile)
}

export function applyVrmaPlaybackProfile(
  track: THREE.KeyframeTrack,
  bone: string,
  profile: VrmaPlaybackProfile,
): THREE.KeyframeTrack {
  const clone = track.clone()
  if (profile === 'source') return clone
  const weight = RESTRAINED_CLASPED_WEIGHTS[bone as VRMHumanBoneName]
  if (weight === undefined || !(clone instanceof THREE.QuaternionKeyframeTrack)) return clone
  const values = clone.values
  const source = new THREE.Quaternion()
  const damped = new THREE.Quaternion()
  for (let index = 0; index < values.length; index += 4) {
    source.fromArray(values, index).normalize()
    damped.identity().slerp(source, weight).normalize().toArray(values, index)
  }
  return clone
}

export function createRetargetedVrmaAnimationClip(
  animation: VRMAnimation,
  targetVrm: VRM,
  boneNames: readonly string[],
  profile: VrmaPlaybackProfile = 'source',
): VrmaAnimationClipResult {
  const fullClip = createVRMAnimationClip(animation, targetVrm)
  const animatedBones: string[] = []
  const trackNames = new Map<string, string>()
  for (const name of boneNames) {
    const node = targetVrm.humanoid?.getNormalizedBoneNode(name as VRMHumanBoneName)
    if (node) trackNames.set(`${node.name}.quaternion`, name)
  }
  const tracks = fullClip.tracks
    .filter((track) => trackNames.has(track.name))
    .map((track) => {
      const bone = trackNames.get(track.name)!
      if (!animatedBones.includes(bone)) animatedBones.push(bone)
      return applyVrmaPlaybackProfile(track, bone, profile)
    })
  if (!tracks.length) throw new Error('The VRM Animation has no compatible humanoid rotation tracks for this avatar.')
  const durationSeconds = Math.max(0, fullClip.duration)
  return {
    clip: new THREE.AnimationClip('PoseLabRetargetedPlayback', durationSeconds, tracks),
    animatedBones,
    durationSeconds,
    retargeter: '@pixiv/three-vrm-animation:createVRMAnimationClip',
  }
}

export function sampleRetargetedVrmaPose(
  animation: VRMAnimation,
  targetVrm: VRM,
  boneNames: readonly string[],
  requestedTime?: number,
  clipIndex = 0,
  profile: VrmaPlaybackProfile = 'source',
): VrmaPoseResult {
  const retargeted = createRetargetedVrmaAnimationClip(animation, targetVrm, boneNames, profile)
  const nodes = new Map<string, THREE.Object3D>()
  for (const name of boneNames) {
    const node = targetVrm.humanoid?.getNormalizedBoneNode(name as VRMHumanBoneName)
    if (node) nodes.set(name, node)
  }
  const durationSeconds = retargeted.durationSeconds
  const sampleTimeSeconds = THREE.MathUtils.clamp(
    requestedTime ?? durationSeconds * 0.5,
    0,
    durationSeconds,
  )
  const baseline = new Map<string, THREE.Quaternion>()
  for (const [name, node] of nodes) baseline.set(name, node.quaternion.clone())

  const clip = retargeted.clip.clone()
  clip.name = 'PoseLabRetargetedSample'
  const mixer = new THREE.AnimationMixer(targetVrm.scene)
  try {
    const action = mixer.clipAction(clip)
    action.setLoop(THREE.LoopOnce, 1)
    action.clampWhenFinished = true
    action.play()
    mixer.setTime(sampleTimeSeconds)
    targetVrm.scene.updateMatrixWorld(true)
    const deltas = new Map<string, THREE.Quaternion>()
    for (const [name, node] of nodes) {
      const before = baseline.get(name)
      if (!before) continue
      // The body-language review layer right-multiplies a correction delta.
      // before * delta = sampled, hence delta = inverse(before) * sampled.
      deltas.set(name, before.clone().invert().multiply(node.quaternion).normalize())
    }
    const draft = vrmaDraftFromSamples(deltas, boneNames)
    return {
      draft,
      sampledBones: Object.keys(draft),
      durationSeconds,
      sampleTimeSeconds,
      clipIndex,
      retargeter: '@pixiv/three-vrm-animation:createVRMAnimationClip',
    }
  } finally {
    mixer.stopAllAction()
    mixer.uncacheClip(clip)
    mixer.uncacheRoot(targetVrm.scene)
    for (const [name, quaternion] of baseline) nodes.get(name)?.quaternion.copy(quaternion)
    targetVrm.scene.updateMatrixWorld(true)
  }
}
