import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { VRMHumanBoneList, type VRM, type VRMHumanBoneName } from '@pixiv/three-vrm'
import {
  BODY_GESTURE_NAMES,
  BODY_GESTURE_REGISTRY,
  BODY_LANGUAGE_CONFIG,
  CONTACT_FIDGET_NAMES,
  EmbodiedBodyLanguageController,
  HAND_SHAPE_NAMES,
  POSE_REVIEW_SEQUENCE,
  STANDING_POSE_NAMES,
  type BodyGestureName,
  type BodyGestureRequest,
  type StandingPosture,
} from '../src/avatar/body-language.ts'
import {
  applyArmContact, applyHandPresentation, calibrateContactRig, contactTargetPreview,
  measureHandFrame,
  type ArmSide, type ContactTargetName,
} from '../src/avatar/contact-pose.ts'

const FULL_BONES: VRMHumanBoneName[] = [
  'hips', 'spine', 'chest', 'upperChest', 'neck', 'head',
  'leftEye', 'rightEye', 'jaw',
  'leftShoulder', 'rightShoulder',
  'leftUpperArm', 'rightUpperArm', 'leftLowerArm', 'rightLowerArm',
  'leftHand', 'rightHand',
  'leftUpperLeg', 'rightUpperLeg', 'leftLowerLeg', 'rightLowerLeg',
  'leftFoot', 'rightFoot',
  'leftToes', 'rightToes',
  'leftThumbMetacarpal', 'rightThumbMetacarpal',
  'leftThumbProximal', 'rightThumbProximal', 'leftThumbDistal', 'rightThumbDistal',
  'leftIndexProximal', 'rightIndexProximal', 'leftIndexIntermediate', 'rightIndexIntermediate', 'leftIndexDistal', 'rightIndexDistal',
  'leftMiddleProximal', 'rightMiddleProximal', 'leftMiddleIntermediate', 'rightMiddleIntermediate', 'leftMiddleDistal', 'rightMiddleDistal',
  'leftRingProximal', 'rightRingProximal', 'leftRingIntermediate', 'rightRingIntermediate', 'leftRingDistal', 'rightRingDistal',
  'leftLittleProximal', 'rightLittleProximal', 'leftLittleIntermediate', 'rightLittleIntermediate', 'leftLittleDistal', 'rightLittleDistal',
]

interface RigHarness {
  vrm: VRM
  root: THREE.Object3D
  nodes: Map<VRMHumanBoneName, THREE.Object3D>
  expressionWrites: string[]
}

function createRig(bones: VRMHumanBoneName[] = FULL_BONES, lookAt = true): RigHarness {
  const root = new THREE.Object3D()
  root.name = 'avatar-root'
  const nodes = new Map<VRMHumanBoneName, THREE.Object3D>()
  for (const name of bones) {
    const node = new THREE.Object3D()
    node.name = name
    nodes.set(name, node)
    root.add(node)
  }
  const expressionWrites: string[] = []
  const vrm = {
    scene: root,
    humanoid: {
      getNormalizedBoneNode(name: VRMHumanBoneName) { return nodes.get(name) ?? null },
    },
    lookAt: lookAt ? { target: undefined, autoUpdate: true } : undefined,
    expressionManager: {
      expressions: [{ expressionName: 'blink' }, { expressionName: 'aa' }],
      setValue(name: string) { expressionWrites.push(name) },
    },
  } as unknown as VRM
  return { vrm, root, nodes, expressionWrites }
}

function createProportionalRig(heightScale = 1, widthScale = 1): RigHarness {
  const root = new THREE.Object3D()
  root.name = 'avatar-root'
  const nodes = new Map<VRMHumanBoneName, THREE.Object3D>()
  const add = (
    name: VRMHumanBoneName,
    parent: THREE.Object3D,
    position: [number, number, number],
  ) => {
    const node = new THREE.Object3D()
    node.name = name
    node.position.set(position[0] * widthScale, position[1] * heightScale, position[2] * widthScale)
    parent.add(node)
    nodes.set(name, node)
    return node
  }
  const hips = add('hips', root, [0, 0.9, 0])
  const spine = add('spine', hips, [0, 0.06, 0])
  const chest = add('chest', spine, [0, 0.11, 0])
  const upperChest = add('upperChest', chest, [0, 0.1, 0])
  const neck = add('neck', upperChest, [0, 0.12, 0.02])
  add('head', neck, [0, 0.075, 0])
  for (const side of ['left', 'right'] as const) {
    // Match the actual normalized Sample B orientation after rotateVRM0:
    // the avatar faces +Z, so anatomical left is +X and right is -X.
    const sign = side === 'left' ? 1 : -1
    const shoulder = add(`${side}Shoulder`, upperChest, [0.03 * sign, 0.07, 0])
    const upper = add(`${side}UpperArm`, shoulder, [0.075 * sign, 0, 0])
    const lower = add(`${side}LowerArm`, upper, [0.245 * sign, 0, 0])
    const hand = add(`${side}Hand`, lower, [0.22 * sign, 0, 0])
    for (const finger of ['Thumb', 'Index', 'Middle', 'Ring', 'Little'] as const) {
      const fingerSpread = finger === 'Thumb' ? 0.022
        : finger === 'Index' ? 0.012
          : finger === 'Middle' ? 0 : finger === 'Ring' ? -0.012 : -0.023
      const firstName = finger === 'Thumb' ? `${side}ThumbMetacarpal` : `${side}${finger}Proximal`
      const first = add(firstName as VRMHumanBoneName, hand, [0.045 * sign, 0, fingerSpread])
      const middleName = finger === 'Thumb' ? `${side}ThumbProximal` : `${side}${finger}Intermediate`
      const middle = add(middleName as VRMHumanBoneName, first, [0.018 * sign, 0, 0])
      const distalName = `${side}${finger}Distal`
      add(distalName as VRMHumanBoneName, middle, [0.014 * sign, 0, 0])
    }
    const upperLeg = add(`${side}UpperLeg`, hips, [0.068 * sign, -0.04, 0])
    const lowerLeg = add(`${side}LowerLeg`, upperLeg, [0, -0.34, 0.008])
    add(`${side}Foot`, lowerLeg, [0, -0.38, 0.025])
  }
  root.updateMatrixWorld(true)
  const expressionWrites: string[] = []
  const vrm = {
    scene: root,
    humanoid: {
      getNormalizedBoneNode(name: VRMHumanBoneName) { return nodes.get(name) ?? null },
    },
    lookAt: { target: undefined, autoUpdate: true },
    expressionManager: {
      expressions: [{ expressionName: 'blink' }, { expressionName: 'aa' }],
      setValue(name: string) { expressionWrites.push(name) },
    },
  } as unknown as VRM
  return { vrm, root, nodes, expressionWrites }
}

