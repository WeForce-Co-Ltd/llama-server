import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import type { VRM, VRMHumanBoneName } from '@pixiv/three-vrm'
import { ExpressionArbiter, GazeController } from '../src/avatar/controllers.ts'
import {
  AutonomousLivingIdleController,
  LIVING_IDLE_CONFIG,
  LIVING_IDLE_MAX_COMBINED_BONE_RADIANS,
} from '../src/avatar/living-idle.ts'

const FULL_BONES: VRMHumanBoneName[] = [
  'hips', 'spine', 'chest', 'upperChest', 'head',
  'leftShoulder', 'rightShoulder', 'leftHand', 'rightHand',
]

interface RigHarness {
  vrm: VRM
  root: THREE.Object3D
  nodes: Map<VRMHumanBoneName, THREE.Object3D>
  expressions: Map<string, number>
}

function createRig(
  bones: VRMHumanBoneName[] = FULL_BONES,
  expressionNames: string[] = ['blink', 'aa'],
): RigHarness {
  const root = new THREE.Object3D()
  root.name = 'avatar-root'
  const nodes = new Map<VRMHumanBoneName, THREE.Object3D>()
  for (const name of bones) {
    const node = new THREE.Object3D()
    node.name = name
    nodes.set(name, node)
    root.add(node)
  }
  const expressions = new Map<string, number>()
  const vrm = {
    scene: root,
    humanoid: {
      getNormalizedBoneNode(name: VRMHumanBoneName) {
        return nodes.get(name) ?? null
      },
    },
    expressionManager: {
      expressions: expressionNames.map((expressionName) => ({ expressionName })),
      setValue(name: string, value: number) { expressions.set(name, value) },
    },
  } as unknown as VRM
  return { vrm, root, nodes, expressions }
}

function attach(seed: number, rig = createRig()) {
  const arbiter = new ExpressionArbiter()
  arbiter.attach(rig.vrm)
  const idle = new AutonomousLivingIdleController(seed)
  idle.attach(rig.vrm, arbiter)
  return { idle, arbiter, rig }
}

function advance(
  idle: AutonomousLivingIdleController,
  arbiter: ExpressionArbiter,
  rig: RigHarness,
  elapsed: number,
): void {
  idle.beginFrame(rig.vrm)
  idle.update(rig.vrm, elapsed, arbiter)
  arbiter.update(rig.vrm, 1 / 60)
}

function rotations(rig: RigHarness): number[] {
  return [...rig.nodes.values()].flatMap((node) => [
    node.rotation.x, node.rotation.y, node.rotation.z,
  ])
}

test('seeded schedules replay and PRNG decisions occur only at event boundaries', () => {
  const first = attach(0x12345678)
  const second = attach(0x12345678)
  const different = attach(0x87654321)
  const initialDecisions = first.idle.diagnostics().prngDecisions

  for (let elapsed = 0; elapsed <= 2; elapsed += 0.05) {
    advance(first.idle, first.arbiter, first.rig, elapsed)
    advance(second.idle, second.arbiter, second.rig, elapsed)
  }
  assert.equal(first.idle.diagnostics().prngDecisions, initialDecisions)
  assert.deepEqual(first.idle.diagnostics().nextEvents, second.idle.diagnostics().nextEvents)
  assert.notDeepEqual(first.idle.diagnostics().nextEvents, different.idle.diagnostics().nextEvents)

  for (let elapsed = 2.05; elapsed <= 180; elapsed += 0.05) {
    advance(first.idle, first.arbiter, first.rig, elapsed)
    advance(second.idle, second.arbiter, second.rig, elapsed)
  }
  assert.deepEqual(first.idle.diagnostics().events, second.idle.diagnostics().events)
  assert.equal(
    first.idle.diagnostics().prngDecisions,
    second.idle.diagnostics().prngDecisions,
  )
})

