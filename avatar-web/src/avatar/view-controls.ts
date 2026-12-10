import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'

interface ZoomFraming {
  standingY: number
  portraitY: number
  standingDistance: number
}

const zoomFraming = new WeakMap<OrbitControls, ZoomFraming>()

export function createAvatarViewControls(
  camera: THREE.PerspectiveCamera,
  canvas: HTMLCanvasElement,
): OrbitControls {
  const controls = new OrbitControls(camera, canvas)
  controls.enablePan = false
  controls.enableRotate = true
  controls.enableZoom = true
  controls.enableDamping = false
  controls.rotateSpeed = 0.65
  controls.zoomSpeed = 0.8
  controls.minPolarAngle = Math.PI * 0.12
  controls.maxPolarAngle = Math.PI * 0.495
  controls.mouseButtons.LEFT = THREE.MOUSE.ROTATE
  controls.mouseButtons.MIDDLE = null
  controls.mouseButtons.RIGHT = null
  controls.touches.ONE = null
  controls.touches.TWO = null
  controls.enabled = false
  // Touch navigation is deliberately outside this baseline. Preserve normal
  // page touch behavior after OrbitControls installs its mouse/wheel hooks.
  canvas.style.touchAction = 'auto'
  controls.addEventListener('change', () => {
    const framing = zoomFraming.get(controls)
    if (!framing) return
    const portraitWeight = 1 - THREE.MathUtils.smoothstep(
      controls.getDistance(), controls.minDistance, framing.standingDistance,
    )
    const targetY = THREE.MathUtils.lerp(framing.standingY, framing.portraitY, portraitWeight)
    // Moving the target and camera together preserves the orbit angle.
    camera.position.y += targetY - controls.target.y
    controls.target.y = targetY
  })
  return controls
}

export function establishAvatarViewBaseline(
  controls: OrbitControls,
  camera: THREE.PerspectiveCamera,
  target: THREE.Vector3,
  bounds: THREE.Box3,
  framingDistance: number,
): void {
  const size = bounds.getSize(new THREE.Vector3())
  const center = bounds.getCenter(new THREE.Vector3())
  const height = Math.max(0.1, size.y)
  const portraitY = Math.max(target.y, bounds.min.y + size.y * 0.82)
  const verticalReach = Math.max(Math.abs(center.y - target.y), Math.abs(center.y - portraitY))
  const radius = Math.hypot(
    size.x / 2 + Math.abs(center.x - target.x),
    size.y / 2 + verticalReach,
    size.z / 2 + Math.abs(center.z - target.z),
  )
  const motionMargin = Math.max(0.035, height * 0.1)
  camera.near = Math.max(0.005, height * 0.015)
  controls.minDistance = radius + motionMargin + camera.near
  controls.maxDistance = Math.max(controls.minDistance * 1.25, framingDistance * 2.5)
  camera.far = Math.max(20, controls.maxDistance + radius + motionMargin)
  camera.updateProjectionMatrix()

  zoomFraming.set(controls, {
    standingY: target.y,
    portraitY,
    standingDistance: Math.max(framingDistance, controls.minDistance + motionMargin),
  })
  controls.target.copy(target)
  controls.enabled = true
  controls.update()
  controls.saveState()
}
