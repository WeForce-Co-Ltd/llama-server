import type { VisemeWeights } from 'three-vrm-lip-sync'

/* Timestamp: 2026-12-10 | Author: Gemini CLI — Keep SpeechMouth type decoupled from removed legacy audio.ts. */
export interface SpeechMouth {
  active: boolean
  level: number
  vowels?: VisemeWeights
}

export type RuntimeState =
  | 'BOOTING' | 'READY' | 'LISTENING' | 'USER_SPEAKING' | 'ENDPOINTING'
  | 'TRANSCRIBING' | 'THINKING' | 'SPEAKING' | 'INTERRUPTING' | 'ERROR' | 'STOPPED'

export interface AvatarControl {
  emotion: 'neutral' | 'happy' | 'excited' | 'concerned' | 'sad' | 'annoyed' | 'thinking' | 'surprised'
  intensity: number
  gesture: 'none' | 'nod' | 'head_tilt' | 'shake_head' | 'wave' | 'comfort'
  gaze: 'user' | 'thinking' | 'away' | 'neutral'
}

export interface ServerEvent {
  v: 1
  type: string
  session_id?: string
  state?: RuntimeState
  turn_id?: string
  generation_id?: string
  generation_ownership?: 'PENDING_TRANSCRIPT' | 'CURRENT_MEANINGFUL'
  disposition?: string
  active_turn_id?: string | null
  active_generation_id?: string | null
  chunk_id?: string
  name?: string
  sequence?: number
  text?: string
  chunk_text?: string
  character_count?: number
  reason?: string
  probability?: number
  profile?: string
  privacy_scope?: string
  providers?: Record<string, string>
  audio_base64?: string
  mime?: string
  sample_rate?: number
  channels?: number
  pcm_format?: string
  monotonic_ms?: number
  unix_ms?: number
  since_speech_end_ms?: number | null
  audio_duration_ms?: number
  metrics?: Record<string, unknown>
  emotion?: AvatarControl['emotion']
  intensity?: number
  gesture?: AvatarControl['gesture']
  gaze?: AvatarControl['gaze']
  code?: string
  detail?: string
  health?: string
  recovery?: string
  sequence_id?: string
  client_send_perf_ms?: number
  client_send_unix_ms?: number
  server_receive_monotonic_ms?: number
  server_receive_unix_ms?: number
  server_send_monotonic_ms?: number
  server_send_unix_ms?: number
}

export interface ModelDescriptor {
  model_id: string
  provider_id: string
  display_name: string
  exact_path: string
  size_bytes: number
  sha256: string
  version_revision: string
  language: string[]
  voices_speakers: string[]
  native_sample_rate: number | null
  license_status: string
  license_reference: string
  redistribution_status: string
}

export interface ProviderDescriptor {
  provider_id: string
  provider_type: 'vad' | 'asr' | 'llm' | 'tts'
  display_name: string
  runtime_version_revision: string
  capabilities: string[]
  streaming: boolean
  cancellation: boolean
  supported_backends: string[]
  supported_devices: string[]
  installed: boolean
  health: string
  requested: boolean
  actually_active: boolean
  actual_backend: string | null
  actual_device: string | null
  benchmark_status: string
  license_status: string
  installed_models: ModelDescriptor[]
}

export interface RuntimeSelection {
  requested_provider: string
  requested_model: string
  requested_backend: string
  requested_device: string
  actual_provider: string | null
  actual_model: string | null
  actual_backend: string | null
  actual_device: string | null
  requested_thread_count: number | null
  effective_thread_count: number | null
  health: string
  fallback_reason: string | null
  restart_required: boolean
  requested_voice_id?: string | null
  actual_voice_id?: string | null
  benchmark_reference_voice_id?: string | null
  voice_selection_status?: string | null
}

export interface RuntimeProfile {
  profile_id: string
  profile_kind: 'Current' | 'Fast' | 'Balanced' | 'Quality' | 'Custom'
  display_name: string
  description: string
  vad_selection: string
  asr_selection: string
  llm: RuntimeSelection
  tts: RuntimeSelection
  llm_maximum_output_tokens: number
  speech_budget: string
  semantic_commit_policy: string
  playback_reserve_ms: number | 'full'
  avatar_target_fps: 30 | 60
  context_size: number
  thread_counts: Record<string, number>
  qualification_status: string
  qualification_reason: string
  technical_status: string
  quality_status: 'QUALITY_ACCEPTABLE' | 'NOT_REVIEWED' | 'REJECTED'
  license_status: 'LICENSE_PASS' | 'BLOCKED_LICENSE'
  applicability_status: 'PROFILE_APPLICABLE' | 'PROFILE_BLOCKED'
  can_validate: boolean
  can_apply: boolean
}

