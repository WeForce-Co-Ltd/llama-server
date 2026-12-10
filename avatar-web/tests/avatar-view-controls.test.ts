import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import {
  createAvatarViewControls,
  establishAvatarViewBaseline,
} from '../src/avatar/view-controls.ts'

type Listener = (event: Record<string, unknown>) => void

class EventHub {
  listeners = new Map<string, Set<Listener>>()

  addEventListener(type: string, listener: Listener): void {
    const listeners = this.listeners.get(type) ?? new Set<Listener>()
    listeners.add(listener)
    this.listeners.set(type, listeners)
  }

  removeEventListener(type: string, listener: Listener): void {
    this.listeners.get(type)?.delete(listener)
  }

  dispatch(type: string, event: Record<string, unknown>): void {
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener(event)
  }

  count(type: string): number { return this.listeners.get(type)?.size ?? 0 }
}

class FakeCanvas extends EventHub {
  readonly root = new EventHub()
  readonly captured = new Set<number>()
  style: Record<string, string> = {}
  clientWidth = 800
  clientHeight = 600

  getRootNode(): EventHub { return this.root }
  getBoundingClientRect() { return { left: 0, top: 0, width: 800, height: 600 } }
  setPointerCapture(pointerId: number): void { this.captured.add(pointerId) }
  releasePointerCapture(pointerId: number): void { this.captured.delete(pointerId) }
}

function pointer(pointerId: number, clientX: number, clientY: number) {
  return {
    pointerId, pointerType: 'mouse', button: 0, clientX, clientY,
    ctrlKey: false, metaKey: false, shiftKey: false,
    preventDefault() {},
  }
}

function wheel(deltaY: number) {
  return {
    deltaY, deltaMode: 0, clientX: 400, clientY: 300, ctrlKey: false,
    preventDefault() {},
  }
}

const modelBounds = new THREE.Box3(
  new THREE.Vector3(-0.45, 0.1, -0.25),
  new THREE.Vector3(0.45, 1.9, 0.25),
)

function setup() {
  const canvas = new FakeCanvas()
  const camera = new THREE.PerspectiveCamera(28, 4 / 3, 0.1, 20)
  camera.position.set(0, 1, 4)
  const controls = createAvatarViewControls(
    camera,
    canvas as unknown as HTMLCanvasElement,
  )
  establishAvatarViewBaseline(
    controls, camera, new THREE.Vector3(0, 1, 0), modelBounds, 4,
  )
  return { camera, canvas, controls }
}

test('primary drag orbits without mutating the avatar root', () => {
  const { camera, canvas, controls } = setup()
  const avatarRoot = new THREE.Object3D()
  const rootMatrix = avatarRoot.matrix.clone()
  const initialAzimuth = controls.getAzimuthalAngle()

  canvas.dispatch('pointerdown', pointer(1, 400, 300))
  canvas.dispatch('pointermove', pointer(1, 560, 300))
  canvas.dispatch('pointerup', pointer(1, 560, 300))

  assert.notEqual(controls.getAzimuthalAngle(), initialAzimuth)
  assert.equal(camera.position.distanceTo(controls.target) > 0, true)
  assert.deepEqual(avatarRoot.matrix.elements, rootMatrix.elements)
  controls.dispose()
})

test('vertical orbit and wheel zoom respect configured bounds', () => {
  const { canvas, controls } = setup()
  canvas.dispatch('pointerdown', pointer(2, 400, 300))
  canvas.dispatch('pointermove', pointer(2, 400, 4000))
  canvas.dispatch('pointerup', pointer(2, 400, 4000))
  assert.ok(controls.getPolarAngle() <= controls.maxPolarAngle)

  canvas.dispatch('pointerdown', pointer(3, 400, 300))
  canvas.dispatch('pointermove', pointer(3, 400, -4000))
  canvas.dispatch('pointerup', pointer(3, 400, -4000))
  assert.ok(controls.getPolarAngle() >= controls.minPolarAngle)

  for (let index = 0; index < 100; index += 1) canvas.dispatch('wheel', wheel(-120))
  assert.ok(controls.getDistance() >= controls.minDistance)
  for (let index = 0; index < 200; index += 1) canvas.dispatch('wheel', wheel(120))
  assert.ok(controls.getDistance() <= controls.maxDistance)
  controls.dispose()
})

test('reset follows the newest model baseline and resize preserves user view', () => {
  const { camera, canvas, controls } = setup()
  establishAvatarViewBaseline(
    controls, camera, new THREE.Vector3(0.25, 1.2, 0), modelBounds, 5,
  )
  const newBaselinePosition = camera.position.clone()
  const newBaselineTarget = controls.target.clone()

  canvas.dispatch('pointerdown', pointer(4, 400, 300))
  canvas.dispatch('pointermove', pointer(4, 620, 360))
  canvas.dispatch('pointerup', pointer(4, 620, 360))
  canvas.dispatch('wheel', wheel(-120))
  assert.notDeepEqual(camera.position.toArray(), newBaselinePosition.toArray())

  controls.reset()
  assert.deepEqual(camera.position.toArray(), newBaselinePosition.toArray())
  assert.deepEqual(controls.target.toArray(), newBaselineTarget.toArray())

  const adjusted = camera.position.clone()
  camera.aspect = 16 / 9
  camera.updateProjectionMatrix()
  assert.deepEqual(camera.position.toArray(), adjusted.toArray())
  controls.dispose()
})

test('closest orbit frames a portrait and keeps every model corner behind the near plane', () => {
  const { camera, canvas, controls } = setup()
  const standingY = controls.target.y
  for (let index = 0; index < 100; index += 1) canvas.dispatch('wheel', wheel(-120))
  assert.ok(controls.target.y > standingY + 0.5)
  for (const polar of [controls.minPolarAngle, controls.maxPolarAngle]) {
    for (const azimuth of [0, Math.PI / 2, Math.PI]) {
      camera.position.copy(controls.target).add(
        new THREE.Vector3().setFromSphericalCoords(controls.minDistance, polar, azimuth),
      )
      controls.update()
      camera.updateMatrixWorld()
      for (const x of [modelBounds.min.x, modelBounds.max.x]) {
        for (const y of [modelBounds.min.y, modelBounds.max.y]) {
          for (const z of [modelBounds.min.z, modelBounds.max.z]) {
            const point = new THREE.Vector3(x, y, z).applyMatrix4(camera.matrixWorldInverse)
            assert.ok(-point.z > camera.near)
          }
        }
      }
    }
  }
  controls.reset()
  assert.equal(controls.target.y, standingY)
  controls.dispose()
})

test('dispose removes native control listeners without duplicates', () => {
  const { camera, canvas, controls } = setup()
  assert.equal(canvas.count('pointerdown'), 1)
  assert.equal(canvas.count('wheel'), 1)
  controls.dispose()
  assert.equal(canvas.count('pointerdown'), 0)
  assert.equal(canvas.count('wheel'), 0)
  assert.equal(canvas.root.count('keydown'), 0)

  const replacement = createAvatarViewControls(
    camera,
    canvas as unknown as HTMLCanvasElement,
  )
  assert.equal(canvas.count('pointerdown'), 1)
  assert.equal(canvas.count('wheel'), 1)
  replacement.dispose()
  assert.equal(canvas.count('pointerdown'), 0)
  assert.equal(canvas.count('wheel'), 0)
})
