import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import * as THREE from 'three'
import { VRMHumanBoneList, type VRM, type VRMHumanoid } from '@pixiv/three-vrm'
import { VRMAnimation } from '@pixiv/three-vrm-animation'
import {
  applyVrmaPlaybackProfile, CONVERSATION_VRMA_DEMOS, createRetargetedVrmaAnimationClip,
  DEFAULT_FULL_BODY_VRMA_DEMO,
  eulerDegreesFromQuaternion, loadVrmaAnimationClip, OFFICIAL_VRMA_DEMO,
  sampleRetargetedVrmaPose, vrmaDraftFromSamples,
} from '../src/avatar/vrma-pose.ts'
import {
  ConversationMotionController, DEFAULT_CONVERSATION_MOTION_USE_CASES,
  SEMANTIC_GESTURE_NAMES, SEMANTIC_GESTURE_SPECS,
  type ConversationMotionId,
} from '../src/avatar/conversation-motion.ts'
import { createStandingConversationClips } from '../src/avatar/standing-motions.ts'

function animationNames(bytes: Buffer): string[] {
  const jsonLength = bytes.readUInt32LE(12)
  const json = JSON.parse(bytes.subarray(20, 20 + jsonLength).toString('utf8')) as {
    animations?: { name?: string }[]
  }
  return json.animations?.map((animation) => animation.name ?? '') ?? []
}

function quaternionFromDegrees(x: number, y: number, z: number): THREE.Quaternion {
  return new THREE.Quaternion().setFromEuler(new THREE.Euler(
    THREE.MathUtils.degToRad(x), THREE.MathUtils.degToRad(y), THREE.MathUtils.degToRad(z), 'XYZ',
  ))
}

test('quaternion round-trips to the XYZ Euler degrees the sliders use', () => {
  const [x, y, z] = eulerDegreesFromQuaternion(quaternionFromDegrees(12, -20, 7))
  assert.ok(Math.abs(x - 12) < 1e-6)
  assert.ok(Math.abs(y + 20) < 1e-6)
  assert.ok(Math.abs(z - 7) < 1e-6)
})

test('sampling keeps only requested bones and drops neutral joints', () => {
  const samples = new Map<string, THREE.Quaternion>([
    ['leftHand', quaternionFromDegrees(0, 0, 15)],
    ['rightHand', quaternionFromDegrees(0, 0, 0)],
    ['leftUpperArm', quaternionFromDegrees(30, 0, 0)],
    ['head', quaternionFromDegrees(5, 0, 0)],
  ])
  const draft = vrmaDraftFromSamples(samples, ['leftHand', 'rightHand', 'leftUpperArm'])
  // rightHand is neutral -> dropped; head was not requested -> absent.
  assert.deepEqual(Object.keys(draft).sort(), ['leftHand', 'leftUpperArm'])
  assert.ok(Math.abs(draft.leftHand[2] - 15) < 1e-6)
  assert.ok(Math.abs(draft.leftUpperArm[0] - 30) < 1e-6)
  assert.equal('head' in draft, false)
})

test('non-finite samples are ignored rather than corrupting the draft', () => {
  const broken = new THREE.Quaternion(Number.NaN, 0, 0, 1)
  const draft = vrmaDraftFromSamples(new Map([['leftHand', broken]]), ['leftHand'])
  assert.deepEqual(draft, {})
})

test('bundled official VRMA demo is pinned to the authenticated v3.5.5 asset', async () => {
  const bytes = await readFile(new URL('../public/animations/three-vrm-v3.5.5-test.vrma', import.meta.url))
  assert.equal(bytes.subarray(0, 4).toString('ascii'), 'glTF')
  assert.equal(createHash('sha256').update(bytes).digest('hex'), OFFICIAL_VRMA_DEMO.sha256)
  assert.equal(OFFICIAL_VRMA_DEMO.packageVersion, '3.5.5')
  assert.equal(OFFICIAL_VRMA_DEMO.license, 'MIT')
})