test('long deterministic simulation exercises every channel without drift or root/camera writes', () => {
  const { idle, arbiter, rig } = attach(0x0badc0de)
  const rootPosition = rig.root.position.clone()
  const rootQuaternion = rig.root.quaternion.clone()
  const rootScale = rig.root.scale.clone()
  const camera = new THREE.PerspectiveCamera()
  camera.position.set(0, 1.2, 3.5)
  const cameraPosition = camera.position.clone()
  const cameraQuaternion = camera.quaternion.clone()
  let maximum = 0

  arbiter.set('lip-sync', 'aa', 0.7, 70)
  for (let elapsed = 0; elapsed <= 360; elapsed += 0.1) {
    advance(idle, arbiter, rig, elapsed)
    maximum = Math.max(maximum, ...rotations(rig).map(Math.abs))
  }

  const channels = new Set(idle.diagnostics().events.map((event) => event.channel))
  for (const channel of ['blink', 'gaze', 'headShoulder', 'hand', 'weight', 'posture']) {
    assert.ok(channels.has(channel as never), `missing ${channel} event`)
  }
  assert.ok(maximum <= LIVING_IDLE_MAX_COMBINED_BONE_RADIANS)
  assert.deepEqual(rig.root.position.toArray(), rootPosition.toArray())
  assert.deepEqual(rig.root.quaternion.toArray(), rootQuaternion.toArray())
  assert.deepEqual(rig.root.scale.toArray(), rootScale.toArray())
  assert.deepEqual(camera.position.toArray(), cameraPosition.toArray())
  assert.deepEqual(camera.quaternion.toArray(), cameraQuaternion.toArray())
  assert.ok((rig.expressions.get('aa') ?? 0) > 0)

  idle.setBreathingEnabled(false)
  idle.setEnabled(false)
  for (let elapsed = 360.1; elapsed <= 362; elapsed += 0.05) {
    advance(idle, arbiter, rig, elapsed)
  }
  assert.equal(idle.diagnostics().activeValues.breathingMix, 0)
  assert.equal(idle.diagnostics().activeValues.idleMix, 0)
  assert.ok(rotations(rig).every((value) => Math.abs(value) < 1e-10))

  idle.detach(arbiter)
  assert.ok(rotations(rig).every((value) => Math.abs(value) < 1e-10))
})

test('single and double blinks close, reopen, and enforce a bounded cooldown', () => {
  const { idle, arbiter, rig } = attach(42)
  advance(idle, arbiter, rig, 0)
  idle.triggerBlink(false)
  advance(idle, arbiter, rig, 0.04)
  assert.ok(idle.diagnostics().activeValues.blink > 0)
  advance(idle, arbiter, rig, 0.1)
  assert.ok(idle.diagnostics().activeValues.blink > 0.9)
  advance(idle, arbiter, rig, 0.3)
  assert.equal(idle.diagnostics().activeValues.blink, 0)

  idle.reset(arbiter)
  advance(idle, arbiter, rig, 10)
  idle.triggerBlink(true)
  const blink = idle.diagnostics().events.at(-1)
  assert.equal(blink?.targets.double, true)
  const gap = Number(blink?.targets.gap)
  assert.ok(gap >= LIVING_IDLE_CONFIG.blink.doubleGapSeconds.min)
  assert.ok(gap <= LIVING_IDLE_CONFIG.blink.doubleGapSeconds.max)
  const singleDuration = LIVING_IDLE_CONFIG.blink.attackSeconds
    + LIVING_IDLE_CONFIG.blink.holdSeconds + LIVING_IDLE_CONFIG.blink.releaseSeconds
  advance(idle, arbiter, rig, 10 + 0.04)
  assert.ok(idle.diagnostics().activeValues.blink > 0)
  advance(idle, arbiter, rig, 10 + singleDuration + gap / 2)
  assert.equal(idle.diagnostics().activeValues.blink, 0)
  advance(idle, arbiter, rig, 10 + singleDuration + gap + 0.04)
  assert.ok(idle.diagnostics().activeValues.blink > 0)
  advance(idle, arbiter, rig, 10 + singleDuration * 2 + gap + 0.01)
  const nextBlink = idle.diagnostics().nextEvents.blink
  assert.ok(nextBlink - idle.diagnostics().elapsed >= LIVING_IDLE_CONFIG.blink.cooldownSeconds.min)
})

test('large delayed frames start at most one event per channel and do not storm', () => {
  const { idle, arbiter, rig } = attach(7)
  advance(idle, arbiter, rig, 0)
  const decisionsBefore = idle.diagnostics().prngDecisions
  advance(idle, arbiter, rig, 1000)
  const afterJump = idle.diagnostics()
  assert.ok(afterJump.events.length <= 6)
  assert.ok(afterJump.prngDecisions > decisionsBefore)
  advance(idle, arbiter, rig, 1000)
  assert.equal(idle.diagnostics().prngDecisions, afterJump.prngDecisions)
  assert.equal(idle.diagnostics().events.length, afterJump.events.length)
})

test('missing optional rig and blink capabilities degrade to safe no-ops', () => {
  const rig = createRig(['head'], [])
  const { idle, arbiter } = attach(11, rig)
  assert.match(idle.describeBlink(), /^UNAVAILABLE/)
  assert.equal(idle.diagnostics().capabilities.hands, false)
  assert.equal(idle.diagnostics().capabilities.weight, false)
  assert.equal(idle.diagnostics().capabilities.breathing, false)
  idle.triggerBlink(true)
  for (let elapsed = 0; elapsed <= 120; elapsed += 1) advance(idle, arbiter, rig, elapsed)
  assert.ok(rotations(rig).every(Number.isFinite))
})