export interface VoiceReviewSample {
  sample_id: string
  provider_id: string
  text_id?: string
  submitted_text: string
  normalized_text: string
  path: string
  sample_rate_hz: number
  speaker: string | number
  pronunciation_target?: string
  pronunciation_variant?: string
  model_sha256: string
  sample_sha256: string
  decision: 'NOT_REVIEWED' | 'ACCEPTABLE' | 'REJECTED'
  note: string
  reviewed_at: string | null
  review_invalidated: boolean
}

export interface VoiceReviewSnapshot {
  schema_version: number
  review_path: string
  manifest_sha256: string
  settings_error: string | null
  samples: VoiceReviewSample[]
  pronunciation_choices: Record<string, {
    decision: 'NOT_REVIEWED' | 'ACCEPTABLE' | 'REJECTED'
    sample_id: string | null
    review_invalidated?: boolean
  }>
}

export interface RuntimeSnapshot {
  schema_version: number
  generated_at: string
  device: {
    architecture: string
    cpu_model: string
    online_cpu_count: number
    ram_bytes: number
    gpu: string[]
    npu: string[]
    hardware_fingerprint: string
    fingerprint_excludes: string[]
  }
  runtime_revisions: Record<string, string>
  active_profile_id: string
  settings_path: string
  settings_error: string | null
  requalification_required: boolean
  providers: ProviderDescriptor[]
  profiles: RuntimeProfile[]
  evidence_path: string
  listening_manifest_path: string
  voice_catalog_path: string
}

export type VoicePresentation =
  | 'UNCLASSIFIED' | 'FEMININE_PRESENTING' | 'MASCULINE_PRESENTING'
  | 'NEUTRAL_PRESENTING' | 'CHILDLIKE_PRESENTING'

export type VoiceStyleTag =
  | 'SOFT' | 'BRIGHT' | 'MATURE' | 'YOUTHFUL' | 'CALM' | 'ENERGETIC'
  | 'LOW' | 'CUTE' | 'NASAL' | 'MECHANICAL' | 'OTHER'

export type VoiceQualityStatus = 'NOT_REVIEWED' | 'SHORTLISTED' | 'ACCEPTABLE' | 'REJECTED'
export type VoicePitchBand = 'LOW' | 'MID' | 'HIGH' | 'NOT_MEASURED'

export interface CatalogVoiceSample {
  sample_id: string
  preview_type: 'NEUTRAL' | 'EXPRESSIVE'
  submitted_text: string
  normalized_text: string
  sample_rate_hz: number
  sample_count: number
  path: string
  wav_sha256: string
  pcm_sha256: string
  synthesis_settings: Record<string, string | number>
  objective_metrics: {
    duration_ms: number
    peak: number
    rms: number
    voiced_ratio: number | null
    median_f0_hz: number | null
    f0_p10_hz: number | null
    f0_p90_hz: number | null
    pitch_band: VoicePitchBand
    speaking_rate_chars_per_second: number | null
    measurement_version: string
  }
}

export interface CatalogVoice {
  voice_key: string
  provider_id: string
  model_id: string
  model_sha256: string
  voice_id: string
  speaker_id: number
  display_name: string
  language: string
  locale_claim: string
  native_sample_rate: number
  official_metadata: Record<string, string | null>
  official_metadata_source: string
  official_descriptive_metadata_available: boolean
  preview_sample_ids: string[]
  technical_status: string
  review_status: VoiceQualityStatus
  selected_status: string
  voice_presentation: VoicePresentation
  style_tags: VoiceStyleTag[]
  objective_pitch_band: VoicePitchBand
  objective_median_f0_hz: number | null
  note: string
  reviewed_at: string | null
  shortlist_order: number | null
  review_invalidated: boolean
  previews: CatalogVoiceSample[]
}

export interface VoiceCatalogSnapshot {
  schema_version: number
  catalog_id: string
  provider_id: string
  model_id: string
  display_name: string
  native_sample_rate: number
  model_sha256: string
  speaker_count: number
  voice_count: number
  sample_count: number
  official_speaker_metadata_verdict: string
  blind_seed: number
  blind_order: string[]
  page: number
  page_size: number
  total: number
  page_count: number
  settings_error: string | null
  review_path: string
  comparison_tray: string[]
  fast_draft: Record<string, unknown> | null
  fast_draft_invalidated: boolean
  shortlisted_voice_keys: string[]
  model_rejection: Record<string, unknown> | null
  selection_mode: 'FAST_DRAFT' | 'LIVE_SESSION_ONLY'
  voices: CatalogVoice[]
}
