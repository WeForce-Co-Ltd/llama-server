export const MODEL_HEALTH_KEYS = [
  'humanoid', 'restPose', 'head', 'eyes', 'hands', 'jaw',
  'vowels', 'blink', 'lookAt', 'springBones', 'colliders',
  'shaderCompatibility', 'transparency', 'textures', 'triangles', 'drawCalls',
  'proportions', 'groundPlacement', 'cameraFraming', 'author',
  'commercialUse', 'modification', 'redistribution', 'licenseUrl',
] as const

export type ModelHealthKey = typeof MODEL_HEALTH_KEYS[number]
export type ModelHealthStatus = 'PASS' | 'PASS_WITH_FALLBACK' | 'DEGRADED' | 'BLOCKED'

export interface ModelHealthItem {
  key: ModelHealthKey
  label: string
  status: ModelHealthStatus
  detail: string
}
export interface ModelHealthReport {
  modelName: string
  overall: ModelHealthStatus
  generatedAt: string
  items: ModelHealthItem[]
}

export interface ModelHealthMeasurements {
  modelName?: string
  humanoidBoneCount: number
  hasHumanoid: boolean
  hasFiniteRestPose: boolean
  hasHead: boolean
  hasEyes: boolean
  hasHands: boolean
  hasJaw: boolean
  vowelExpressions: number
  hasBlink: boolean
  hasLookAt: boolean
  springJointCount?: number
  colliderCount?: number
  compatibleMaterialCount: number
  incompatibleMaterialCount: number
  transparentMaterialCount: number
  textureCount: number
  textureBytes?: number
  triangleCount: number
  drawCallCount: number
  height?: number
  width?: number
  groundError?: number
  cameraFramed: boolean
  authors: string[]
  commercialUse?: string
  modification?: string
  redistribution?: string
  licenseUrl?: string
}

const labels: Record<ModelHealthKey, string> = {
  humanoid: 'Humanoid mapping', restPose: 'Rest pose', head: 'Head', eyes: 'Eyes',
  hands: 'Hands', jaw: 'Jaw', vowels: 'A / I / U / E / O expressions', blink: 'Blink',
  lookAt: 'Look-at', springBones: 'Spring bones', colliders: 'Colliders',
  shaderCompatibility: 'Shader compatibility', transparency: 'Transparency behavior',
  textures: 'Texture count / size', triangles: 'Triangle count', drawCalls: 'Draw-call count',
  proportions: 'Model proportions', groundPlacement: 'Ground placement',
  cameraFraming: 'Camera framing', author: 'Author', commercialUse: 'Commercial-use permission',
  modification: 'Modification permission', redistribution: 'Redistribution permission',
  licenseUrl: 'License URL',
}

function item(key: ModelHealthKey, status: ModelHealthStatus, detail: string): ModelHealthItem {
  return { key, label: labels[key], status, detail }
}

/** Pure, honest classification: unavailable optional features use a named fallback;
 * absent permissions remain unknown and never become inferred rights. */
