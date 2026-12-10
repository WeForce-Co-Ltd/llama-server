import * as THREE from 'three'
import type { VRM, VRMHumanBoneName } from '@pixiv/three-vrm'

export type ArmSide = 'left' | 'right'
export type ContactTargetName =
  | 'waist' | 'clasp' | 'lumbar' | 'temple' | 'chin' | 'opposite_wrist'
export type HandPresentation = 'inward_relaxed' | 'front_greeting' | 'open_explain' | 'downward_beat'

export interface ArmContactRequest {
  side: ArmSide
  target: ContactTargetName
  blend: number
  heldSide?: ArmSide
  arc?: number
}

export interface ContactDiagnostic {
  side: ArmSide
  target: ContactTargetName
  targetWorld: [number, number, number]
  reachedWorld: [number, number, number]
  error: number
  normalizedError: number
  tolerance: number
  reachable: boolean
  safetyClear: boolean
  palmAlignment: number
  fallback: 'none' | 'near-contact-unreachable' | 'missing-arm-chain' | 'unsafe-target'
}

export interface AppliedQuaternionDelta {
  node: THREE.Object3D
  delta: THREE.Quaternion
}

export interface ContactRigMetrics {
  height: number
  shoulderWidth: number
  hipWidth: number
  headRadius: number
  torsoDepth: number
  armLength: Record<ArmSide, number>
}

interface ArmChain {
  upper: THREE.Object3D
  lower: THREE.Object3D
  hand: THREE.Object3D
  finger?: THREE.Object3D
}

interface ContactFrame {
  origin: THREE.Vector3
  right: THREE.Vector3
  up: THREE.Vector3
  forward: THREE.Vector3
}

interface ContactTarget {
  position: THREE.Vector3
  elbowHint: THREE.Vector3
  fingerDirection: THREE.Vector3
  palmNormal: THREE.Vector3
  safetyClear: boolean
}

export interface MeasuredHandFrame {
  fingerDirection: THREE.Vector3
  palmNormal: THREE.Vector3
}

const EPSILON = 1e-6
const worldPosition = new THREE.Vector3()
const worldQuaternion = new THREE.Quaternion()
const parentQuaternion = new THREE.Quaternion()
const inverseParentQuaternion = new THREE.Quaternion()

function bone(vrm: VRM, name: VRMHumanBoneName): THREE.Object3D | undefined {
  return vrm.humanoid?.getNormalizedBoneNode(name) ?? undefined
}

function positionOf(node?: THREE.Object3D): THREE.Vector3 | undefined {
  return node?.getWorldPosition(new THREE.Vector3())
}

function distance(a?: THREE.Object3D, b?: THREE.Object3D): number {
  const first = positionOf(a)
  const second = positionOf(b)
  return first && second ? first.distanceTo(second) : 0
}

function safeDirection(value: THREE.Vector3, fallback: THREE.Vector3): THREE.Vector3 {
  return value.lengthSq() > EPSILON ? value.normalize() : fallback.clone()
}

export function calibrateContactRig(vrm: VRM): ContactRigMetrics {
  vrm.scene.updateMatrixWorld(true)
  const bounds = new THREE.Box3().setFromObject(vrm.scene)
  const height = bounds.isEmpty()
    ? Math.max(0.8, distance(bone(vrm, 'head'), bone(vrm, 'leftFoot')) * 1.22)
    : THREE.MathUtils.clamp(bounds.getSize(new THREE.Vector3()).y, 0.8, 2.4)
  const shoulderWidth = Math.max(
    height * 0.09,
    distance(bone(vrm, 'leftUpperArm'), bone(vrm, 'rightUpperArm')),
  )
  const hipWidth = Math.max(
    height * 0.07,
    distance(bone(vrm, 'leftUpperLeg'), bone(vrm, 'rightUpperLeg')),
  )
  const headSpacing = distance(bone(vrm, 'neck'), bone(vrm, 'head'))
  const armLength = (side: ArmSide) => distance(
    bone(vrm, `${side}UpperArm` as VRMHumanBoneName),
    bone(vrm, `${side}LowerArm` as VRMHumanBoneName),
  ) + distance(
    bone(vrm, `${side}LowerArm` as VRMHumanBoneName),
    bone(vrm, `${side}Hand` as VRMHumanBoneName),
  )
  return {
    height,
    shoulderWidth,
    hipWidth,
    headRadius: Math.max(height * 0.045, headSpacing * 1.12),
    torsoDepth: height * 0.085,
    armLength: {
      left: Math.max(height * 0.2, armLength('left')),
      right: Math.max(height * 0.2, armLength('right')),
    },
  }
}