function attach(seed: number, rig = createRig()) {
  const controller = new EmbodiedBodyLanguageController(seed)
  controller.attach(rig.vrm)
  return { controller, rig }
}

function advance(controller: EmbodiedBodyLanguageController, rig: RigHarness, elapsed: number): void {
  controller.beginFrame(rig.vrm)
  controller.update(rig.vrm, elapsed)
}

function request(name: BodyGestureName, overrides: Partial<BodyGestureRequest> = {}): BodyGestureRequest {
  return {
    name, intensity: 0.7, speed: 1, source: 'semantic', timestampMs: 0,
    sessionId: 'session-a', turnId: 'turn-a', generationId: 'generation-a',
    ...overrides,
  }
}

test('registry exposes exactly six complete bounded gesture specifications', () => {
  assert.deepEqual(BODY_GESTURE_NAMES, [
    'greeting', 'nod', 'head_shake', 'explain', 'emphasize', 'thinking',
  ])
  assert.deepEqual(Object.keys(BODY_GESTURE_REGISTRY).sort(), [...BODY_GESTURE_NAMES].sort())
  for (const name of BODY_GESTURE_NAMES) {
    const spec = BODY_GESTURE_REGISTRY[name]
    assert.ok(spec.priority > 0)
    assert.ok(spec.durationSeconds > spec.blendInSeconds + spec.blendOutSeconds)
    assert.ok(spec.interruptibleAfterSeconds >= 0)
    assert.ok(spec.cooldownSeconds > 0)
    assert.equal(spec.exclusiveGroup, 'full-body')
    assert.ok(spec.ownedChannels.length > 0)
    assert.ok(spec.allowedStates.length > 0)
    assert.ok(spec.fallback.length > 0)
  }
})

test('standing posture, sway, and fidget schedules are seeded and event-boundary deterministic', () => {
  const first = attach(0x12345678)
  const second = attach(0x12345678)
  const different = attach(0x87654321)
  assert.deepEqual(first.controller.diagnostics().nextEvents, second.controller.diagnostics().nextEvents)
  assert.notDeepEqual(first.controller.diagnostics().nextEvents, different.controller.diagnostics().nextEvents)
  const decisions = first.controller.diagnostics().prngDecisions
  for (let elapsed = 0; elapsed <= 2; elapsed += 0.05) {
    advance(first.controller, first.rig, elapsed)
    advance(second.controller, second.rig, elapsed)
  }
  assert.equal(first.controller.diagnostics().prngDecisions, decisions)

  for (let elapsed = 2.05; elapsed <= 420; elapsed += 0.1) {
    advance(first.controller, first.rig, elapsed)
    advance(second.controller, second.rig, elapsed)
  }
  const firstEvidence = first.controller.diagnostics()
  const secondEvidence = second.controller.diagnostics()
  assert.deepEqual(firstEvidence.postureHistory, secondEvidence.postureHistory)
  assert.deepEqual(firstEvidence.fidgetHistory, secondEvidence.fidgetHistory)
  assert.equal(firstEvidence.prngDecisions, secondEvidence.prngDecisions)
  assert.ok(new Set(firstEvidence.postureHistory).size >= 3)
  assert.ok(new Set(firstEvidence.fidgetHistory).size >= 2)
  for (let index = 1; index < firstEvidence.postureHistory.length; index += 1) {
    assert.notEqual(firstEvidence.postureHistory[index], firstEvidence.postureHistory[index - 1])
  }
})

test('long simulation stays bounded, drift-free, and isolated from root, feet translation, camera, and expressions', () => {
  const { controller, rig } = attach(0x0badc0de)
  const rootPosition = rig.root.position.clone()
  const rootQuaternion = rig.root.quaternion.clone()
  const rootScale = rig.root.scale.clone()
  const footPositions = [
    rig.nodes.get('leftFoot')!.position.clone(), rig.nodes.get('rightFoot')!.position.clone(),
  ]
  const camera = new THREE.PerspectiveCamera()
  camera.position.set(0, 1.3, 3.2)
  const cameraPosition = camera.position.clone()
  const cameraQuaternion = camera.quaternion.clone()

  for (let elapsed = 0; elapsed <= 600; elapsed += 0.1) advance(controller, rig, elapsed)
  const evidence = controller.diagnostics()
  assert.ok(evidence.maximumAppliedRotation <= THREE.MathUtils.degToRad(75) + 1e-10)
  assert.ok(evidence.maximumAppliedPosition <= 1.6 * 0.012 + 1e-10)
  assert.deepEqual(rig.root.position.toArray(), rootPosition.toArray())
  assert.deepEqual(rig.root.quaternion.toArray(), rootQuaternion.toArray())
  assert.deepEqual(rig.root.scale.toArray(), rootScale.toArray())
  assert.deepEqual(rig.nodes.get('leftFoot')!.position.toArray(), footPositions[0].toArray())
  assert.deepEqual(rig.nodes.get('rightFoot')!.position.toArray(), footPositions[1].toArray())
  assert.deepEqual(camera.position.toArray(), cameraPosition.toArray())
  assert.deepEqual(camera.quaternion.toArray(), cameraQuaternion.toArray())
  assert.deepEqual(rig.expressionWrites, [])

  controller.beginFrame(rig.vrm)
  for (const node of rig.nodes.values()) {
    assert.ok(Math.abs(node.rotation.x) < 1e-9)
    assert.ok(Math.abs(node.rotation.y) < 1e-9)
    assert.ok(Math.abs(node.rotation.z) < 1e-9)
  }
})

