import assert from 'node:assert/strict'
import test from 'node:test'
import {
  acceptedPoseDrafts, approvePoseSet, blankPoseReview, legacyPoseDraftKey,
  newPoseDraft, poseDraftKey, poseSetApprovalKey, readPoseDraft, writePoseDraft,
  type StorageLike,
} from '../src/avatar/pose-authoring.ts'
import type { PoseReviewEntry } from '../src/avatar/body-language.ts'
import { POSE_REVIEW_SEQUENCE } from '../src/avatar/body-language.ts'
import { POSE_ART_DIRECTION } from '../src/avatar/pose-art-direction.ts'

class MemoryStorage implements StorageLike {
  readonly values = new Map<string, string>()
  getItem(key: string): string | null { return this.values.get(key) ?? null }
  setItem(key: string, value: string): void { this.values.set(key, value) }
  removeItem(key: string): void { this.values.delete(key) }
}

const identity = 'Sample B|1|hips,head'
const hash = 'a'.repeat(64)
const entries: PoseReviewEntry[] = ['soft_neutral', 'greeting']
const passed = { front: 'PASS', left30: 'PASS', right30: 'PASS', transition: 'PASS' } as const

test('legacy v1 pose data is quarantined and never accepted implicitly', () => {
  const storage = new MemoryStorage()
  storage.setItem(legacyPoseDraftKey(identity, 'soft_neutral'), JSON.stringify({
    schemaVersion: 1, modelIdentity: identity, entry: 'soft_neutral',
    adjustments: { leftHand: [1, 2, 3] },
  }))
  const draft = readPoseDraft(storage, identity, hash, 'soft_neutral')
  assert.equal(draft?.status, 'LEGACY_UNREVIEWED')
  assert.deepEqual(draft?.review, blankPoseReview())
  assert.equal(acceptedPoseDrafts(storage, identity, hash, ['soft_neutral']), undefined)
  assert.equal(storage.getItem(poseDraftKey(hash, 'soft_neutral')), null, 'migration is read-only')
})

test('whole-set approval requires every entry and every visual gate to pass', () => {
  const storage = new MemoryStorage()
  const first = newPoseDraft(
    identity, hash, 'soft_neutral', { chest: [1, 0, 0] }, passed,
    { kind: 'manual' }, '2026-08-12T01:00:00.000Z',
  )
  assert.equal(writePoseDraft(storage, first), true)
  let result = approvePoseSet(storage, identity, hash, entries, '2026-08-12T01:01:00.000Z')
  assert.equal(result.accepted, false)
  assert.deepEqual(result.incomplete, ['greeting'])

  const second = newPoseDraft(
    identity, hash, 'greeting', { rightHand: [0, 2, 0] },
    { ...passed, transition: 'NEEDS_TUNING' }, { kind: 'vrma', fileSha256: 'b'.repeat(64) },
    '2026-08-12T01:02:00.000Z',
  )
  writePoseDraft(storage, second)
  result = approvePoseSet(storage, identity, hash, entries, '2026-08-12T01:03:00.000Z')
  assert.equal(result.accepted, false)
  assert.deepEqual(result.incomplete, ['greeting'])

  writePoseDraft(storage, { ...second, review: passed })
  result = approvePoseSet(storage, identity, hash, entries, '2026-08-12T01:04:00.000Z')
  assert.equal(result.accepted, true)
  assert.equal(acceptedPoseDrafts(storage, identity, hash, entries)?.size, 2)
})

test('editing one draft invalidates an accepted whole set', () => {
  const storage = new MemoryStorage()
  for (const entry of entries) {
    writePoseDraft(storage, newPoseDraft(
      identity, hash, entry, { head: [1, 0, 0] }, passed,
      { kind: 'manual' }, `2026-08-12T01:0${entry.length}:00.000Z`,
    ))
  }
  assert.equal(approvePoseSet(storage, identity, hash, entries, '2026-08-12T01:10:00.000Z').accepted, true)
  assert.ok(storage.getItem(poseSetApprovalKey(hash)))
  const draft = readPoseDraft(storage, identity, hash, 'soft_neutral')!
  assert.equal(writePoseDraft(storage, { ...draft, adjustments: { head: [2, 0, 0] } }), true)
  assert.equal(storage.getItem(poseSetApprovalKey(hash)), null)
  assert.equal(acceptedPoseDrafts(storage, identity, hash, entries), undefined)
})

test('model hash mismatch cannot reuse drafts or approvals', () => {
  const storage = new MemoryStorage()
  writePoseDraft(storage, newPoseDraft(
    identity, hash, 'soft_neutral', { head: [1, 0, 0] }, passed,
    { kind: 'manual' }, '2026-08-12T01:00:00.000Z',
  ))
  assert.equal(readPoseDraft(storage, identity, 'c'.repeat(64), 'soft_neutral'), undefined)
})

test('every review entry has an observable art-direction brief rather than a guessed angle preset', () => {
  assert.deepEqual(Object.keys(POSE_ART_DIRECTION).sort(), [...POSE_REVIEW_SEQUENCE].sort())
  for (const entry of POSE_REVIEW_SEQUENCE) {
    const brief = POSE_ART_DIRECTION[entry]
    assert.ok(brief.meaning.length > 8, `${entry} meaning`)
    assert.ok(brief.lineOfAction.length > 8, `${entry} line of action`)
    assert.ok(brief.weightAndBalance.length > 8, `${entry} balance`)
    assert.ok(brief.handsAndElbows.length > 8, `${entry} hands and elbows`)
    assert.ok(brief.contact.length > 5, `${entry} contact`)
    assert.ok(brief.negativeSpace.length > 8, `${entry} negative space`)
  }
})