function contactFrame(vrm: VRM): ContactFrame | undefined {
  const hips = positionOf(bone(vrm, 'hips'))
  const head = positionOf(bone(vrm, 'head'))
  const left = positionOf(bone(vrm, 'leftUpperArm'))
  const right = positionOf(bone(vrm, 'rightUpperArm'))
  if (!hips || !head || !left || !right) return undefined
  const rightAxis = safeDirection(right.sub(left), new THREE.Vector3(1, 0, 0))
  const up = safeDirection(head.sub(hips), new THREE.Vector3(0, 1, 0))
  // Humanoid `rightAxis` is anatomical right (left shoulder -> right shoulder).
  // The character-facing direction is up × anatomical-right. Reversing this
  // cross product puts every nominally front arm target behind a rotated VRM 0.
  const forward = safeDirection(up.clone().cross(rightAxis), new THREE.Vector3(0, 0, 1))
  return { origin: hips, right: rightAxis, up, forward }
}

function armChain(vrm: VRM, side: ArmSide): ArmChain | undefined {
  const upper = bone(vrm, `${side}UpperArm` as VRMHumanBoneName)
  const lower = bone(vrm, `${side}LowerArm` as VRMHumanBoneName)
  const hand = bone(vrm, `${side}Hand` as VRMHumanBoneName)
  if (!upper || !lower || !hand) return undefined
  return {
    upper,
    lower,
    hand,
    finger: bone(vrm, `${side}MiddleProximal` as VRMHumanBoneName),
  }
}

export function measureHandFrame(vrm: VRM, side: ArmSide): MeasuredHandFrame | undefined {
  const handNode = bone(vrm, `${side}Hand` as VRMHumanBoneName)
  const hand = positionOf(handNode)
  const middle = positionOf(bone(vrm, `${side}MiddleProximal` as VRMHumanBoneName))
  const index = positionOf(bone(vrm, `${side}IndexProximal` as VRMHumanBoneName))
  const little = positionOf(bone(vrm, `${side}LittleProximal` as VRMHumanBoneName))
  if (!handNode || !hand || !middle || !index || !little) return undefined
  const handRotation = handNode.getWorldQuaternion(new THREE.Quaternion())
  const fallbackFinger = new THREE.Vector3(side === 'left' ? -1 : 1, 0, 0).applyQuaternion(handRotation)
  const fallbackPalm = new THREE.Vector3(0, -1, 0).applyQuaternion(handRotation)
  const fingerDirection = safeDirection(middle.sub(hand), fallbackFinger)
  const across = side === 'left' ? index.sub(little) : little.sub(index)
  const palmNormal = safeDirection(
    fingerDirection.clone().cross(across),
    fallbackPalm,
  )
  return { fingerDirection, palmNormal }
}

function ellipsoidOutside(point: THREE.Vector3, center: THREE.Vector3, axes: ContactFrame, radii: THREE.Vector3): boolean {
  const relative = point.clone().sub(center)
  const normalized = (
    Math.pow(relative.dot(axes.right) / radii.x, 2)
    + Math.pow(relative.dot(axes.up) / radii.y, 2)
    + Math.pow(relative.dot(axes.forward) / radii.z, 2)
  )
  return normalized >= 0.92
}

function contactPointIsSafe(
  vrm: VRM,
  metrics: ContactRigMetrics,
  frame: ContactFrame,
  point: THREE.Vector3,
  target: ContactTargetName,
): boolean {
  const hips = positionOf(bone(vrm, 'hips')) ?? frame.origin.clone()
  const chest = positionOf(bone(vrm, 'chest'))
    ?? hips.clone().addScaledVector(frame.up, metrics.height * 0.18)
  const head = positionOf(bone(vrm, 'head'))
    ?? chest.clone().addScaledVector(frame.up, metrics.height * 0.18)
  const torsoCenter = hips.clone().lerp(chest, 0.52)
  const torsoSafe = ellipsoidOutside(
    point,
    torsoCenter,
    frame,
    new THREE.Vector3(
      metrics.shoulderWidth * 0.48,
      metrics.height * 0.16,
      metrics.torsoDepth,
    ),
  )
  const minimumHeadDistance = metrics.headRadius * (
    target === 'temple' || target === 'chin' ? 0.78 : 0.82
  )
  return torsoSafe && point.distanceTo(head) >= minimumHeadDistance
}