test('attentive posture and six gestures produce bounded full-body motion with deterministic variants', () => {
  const { controller, rig } = attach(77)
  controller.updateLifecycle({ sessionId: 'session-a', turnId: 'turn-a', generationId: 'generation-a' })
  controller.setState('LISTENING')
  advance(controller, rig, 0)
  advance(controller, rig, 1)
  assert.notEqual(rig.nodes.get('spine')!.rotation.x, 0)

  const states = {
    greeting: 'LISTENING', nod: 'LISTENING', head_shake: 'LISTENING',
    explain: 'SPEAKING', emphasize: 'SPEAKING', thinking: 'THINKING',
  } as const
  for (const name of BODY_GESTURE_NAMES) {
    const gestureHarness = attach(77)
    gestureHarness.controller.updateLifecycle({
      sessionId: 'session-a', turnId: 'turn-a', generationId: 'generation-a',
    })
    gestureHarness.controller.setState(states[name])
    advance(gestureHarness.controller, gestureHarness.rig, 0)
    assert.equal(gestureHarness.controller.requestGesture(request(name)), true, name)
    const duration = BODY_GESTURE_REGISTRY[name].durationSeconds
    advance(gestureHarness.controller, gestureHarness.rig, duration * 0.2)
    const maximum = Math.max(...[...gestureHarness.rig.nodes.values()].flatMap((node) => [
      Math.abs(node.rotation.x), Math.abs(node.rotation.y), Math.abs(node.rotation.z),
    ]))
    assert.ok(maximum > THREE.MathUtils.degToRad(2), name)
  }
})

test('arbitration enforces priority, protected spans, exclusive ownership, bounded queue, cooldown, and stale rejection', () => {
  const { controller, rig } = attach(91)
  controller.updateLifecycle({ sessionId: 'session-a', turnId: 'turn-a', generationId: 'generation-a' })
  controller.setState('SPEAKING')
  advance(controller, rig, 0)
  assert.equal(controller.requestGesture(request('explain')), true)
  assert.equal(controller.diagnostics().activeGesture, 'explain')
  assert.equal(controller.requestGesture(request('emphasize')), true)
  assert.equal(controller.diagnostics().queueDepth, 1, 'protected span queues higher priority')
  advance(controller, rig, 0.4)
  assert.equal(controller.requestGesture(request('head_shake')), true)
  assert.equal(controller.diagnostics().activeGesture, 'head_shake', 'higher priority interrupts after protected span')
  assert.ok(controller.diagnostics().queueDepth <= BODY_LANGUAGE_CONFIG.queueLimit)
  assert.equal(controller.requestGesture(request('nod')), true)
  assert.equal(controller.requestGesture(request('greeting')), false, 'queue is bounded')

  controller.cancel('barge-in')
  assert.equal(controller.diagnostics().queueDepth, 0)
  controller.updateLifecycle({ turnId: 'turn-b', generationId: 'generation-b' })
  assert.equal(controller.requestGesture(request('explain')), false)
  assert.equal(controller.diagnostics().staleRequests, 1)
  assert.equal(controller.requestGesture(request('unknown' as BodyGestureName, {
    turnId: 'turn-b', generationId: 'generation-b',
  })), false)
})

test('intensity and speed change bounded output while invalid values are rejected and cooldowns hold', () => {
  const low = attach(17)
  const high = attach(17)
  const lifecycle = { sessionId: 'session-a', turnId: 'turn-a', generationId: 'generation-a' }
  for (const harness of [low, high]) {
    harness.controller.updateLifecycle(lifecycle)
    harness.controller.setState('LISTENING')
    advance(harness.controller, harness.rig, 0)
  }
  assert.equal(low.controller.requestGesture(request('nod', { intensity: 0.25 })), true)
  assert.equal(high.controller.requestGesture(request('nod', { intensity: 1 })), true)
  advance(low.controller, low.rig, 0.25)
  advance(high.controller, high.rig, 0.25)
  assert.ok(Math.abs(high.rig.nodes.get('head')!.rotation.x) > Math.abs(low.rig.nodes.get('head')!.rotation.x))
  assert.equal(low.controller.requestGesture(request('nod', { intensity: Number.NaN })), false)
  assert.equal(low.controller.requestGesture(request('nod', { speed: Number.POSITIVE_INFINITY })), false)

  const fast = attach(18)
  const slow = attach(18)
  for (const harness of [fast, slow]) {
    harness.controller.updateLifecycle(lifecycle)
    harness.controller.setState('LISTENING')
    advance(harness.controller, harness.rig, 0)
  }
  fast.controller.requestGesture(request('nod', { speed: 1.5 }))
  slow.controller.requestGesture(request('nod', { speed: 0.6 }))
  advance(fast.controller, fast.rig, 1)
  advance(slow.controller, slow.rig, 1)
  assert.equal(fast.controller.diagnostics().activeGesture, null)
  assert.equal(slow.controller.diagnostics().activeGesture, 'nod')
  assert.equal(fast.controller.requestGesture(request('nod')), false, 'completed gesture remains in cooldown')
})

test('real-state fallback invokes one greeting, delayed thinking, bounded listening nod, and playback-driven speaking gestures', () => {
  const { controller, rig } = attach(123)
  const lifecycle = { sessionId: 'session-a', turnId: 'turn-a', generationId: 'generation-a' }
  controller.setState('LISTENING', lifecycle)
  assert.equal(controller.activateConversation(lifecycle), true)
  assert.equal(controller.activateConversation(lifecycle), false)
  assert.equal(controller.diagnostics().activeGesture, 'greeting')
  controller.cancel('test')

  controller.setState('THINKING', lifecycle)
  advance(controller, rig, 0)
  advance(controller, rig, BODY_LANGUAGE_CONFIG.thinkingDelaySeconds - 0.05)
  assert.equal(controller.diagnostics().activeGesture, null)
  advance(controller, rig, BODY_LANGUAGE_CONFIG.thinkingDelaySeconds + 0.05)
  assert.equal(controller.diagnostics().activeGesture, 'thinking')
  advance(controller, rig, BODY_LANGUAGE_CONFIG.thinkingDelaySeconds + 0.2)
  assert.equal(controller.diagnostics().activeGesture, 'thinking')

  controller.setSpokenTextLength('turn-a', 120)
  controller.playbackStarted('turn-a', lifecycle)
  assert.equal(controller.diagnostics().state, 'SPEAKING')
  assert.equal(controller.diagnostics().activeGesture, 'explain')
  const queueBefore = controller.diagnostics().queueDepth
  controller.setSpokenTextLength('turn-a', 120)
  assert.equal(controller.diagnostics().queueDepth, queueBefore)
  controller.playbackEnded('turn-a')
  assert.equal(controller.diagnostics().state, 'LISTENING')

  controller.setSpokenTextLength('turn-short', 4)
  controller.playbackStarted('turn-short', { sessionId: 'session-a', turnId: 'turn-short' })
  assert.notEqual(controller.diagnostics().activeGesture, 'explain')
})