test('default full-body VRMA demo is pinned to the attributed CC BY 4.0 asset', async () => {
  const bytes = await readFile(new URL('../public/animations/desktop-homunculus-idle-maid.vrma', import.meta.url))
  assert.equal(bytes.subarray(0, 4).toString('ascii'), 'glTF')
  assert.equal(createHash('sha256').update(bytes).digest('hex'), DEFAULT_FULL_BODY_VRMA_DEMO.sha256)
  assert.equal(DEFAULT_FULL_BODY_VRMA_DEMO.license, 'CC-BY-4.0')
  assert.match(DEFAULT_FULL_BODY_VRMA_DEMO.description, /hands[- ]clasped/i)
  assert.equal(DEFAULT_FULL_BODY_VRMA_DEMO.playbackProfile, 'restrained-clasped')
})

test('restrained demo damps body posing but preserves authored arm contact', () => {
  const body = new THREE.QuaternionKeyframeTrack(
    'hips.quaternion', [0], quaternionFromDegrees(0, 0, 40).toArray(),
  )
  const arm = new THREE.QuaternionKeyframeTrack(
    'leftUpperArm.quaternion', [0], quaternionFromDegrees(0, 0, 70).toArray(),
  )
  const sourceValues = Array.from(body.values)
  const dampedBody = applyVrmaPlaybackProfile(body, 'hips', 'restrained-clasped')
  const retainedArm = applyVrmaPlaybackProfile(arm, 'leftUpperArm', 'restrained-clasped')
  const bodyAngle = THREE.MathUtils.radToDeg(new THREE.Quaternion().fromArray(dampedBody.values).angleTo(new THREE.Quaternion()))
  const armAngle = THREE.MathUtils.radToDeg(new THREE.Quaternion().fromArray(retainedArm.values).angleTo(new THREE.Quaternion()))
  assert.ok(Math.abs(bodyAngle - 3.2) < 1e-3)
  assert.ok(Math.abs(armAngle - 70) < 1e-3)
  assert.deepEqual(Array.from(body.values), sourceValues, 'source track is not mutated')
})

test('CC0 conversation catalog points to authenticated compact motion packs', async () => {
  assert.equal(CONVERSATION_VRMA_DEMOS.length, 10)
  assert.equal(new Set(CONVERSATION_VRMA_DEMOS.map((demo) => demo.id)).size, 10)
  const expected = new Map([
    ['quaternius-ual1-conversation.vrma', {
      hash: 'e021d096c7717c61e7cec1ab0e61f374085ff8983f7375844ae8cea81547d50d',
      clips: ['Idle_Loop', 'Idle_Talking_Loop', 'Interact'],
    }],
    ['quaternius-ual2-conversation.vrma', {
      hash: '0fb1a5f3b1650c8d07dc127cecdc25e2c3cd3d03dffaa66229820257c51dca1b',
      clips: ['Chest_Open', 'Idle_FoldArms_Loop', 'Idle_No_Loop', 'Yes', 'Idle_Lantern_Loop', 'Idle_Rail_Call'],
    }],
  ])
  for (const [fileName, identity] of expected) {
    const bytes = await readFile(new URL(`../public/animations/${fileName}`, import.meta.url))
    assert.equal(createHash('sha256').update(bytes).digest('hex'), identity.hash)
    assert.deepEqual(animationNames(bytes), identity.clips)
  }
  for (const demo of CONVERSATION_VRMA_DEMOS.filter((entry) => entry.license === 'CC0-1.0')) {
    const identity = expected.get(demo.fileName)
    assert.ok(identity)
    assert.equal(identity.clips[demo.clipIndex], demo.clipName)
  }
})

