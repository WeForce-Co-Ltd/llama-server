import { MToonMaterial, type VRM } from '@pixiv/three-vrm'
import { MathUtils, Mesh, Source, type BufferGeometry } from 'three'

const shirtMaterial = 'Tops_01_CLOTH'

export function isPreviewAvatar(vrm: VRM): boolean {
  const meta = vrm.meta
  return meta.metaVersion === '1' && meta.name === 'VRM1_Constraint_Twist_Sample' && meta.version === 'v1.0.1'
}

/** Tailor the waist of the stock sample in bind space before skinning. */
export function fitPreviewShirtWaist(vrm: VRM): void {
  if (!isPreviewAvatar(vrm)) return
  const fitted = new Set<BufferGeometry>()
  vrm.scene.traverse((mesh) => {
    if (!(mesh instanceof Mesh) || fitted.has(mesh.geometry)) return
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
    if (!materials.some((material) => material.name === shirtMaterial)) return
    const geometry = mesh.geometry
    fitted.add(geometry)
    const position = geometry.getAttribute('position').clone()
    for (let i = 0; i < position.count; i++) {
      const y = position.getY(i)
      // Leave room over the shorts and taper only the panel above the waistband.
      const waist = MathUtils.smoothstep(y, 1.00, 1.03) * (1 - MathUtils.smoothstep(y, 1.07, 1.19))
      const taper = 1 - 0.09 * waist
      position.setXYZ(i, position.getX(i) * taper, y, position.getZ(i) * taper)
    }
    geometry.setAttribute('position', position)
    geometry.computeVertexNormals()
    geometry.computeBoundingBox()
    geometry.computeBoundingSphere()
  })
}

/** Place WeForce front logo and Chinese back print on the sample's separate shirt panels.
 * Timestamp: 2026-12-10 | Author: Gemini CLI
 * Note: Applies official WeForce SVG logo (front) and Traditional Chinese brand typography
 *       "沃福仕 / 沃福仕股份有限公司" (back). Supports ?shirt=plain for unprinted shirt.
 */
export async function applyWeForceShirt(vrm: VRM, isCurrent: () => boolean): Promise<void> {
  if (!isPreviewAvatar(vrm)) return
  const shirtMode = new URLSearchParams(window.location.search).get('shirt')
  if (shirtMode === 'plain') return

  const materials = vrm.materials?.filter((material): material is MToonMaterial => (
    material instanceof MToonMaterial
    && (material.name === shirtMaterial || material.name === `${shirtMaterial} (Outline)`)
  ))
  const map = materials?.find((material) => !material.isOutline)?.map
  const original = map?.image as HTMLImageElement | ImageBitmap | undefined
  if (!materials || !map || original?.width !== 1024 || original.height !== 2048) return

  const logo = new Image()
  logo.src = '/avatar/weforce-logo.svg'
  await logo.decode()
  if (!isCurrent()) return

  const atlas = document.createElement('canvas')
  atlas.width = original.width
  atlas.height = original.height
  const context = atlas.getContext('2d')
  if (!context) return

  context.drawImage(original, 0, 0)

  // Front panel (upper half of atlas): official WeForce vector logo centered on chest
  const frontWidth = 350
  const aspect = (logo.naturalHeight || 20) / (logo.naturalWidth || 150)
  const frontHeight = frontWidth * aspect
  context.drawImage(logo, (atlas.width - frontWidth) / 2, 430, frontWidth, frontHeight)

  // Subtle WeForce red accent line beneath front chest logo
  context.fillStyle = '#E50011'
  context.fillRect((atlas.width - 140) / 2, 430 + frontHeight + 14, 140, 4)

  // Back panel (lower half of atlas): Traditional Chinese company name in WeForce brand palette
  const centerX = atlas.width / 2
  context.textAlign = 'center'
  context.textBaseline = 'middle'

  // Large bold Chinese brand mark "沃福仕"
  context.fillStyle = '#221814'
  context.font = '800 68px "PingFang TC", "Noto Sans TC", "Microsoft JhengHei", sans-serif'
  context.fillText('沃福仕', centerX, 1740)

  // Signature WeForce red divider bar
  context.fillStyle = '#E50011'
  context.fillRect(centerX - 115, 1790, 230, 6)

  // Full official Chinese company name
  context.fillStyle = '#221814'
  context.font = '600 28px "PingFang TC", "Noto Sans TC", "Microsoft JhengHei", sans-serif'
  context.fillText('沃福仕股份有限公司', centerX, 1830)

  // Clean English subtitle
  context.fillStyle = '#555555'
  context.font = '500 18px "Century Gothic", system-ui, sans-serif'
  context.fillText('WeForce Co., Ltd.', centerX, 1866)

  const garmentMap = map.clone()
  garmentMap.source = new Source(atlas)
  garmentMap.needsUpdate = true
  for (const material of materials) {
    material.map = garmentMap
    material.shadeMultiplyTexture = garmentMap
    material.needsUpdate = true
  }
}