test('cancellation, generation replacement, disposal, and model replacement prevent stale revival', () => {
  const oldRig = createRig()
  const controller = new EmbodiedBodyLanguageController(456)
  controller.attach(oldRig.vrm)
  const oldLifecycle = { sessionId: 'session-a', turnId: 'turn-a', generationId: 'generation-a' }
  controller.setState('SPEAKING', oldLifecycle)
  assert.equal(controller.requestGesture(request('explain')), true)
  advance(controller, oldRig, 0)
  advance(controller, oldRig, 0.7)
  controller.setState('INTERRUPTED', oldLifecycle)
  assert.equal(controller.diagnostics().activeGesture, null)
  assert.equal(controller.diagnostics().queueDepth, 0)
  controller.updateLifecycle({ turnId: 'turn-b', generationId: 'generation-b' })
  assert.equal(controller.requestGesture(request('emphasize')), false)

  const replacement = createRig()
  controller.attach(replacement.vrm)
  controller.beginFrame(oldRig.vrm)
  controller.update(oldRig.vrm, 10)
  for (const node of oldRig.nodes.values()) {
    assert.ok(Math.abs(node.rotation.x) < 1e-9)
    assert.ok(Math.abs(node.rotation.y) < 1e-9)
    assert.ok(Math.abs(node.rotation.z) < 1e-9)
  }
  controller.dispose()
  const replacementBefore = [...replacement.nodes.values()].map((node) => node.rotation.toArray())
  controller.update(replacement.vrm, 20)
  assert.deepEqual([...replacement.nodes.values()].map((node) => node.rotation.toArray()), replacementBefore)
  assert.equal(controller.diagnostics().disposed, true)
})

test('missing optional bones, hands, feet, and look-at degrade to safe no-ops', () => {
  const rig = createRig(['hips', 'spine', 'head'], false)
  const controller = new EmbodiedBodyLanguageController(789)
  controller.attach(rig.vrm)
  controller.setState('LISTENING', { sessionId: 'session-a' })
  controller.activateConversation({ sessionId: 'session-a' })
  for (let elapsed = 0; elapsed <= 180; elapsed += 0.2) advance(controller, rig, elapsed)
  const capabilities = controller.diagnostics().capabilities
  assert.equal(capabilities.hands, false)
  assert.equal(capabilities.feet, false)
  assert.equal(capabilities.gaze, false)
  for (const node of rig.nodes.values()) {
    assert.ok(Number.isFinite(node.rotation.x))
    assert.ok(Number.isFinite(node.rotation.y))
    assert.ok(Number.isFinite(node.rotation.z))
  }
})

test('disabling and re-enabling body motion blends through neutral without persistent offsets', () => {
  const { controller, rig } = attach(321)
  controller.setState('LISTENING', { sessionId: 'session-a' })
  advance(controller, rig, 0)
  advance(controller, rig, 1)
  const initial = Math.abs(rig.nodes.get('spine')!.rotation.x)
  assert.ok(initial > 0)
  controller.setEnabled(false)
  advance(controller, rig, 1.1)
  const duringRelease = Math.abs(rig.nodes.get('spine')!.rotation.x)
  assert.ok(duringRelease < initial)
  for (let elapsed = 1.2; elapsed <= 1.8; elapsed += 0.1) advance(controller, rig, elapsed)
  assert.ok(Math.abs(rig.nodes.get('spine')!.rotation.x) < 1e-9)
  controller.setEnabled(true)
  for (let elapsed = 1.9; elapsed <= 2.5; elapsed += 0.1) advance(controller, rig, elapsed)
  assert.ok(Math.abs(rig.nodes.get('spine')!.rotation.x) > 0)
})

test('authored repertoire contains every required pose, contact fidget, hand shape, and only six semantic gestures', () => {
  assert.deepEqual(STANDING_POSE_NAMES, [
    'soft_neutral', 'contrapposto_left', 'contrapposto_right',
    'hands_clasped_front', 'wrist_hold_front_left', 'wrist_hold_front_right',
    'hands_behind_back', 'hand_on_hip_left', 'hand_on_hip_right',
    'hands_on_hips', 'attentive_forward',
  ])
  assert.deepEqual(CONTACT_FIDGET_NAMES, [
    'head_scratch_left', 'head_scratch_right', 'chin_touch_left', 'chin_touch_right',
    'sleeve_or_wrist_adjust_left', 'sleeve_or_wrist_adjust_right', 'shoulder_neck_release',
  ])
  assert.deepEqual(HAND_SHAPE_NAMES, [
    'relaxed_curve', 'light_cup', 'wrist_hold', 'palm_on_hip',
    'scratch', 'open_explain', 'soft_fist',
  ])
  assert.equal(new Set(POSE_REVIEW_SEQUENCE).size, POSE_REVIEW_SEQUENCE.length)
  assert.deepEqual(BODY_GESTURE_NAMES, ['greeting', 'nod', 'head_shake', 'explain', 'emphasize', 'thinking'])
})

test('left and right palm presentation preserves front/back orientation instead of only aiming the fingers', () => {
  for (const side of ['left', 'right'] as const) {
    const greetingRig = createProportionalRig()
    const applied = applyHandPresentation(greetingRig.vrm, side, 'front_greeting', 1)
    assert.ok(applied, `${side} greeting hand presentation is available`)
    const greeting = measureHandFrame(greetingRig.vrm, side)
    assert.ok(greeting)
    assert.ok(greeting!.fingerDirection.dot(new THREE.Vector3(0, 1, 0)) > 0.99, `${side} fingers point up: ${greeting!.fingerDirection.toArray()}`)
    assert.ok(greeting!.palmNormal.dot(new THREE.Vector3(0, 0, 1)) > 0.99, `${side} palm faces front: ${greeting!.palmNormal.toArray()}`)

    const relaxedRig = createProportionalRig()
    applyHandPresentation(relaxedRig.vrm, side, 'inward_relaxed', 1)
    const relaxed = measureHandFrame(relaxedRig.vrm, side)
    assert.ok(relaxed)
    const expectedInward = new THREE.Vector3(side === 'left' ? -1 : 1, 0, 0)
    assert.ok(relaxed!.palmNormal.dot(expectedInward) > 0.9, `${side} relaxed palm faces inward`)
  }
})