function buildTarget(
  vrm: VRM,
  metrics: ContactRigMetrics,
  request: ArmContactRequest,
): ContactTarget | undefined {
  const frame = contactFrame(vrm)
  if (!frame) return undefined
  const sign = request.side === 'left' ? -1 : 1
  const side = frame.right.clone().multiplyScalar(sign)
  const { height, hipWidth, headRadius, shoulderWidth } = metrics
  const hips = positionOf(bone(vrm, 'hips')) ?? frame.origin.clone()
  const chest = positionOf(bone(vrm, 'chest'))
    ?? hips.clone().addScaledVector(frame.up, height * 0.18)
  const head = positionOf(bone(vrm, 'head'))
    ?? chest.clone().addScaledVector(frame.up, height * 0.18)
  const opposite = request.heldSide ?? (request.side === 'left' ? 'right' : 'left')
  const oppositeHand = positionOf(bone(vrm, `${opposite}Hand` as VRMHumanBoneName))
  const hand = bone(vrm, `${request.side}Hand` as VRMHumanBoneName)
  const middle = bone(vrm, `${request.side}MiddleProximal` as VRMHumanBoneName)
  const palmReach = THREE.MathUtils.clamp(
    distance(hand, middle) * 0.6,
    height * 0.012,
    height * 0.028,
  )
  const arc = THREE.MathUtils.clamp(request.arc ?? 0, -1, 1)
  let position: THREE.Vector3
  let elbowHint = side.clone().multiplyScalar(shoulderWidth * 1.25)
    .addScaledVector(frame.forward, height * 0.09)
  let fingerDirection = frame.up.clone().multiplyScalar(-1)
  let palmNormal = side.clone().multiplyScalar(-1)

  if (request.target === 'waist') {
    fingerDirection = frame.up.clone().multiplyScalar(-0.92).addScaledVector(frame.forward, -0.24).normalize()
    palmNormal = side.clone().multiplyScalar(-0.9).addScaledVector(frame.forward, -0.2).normalize()
    // The authored contact is the lateral upper-hip surface, not a point in
    // front of the abdomen. Solve the wrist slightly above the palm contact so
    // the measured palm span, rather than the wrist joint, reaches that surface.
    const hipSurface = hips.clone()
      .addScaledVector(frame.up, height * 0.055)
      .addScaledVector(side, hipWidth * 1.04)
      .addScaledVector(frame.forward, height * 0.006)
    position = hipSurface.addScaledVector(fingerDirection, -palmReach)
    // A hand-on-hip silhouette needs the elbow outside and slightly behind the
    // waist plane; the generic front-contact hint produces the opposite pose.
    elbowHint = position.clone()
      .addScaledVector(side, shoulderWidth * 1.35)
      .addScaledVector(frame.forward, -height * 0.12)
      .addScaledVector(frame.up, height * 0.025)
  } else if (request.target === 'clasp') {
    position = hips.clone()
      .addScaledVector(frame.up, height * 0.17)
      .addScaledVector(frame.forward, height * 0.115)
      .addScaledVector(side, height * 0.011)
    elbowHint.addScaledVector(frame.up, -height * 0.04)
    fingerDirection = side.clone().multiplyScalar(-0.75).addScaledVector(frame.up, -0.35).normalize()
    palmNormal = side.clone().multiplyScalar(-1)
  } else if (request.target === 'lumbar') {
    position = hips.clone()
      .addScaledVector(frame.up, height * 0.11)
      .addScaledVector(frame.forward, -height * 0.105)
      .addScaledVector(side, height * 0.024)
    elbowHint.addScaledVector(frame.forward, -height * 0.12)
    fingerDirection = side.clone().multiplyScalar(-0.55).addScaledVector(frame.up, -0.7).normalize()
    palmNormal = frame.forward.clone()
  } else if (request.target === 'temple') {
    position = head.clone()
      .addScaledVector(side, headRadius * 0.86)
      .addScaledVector(frame.up, headRadius * 0.2)
      .addScaledVector(frame.forward, headRadius * 0.44)
    elbowHint.addScaledVector(frame.up, height * 0.08)
    fingerDirection = frame.up.clone().multiplyScalar(0.72).addScaledVector(frame.forward, 0.3).normalize()
    palmNormal = side.clone().multiplyScalar(-0.92).addScaledVector(frame.forward, -0.15).normalize()
  } else if (request.target === 'chin') {
    position = head.clone()
      .addScaledVector(frame.up, -headRadius * 0.72)
      .addScaledVector(frame.forward, headRadius * 0.86)
      .addScaledVector(side, headRadius * 0.15)
    elbowHint.addScaledVector(frame.up, -height * 0.05)
    fingerDirection = frame.up.clone().multiplyScalar(0.66).addScaledVector(frame.forward, 0.42).normalize()
    palmNormal = frame.forward.clone().multiplyScalar(-0.82).addScaledVector(frame.up, 0.22).normalize()
  } else {
    if (!oppositeHand) return undefined
    position = oppositeHand.clone()
      .addScaledVector(frame.up, height * 0.006)
      .addScaledVector(frame.forward, height * 0.028)
    elbowHint.addScaledVector(frame.up, -height * 0.045)
    fingerDirection = frame.up.clone().multiplyScalar(-0.78).addScaledVector(frame.forward, 0.25).normalize()
    palmNormal = frame.forward.clone().multiplyScalar(-0.7).addScaledVector(side, -0.35).normalize()
  }

  // The curved approach keeps the wrist outside the torso while reaching and releasing.
  position.addScaledVector(frame.forward, height * 0.035 * arc)
  position.addScaledVector(side, height * 0.008 * Math.abs(arc))
  elbowHint.add(position)

  // A hand frame must be physically coherent: the palm normal cannot contain
  // a component along the fingers. Author contact intent first, then project it
  // into an orthonormal frame so wrist twist never has an ambiguous front/back.
  fingerDirection = safeDirection(fingerDirection, frame.up.clone().multiplyScalar(-1))
  palmNormal.addScaledVector(fingerDirection, -palmNormal.dot(fingerDirection))
  palmNormal = safeDirection(palmNormal, frame.forward)

  return {
    position,
    elbowHint,
    fingerDirection,
    palmNormal,
    safetyClear: contactPointIsSafe(vrm, metrics, frame, position, request.target),
  }
}