test('CC0 motion pack loads the requested authored clip through the VRMA retargeter', async () => {
  const bytes = await readFile(new URL('../public/animations/quaternius-ual1-conversation.vrma', import.meta.url))
  const source = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
  const scene = new THREE.Object3D()
  const arm = new THREE.Object3D()
  arm.name = 'TargetNormalizedLeftUpperArm'
  scene.add(arm)
  const vrm = {
    scene,
    meta: { metaVersion: '1' },
    humanoid: {
      normalizedRestPose: { hips: { position: [0, 1, 0] } },
      getNormalizedBoneNode: (name: string) => name === 'leftUpperArm' ? arm : null,
    },
    expressionManager: null,
    lookAt: null,
  } as unknown as VRM
  const result = await loadVrmaAnimationClip(source, vrm, ['leftUpperArm'], 1)
  assert.deepEqual(result.animatedBones, ['leftUpperArm'])
  assert.ok(result.durationSeconds > 2.9 && result.durationSeconds < 3)
  assert.equal(result.clip.tracks.length, 1)
})

test('every CC0 catalog entry resolves to a distinct authored motion', async () => {
  const nodes = new Map<string, THREE.Object3D>()
  const scene = new THREE.Object3D()
  for (const name of VRMHumanBoneList) {
    const node = new THREE.Object3D()
    node.name = `TargetNormalized_${name}`
    nodes.set(name, node)
    scene.add(node)
  }
  const vrm = {
    scene,
    meta: { metaVersion: '1' },
    humanoid: {
      normalizedRestPose: { hips: { position: [0, 1, 0] } },
      getNormalizedBoneNode: (name: string) => nodes.get(name) ?? null,
    },
    expressionManager: null,
    lookAt: null,
  } as unknown as VRM
  const sourceByFile = new Map<string, ArrayBuffer>()
  const signatures = new Set<string>()
  for (const demo of CONVERSATION_VRMA_DEMOS.filter((entry) => entry.license === 'CC0-1.0')) {
    let source = sourceByFile.get(demo.fileName)
    if (!source) {
      const bytes = await readFile(new URL(`../public/animations/${demo.fileName}`, import.meta.url))
      source = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
      sourceByFile.set(demo.fileName, source)
    }
    const result = await loadVrmaAnimationClip(source, vrm, VRMHumanBoneList, demo.clipIndex)
    const hash = createHash('sha256')
    hash.update(`${demo.clipName}:${result.durationSeconds}:`)
    for (const track of result.clip.tracks) {
      hash.update(track.name)
      hash.update(Buffer.from(track.times.buffer, track.times.byteOffset, track.times.byteLength))
      hash.update(Buffer.from(track.values.buffer, track.values.byteOffset, track.values.byteLength))
    }
    const signature = hash.digest('hex')
    assert.equal(signatures.has(signature), false, `${demo.id} duplicated another catalog motion`)
    signatures.add(signature)
  }
  assert.equal(signatures.size, 9)
})

test('new semantic motions retain the measured head-shake and presentation signatures', async () => {
  const nodes = new Map<string, THREE.Object3D>()
  const scene = new THREE.Object3D()
  for (const name of VRMHumanBoneList) {
    const node = new THREE.Object3D()
    node.name = `TargetNormalized_${name}`
    nodes.set(name, node)
    scene.add(node)
  }
  const vrm = {
    scene,
    meta: { metaVersion: '1' },
    humanoid: {
      normalizedRestPose: { hips: { position: [0, 1, 0] } },
      getNormalizedBoneNode: (name: string) => nodes.get(name) ?? null,
    },
    expressionManager: null,
    lookAt: null,
  } as unknown as VRM
  const bytes = await readFile(new URL('../public/animations/quaternius-ual2-conversation.vrma', import.meta.url))
  const source = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
  const separation = (track: THREE.KeyframeTrack | undefined) => {
    assert.ok(track instanceof THREE.QuaternionKeyframeTrack)
    let largest = 0
    const left = new THREE.Quaternion()
    const right = new THREE.Quaternion()
    for (let first = 0; first < track.values.length; first += 4) {
      left.fromArray(track.values, first)
      for (let second = first + 4; second < track.values.length; second += 4) {
        right.fromArray(track.values, second)
        largest = Math.max(largest, THREE.MathUtils.radToDeg(left.angleTo(right)))
      }
    }
    return largest
  }

  const disagreement = await loadVrmaAnimationClip(source, vrm, VRMHumanBoneList, 2)
  assert.ok(separation(disagreement.clip.tracks.find((track) => track.name.includes('_head.'))) > 15)
  assert.ok(separation(disagreement.clip.tracks.find((track) => track.name.includes('_neck.'))) > 15)

  const explanation = await loadVrmaAnimationClip(source, vrm, VRMHumanBoneList, 5)
  assert.ok(separation(explanation.clip.tracks.find((track) => track.name.includes('_rightUpperArm.'))) > 45)
  assert.ok(separation(explanation.clip.tracks.find((track) => track.name.includes('_rightLowerArm.'))) > 45)
})