test('mirrored finger curls bend toward each palm rather than toward the back of the hand', () => {
  const rig = createProportionalRig()
  const controller = new EmbodiedBodyLanguageController(0xface)
  controller.configureReview(true, 'soft_neutral')
  controller.attach(rig.vrm)
  advance(controller, rig, 1)
  assert.ok(rig.nodes.get('leftIndexProximal')!.rotation.z > 0, 'left fingers use positive-Z palm curl')
  assert.ok(rig.nodes.get('rightIndexProximal')!.rotation.z < 0, 'right fingers use negative-Z palm curl')
})

test('all contact anchors use anatomical front/back after VRM 0 normalization', () => {
  const rig = createProportionalRig()
  const metrics = calibrateContactRig(rig.vrm)
  const hipsZ = rig.nodes.get('hips')!.getWorldPosition(new THREE.Vector3()).z
  for (const target of ['waist', 'clasp', 'temple', 'chin'] as ContactTargetName[]) {
    for (const side of ['left', 'right'] as const) {
      const preview = contactTargetPreview(rig.vrm, metrics, { side, target, blend: 1 })
      assert.ok(preview, `${side} ${target}`)
      assert.ok(preview!.position.z > hipsZ, `${side} ${target} is in front of the avatar`)
    }
  }
  for (const side of ['left', 'right'] as const) {
    const lumbar = contactTargetPreview(rig.vrm, metrics, { side, target: 'lumbar', blend: 1 })
    assert.ok(lumbar)
    assert.ok(lumbar!.position.z < hipsZ, `${side} lumbar is behind the avatar`)
  }
})

test('review poses 4 through 7 place both complete arm chains on the intended front or back side', () => {
  for (const pose of ['hands_clasped_front', 'wrist_hold_front_left', 'wrist_hold_front_right'] as const) {
    const rig = createProportionalRig()
    const controller = new EmbodiedBodyLanguageController(0x4700)
    controller.configureReview(true, pose)
    controller.attach(rig.vrm)
    advance(controller, rig, 1)
    const hipsZ = rig.nodes.get('hips')!.getWorldPosition(new THREE.Vector3()).z
    for (const side of ['left', 'right'] as const) {
      const elbowZ = rig.nodes.get(`${side}LowerArm` as VRMHumanBoneName)!.getWorldPosition(new THREE.Vector3()).z
      const handZ = rig.nodes.get(`${side}Hand` as VRMHumanBoneName)!.getWorldPosition(new THREE.Vector3()).z
      assert.ok(elbowZ > hipsZ, `${pose} ${side} elbow is in front`)
      assert.ok(handZ > hipsZ, `${pose} ${side} hand is in front`)
    }
  }

  const rig = createProportionalRig()
  const controller = new EmbodiedBodyLanguageController(0x4700)
  controller.configureReview(true, 'hands_behind_back')
  controller.attach(rig.vrm)
  advance(controller, rig, 1)
  const hipsZ = rig.nodes.get('hips')!.getWorldPosition(new THREE.Vector3()).z
  for (const side of ['left', 'right'] as const) {
    const elbowZ = rig.nodes.get(`${side}LowerArm` as VRMHumanBoneName)!.getWorldPosition(new THREE.Vector3()).z
    const handZ = rig.nodes.get(`${side}Hand` as VRMHumanBoneName)!.getWorldPosition(new THREE.Vector3()).z
    assert.ok(elbowZ < hipsZ, `${side} elbow is behind`)
    assert.ok(handZ < hipsZ, `${side} hand is behind`)
  }
})

test('poses 8 through 10 put the palm on the lateral upper hip with elbows outside and behind', () => {
  const cases: ReadonlyArray<readonly [StandingPosture, readonly ArmSide[]]> = [
    ['hand_on_hip_left', ['left']],
    ['hand_on_hip_right', ['right']],
    ['hands_on_hips', ['left', 'right']],
  ]
  for (const [pose, activeSides] of cases) {
    const rig = createProportionalRig()
    const metrics = calibrateContactRig(rig.vrm)
    const controller = new EmbodiedBodyLanguageController(0x8a10)
    controller.configureReview(true, pose)
    controller.attach(rig.vrm)
    advance(controller, rig, 1)
    const hips = rig.nodes.get('hips')!.getWorldPosition(new THREE.Vector3())
    for (const side of activeSides) {
      const wrist = rig.nodes.get(`${side}Hand` as VRMHumanBoneName)!.getWorldPosition(new THREE.Vector3())
      const elbow = rig.nodes.get(`${side}LowerArm` as VRMHumanBoneName)!.getWorldPosition(new THREE.Vector3())
      const palm = ['Index', 'Middle', 'Ring', 'Little'].reduce(
        (sum, finger) => sum.add(rig.nodes.get(`${side}${finger}Proximal` as VRMHumanBoneName)!.getWorldPosition(new THREE.Vector3())),
        new THREE.Vector3(),
      ).multiplyScalar(0.25)
      const sideSign = side === 'left' ? 1 : -1
      assert.ok((palm.x - hips.x) * sideSign > metrics.hipWidth * 0.9, `${pose} ${side} palm reaches lateral hip`)
      assert.ok(Math.abs(palm.z - hips.z) < metrics.height * 0.04, `${pose} ${side} palm follows side surface`)
      assert.ok(palm.y > hips.y + metrics.height * 0.015, `${pose} ${side} palm is above hip joint`)
      assert.ok(palm.y < hips.y + metrics.height * 0.12, `${pose} ${side} palm is not on abdomen`)
      assert.ok(Math.abs(elbow.x - hips.x) > Math.abs(wrist.x - hips.x), `${pose} ${side} elbow stays outside silhouette`)
      assert.ok(elbow.z < wrist.z, `${pose} ${side} elbow leans behind wrist`)
    }
  }
})