export function classifyModelHealth(
  value: ModelHealthMeasurements,
  generatedAt = new Date().toISOString(),
): ModelHealthReport {
  const springKnown = value.springJointCount !== undefined
  const colliderKnown = value.colliderCount !== undefined
  const textureSize = value.textureBytes === undefined ? 'size UNKNOWN' : `${value.textureBytes.toLocaleString()} bytes embedded`
  const dimensions = value.height && value.width
    ? `${value.height.toFixed(3)} m high × ${value.width.toFixed(3)} m wide`
    : 'UNKNOWN'
  const items: ModelHealthItem[] = [
    item('humanoid', value.hasHumanoid && value.humanoidBoneCount > 0 ? 'PASS' : 'BLOCKED', value.hasHumanoid ? `${value.humanoidBoneCount} normalized bones` : 'VRM humanoid mapping unavailable'),
    item('restPose', value.hasFiniteRestPose ? 'PASS' : 'BLOCKED', value.hasFiniteRestPose ? 'Finite normalized rest pose' : 'Normalized rest pose missing or non-finite'),
    item('head', value.hasHead ? 'PASS' : 'DEGRADED', value.hasHead ? 'Normalized head bone' : 'Head-dependent motion unavailable'),
    item('eyes', value.hasEyes ? 'PASS' : 'PASS_WITH_FALLBACK', value.hasEyes ? 'Normalized left and right eye bones' : 'Head-only gaze fallback'),
    item('hands', value.hasHands ? 'PASS' : 'PASS_WITH_FALLBACK', value.hasHands ? 'Normalized left and right hand bones' : 'Arm-only gesture fallback'),
    item('jaw', value.hasJaw ? 'PASS' : value.vowelExpressions > 0 ? 'PASS_WITH_FALLBACK' : 'DEGRADED', value.hasJaw ? 'Normalized jaw bone' : value.vowelExpressions > 0 ? 'Expression-driven mouth fallback' : 'Jaw and vowel expressions unavailable'),
    item('vowels', value.vowelExpressions === 5 ? 'PASS' : value.vowelExpressions > 0 ? 'PASS_WITH_FALLBACK' : 'DEGRADED', `${value.vowelExpressions}/5 vowel expressions available`),
    item('blink', value.hasBlink ? 'PASS' : 'DEGRADED', value.hasBlink ? 'Parsed blink expression' : 'Blink expression unavailable'),
    item('lookAt', value.hasLookAt ? 'PASS' : value.hasHead ? 'PASS_WITH_FALLBACK' : 'DEGRADED', value.hasLookAt ? 'Parsed VRM look-at' : value.hasHead ? 'Head-target fallback' : 'Look-at unavailable'),
    item('springBones', springKnown ? (value.springJointCount! > 0 ? 'PASS' : 'PASS_WITH_FALLBACK') : 'DEGRADED', springKnown ? `${value.springJointCount} parsed joints` : 'UNKNOWN: metadata not exposed'),
    item('colliders', colliderKnown ? (value.colliderCount! > 0 ? 'PASS' : 'PASS_WITH_FALLBACK') : 'DEGRADED', colliderKnown ? `${value.colliderCount} parsed colliders` : 'UNKNOWN: metadata not exposed'),
    item('shaderCompatibility', value.incompatibleMaterialCount === 0 ? 'PASS' : 'DEGRADED', `${value.compatibleMaterialCount} compatible; ${value.incompatibleMaterialCount} unrecognized`),
    item('transparency', 'PASS', `${value.transparentMaterialCount} transparent material${value.transparentMaterialCount === 1 ? '' : 's'}; rendered by existing material policy`),
    item('textures', 'PASS', `${value.textureCount} textures; ${textureSize}`),
    item('triangles', value.triangleCount > 0 ? 'PASS' : 'DEGRADED', value.triangleCount.toLocaleString()),
    item('drawCalls', value.drawCallCount > 0 ? 'PASS' : 'DEGRADED', `${value.drawCallCount} model primitive draw calls`),
    item('proportions', value.height && value.width ? 'PASS' : 'DEGRADED', dimensions),
    item('groundPlacement', value.groundError !== undefined && Math.abs(value.groundError) <= .02 ? 'PASS' : 'DEGRADED', value.groundError === undefined ? 'UNKNOWN' : `lowest bound ${value.groundError.toFixed(4)} m from ground`),
    item('cameraFraming', value.cameraFramed ? 'PASS' : 'BLOCKED', value.cameraFramed ? 'Model-specific reset baseline established' : 'No valid model-specific framing baseline'),
    item('author', value.authors.length ? 'PASS' : 'DEGRADED', value.authors.join(', ') || 'UNKNOWN'),
    item('commercialUse', value.commercialUse ? 'PASS' : 'DEGRADED', value.commercialUse ?? 'UNKNOWN — permission not inferred'),
    item('modification', value.modification ? 'PASS' : 'DEGRADED', value.modification ?? 'UNKNOWN — permission not inferred'),
    item('redistribution', value.redistribution ? 'PASS' : 'DEGRADED', value.redistribution ?? 'UNKNOWN — permission not inferred'),
    item('licenseUrl', value.licenseUrl ? 'PASS' : 'DEGRADED', value.licenseUrl ?? 'UNKNOWN'),
  ]
  const overall: ModelHealthStatus = items.some((entry) => entry.status === 'BLOCKED') ? 'BLOCKED'
    : items.some((entry) => entry.status === 'DEGRADED') ? 'DEGRADED'
      : items.some((entry) => entry.status === 'PASS_WITH_FALLBACK') ? 'PASS_WITH_FALLBACK' : 'PASS'
  return { modelName: value.modelName ?? 'UNKNOWN', overall, generatedAt, items }
}