test('default conversation states retain every motion identifier from the source catalog', () => {
  assert.deepEqual(
    new Set(CONVERSATION_VRMA_DEMOS.map((demo) => demo.id)),
    new Set(Object.keys(DEFAULT_CONVERSATION_MOTION_USE_CASES)),
  )
  assert.ok(Object.values(DEFAULT_CONVERSATION_MOTION_USE_CASES).every((useCase) => useCase.length > 10))
})

test('preview conversations preserve the published elbow, wrist and finger keys', () => {
  const nodes = new Map<string, THREE.Object3D>()
  const tracks: THREE.QuaternionKeyframeTrack[] = []
  for (const side of ['left', 'right']) {
    for (const joint of ['Shoulder', 'UpperArm', 'LowerArm', 'Hand', 'IndexProximal']) {
      const node = new THREE.Object3D()
      node.name = side + joint
      nodes.set(node.name, node)
      if (node.name === 'leftHand') continue // The bundled source omits this bind-pose channel.
      tracks.push(new THREE.QuaternionKeyframeTrack(node.name + '.quaternion', [0, 1, 2], [
        ...quaternionFromDegrees(12, 3, 7).toArray(),
        ...quaternionFromDegrees(20, 4, 9).toArray(),
        ...quaternionFromDegrees(12, 3, 7).toArray(),
      ]))
    }
  }
  const humanoid = { getNormalizedBoneNode: (name: string) => nodes.get(name) ?? null } as unknown as VRMHumanoid
  const source = new THREE.AnimationClip('authored clasp', 2, tracks)
  const clips = createStandingConversationClips(source, humanoid, true)
  for (const clip of clips.values()) {
    for (const original of source.tracks) {
      if (original.name.includes('Shoulder')) continue
      const actual = clip.tracks.find(track => track.name === original.name)
      assert.ok(actual)
      assert.deepEqual(actual.values, original.values)
      assert.ok(Math.abs(actual.times[1] - clip.duration / 2) < 1e-6)
    }
    assert.deepEqual(Array.from(clip.tracks.find(track => track.name === 'leftHand.quaternion')!.values), [0, 0, 0, 1])
  }
})

