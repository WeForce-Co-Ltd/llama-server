import * as THREE from 'three'
import type { VRMHumanoid, VRMHumanBoneName } from '@pixiv/three-vrm'
import type { ConversationMotionId } from './conversation-motion'

type Rotation = (phase: number) => [pitch: number, yaw: number, roll: number]
interface StandingMotion {
  duration: number
  rotations: Partial<Record<VRMHumanBoneName, Rotation>>
}

const sway = (phase: number) => Math.sin(phase * Math.PI * 2)
const ease = (phase: number) => Math.sin(phase * Math.PI) ** 2
const holdEase = (phase: number) => Math.sin(phase * Math.PI) ** 1.4

/*
 * Timestamp: 2026-12-10 | Author: Gemini CLI
 * Slow, poised, asymmetric conversational gestures (single-hand right accent,
 * calm left arm, gentle single nod) to avoid stiff symmetrical waving.
 */
const standingMotions: Record<ConversationMotionId, StandingMotion> = {
  'restrained-clasped': {
    duration: 7.0,
    rotations: { chest: (t) => [0.9 * sway(t), 0, 0] },
  },
  'neutral-idle': {
    duration: 7.0,
    rotations: {
      chest: (t) => [1.1 * sway(t), 0, 0.5 * sway(t)],
      neck: (t) => [0.5 * sway(t), 1.0 * sway(t), 1.0 * sway(t)],
    },
  },
  'talking-idle': {
    duration: 6.5,
    rotations: {
      chest: (t) => [1.5 * sway(t), 1.2 * sway(t), 0.8 * sway(t)],
      head: (t) => [2.4 * sway(t), 2.2 * sway(t), 1.4 * Math.cos(t * Math.PI * 2)],
      // Asymmetric subtle right-arm conversational lift only; left arm stays poised
      rightUpperArm: (t) => [-7 * ease(t), 3 * ease(t), -5 * ease(t)],
      rightLowerArm: (t) => [-9 * ease(t), -6 * ease(t), 4 * ease(t)],
    },
  },
  interact: {
    duration: 3.2,
    rotations: {
      spine: (t) => [6 * ease(t), 0, 0],
      head: (t) => [7 * ease(t), 0, 0],
    },
  },
  'chest-open': {
    duration: 3.2,
    rotations: {
      chest: (t) => [-1.8 * ease(t), 0, 0],
      head: (t) => [2.2 * ease(t), 0, 0],
    },
  },
  'folded-arms': {
    duration: 5.5,
    rotations: {
      chest: (t) => [-1.0 * ease(t), 1.5 * ease(t), 0],
      head: (t) => [-3.2 * holdEase(t), 4.5 * holdEase(t), 5.0 * holdEase(t)],
    },
  },
  'alternate-idle': {
    duration: 6.5,
    rotations: { spine: (t) => [0, 0, 1.2 * sway(t)], chest: (t) => [0.8 * sway(t), 0, 0] },
  },
  agreement: {
    duration: 2.0,
    rotations: {
      chest: (t) => [2.0 * ease(t), 0, 0],
      head: (t) => [9.0 * ease(t), 0, 0],
    },
  },
  disagreement: {
    duration: 2.4,
    rotations: { head: (t) => [0, 10 * sway(t) * ease(t), 0] },
  },
  explanation: {
    duration: 4.2,
    rotations: {
      chest: (t) => [2.2 * ease(t), 1.8 * ease(t), 0],
      head: (t) => [3.2 * ease(t), 2.5 * ease(t), 1.8 * sway(t) * ease(t)],
      // Deliberate single-hand (right) presenter accent; no symmetrical waving
      rightUpperArm: (t) => [-14 * holdEase(t), 8 * holdEase(t), -10 * holdEase(t)],
      rightLowerArm: (t) => [-14 * holdEase(t), -10 * holdEase(t), 6 * holdEase(t)],
    },
  },
}

export function createRelaxedArmPose(humanoid: VRMHumanoid): Map<THREE.Object3D, THREE.Quaternion> {
  const rotations = new Map<THREE.Object3D, THREE.Quaternion>()
  for (const side of ['left', 'right'] as const) {
    const shoulder = humanoid.getNormalizedBoneNode(`${side}Shoulder`)
    const upperArm = humanoid.getNormalizedBoneNode(`${side}UpperArm`)
    const forearm = humanoid.getNormalizedBoneNode(`${side}LowerArm`)
    const hand = humanoid.getNormalizedBoneNode(`${side}Hand`)
    if (!upperArm || !forearm || !hand) continue

    const outward = Math.sign(forearm.position.x) || (side === 'left' ? 1 : -1)
    // Keep the elbow beside the shirt and the wrist slightly forward of it.
    // Aim the tracked segments from this rig's own rest directions.
    const upperDirection = new THREE.Vector3(outward * 0.28, -1, 0.035).normalize()
    const forearmDirection = new THREE.Vector3(outward * 0.16, -1, side === 'left' ? 0.19 : 0.24).normalize()
    const upperRotation = new THREE.Quaternion().setFromUnitVectors(forearm.position.clone().normalize(), upperDirection)
    forearmDirection.applyQuaternion(upperRotation.clone().invert())
    const lowerRotation = new THREE.Quaternion().setFromUnitVectors(hand.position.clone().normalize(), forearmDirection)
    if (shoulder) rotations.set(shoulder, new THREE.Quaternion())
    rotations.set(upperArm, upperRotation)
    rotations.set(forearm, lowerRotation)
    rotations.set(hand, new THREE.Quaternion())
  }
  return rotations
}