function setWorldDirection(
  node: THREE.Object3D,
  currentDirection: THREE.Vector3,
  desiredDirection: THREE.Vector3,
  blend: number,
  maximumAngle = Math.PI,
): AppliedQuaternionDelta | undefined {
  if (currentDirection.lengthSq() < EPSILON || desiredDirection.lengthSq() < EPSILON) return undefined
  const before = node.quaternion.clone()
  node.getWorldQuaternion(worldQuaternion)
  const correction = new THREE.Quaternion().setFromUnitVectors(
    currentDirection.normalize(), desiredDirection.normalize(),
  )
  const angle = new THREE.Quaternion().angleTo(correction)
  if (angle > maximumAngle) correction.slerp(new THREE.Quaternion(), 1 - maximumAngle / angle)
  const desiredWorld = correction.multiply(worldQuaternion)
  if (node.parent) node.parent.getWorldQuaternion(parentQuaternion)
  else parentQuaternion.identity()
  inverseParentQuaternion.copy(parentQuaternion).invert()
  const desiredLocal = inverseParentQuaternion.multiply(desiredWorld)
  node.quaternion.slerp(desiredLocal, THREE.MathUtils.clamp(blend, 0, 1))
  node.updateMatrixWorld(true)
  const delta = before.clone().invert().multiply(node.quaternion).normalize()
  return { node, delta }
}

function setWorldHandFrame(
  vrm: VRM,
  side: ArmSide,
  node: THREE.Object3D,
  desiredFinger: THREE.Vector3,
  desiredPalm: THREE.Vector3,
  blend: number,
  maximumAngle = THREE.MathUtils.degToRad(150),
): AppliedQuaternionDelta | undefined {
  const source = measureHandFrame(vrm, side)
  if (!source) return undefined
  const orthonormal = (finger: THREE.Vector3, palm: THREE.Vector3) => {
    const x = safeDirection(finger.clone(), new THREE.Vector3(side === 'left' ? -1 : 1, 0, 0))
    const y = palm.clone().addScaledVector(x, -palm.dot(x))
    y.copy(safeDirection(y, new THREE.Vector3(0, -1, 0)))
    const z = safeDirection(x.clone().cross(y), new THREE.Vector3(0, 0, 1))
    y.copy(z).cross(x).normalize()
    return new THREE.Matrix4().makeBasis(x, y, z)
  }
  const sourceQuaternion = new THREE.Quaternion().setFromRotationMatrix(
    orthonormal(source.fingerDirection, source.palmNormal),
  )
  const targetQuaternion = new THREE.Quaternion().setFromRotationMatrix(
    orthonormal(desiredFinger, desiredPalm),
  )
  const correction = targetQuaternion.multiply(sourceQuaternion.invert()).normalize()
  const angle = new THREE.Quaternion().angleTo(correction)
  if (angle > maximumAngle) correction.slerp(new THREE.Quaternion(), 1 - maximumAngle / angle)
  const before = node.quaternion.clone()
  node.getWorldQuaternion(worldQuaternion)
  const desiredWorld = correction.multiply(worldQuaternion)
  if (node.parent) node.parent.getWorldQuaternion(parentQuaternion)
  else parentQuaternion.identity()
  const desiredLocal = inverseParentQuaternion.copy(parentQuaternion).invert().multiply(desiredWorld)
  node.quaternion.slerp(desiredLocal, THREE.MathUtils.clamp(blend, 0, 1))
  node.updateMatrixWorld(true)
  return { node, delta: before.invert().multiply(node.quaternion).normalize() }
}