test('standing clips keep both forearms beside the shirt through each motion', () => {
  const root = new THREE.Object3D()
  const nodes = new Map<string, THREE.Object3D>()
  const chest = new THREE.Object3D()
  chest.name = 'chest'
  chest.position.set(0, 1.26, 0)
  root.add(chest)
  nodes.set(chest.name, chest)
  const tracks: THREE.QuaternionKeyframeTrack[] = []
  for (const [side, outward] of [['left', 1], ['right', -1]] as const) {
    const upper = new THREE.Object3D()
    upper.name = `${side}UpperArm`
    upper.position.x = outward * 0.116
    chest.add(upper)
    const forearm = new THREE.Object3D()
    forearm.name = `${side}LowerArm`
    forearm.position.set(outward * 0.23, -0.02, 0)
    upper.add(forearm)
    const hand = new THREE.Object3D()
    hand.name = `${side}Hand`
    hand.position.x = outward * 0.20
    forearm.add(hand)
    for (const node of [upper, forearm, hand]) nodes.set(node.name, node)
    tracks.push(
      new THREE.QuaternionKeyframeTrack(`${upper.name}.quaternion`, [0], quaternionFromDegrees(0, 0, -outward * 73).toArray()),
      new THREE.QuaternionKeyframeTrack(`${forearm.name}.quaternion`, [0], quaternionFromDegrees(0, 0, -outward * 62).toArray()),
    )
  }
  const humanoid = { getNormalizedBoneNode: (name: string) => nodes.get(name) ?? null } as unknown as VRMHumanoid
  const source = new THREE.AnimationClip('clasped source pose', 1, tracks)
  const clips = createStandingConversationClips(source, humanoid)
  const mixer = new THREE.AnimationMixer(root)
  // Torso half-width and forearm radius for this loose-shirt rig.
  const forearmClearance = 0.145 + 0.023
  for (const animation of clips.values()) {
    const action = mixer.clipAction(animation).play()
    for (const phase of [0, 0.25, 0.5, 0.75]) {
      mixer.setTime(animation.duration * phase)
      root.updateMatrixWorld(true)
      for (const [side, outward] of [['left', 1], ['right', -1]] as const) {
        const elbow = nodes.get(`${side}LowerArm`)!.getWorldPosition(new THREE.Vector3())
        const wrist = nodes.get(`${side}Hand`)!.getWorldPosition(new THREE.Vector3())
        assert.ok(elbow.x * outward > forearmClearance, `${animation.name} ${side} elbow`)
        assert.ok(wrist.x * outward > forearmClearance, `${animation.name} ${side} wrist`)
        assert.ok(wrist.y < elbow.y && wrist.z > elbow.z, `${animation.name} ${side} relaxed bend`)
      }
    }
    action.stop()
  }
})

test('conversation states select the intended verified motions without moving the root', () => {
  const root = new THREE.Object3D()
  const bone = new THREE.Object3D()
  bone.name = 'motionBone'
  root.add(bone)
  const rootPosition = root.position.clone()
  const rootQuaternion = root.quaternion.clone()
  const clips = new Map<ConversationMotionId, THREE.AnimationClip>()
  for (const id of Object.keys(DEFAULT_CONVERSATION_MOTION_USE_CASES) as ConversationMotionId[]) {
    clips.set(id, new THREE.AnimationClip(id, 0.2, [
      new THREE.QuaternionKeyframeTrack(
        `${bone.name}.quaternion`, [0, 0.2],
        [0, 0, 0, 1, ...quaternionFromDegrees(1, 0, 0).toArray()],
      ),
    ]))
  }
  const controller = new ConversationMotionController(root, clips)
  controller.setState('IDLE')
  assert.equal(controller.diagnostics().active, 'neutral-idle')
  controller.setState('LISTENING')
  assert.equal(controller.diagnostics().active, 'chest-open')
  controller.update(0.1)
  controller.update(0.1)
  controller.update(0.1)
  assert.equal(controller.diagnostics().active, 'neutral-idle')
  assert.equal(controller.activateConversation('session-a'), true)
  assert.equal(controller.activateConversation('session-a'), false)
  assert.equal(controller.diagnostics().active, 'interact')
  controller.setState('END_OF_TURN_PENDING')
  assert.equal(controller.diagnostics().active, 'agreement')
  controller.setState('THINKING')
  assert.equal(controller.diagnostics().active, 'agreement')
  for (let index = 0; index < 30; index += 1) controller.update(.1)
  assert.equal(controller.diagnostics().active, 'folded-arms')
  controller.playbackStarted()
  assert.equal(controller.diagnostics().active, 'talking-idle')
  controller.playbackEnded()
  assert.equal(controller.diagnostics().active, 'folded-arms')
  controller.interrupt()
  assert.equal(controller.diagnostics().active, 'alternate-idle')
  controller.setState('ERROR')
  assert.equal(controller.diagnostics().active, 'restrained-clasped')
  controller.setSuspended(true)
  assert.equal(controller.diagnostics().active, undefined)
  controller.setSuspended(false)
  assert.equal(controller.diagnostics().active, 'restrained-clasped')
  assert.ok(root.position.equals(rootPosition))
  assert.ok(root.quaternion.equals(rootQuaternion))
  controller.dispose()
})