export function createStandingConversationClips(
  pose: THREE.AnimationClip,
  humanoid: VRMHumanoid,
  usePreviewClasp = false,
): Map<ConversationMotionId, THREE.AnimationClip> {
  const restRotations = new Map<string, THREE.Quaternion>()
  for (const track of pose.tracks) {
    if (track instanceof THREE.QuaternionKeyframeTrack) {
      restRotations.set(track.name, new THREE.Quaternion().fromArray(track.values))
    }
  }
  const authoredTracks = new Map<string, THREE.QuaternionKeyframeTrack>()
  if (usePreviewClasp) {
    // Reduce the source clavicles' forward/back pitch for this sample's proportions.
    // All arm, wrist and finger keys come directly from the published VRMA.
    const shoulders = new Map([
      [humanoid.getNormalizedBoneNode('leftShoulder')?.name, 0.50],
      [humanoid.getNormalizedBoneNode('rightShoulder')?.name, 0.35],
    ])
    for (const original of pose.tracks) {
      if (!(original instanceof THREE.QuaternionKeyframeTrack)) continue
      const track = original.clone()
      const weight = shoulders.get(THREE.PropertyBinding.parseTrackName(track.name).nodeName)
      if (weight !== undefined) {
        const source = new THREE.Quaternion()
        const angles = new THREE.Euler()
        for (let index = 0; index < track.values.length; index += 4) {
          source.fromArray(track.values, index).normalize()
          angles.setFromQuaternion(source, 'XYZ')
          angles.x *= weight
          source.setFromEuler(angles).toArray(track.values, index)
        }
      }
      authoredTracks.set(track.name, track)
    }
    // An absent VRMA wrist channel denotes the bind rotation.
    for (const side of ['left', 'right'] as const) {
      const wrist = humanoid.getNormalizedBoneNode(`${side}Hand`)
      if (wrist && !restRotations.has(`${wrist.name}.quaternion`)) {
        restRotations.set(`${wrist.name}.quaternion`, new THREE.Quaternion())
      }
    }
  } else {
    for (const [bone, rotation] of createRelaxedArmPose(humanoid)) {
      restRotations.set(`${bone.name}.quaternion`, rotation)
    }
  }

  const clips = new Map<ConversationMotionId, THREE.AnimationClip>()
  for (const id of Object.keys(standingMotions) as ConversationMotionId[]) {
    const { duration, rotations } = standingMotions[id]
    const tracks = new Map<string, THREE.QuaternionKeyframeTrack>()
    for (const [name, rest] of restRotations) {
      const source = authoredTracks.get(name)
      tracks.set(name, source && pose.duration > 0
        ? source.clone().scale(duration / pose.duration)
        : new THREE.QuaternionKeyframeTrack(name, [0], rest.toArray()))
    }
    for (const bone of Object.keys(rotations) as VRMHumanBoneName[]) {
      const node = humanoid.getNormalizedBoneNode(bone)
      const rotate = rotations[bone]
      if (!node || !rotate) continue

      const name = `${node.name}.quaternion`
      const rest = restRotations.get(name) ?? node.quaternion
      const times: number[] = []
      const values: number[] = []
      const direction = new THREE.Euler()
      const rotation = new THREE.Quaternion()
      const frames = Math.ceil(duration * 20)
      for (let frame = 0; frame <= frames; frame += 1) {
        const phase = frame / frames
        const [pitch, yaw, roll] = rotate(phase)
        direction.set(pitch * Math.PI / 180, yaw * Math.PI / 180, roll * Math.PI / 180)
        rotation.setFromEuler(direction).premultiply(rest)
        times.push(phase * duration)
        rotation.toArray(values, frame * 4)
      }
      tracks.set(name, new THREE.QuaternionKeyframeTrack(name, times, values))
    }
    clips.set(id, new THREE.AnimationClip(id, duration, [...tracks.values()]))
  }
  return clips
}