export function applyHandPresentation(
  vrm: VRM,
  side: ArmSide,
  presentation: HandPresentation,
  blend: number,
): AppliedQuaternionDelta | undefined {
  const hand = bone(vrm, `${side}Hand` as VRMHumanBoneName)
  const frame = contactFrame(vrm)
  if (!hand || !frame) return undefined
  const sign = side === 'left' ? -1 : 1
  const sideDirection = frame.right.clone().multiplyScalar(sign)
  let finger = frame.up.clone().multiplyScalar(-0.96).addScaledVector(frame.forward, 0.12)
  let palm = sideDirection.clone().multiplyScalar(-0.94).addScaledVector(frame.forward, -0.12)
  if (presentation === 'front_greeting') {
    finger = frame.up.clone()
    palm = frame.forward.clone()
  } else if (presentation === 'open_explain') {
    finger = frame.forward.clone().multiplyScalar(0.72).addScaledVector(sideDirection, 0.42).addScaledVector(frame.up, 0.14)
    palm = frame.up.clone().multiplyScalar(0.82).addScaledVector(frame.forward, 0.32)
  } else if (presentation === 'downward_beat') {
    finger = frame.forward.clone().multiplyScalar(0.48).addScaledVector(frame.up, -0.66).addScaledVector(sideDirection, 0.18)
    palm = sideDirection.clone().multiplyScalar(-0.76).addScaledVector(frame.forward, 0.22)
  }
  return setWorldHandFrame(vrm, side, hand, finger.normalize(), palm.normalize(), blend)
}

function safeDiagnostic(
  request: ArmContactRequest,
  metrics: ContactRigMetrics,
  fallback: ContactDiagnostic['fallback'],
): ContactDiagnostic {
  return {
    side: request.side,
    target: request.target,
    targetWorld: [0, 0, 0],
    reachedWorld: [0, 0, 0],
    error: Number.POSITIVE_INFINITY,
    normalizedError: Number.POSITIVE_INFINITY,
    tolerance: metrics.height * 0.0125,
    reachable: false,
    safetyClear: fallback !== 'unsafe-target',
    palmAlignment: 0,
    fallback,
  }
}

