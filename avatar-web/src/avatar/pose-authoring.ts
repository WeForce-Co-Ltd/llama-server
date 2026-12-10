import type { PoseReviewAdjustmentDraft, PoseReviewEntry } from './body-language'

export const POSE_REVIEW_CRITERIA = [
  'front', 'left30', 'right30', 'transition',
] as const

export type PoseReviewCriterion = typeof POSE_REVIEW_CRITERIA[number]
export type PoseReviewVerdict = 'NOT_REVIEWED' | 'PASS' | 'NEEDS_TUNING' | 'UNSAFE'

export interface PoseReviewChecklist {
  front: PoseReviewVerdict
  left30: PoseReviewVerdict
  right30: PoseReviewVerdict
  transition: PoseReviewVerdict
}

export interface PoseDraftSource {
  kind: 'manual' | 'vrma' | 'legacy-v1'
  fileName?: string
  fileSha256?: string
  clipIndex?: number
  sampleTimeSeconds?: number
  durationSeconds?: number
  retargeter?: string
  licenseReference?: string
}

export interface StoredPoseDraftV2 {
  schemaVersion: 2
  modelIdentity: string
  modelSha256: string
  entry: PoseReviewEntry
  status: 'DRAFT' | 'LEGACY_UNREVIEWED'
  adjustments: PoseReviewAdjustmentDraft
  review: PoseReviewChecklist
  source: PoseDraftSource
  updatedAt: string
}

export interface StoredPoseSetApprovalV2 {
  schemaVersion: 2
  modelIdentity: string
  modelSha256: string
  status: 'ACCEPTED'
  entrySignatures: Record<string, string>
  acceptedAt: string
}

export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

interface StoredPoseDraftV1 {
  schemaVersion: 1
  modelIdentity: string
  entry: string
  adjustments: PoseReviewAdjustmentDraft
}

const emptyReview = (): PoseReviewChecklist => ({
  front: 'NOT_REVIEWED', left30: 'NOT_REVIEWED', right30: 'NOT_REVIEWED', transition: 'NOT_REVIEWED',
})

function validReview(value: unknown): value is PoseReviewChecklist {
  if (!value || typeof value !== 'object') return false
  const review = value as Partial<PoseReviewChecklist>
  const allowed: readonly PoseReviewVerdict[] = ['NOT_REVIEWED', 'PASS', 'NEEDS_TUNING', 'UNSAFE']
  return POSE_REVIEW_CRITERIA.every((key) => allowed.includes(review[key] as PoseReviewVerdict))
}

function validAdjustments(value: unknown): value is PoseReviewAdjustmentDraft {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const entries = Object.entries(value)
  return entries.length <= 64 && entries.every(([, axes]) => (
    Array.isArray(axes) && axes.length === 3 && axes.every(Number.isFinite)
  ))
}

export function poseDraftKey(modelSha256: string, entry: string): string {
  return `edge-vrm.pose-draft.v2:${modelSha256}:${entry}`
}

export function poseSetApprovalKey(modelSha256: string): string {
  return `edge-vrm.pose-set-approval.v2:${modelSha256}`
}

export function legacyPoseDraftKey(modelIdentity: string, entry: string): string {
  return `edge-vrm.pose-draft.v1:${encodeURIComponent(modelIdentity)}:${entry}`
}

export function poseDraftSignature(draft: StoredPoseDraftV2): string {
  const adjustments = Object.fromEntries(Object.entries(draft.adjustments).sort(([a], [b]) => a.localeCompare(b)))
  return JSON.stringify({
    modelSha256: draft.modelSha256,
    entry: draft.entry,
    adjustments,
    review: draft.review,
    source: draft.source,
  })
}

export function readPoseDraft(
  storage: StorageLike,
  modelIdentity: string,
  modelSha256: string,
  entry: PoseReviewEntry,
): StoredPoseDraftV2 | undefined {
  try {
    const raw = storage.getItem(poseDraftKey(modelSha256, entry))
    if (raw) {
      const value = JSON.parse(raw) as Partial<StoredPoseDraftV2>
      if (
        value.schemaVersion !== 2 || value.modelIdentity !== modelIdentity
        || value.modelSha256 !== modelSha256 || value.entry !== entry
        || (value.status !== 'DRAFT' && value.status !== 'LEGACY_UNREVIEWED')
        || !validAdjustments(value.adjustments) || !validReview(value.review)
        || !value.source || typeof value.source !== 'object' || typeof value.updatedAt !== 'string'
      ) return undefined
      return value as StoredPoseDraftV2
    }

    const legacyRaw = storage.getItem(legacyPoseDraftKey(modelIdentity, entry))
    if (!legacyRaw) return undefined
    const legacy = JSON.parse(legacyRaw) as Partial<StoredPoseDraftV1>
    if (
      legacy.schemaVersion !== 1 || legacy.modelIdentity !== modelIdentity
      || legacy.entry !== entry || !validAdjustments(legacy.adjustments)
    ) return undefined
    return {
      schemaVersion: 2,
      modelIdentity,
      modelSha256,
      entry,
      status: 'LEGACY_UNREVIEWED',
      adjustments: legacy.adjustments,
      review: emptyReview(),
      source: { kind: 'legacy-v1' },
      updatedAt: 'Unknown',
    }
  } catch {
    return undefined
  }
}