test('Free Run greeting settles into an advancing authored neutral-idle loop', () => {
  const root = new THREE.Object3D()
  const bone = new THREE.Object3D()
  bone.name = 'freeRunMotionBone'
  root.add(bone)
  const clips = new Map<ConversationMotionId, THREE.AnimationClip>()
  for (const id of Object.keys(DEFAULT_CONVERSATION_MOTION_USE_CASES) as ConversationMotionId[]) {
    clips.set(id, new THREE.AnimationClip(id, .4, [
      new THREE.QuaternionKeyframeTrack(
        `${bone.name}.quaternion`, [0, .2, .4],
        [0, 0, 0, 1, ...quaternionFromDegrees(3, 0, 0).toArray(), 0, 0, 0, 1],
      ),
    ]))
  }
  const lifecycle = { sessionId: 'free-run-session' }
  const controller = new ConversationMotionController(root, clips)
  controller.setState('IDLE', lifecycle)
  controller.setState('ATTENTIVE', lifecycle)
  assert.equal(controller.activateConversation(lifecycle.sessionId), true)
  controller.setState('LISTENING', lifecycle)
  assert.equal(controller.diagnostics().active, 'interact')
  for (let index = 0; index < 50; index += 1) controller.update(.05)
  const settled = controller.diagnostics()
  assert.equal(settled.catalogReady, true)
  assert.equal(settled.mappedStateMotion, 'neutral-idle')
  assert.equal(settled.active, 'neutral-idle')
  assert.equal(settled.ownership, 'persistent-state')
  assert.equal(settled.actionRunning, true)
  const firstTime = settled.actionTimeSeconds ?? -1
  controller.update(.05)
  const advanced = controller.diagnostics()
  assert.ok((advanced.actionTimeSeconds ?? -1) > firstTime, 'the authored loop time advances')
  for (let index = 0; index < 700; index += 1) controller.update(.05)
  assert.equal(controller.diagnostics().active, 'neutral-idle', 'no legacy ready-state variation replaces the authored baseline')
  controller.dispose()
})

test('temporary completion and unhealthy same-state actions reconcile from current state', () => {
  const root = new THREE.Object3D()
  const bone = new THREE.Object3D()
  bone.name = 'reconcileMotionBone'
  root.add(bone)
  const clips = new Map<ConversationMotionId, THREE.AnimationClip>()
  for (const id of Object.keys(DEFAULT_CONVERSATION_MOTION_USE_CASES) as ConversationMotionId[]) {
    clips.set(id, new THREE.AnimationClip(id, .3, [
      new THREE.QuaternionKeyframeTrack(
        `${bone.name}.quaternion`, [0, .15, .3],
        [0, 0, 0, 1, ...quaternionFromDegrees(0, 4, 0).toArray(), 0, 0, 0, 1],
      ),
    ]))
  }
  const lifecycle = { sessionId: 'session', turnId: 'turn', generationId: 'generation-1' }
  const controller = new ConversationMotionController(root, clips)
  controller.setState('SPEAKING', lifecycle)
  controller.playbackStarted(lifecycle.turnId, lifecycle)
  assert.equal(controller.requestGesture({
    name: 'head_shake', intensity: 1, speed: 1, source: 'diagnostic',
    timestampMs: 1, ...lifecycle,
  }), true)
  for (let index = 0; index < 60; index += 1) controller.update(.05)
  assert.equal(controller.diagnostics().mappedStateMotion, 'talking-idle')
  assert.equal(controller.diagnostics().active, 'talking-idle', 'stored neutral fallback cannot override current SPEAKING state')
  assert.equal(controller.diagnostics().actionRunning, true)

  const probe = controller as unknown as { active?: { action: THREE.AnimationAction } }
  probe.active?.action.stop()
  assert.equal(controller.diagnostics().actionRunning, false)
  controller.setState('SPEAKING', lifecycle)
  assert.equal(controller.diagnostics().active, 'talking-idle')
  assert.equal(controller.diagnostics().actionRunning, true, 'same-state reassertion heals a stopped action')
  const before = controller.diagnostics().actionTimeSeconds ?? -1
  controller.update(.05)
  assert.ok((controller.diagnostics().actionTimeSeconds ?? -1) > before)
  controller.dispose()
})