test('every contact-bearing pose, fidget, and gesture keeps target and palm on the authored side', () => {
  for (const entry of POSE_REVIEW_SEQUENCE) {
    const rig = createProportionalRig()
    const controller = new EmbodiedBodyLanguageController(0x4a11)
    controller.configureReview(true, entry)
    controller.attach(rig.vrm)
    advance(controller, rig, 1)
    const hipsZ = rig.nodes.get('hips')!.getWorldPosition(new THREE.Vector3()).z
    for (const contact of controller.reviewEvidence().contacts) {
      const targetZ = contact.targetWorld[2]
      if (contact.target === 'lumbar') assert.ok(targetZ < hipsZ, `${entry} ${contact.side} stays behind`)
      else assert.ok(targetZ > hipsZ, `${entry} ${contact.side} stays in front`)
      assert.ok(contact.palmAlignment > 0.5, `${entry} ${contact.side} palm alignment ${contact.palmAlignment}`)
    }
  }
})

test('contact anchors scale with short-wide and tall-narrow proportions and arm reach uses deliberate elbow hints', () => {
  for (const [heightScale, widthScale] of [[0.82, 1.2], [1.24, 0.82]] as const) {
    for (const target of ['waist', 'clasp', 'lumbar', 'temple', 'chin'] as ContactTargetName[]) {
      const rig = createProportionalRig(heightScale, widthScale)
      const metrics = calibrateContactRig(rig.vrm)
      const preview = contactTargetPreview(rig.vrm, metrics, {
        side: 'left', target, blend: 1,
      })
      assert.ok(preview, target)
      assert.equal(preview!.safetyClear, true, target)
      const beforeRoot = rig.root.position.clone()
      const beforeFoot = rig.nodes.get('leftFoot')!.position.clone()
      const result = applyArmContact(rig.vrm, metrics, { side: 'left', target, blend: 1 })
      assert.notEqual(result.diagnostic.fallback, 'missing-arm-chain', target)
      assert.equal(result.diagnostic.safetyClear, true, target)
      assert.ok(result.diagnostic.palmAlignment > 0.5, `${target} palm alignment: ${result.diagnostic.palmAlignment}`)
      if (result.diagnostic.reachable) {
        assert.ok(result.diagnostic.error <= result.diagnostic.tolerance, `${target}: ${result.diagnostic.error}`)
      } else {
        assert.equal(result.diagnostic.fallback, 'near-contact-unreachable')
        assert.ok(result.diagnostic.normalizedError < 0.18, `${target}: ${result.diagnostic.normalizedError}`)
      }
      assert.ok(Math.abs(rig.nodes.get('leftLowerArm')!.position.x) > 0, 'elbow chain remains intact')
      assert.deepEqual(rig.root.position.toArray(), beforeRoot.toArray())
      assert.deepEqual(rig.nodes.get('leftFoot')!.position.toArray(), beforeFoot.toArray())
    }
  }
})

test('unreachable and missing arm contacts report bounded named fallbacks instead of corrupting the rig', () => {
  const rig = createProportionalRig()
  const metrics = calibrateContactRig(rig.vrm)
  metrics.armLength.left = 0.01
  // Removing the lower arm proves capability fallback; no root mutation is allowed.
  const original = rig.nodes.get('leftLowerArm')
  rig.nodes.delete('leftLowerArm')
  const missing = applyArmContact(rig.vrm, metrics, { side: 'left', target: 'chin', blend: 1 })
  assert.equal(missing.diagnostic.fallback, 'missing-arm-chain')
  assert.equal(missing.deltas.length, 0)
  assert.ok(original)
  assert.deepEqual(rig.root.position.toArray(), [0, 0, 0])
})

test('review mode is deterministic, supports direct selection, pauses scheduling, and restores hand/contact offsets', () => {
  const rig = createProportionalRig()
  const controller = new EmbodiedBodyLanguageController(0x5150)
  controller.configureReview(true, 'hands_clasped_front')
  controller.attach(rig.vrm)
  advance(controller, rig, 0)
  advance(controller, rig, 1)
  let review = controller.reviewEvidence()
  assert.equal(review.entry, 'hands_clasped_front')
  assert.equal(review.contacts.length, 2)
  assert.equal(controller.diagnostics().prngDecisions, 3, 'review update does not schedule random work')
  const movedFinger = rig.nodes.get('leftIndexProximal')!.quaternion.clone()
  assert.notDeepEqual(movedFinger.toArray(), new THREE.Quaternion().toArray())

  controller.reviewNext()
  advance(controller, rig, 2)
  review = controller.reviewEvidence()
  assert.equal(review.entry, 'wrist_hold_front_left')
  controller.reviewPrevious()
  advance(controller, rig, 3)
  assert.equal(controller.reviewEvidence().entry, 'hands_clasped_front')

  controller.beginFrame(rig.vrm)
  assert.deepEqual(rig.nodes.get('leftIndexProximal')!.quaternion.toArray(), new THREE.Quaternion().toArray())
  controller.dispose()
  assert.deepEqual(rig.root.position.toArray(), [0, 0, 0])
})

