/*
 * Code Attribution:
 * Timestamp: 2026-12-09
 * Author: Gemini CLI
 * Note: Procedural Bose QuietComfort Ultra-style over-ear headphones attached to the VRM head bone.
 *       Moves synchronously with head nods, gaze, and idle sway. Disable via ?headphones=off.
 */
import type { VRM } from '@pixiv/three-vrm'
import * as THREE from 'three'

const ACCESSORY_NAME = 'WeForceBoseHeadphones'

function createBoseLogoTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = 256
  canvas.height = 96
  const ctx = canvas.getContext('2d')
  if (ctx) {
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.fillStyle = '#c8d0d8'
    ctx.font = 'italic 900 44px "Arial Black", "Helvetica Neue", Arial, sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText('BOSE', canvas.width / 2, canvas.height / 2 + 2)
  }
  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.needsUpdate = true
  return tex
}

function buildEarCup(
  side: -1 | 1,
  matteShell: THREE.MeshStandardMaterial,
  padLeather: THREE.MeshStandardMaterial,
  metalYoke: THREE.MeshStandardMaterial,
  logoMat: THREE.MeshBasicMaterial,
): THREE.Group {
  const cup = new THREE.Group()

  // Plush oval over-ear cushion (torus scaled to ergonomic vertical oval)
  const cushion = new THREE.Mesh(new THREE.TorusGeometry(0.038, 0.014, 16, 36), padLeather)
  cushion.rotation.y = Math.PI / 2
  cushion.scale.set(1.0, 1.24, 0.92)
  cushion.position.x = -side * 0.011
  cup.add(cushion)

  // Inner acoustic scrim plate
  const scrim = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.034, 0.006, 28), padLeather)
  scrim.rotation.z = Math.PI / 2
  scrim.scale.set(1.2, 1.0, 0.9)
  scrim.position.x = -side * 0.008
  cup.add(scrim)

  // Sculpted matte outer earcup shell (Bose QC Ultra silhouette)
  const shell = new THREE.Mesh(new THREE.SphereGeometry(0.044, 28, 20), matteShell)
  shell.scale.set(0.54, 1.18, 0.92)
  shell.position.x = side * 0.007
  cup.add(shell)

  // Outer flat metallic accent ring
  const trim = new THREE.Mesh(new THREE.TorusGeometry(0.032, 0.0022, 12, 32), metalYoke)
  trim.rotation.y = Math.PI / 2
  trim.scale.set(1.0, 1.2, 0.9)
  trim.position.x = side * 0.025
  cup.add(trim)

  // Brushed aluminum yoke arm connecting headband slider cleanly to earcup
  const yoke = new THREE.Mesh(new THREE.CylinderGeometry(0.0055, 0.0068, 0.072, 14), metalYoke)
  yoke.position.set(side * 0.015, 0.052, 0.0)
  yoke.rotation.z = side * 0.18
  cup.add(yoke)

  // Crisp BOSE wordmark decal on outer shell
  const logoPlane = new THREE.Mesh(new THREE.PlaneGeometry(0.046, 0.017), logoMat)
  logoPlane.position.set(side * 0.0315, 0.0, 0.0)
  logoPlane.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2
  cup.add(logoPlane)

  return cup
}

export function attachBoseHeadphones(vrm: VRM): void {
  const pref = new URLSearchParams(window.location.search).get('headphones')
  if (pref === 'off' || pref === '0' || pref === 'false') return

  /* Timestamp: 2026-12-09 | Author: Gemini CLI
   * Attach to getNormalizedBoneNode('head') so local axes are guaranteed VRM 1.0 standard
   * (+X left, +Y up, +Z forward) instead of the 90-deg rotated raw J_Bip_C_Head joint. */
  const headBone =
    vrm.humanoid?.getNormalizedBoneNode('head') ?? vrm.humanoid?.getRawBoneNode('head')
  if (!headBone) return

  const existing = headBone.getObjectByName(ACCESSORY_NAME)
  if (existing) headBone.remove(existing)

  const root = new THREE.Group()
  root.name = ACCESSORY_NAME

  const matteShell = new THREE.MeshStandardMaterial({
    color: 0x1b1f25,
    roughness: 0.42,
    metalness: 0.18,
  })
  const padLeather = new THREE.MeshStandardMaterial({
    color: 0x121418,
    roughness: 0.72,
    metalness: 0.05,
  })
  const metalYoke = new THREE.MeshStandardMaterial({
    color: 0x5c6470,
    roughness: 0.26,
    metalness: 0.82,
  })
  const logoMat = new THREE.MeshBasicMaterial({
    map: createBoseLogoTexture(),
    transparent: true,
    depthWrite: false,
  })

  // Headband outer band + inner soft padding curving cleanly ABOVE the hair crown (peak y=0.235m)
  const archPoints: THREE.Vector3[] = []
  const steps = 28
  for (let i = 0; i <= steps; i++) {
    const t = i / steps
    const angle = Math.PI * (0.06 + 0.88 * t) // right to left over top
    const x = Math.cos(angle) * 0.114
    const y = 0.095 + Math.sin(angle) * 0.140
    const z = -0.010
    archPoints.push(new THREE.Vector3(x, y, z))
  }
  const archCurve = new THREE.CatmullRomCurve3(archPoints)
  const headband = new THREE.Mesh(
    new THREE.TubeGeometry(archCurve, 36, 0.014, 14, false),
    matteShell,
  )
  headband.scale.set(1.0, 1.0, 1.6)
  root.add(headband)

  const cushionBand = new THREE.Mesh(
    new THREE.TubeGeometry(archCurve, 36, 0.011, 12, false),
    padLeather,
  )
  cushionBand.scale.set(0.95, 0.96, 1.35)
  cushionBand.position.y = -0.005
  root.add(cushionBand)

  // Left & Right over-ear Bose cups aligned directly over the ears
  const leftCup = buildEarCup(1, matteShell, padLeather, metalYoke, logoMat)
  leftCup.position.set(0.095, 0.068, -0.010)
  leftCup.rotation.z = -0.06
  root.add(leftCup)

  const rightCup = buildEarCup(-1, matteShell, padLeather, metalYoke, logoMat)
  rightCup.position.set(-0.095, 0.068, -0.010)
  rightCup.rotation.z = 0.06
  root.add(rightCup)

  headBone.add(root)
}