test('lifecycle replacement rejects stale temporary completion and ownership release restores state', () => {
  const root = new THREE.Object3D()
  const bone = new THREE.Object3D()
  bone.name = 'lifecycleMotionBone'
  root.add(bone)
  const clips = new Map<ConversationMotionId, THREE.AnimationClip>()
  for (const id of Object.keys(DEFAULT_CONVERSATION_MOTION_USE_CASES) as ConversationMotionId[]) {
    clips.set(id, new THREE.AnimationClip(id, .3, [
      new THREE.QuaternionKeyframeTrack(
        `${bone.name}.quaternion`, [0, .3],
        [0, 0, 0, 1, ...quaternionFromDegrees(0, 0, 4).toArray()],
      ),
    ]))
  }
  const oldLifecycle = { sessionId: 'session', turnId: 'turn-1', generationId: 'generation-1' }
  const currentLifecycle = { sessionId: 'session', turnId: 'turn-2', generationId: 'generation-2' }
  const controller = new ConversationMotionController(root, clips)
  controller.setState('SPEAKING', oldLifecycle)
  controller.playbackStarted(oldLifecycle.turnId, oldLifecycle)
  controller.requestGesture({
    name: 'head_shake', intensity: 1, speed: 1, source: 'semantic',
    timestampMs: 1, ...oldLifecycle,
  })
  assert.equal(controller.updateLifecycle(currentLifecycle), true)
  assert.equal(controller.diagnostics().active, 'talking-idle')
  assert.equal(controller.reconcileCurrentStateMotion('stale-completion', oldLifecycle), false)
  controller.update(.1)
  assert.equal(controller.diagnostics().active, 'talking-idle')
  assert.deepEqual(controller.diagnostics().lifecycle, currentLifecycle)

  controller.setSuspended(true)
  assert.equal(controller.diagnostics().active, undefined)
  controller.setSuspended(false)
  assert.equal(controller.diagnostics().active, 'talking-idle')
  assert.equal(controller.diagnostics().actionRunning, true)
  controller.dispose()
})

test('six semantic keys are closed, deterministic, bounded, and lifecycle-aware', () => {
  assert.deepEqual(SEMANTIC_GESTURE_NAMES, [
    'greeting', 'nod', 'head_shake', 'explain', 'emphasize', 'thinking',
  ])
  assert.equal(SEMANTIC_GESTURE_SPECS.head_shake.motion, 'disagreement')
  assert.equal(SEMANTIC_GESTURE_SPECS.explain.motion, 'explanation')
  assert.equal(SEMANTIC_GESTURE_SPECS.emphasize.motion, 'explanation')
  for (const name of SEMANTIC_GESTURE_NAMES) {
    const spec = SEMANTIC_GESTURE_SPECS[name]
    assert.ok(spec.durationSeconds > 0)
    assert.ok(spec.blendInSeconds > 0 && spec.blendOutSeconds > 0)
    assert.ok(spec.cooldownSeconds > 0)
    assert.equal(spec.exclusiveGroup, 'authored-humanoid-motion')
  }

  const root = new THREE.Object3D()
  const bone = new THREE.Object3D()
  bone.name = 'semanticBone'
  root.add(bone)
  const clips = new Map<ConversationMotionId, THREE.AnimationClip>()
  for (const id of Object.keys(DEFAULT_CONVERSATION_MOTION_USE_CASES) as ConversationMotionId[]) {
    clips.set(id, new THREE.AnimationClip(id, .3, [
      new THREE.QuaternionKeyframeTrack(`${bone.name}.quaternion`, [0, .3], [0, 0, 0, 1, ...quaternionFromDegrees(0, 3, 0).toArray()]),
    ]))
  }
  const controller = new ConversationMotionController(root, clips)
  controller.setState('LISTENING', { sessionId: 's', turnId: 'new', generationId: 'g2' })
  assert.equal(controller.requestGesture({ name: 'head_shake', intensity: 9, speed: .01, source: 'diagnostic', timestampMs: 1, sessionId: 's', turnId: 'new', generationId: 'g2' }), true)
  assert.equal(controller.diagnostics().active, 'disagreement')
  assert.equal(controller.requestGesture({ name: 'nod', intensity: 1, speed: 1, source: 'semantic', timestampMs: 2, sessionId: 's', turnId: 'new', generationId: 'g2' }), true)
  assert.equal(controller.diagnostics().queueDepth, 1)
  assert.equal(controller.requestGesture({ name: 'nod', intensity: 1, speed: 1, source: 'semantic', timestampMs: 3, sessionId: 's', turnId: 'old', generationId: 'g1' }), false)
  assert.equal(controller.requestGesture({ name: 'unknown' as never, intensity: 1, speed: 1, source: 'semantic', timestampMs: 4 }), false)
  controller.interrupt()
  assert.equal(controller.diagnostics().queueDepth, 0)
  assert.equal(controller.diagnostics().active, 'alternate-idle')
  controller.dispose()
})

