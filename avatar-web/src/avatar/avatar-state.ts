import type { RuntimeState } from '../types'
import type { BodyLifecycle } from './body-language'

export const AVATAR_STATES = [
  'BOOTING', 'CALIBRATING', 'IDLE', 'ATTENTIVE', 'LISTENING',
  'END_OF_TURN_PENDING', 'THINKING', 'TOOL_WAIT', 'SPEAKING',
  'INTERRUPTED', 'RECOVERING', 'ERROR', 'SLEEP',
] as const

export type AvatarState = typeof AVATAR_STATES[number]

export interface AvatarStateSnapshot extends BodyLifecycle {
  state: AvatarState
  previous?: AvatarState
  reason?: string
  revision: number
}

const LEGAL: Readonly<Record<AvatarState, readonly AvatarState[]>> = {
  BOOTING: ['CALIBRATING', 'IDLE', 'ERROR'],
  CALIBRATING: ['IDLE', 'ERROR'],
  IDLE: ['BOOTING', 'CALIBRATING', 'ATTENTIVE', 'LISTENING', 'THINKING', 'ERROR', 'SLEEP'],
  ATTENTIVE: ['CALIBRATING', 'LISTENING', 'THINKING', 'INTERRUPTED', 'ERROR', 'IDLE'],
  LISTENING: ['CALIBRATING', 'ATTENTIVE', 'END_OF_TURN_PENDING', 'THINKING', 'INTERRUPTED', 'ERROR', 'IDLE', 'SLEEP'],
  END_OF_TURN_PENDING: ['CALIBRATING', 'THINKING', 'LISTENING', 'INTERRUPTED', 'ERROR'],
  THINKING: ['CALIBRATING', 'TOOL_WAIT', 'SPEAKING', 'LISTENING', 'INTERRUPTED', 'RECOVERING', 'ERROR'],
  TOOL_WAIT: ['CALIBRATING', 'THINKING', 'SPEAKING', 'LISTENING', 'INTERRUPTED', 'RECOVERING', 'ERROR'],
  SPEAKING: ['CALIBRATING', 'LISTENING', 'ATTENTIVE', 'INTERRUPTED', 'RECOVERING', 'ERROR', 'IDLE'],
  INTERRUPTED: ['CALIBRATING', 'RECOVERING', 'LISTENING', 'ATTENTIVE', 'IDLE', 'ERROR'],
  RECOVERING: ['CALIBRATING', 'LISTENING', 'ATTENTIVE', 'IDLE', 'ERROR', 'SLEEP'],
  ERROR: ['BOOTING', 'CALIBRATING', 'RECOVERING', 'IDLE', 'SLEEP'],
  SLEEP: ['BOOTING', 'CALIBRATING', 'IDLE', 'ATTENTIVE', 'ERROR'],
}

/**
 * Single renderer-side authority for avatar presentation state. Server states
 * remain transport facts; this state owns only avatar presentation and rejects
 * lifecycle identifiers that have already been superseded.
 */
export class AvatarStateMachine {
  private current: AvatarStateSnapshot = { state: 'BOOTING', revision: 0 }
  private retiredSessions = new Set<string>()
  private retiredTurns = new Set<string>()
  private retiredGenerations = new Set<string>()

  snapshot(): AvatarStateSnapshot { return { ...this.current } }

  beginLifecycle(lifecycle: BodyLifecycle): boolean {
    if (this.isRetired(lifecycle)) return false
    this.replaceId('sessionId', lifecycle.sessionId, this.retiredSessions)
    this.replaceId('turnId', lifecycle.turnId, this.retiredTurns)
    this.replaceId('generationId', lifecycle.generationId, this.retiredGenerations)
    return true
  }

  transition(next: AvatarState, lifecycle: BodyLifecycle = {}, reason?: string): boolean {
    if (this.isRetired(lifecycle)) return false
    if (!LEGAL[this.current.state].includes(next) && next !== this.current.state) return false
    if (!this.lifecycleMatches(lifecycle)) return false
    const previous = this.current.state
    this.current = {
      ...this.current,
      ...lifecycle,
      state: next,
      previous: next === previous ? this.current.previous : previous,
      reason,
      revision: this.current.revision + 1,
    }
    return true
  }

  fromRuntime(state: RuntimeState, lifecycle: BodyLifecycle = {}, playbackActive = false): boolean {
    const mapped: AvatarState = state === 'BOOTING' ? 'BOOTING'
      : state === 'READY' ? 'IDLE'
        : state === 'LISTENING' || state === 'USER_SPEAKING' ? 'LISTENING'
          : state === 'ENDPOINTING' ? 'END_OF_TURN_PENDING'
            : state === 'TRANSCRIBING' || state === 'THINKING' ? 'THINKING'
              : state === 'SPEAKING' ? (playbackActive ? 'SPEAKING' : 'THINKING')
                : state === 'INTERRUPTING' ? 'INTERRUPTED'
                  : state === 'ERROR' ? 'ERROR' : 'SLEEP'
    return this.transition(mapped, lifecycle, `runtime:${state}`)
  }

  canAccept(lifecycle: BodyLifecycle): boolean {
    return !this.isRetired(lifecycle) && this.lifecycleMatches(lifecycle)
  }

  private lifecycleMatches(lifecycle: BodyLifecycle): boolean {
    for (const key of ['sessionId', 'turnId', 'generationId'] as const) {
      const incoming = lifecycle[key]
      const active = this.current[key]
      if (incoming && active && incoming !== active) return false
    }
    return true
  }

  private isRetired(lifecycle: BodyLifecycle): boolean {
    return Boolean(
      (lifecycle.sessionId && this.retiredSessions.has(lifecycle.sessionId))
      || (lifecycle.turnId && this.retiredTurns.has(lifecycle.turnId))
      || (lifecycle.generationId && this.retiredGenerations.has(lifecycle.generationId)),
    )
  }

  private replaceId(
    key: 'sessionId' | 'turnId' | 'generationId',
    value: string | undefined,
    retired: Set<string>,
  ): void {
    const previous = this.current[key]
    if (!value || previous === value) return
    if (previous) retired.add(previous)
    this.current = { ...this.current, [key]: value, revision: this.current.revision + 1 }
  }
}