test('model replacement and disposal restore offsets and reject stale updates', () => {
  const oldRig = createRig()
  const arbiter = new ExpressionArbiter()
  arbiter.attach(oldRig.vrm)
  const idle = new AutonomousLivingIdleController(99)
  idle.attach(oldRig.vrm, arbiter)
  advance(idle, arbiter, oldRig, 0)
  advance(idle, arbiter, oldRig, 80)
  idle.detach(arbiter)
  assert.ok(rotations(oldRig).every((value) => Math.abs(value) < 1e-10))

  const replacement = createRig()
  arbiter.attach(replacement.vrm)
  idle.attach(replacement.vrm, arbiter)
  idle.beginFrame(oldRig.vrm)
  idle.update(oldRig.vrm, 100, arbiter)
  assert.ok(rotations(oldRig).every((value) => Math.abs(value) < 1e-10))
  advance(idle, arbiter, replacement, 100)
  idle.dispose(arbiter)
  assert.ok(rotations(replacement).every((value) => Math.abs(value) < 1e-10))
  const replacementBefore = rotations(replacement)
  idle.update(replacement.vrm, 200, arbiter)
  assert.deepEqual(rotations(replacement), replacementBefore)
  assert.equal(idle.diagnostics().disposed, true)
})

test('idle gaze remains low priority to pointer and semantic gaze owners', () => {
  const rig = createRig(['head'])
  const gaze = new GazeController()
  const target = new THREE.Object3D()
  gaze.setIdleOffset(0.4, 0.25)
  for (let index = 0; index < 20; index += 1) gaze.update(rig.vrm, 0.05, target)
  const idleYaw = rig.nodes.get('head')!.rotation.y
  assert.ok(idleYaw > 0)

  gaze.setPointer(-0.5, 0)
  for (let index = 0; index < 30; index += 1) gaze.update(rig.vrm, 0.05, target)
  assert.ok(rig.nodes.get('head')!.rotation.y < idleYaw)
  gaze.setMode('thinking')
  for (let index = 0; index < 30; index += 1) gaze.update(rig.vrm, 0.05, target)
  assert.ok(Number.isFinite(rig.nodes.get('head')!.rotation.x))
  gaze.reset(rig.vrm)
  assert.ok(Math.abs(rig.nodes.get('head')!.rotation.x) < 1e-10)
  assert.ok(Math.abs(rig.nodes.get('head')!.rotation.y) < 1e-10)
})

test('body-language ownership suppresses only conflicting ambient body motion', () => {
  const { idle, arbiter, rig } = attach(0x13572468)
  idle.setBodyMotionSuppressed(true)
  for (let elapsed = 0; elapsed <= 180; elapsed += 0.1) advance(idle, arbiter, rig, elapsed)
  const evidence = idle.diagnostics()
  assert.equal(evidence.activeValues.bodyMotionMix, 0)
  assert.ok(evidence.events.some((event) => event.channel === 'blink'))
  assert.ok(evidence.events.some((event) => event.channel === 'gaze'))
  assert.ok(evidence.activeValues.breathingMix > 0)
  idle.beginFrame(rig.vrm)
  const nonBreathing = [
    rig.nodes.get('hips'), rig.nodes.get('spine'), rig.nodes.get('head'),
    rig.nodes.get('leftHand'), rig.nodes.get('rightHand'),
  ].filter((node): node is THREE.Object3D => Boolean(node))
  for (const node of nonBreathing) {
    assert.ok(Math.abs(node.rotation.x) < 1e-9)
    assert.ok(Math.abs(node.rotation.y) < 1e-9)
    assert.ok(Math.abs(node.rotation.z) < 1e-9)
  }
})

test('external gaze target remains active while direct head fallback is suppressed', () => {
  const rig = createRig(['head'])
  const gaze = new GazeController()
  const target = new THREE.Object3D()
  gaze.setPointer(0.5, 0.25)
  gaze.setHeadMotionSuppressed(true)
  for (let index = 0; index < 30; index += 1) gaze.update(rig.vrm, 0.05, target)
  assert.ok(target.position.x > 0)
  assert.ok(target.position.y > 0)
  assert.ok(Math.abs(rig.nodes.get('head')!.rotation.x) < 1e-9)
  assert.ok(Math.abs(rig.nodes.get('head')!.rotation.y) < 1e-9)
})