test('diagnostic pose lab exposes every available normalized bone and keeps drafts bounded, per-pose, and disposable', () => {
  const { controller, rig } = attach(0x5151)
  assert.equal(controller.reviewSetBoneAdjustment('leftUpperArm', 'x', 10), false)
  controller.configureReview(true, 'hand_on_hip_left')
  advance(controller, rig, 1)

  let review = controller.reviewEvidence()
  assert.equal(review.bones.length, VRMHumanBoneList.filter((name) => rig.nodes.has(name)).length)
  for (const name of ['hips', 'head', 'leftUpperArm', 'leftHand', 'leftFoot', 'leftToes', 'leftEye', 'jaw']) {
    assert.ok(review.bones.some((bone) => bone.name === name), name)
  }
  assert.equal(review.bones.find((bone) => bone.name === 'leftUpperArm')?.adjustable, true)
  assert.equal(review.bones.find((bone) => bone.name === 'leftEye')?.adjustable, false)
  assert.equal(review.bones.find((bone) => bone.name === 'leftEye')?.adjustmentLimitDegrees, null)
  assert.ok(review.bones.every((bone) => [...bone.localPosition, ...bone.worldPosition].every(Number.isFinite)))

  assert.equal(controller.reviewLoadAdjustments({
    leftUpperArm: [5, -6, 7],
    leftEye: [2, 2, 2],
    invalid: [1, 1, 1],
  }), 1)
  review = controller.reviewEvidence()
  const loadedAxes = review.bones.find((bone) => bone.name === 'leftUpperArm')?.adjustmentDegrees
  assert.ok(loadedAxes)
  assert.ok(loadedAxes!.every((value, index) => Math.abs(value - [5, -6, 7][index]!) < 1e-10))
  controller.reviewResetAdjustments()

  assert.equal(controller.reviewSetBoneAdjustment('leftUpperArm', 'x', 999), true)
  assert.equal(controller.reviewSetBoneAdjustment('leftEye', 'x', 5), false)
  assert.equal(controller.reviewSetBoneAdjustment('not-a-bone', 'x', 5), false)
  advance(controller, rig, 2)
  review = controller.reviewEvidence()
  const leftArm = review.bones.find((bone) => bone.name === 'leftUpperArm')!
  assert.equal(leftArm.adjustmentDegrees[0], leftArm.adjustmentLimitDegrees)
  assert.equal(review.adjustmentCount, 1)
  assert.deepEqual(rig.root.position.toArray(), [0, 0, 0])
  assert.deepEqual(rig.root.quaternion.toArray(), new THREE.Quaternion().toArray())

  assert.equal(controller.reviewSelect('hand_on_hip_right'), true)
  advance(controller, rig, 3)
  assert.equal(controller.reviewEvidence().adjustmentCount, 0)
  assert.equal(controller.reviewSelect('hand_on_hip_left'), true)
  advance(controller, rig, 4)
  assert.equal(controller.reviewEvidence().adjustmentCount, 1)
  controller.reviewResetAdjustments('leftUpperArm')
  assert.equal(controller.reviewEvidence().adjustmentCount, 0)

  controller.reviewSetBoneAdjustment('leftHand', 'z', 7)
  controller.configureReview(false)
  assert.equal(controller.reviewEvidence().bones.length, 0)
  controller.configureReview(true, 'hand_on_hip_left')
  assert.equal(controller.reviewEvidence().adjustmentCount, 0)
  controller.dispose()
  assert.ok(rig.nodes.get('leftHand')!.quaternion.angleTo(new THREE.Quaternion()) < 1e-7)
})

test('accepted pose adjustments drive live motion, respect ownership, and leave no drift', () => {
  const baseline = attach(0xa11ce)
  const tuned = attach(0xa11ce)
  // Both controllers dwell in soft_neutral at start; only `tuned` accepts an offset.
  assert.equal(tuned.controller.setAuthoredAdjustments('soft_neutral', { leftUpperArm: [20, 0, 0] }), 1)
  assert.equal(tuned.controller.setAuthoredAdjustments('not-a-pose', { leftUpperArm: [20, 0, 0] }), 0)
  assert.deepEqual(tuned.controller.authoredAdjustmentSummary(), { soft_neutral: 1 })
  advance(baseline.controller, baseline.rig, 1)
  advance(tuned.controller, tuned.rig, 1)
  const baseArm = baseline.rig.nodes.get('leftUpperArm')!.quaternion.clone()
  const tunedArm = tuned.rig.nodes.get('leftUpperArm')!.quaternion.clone()
  assert.ok(
    tunedArm.angleTo(baseArm) > THREE.MathUtils.degToRad(15),
    `accepted offset moves the live joint: ${THREE.MathUtils.radToDeg(tunedArm.angleTo(baseArm)).toFixed(1)}deg`,
  )

  // Clearing the accepted offset returns the live joint to the untuned pose.
  tuned.controller.clearAuthoredAdjustments('soft_neutral')
  advance(baseline.controller, baseline.rig, 2)
  advance(tuned.controller, tuned.rig, 2)
  assert.ok(
    tuned.rig.nodes.get('leftUpperArm')!.quaternion.angleTo(baseline.rig.nodes.get('leftUpperArm')!.quaternion) < 1e-6,
  )

  // No residual drift once the overlay is removed at the next frame boundary.
  tuned.controller.beginFrame(tuned.rig.vrm)
  for (const node of tuned.rig.nodes.values()) {
    assert.ok(node.quaternion.angleTo(new THREE.Quaternion()) < 1e-7, node.name)
  }
})

test('accepted adjustments overlay live motion but stay out of the review overlay', () => {
  const rig = createProportionalRig()
  const controller = new EmbodiedBodyLanguageController(0xa55e7)
  controller.attach(rig.vrm)
  assert.equal(controller.setAuthoredAdjustments('soft_neutral', { leftUpperArm: [18, 0, 0] }), 1)
  // Review mode shows only the selected review draft, never the accepted overlay.
  controller.configureReview(true, 'soft_neutral')
  advance(controller, rig, 1)
  const reviewArm = rig.nodes.get('leftUpperArm')!.quaternion.clone()
  controller.configureReview(false)
  advance(controller, rig, 2)
  const liveArm = rig.nodes.get('leftUpperArm')!.quaternion.clone()
  assert.ok(
    liveArm.angleTo(reviewArm) > THREE.MathUtils.degToRad(12),
    `accepted overlay only appears in live motion: ${THREE.MathUtils.radToDeg(liveArm.angleTo(reviewArm)).toFixed(1)}deg`,
  )
})

test('disabled unaccepted body language stays out of live motion but remains inspectable in review', () => {
  const rig = createProportionalRig()
  const controller = new EmbodiedBodyLanguageController(0xb10c)
  controller.attach(rig.vrm)
  controller.setEnabled(false)
  advance(controller, rig, 2)
  controller.beginFrame(rig.vrm)
  assert.ok(rig.nodes.get('leftUpperArm')!.quaternion.angleTo(new THREE.Quaternion()) < 1e-7)
  controller.configureReview(true, 'hands_clasped_front')
  advance(controller, rig, 3)
  assert.ok(rig.nodes.get('leftUpperArm')!.quaternion.angleTo(new THREE.Quaternion()) > 0.05)
  controller.configureReview(false)
  advance(controller, rig, 4)
  controller.beginFrame(rig.vrm)
  assert.ok(rig.nodes.get('leftUpperArm')!.quaternion.angleTo(new THREE.Quaternion()) < 1e-7)
})