test('official target-VRM retargeting samples a correction and restores the live rig', () => {
  const scene = new THREE.Object3D()
  const arm = new THREE.Object3D()
  arm.name = 'TargetNormalizedLeftUpperArm'
  scene.add(arm)
  const baseline = quaternionFromDegrees(0, 0, 5)
  arm.quaternion.copy(baseline)
  const animation = new VRMAnimation()
  animation.duration = 1
  animation.restHipsPosition.set(0, 1, 0)
  const neutral = new THREE.Quaternion()
  const posed = quaternionFromDegrees(20, -5, 12)
  animation.humanoidTracks.rotation.set('leftUpperArm', new THREE.QuaternionKeyframeTrack(
    'source.quaternion', [0, 1], [...neutral.toArray(), ...posed.toArray()],
  ))
  const vrm = {
    scene,
    meta: { metaVersion: '1' },
    humanoid: {
      normalizedRestPose: { hips: { position: [0, 1, 0] } },
      getNormalizedBoneNode: (name: string) => name === 'leftUpperArm' ? arm : null,
    },
    expressionManager: null,
    lookAt: null,
  } as unknown as VRM

  const result = sampleRetargetedVrmaPose(animation, vrm, ['leftUpperArm'], 1)
  assert.equal(result.retargeter, '@pixiv/three-vrm-animation:createVRMAnimationClip')
  assert.equal(result.sampleTimeSeconds, 1)
  assert.deepEqual(result.sampledBones, ['leftUpperArm'])
  assert.ok(arm.quaternion.angleTo(baseline) < 1e-8, 'sampling restores the live target bone')
  const delta = quaternionFromDegrees(...result.draft.leftUpperArm)
  assert.ok(baseline.clone().multiply(delta).angleTo(posed) < 1e-5, 'draft is relative to target baseline')
})

test('playback clip retains only requested humanoid rotations', () => {
  const scene = new THREE.Object3D()
  const arm = new THREE.Object3D()
  arm.name = 'TargetNormalizedRightUpperArm'
  scene.add(arm)
  const animation = new VRMAnimation()
  animation.duration = 2
  animation.restHipsPosition.set(0, 1, 0)
  animation.humanoidTracks.rotation.set('rightUpperArm', new THREE.QuaternionKeyframeTrack(
    'source.quaternion', [0, 2], [0, 0, 0, 1, ...quaternionFromDegrees(0, 0, -35).toArray()],
  ))
  const vrm = {
    scene,
    meta: { metaVersion: '1' },
    humanoid: {
      normalizedRestPose: { hips: { position: [0, 1, 0] } },
      getNormalizedBoneNode: (name: string) => name === 'rightUpperArm' ? arm : null,
    },
    expressionManager: null,
    lookAt: null,
  } as unknown as VRM
  const result = createRetargetedVrmaAnimationClip(animation, vrm, ['rightUpperArm'])
  assert.equal(result.durationSeconds, 2)
  assert.deepEqual(result.animatedBones, ['rightUpperArm'])
  assert.deepEqual(result.clip.tracks.map((track) => track.name), [`${arm.name}.quaternion`])
})