export function applyArmContact(
  vrm: VRM,
  metrics: ContactRigMetrics,
  request: ArmContactRequest,
): { diagnostic: ContactDiagnostic; deltas: AppliedQuaternionDelta[] } {
  const chain = armChain(vrm, request.side)
  const target = buildTarget(vrm, metrics, request)
  if (!chain || !target) {
    return { diagnostic: safeDiagnostic(request, metrics, 'missing-arm-chain'), deltas: [] }
  }
  if (!target.safetyClear) {
    return { diagnostic: safeDiagnostic(request, metrics, 'unsafe-target'), deltas: [] }
  }

  vrm.scene.updateMatrixWorld(true)
  const shoulder = chain.upper.getWorldPosition(new THREE.Vector3())
  const elbow = chain.lower.getWorldPosition(new THREE.Vector3())
  const wrist = chain.hand.getWorldPosition(new THREE.Vector3())
  const upperLength = Math.max(EPSILON, shoulder.distanceTo(elbow))
  const lowerLength = Math.max(EPSILON, elbow.distanceTo(wrist))
  const toTarget = target.position.clone().sub(shoulder)
  const requestedDistance = toTarget.length()
  const minimumReach = Math.abs(upperLength - lowerLength) + metrics.height * 0.003
  const maximumReach = (upperLength + lowerLength) * 0.985
  const reachable = requestedDistance >= minimumReach && requestedDistance <= maximumReach
  const solvedDistance = THREE.MathUtils.clamp(requestedDistance, minimumReach, maximumReach)
  const direction = safeDirection(toTarget, new THREE.Vector3(0, -1, 0))
  const solvedTarget = shoulder.clone().addScaledVector(direction, solvedDistance)
  const hint = target.elbowHint.clone().sub(shoulder)
  hint.addScaledVector(direction, -hint.dot(direction))
  const bend = safeDirection(hint, new THREE.Vector3(request.side === 'left' ? -1 : 1, 0, 1))
  const cosine = THREE.MathUtils.clamp(
    (upperLength * upperLength + solvedDistance * solvedDistance - lowerLength * lowerLength)
      / (2 * upperLength * solvedDistance),
    -1,
    1,
  )
  const along = upperLength * cosine
  const outward = upperLength * Math.sqrt(Math.max(0, 1 - cosine * cosine))
  const desiredElbow = shoulder.clone().addScaledVector(direction, along).addScaledVector(bend, outward)
  const deltas: AppliedQuaternionDelta[] = []

  const upperDelta = setWorldDirection(
    chain.upper,
    elbow.clone().sub(shoulder),
    desiredElbow.clone().sub(shoulder),
    request.blend,
    THREE.MathUtils.degToRad(150),
  )
  if (upperDelta) deltas.push(upperDelta)
  vrm.scene.updateMatrixWorld(true)
  const movedElbow = chain.lower.getWorldPosition(new THREE.Vector3())
  const movedWrist = chain.hand.getWorldPosition(new THREE.Vector3())
  const lowerDelta = setWorldDirection(
    chain.lower,
    movedWrist.clone().sub(movedElbow),
    solvedTarget.clone().sub(movedElbow),
    request.blend,
    THREE.MathUtils.degToRad(165),
  )
  if (lowerDelta) deltas.push(lowerDelta)
  vrm.scene.updateMatrixWorld(true)

  if (chain.finger) {
    // Wrist orientation settles late in the reach: keep the early approach
    // relaxed, then fully resolve palm front/back as contact is established.
    const handFrameBlend = THREE.MathUtils.smoothstep(request.blend, 0, 0.8)
    const handDelta = setWorldHandFrame(
      vrm,
      request.side,
      chain.hand,
      target.fingerDirection,
      target.palmNormal,
      handFrameBlend,
    )
    if (handDelta) deltas.push(handDelta)
    vrm.scene.updateMatrixWorld(true)
  }

  const reached = chain.hand.getWorldPosition(worldPosition).clone()
  const error = reached.distanceTo(target.position)
  const tolerance = metrics.height * 0.0125
  const frame = contactFrame(vrm)
  const reachedIsSafe = Boolean(frame && contactPointIsSafe(vrm, metrics, frame, reached, request.target))
  if (!reachedIsSafe) {
    for (const { node, delta } of [...deltas].reverse()) {
      node.quaternion.multiply(delta.clone().invert()).normalize()
      node.updateMatrixWorld(true)
    }
    return {
      diagnostic: {
        side: request.side,
        target: request.target,
        targetWorld: target.position.toArray(),
        reachedWorld: reached.toArray(),
        error,
        normalizedError: error / metrics.height,
        tolerance,
        reachable,
        safetyClear: false,
        palmAlignment: 0,
        fallback: 'unsafe-target',
      },
      deltas: [],
    }
  }
  return {
    diagnostic: {
      side: request.side,
      target: request.target,
      targetWorld: target.position.toArray(),
      reachedWorld: reached.toArray(),
      error,
      normalizedError: error / metrics.height,
      tolerance,
      reachable,
      safetyClear: reachedIsSafe,
      palmAlignment: measureHandFrame(vrm, request.side)?.palmNormal.dot(target.palmNormal) ?? 0,
      fallback: reachable && error <= tolerance ? 'none' : 'near-contact-unreachable',
    },
    deltas,
  }
}

export function contactTargetPreview(
  vrm: VRM,
  metrics: ContactRigMetrics,
  request: ArmContactRequest,
): { position: THREE.Vector3; safetyClear: boolean } | undefined {
  const target = buildTarget(vrm, metrics, request)
  return target ? { position: target.position.clone(), safetyClear: target.safetyClear } : undefined
}
