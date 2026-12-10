import assert from 'node:assert/strict'
import test from 'node:test'
import {
  MODEL_HEALTH_KEYS, classifyModelHealth, type ModelHealthMeasurements,
} from '../src/avatar/model-health.ts'

const healthy = (): ModelHealthMeasurements => ({
  modelName: 'fixture', humanoidBoneCount: 55, hasHumanoid: true, hasFiniteRestPose: true,
  hasHead: true, hasEyes: true, hasHands: true, hasJaw: true, vowelExpressions: 5,
  hasBlink: true, hasLookAt: true, springJointCount: 12, colliderCount: 4,
  compatibleMaterialCount: 3, incompatibleMaterialCount: 0, transparentMaterialCount: 1,
  textureCount: 4, textureBytes: 1024, triangleCount: 12000, drawCallCount: 4,
  height: 1.65, width: .5, groundError: .001, cameraFramed: true, authors: ['author'],
  commercialUse: 'corporation', modification: 'allowModification',
  redistribution: 'allowed', licenseUrl: 'https://example.invalid/license',
})
test('model health produces one visible classification for every required field', () => {
  const report = classifyModelHealth(healthy(), '2026-08-12T00:00:00.000Z')
  assert.equal(report.overall, 'PASS')
  assert.deepEqual(report.items.map((entry) => entry.key), MODEL_HEALTH_KEYS)
  assert.equal(report.generatedAt, '2026-08-12T00:00:00.000Z')
})

test('optional capability gaps declare fallbacks and missing permissions stay unknown', () => {
  const input = healthy()
  Object.assign(input, {
    hasEyes: false, hasHands: false, hasJaw: false, vowelExpressions: 5,
    hasLookAt: false, springJointCount: 0, colliderCount: 0,
    commercialUse: undefined, modification: undefined, redistribution: undefined,
    licenseUrl: undefined,
  })
  const report = classifyModelHealth(input)
  assert.equal(report.overall, 'DEGRADED')
  assert.equal(report.items.find((entry) => entry.key === 'eyes')?.status, 'PASS_WITH_FALLBACK')
  assert.match(report.items.find((entry) => entry.key === 'commercialUse')?.detail ?? '', /UNKNOWN/)
  assert.equal(report.items.find((entry) => entry.key === 'commercialUse')?.status, 'DEGRADED')
})

test('missing essential humanoid or framing information is blocked honestly', () => {
  const input = healthy()
  input.hasHumanoid = false
  input.hasFiniteRestPose = false
  input.cameraFramed = false
  const report = classifyModelHealth(input)
  assert.equal(report.overall, 'BLOCKED')
  assert.equal(report.items.find((entry) => entry.key === 'humanoid')?.status, 'BLOCKED')
  assert.equal(report.items.find((entry) => entry.key === 'cameraFraming')?.status, 'BLOCKED')
})