export function writePoseDraft(storage: StorageLike, draft: StoredPoseDraftV2): boolean {
  if (!validAdjustments(draft.adjustments) || !validReview(draft.review)) return false
  try {
    storage.setItem(poseDraftKey(draft.modelSha256, draft.entry), JSON.stringify(draft))
    // Any edit invalidates the whole accepted set until every entry is reviewed again.
    storage.removeItem(poseSetApprovalKey(draft.modelSha256))
    return true
  } catch {
    return false
  }
}

export function deletePoseDraft(
  storage: StorageLike,
  modelSha256: string,
  entry: PoseReviewEntry,
): void {
  storage.removeItem(poseDraftKey(modelSha256, entry))
  storage.removeItem(poseSetApprovalKey(modelSha256))
}

export function approvePoseSet(
  storage: StorageLike,
  modelIdentity: string,
  modelSha256: string,
  requiredEntries: readonly PoseReviewEntry[],
  nowIso: string,
): { accepted: boolean; incomplete: PoseReviewEntry[] } {
  const drafts = requiredEntries.map((entry) => readPoseDraft(storage, modelIdentity, modelSha256, entry))
  const incomplete = requiredEntries.filter((_, index) => {
    const draft = drafts[index]
    return !draft || draft.status !== 'DRAFT'
      || POSE_REVIEW_CRITERIA.some((criterion) => draft.review[criterion] !== 'PASS')
  })
  if (incomplete.length) return { accepted: false, incomplete }
  const entrySignatures = Object.fromEntries(drafts.map((draft) => [draft!.entry, poseDraftSignature(draft!)]))
  const approval: StoredPoseSetApprovalV2 = {
    schemaVersion: 2, modelIdentity, modelSha256, status: 'ACCEPTED', entrySignatures, acceptedAt: nowIso,
  }
  try {
    storage.setItem(poseSetApprovalKey(modelSha256), JSON.stringify(approval))
    return { accepted: true, incomplete: [] }
  } catch {
    return { accepted: false, incomplete: [...requiredEntries] }
  }
}

export function acceptedPoseDrafts(
  storage: StorageLike,
  modelIdentity: string,
  modelSha256: string,
  requiredEntries: readonly PoseReviewEntry[],
): Map<PoseReviewEntry, StoredPoseDraftV2> | undefined {
  try {
    const approval = JSON.parse(storage.getItem(poseSetApprovalKey(modelSha256)) ?? 'null') as Partial<StoredPoseSetApprovalV2> | null
    if (
      approval?.schemaVersion !== 2 || approval.status !== 'ACCEPTED'
      || approval.modelIdentity !== modelIdentity || approval.modelSha256 !== modelSha256
      || !approval.entrySignatures || typeof approval.entrySignatures !== 'object'
    ) return undefined
    const result = new Map<PoseReviewEntry, StoredPoseDraftV2>()
    for (const entry of requiredEntries) {
      const draft = readPoseDraft(storage, modelIdentity, modelSha256, entry)
      if (!draft || approval.entrySignatures[entry] !== poseDraftSignature(draft)) return undefined
      result.set(entry, draft)
    }
    return result
  } catch {
    return undefined
  }
}

export async function sha256Hex(buffer: ArrayBuffer): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', buffer))
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

export function newPoseDraft(
  modelIdentity: string,
  modelSha256: string,
  entry: PoseReviewEntry,
  adjustments: PoseReviewAdjustmentDraft,
  review: PoseReviewChecklist,
  source: PoseDraftSource,
  updatedAt: string,
): StoredPoseDraftV2 {
  return {
    schemaVersion: 2, modelIdentity, modelSha256, entry, status: 'DRAFT',
    adjustments, review, source, updatedAt,
  }
}

export function blankPoseReview(): PoseReviewChecklist { return emptyReview() }