test('mirrored direct pose review is deterministic while an unknown selection fails safely to the first pose', () => {
  const left = new EmbodiedBodyLanguageController(88)
  const right = new EmbodiedBodyLanguageController(88)
  const leftRig = createProportionalRig()
  const rightRig = createProportionalRig()
  left.configureReview(true, 'hand_on_hip_left')
  right.configureReview(true, 'hand_on_hip_right')
  left.attach(leftRig.vrm)
  right.attach(rightRig.vrm)
  advance(left, leftRig, 1)
  advance(right, rightRig, 1)
  assert.equal(left.reviewEvidence().contacts[0]?.target, 'waist')
  assert.equal(right.reviewEvidence().contacts[0]?.target, 'waist')
  assert.equal(left.reviewEvidence().contacts[0]?.side, 'left')
  assert.equal(right.reviewEvidence().contacts[0]?.side, 'right')

  const unknown = new EmbodiedBodyLanguageController(88)
  unknown.configureReview(true, 'not-a-pose')
  unknown.attach(createProportionalRig().vrm)
  assert.equal(unknown.reviewEvidence().entry, 'soft_neutral')
})

test('wrist-hold composition first places the held arm and then establishes bounded visible contact', () => {
  for (const pose of ['wrist_hold_front_left', 'wrist_hold_front_right'] as const) {
    const rig = createProportionalRig()
    const controller = new EmbodiedBodyLanguageController(89)
    controller.configureReview(true, pose)
    controller.attach(rig.vrm)
    advance(controller, rig, 1)
    const contacts = controller.reviewEvidence().contacts
    assert.equal(contacts.length, 2)
    assert.equal(contacts[0]?.target, 'clasp')
    assert.equal(contacts[1]?.target, 'opposite_wrist')
    assert.ok(contacts[1]!.error <= contacts[1]!.tolerance)
  }
})

test('pose review keeps lower-body motion bounded without foot translation or root ownership', () => {
  for (const pose of STANDING_POSE_NAMES) {
    const rig = createProportionalRig()
    const controller = new EmbodiedBodyLanguageController(900)
    controller.configureReview(true, pose)
    controller.attach(rig.vrm)
    rig.root.updateMatrixWorld(true)
    const rootPosition = rig.root.position.clone()
    const localFeet = ['leftFoot', 'rightFoot'].map((name) => rig.nodes.get(name as VRMHumanBoneName)!.position.clone())
    const worldFeet = ['leftFoot', 'rightFoot'].map((name) => rig.nodes.get(name as VRMHumanBoneName)!.getWorldPosition(new THREE.Vector3()))
    advance(controller, rig, 1)
    rig.root.updateMatrixWorld(true)
    for (const [index, name] of ['leftFoot', 'rightFoot'].entries()) {
      const foot = rig.nodes.get(name as VRMHumanBoneName)!
      assert.deepEqual(foot.position.toArray(), localFeet[index]!.toArray(), `${pose} translates ${name}`)
      assert.ok(
        foot.getWorldPosition(new THREE.Vector3()).distanceTo(worldFeet[index]!) < 0.07,
        `${pose} moves ${name} beyond the conservative no-IK bound`,
      )
    }
    assert.deepEqual(rig.root.position.toArray(), rootPosition.toArray())
  }
})

test('contact fidget replay follows preparation, contact, release, and recovery without quaternion drift', () => {
  const rig = createProportionalRig()
  const controller = new EmbodiedBodyLanguageController(901)
  controller.configureReview(true, 'head_scratch_left')
  controller.attach(rig.vrm)
  advance(controller, rig, 0)
  controller.reviewReplay()
  const phases: string[] = []
  for (const time of [0.15, 0.9, 1.9, 2.75, 3.05, 3.4]) {
    advance(controller, rig, time)
    phases.push(controller.reviewEvidence().phase)
  }
  assert.deepEqual(phases, ['preparation', 'main', 'settle', 'release', 'recovery', 'settle'])
  controller.beginFrame(rig.vrm)
  for (const node of rig.nodes.values()) {
    assert.ok(node.quaternion.angleTo(new THREE.Quaternion()) < 1e-7, node.name)
  }
})

test('thinking contact cancellation releases current arm ownership and does not revive after lifecycle replacement', () => {
  const rig = createProportionalRig()
  const controller = new EmbodiedBodyLanguageController(902)
  controller.attach(rig.vrm)
  const first = { sessionId: 'session', turnId: 'turn-1', generationId: 'generation-1' }
  controller.updateLifecycle(first)
  controller.setState('THINKING', first)
  advance(controller, rig, 0)
  assert.equal(controller.requestGesture(request('thinking', first)), true)
  advance(controller, rig, 2.8)
  assert.ok(controller.diagnostics().contacts.length >= 1, JSON.stringify(controller.diagnostics()))
  controller.cancel('barge-in')
  controller.updateLifecycle({ ...first, turnId: 'turn-2', generationId: 'generation-2' })
  controller.setState('LISTENING')
  for (let time = 2.9; time <= 4; time += 0.05) advance(controller, rig, time)
  assert.equal(controller.diagnostics().activeGesture, null)
  assert.equal(controller.diagnostics().queueDepth, 0)
  controller.beginFrame(rig.vrm)
  for (const node of rig.nodes.values()) {
    assert.ok(node.quaternion.angleTo(new THREE.Quaternion()) < 1e-7, node.name)
  }
})

test('semantic arm ownership suppresses lower-priority standing contacts and living posture resumes afterward', () => {
  const rig = createProportionalRig()
  const controller = new EmbodiedBodyLanguageController(0xbee5)
  controller.attach(rig.vrm)
  let elapsed = 0
  while (elapsed < 360) {
    advance(controller, rig, elapsed)
    const posture = controller.diagnostics().posture
    if (!['soft_neutral', 'contrapposto_left', 'contrapposto_right'].includes(posture)) break
    elapsed += 0.25
  }
  assert.ok(elapsed < 360, 'seed reaches a contact standing pose')
  const lifecycle = { sessionId: 'session', turnId: 'turn', generationId: 'generation' }
  controller.updateLifecycle(lifecycle)
  controller.setState('THINKING', lifecycle)
  assert.equal(controller.requestGesture(request('thinking', lifecycle)), true)
  advance(controller, rig, elapsed + 2.8)
  assert.ok(controller.diagnostics().contacts.length >= 1)
  assert.ok(controller.diagnostics().contacts.every((contact) => contact.target === 'chin'))
  controller.cancel('thinking-ended')
  controller.setState('LISTENING', lifecycle)
  for (let time = elapsed + 2.85; time <= elapsed + 4; time += 0.05) advance(controller, rig, time)
  assert.equal(controller.diagnostics().activeGesture, null)
  assert.equal(controller.diagnostics().postureHistory.at(-1), controller.diagnostics().posture)
})
