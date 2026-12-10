import assert from 'node:assert/strict'
import test from 'node:test'
import { AVATAR_STATES, AvatarStateMachine } from '../src/avatar/avatar-state.ts'

test('authoritative state exposes the complete bounded vocabulary and normal path', () => {
  assert.deepEqual(AVATAR_STATES, [
    'BOOTING', 'CALIBRATING', 'IDLE', 'ATTENTIVE', 'LISTENING',
    'END_OF_TURN_PENDING', 'THINKING', 'TOOL_WAIT', 'SPEAKING',
    'INTERRUPTED', 'RECOVERING', 'ERROR', 'SLEEP',
  ])
  const state = new AvatarStateMachine()
  assert.equal(state.transition('CALIBRATING', {}, 'model-load'), true)
  assert.equal(state.transition('IDLE'), true)
  assert.equal(state.transition('ATTENTIVE', { sessionId: 'session-a' }), true)
  assert.equal(state.transition('LISTENING'), true)
  state.beginLifecycle({ sessionId: 'session-a', turnId: 'turn-a', generationId: 'generation-a' })
  assert.equal(state.transition('END_OF_TURN_PENDING', { turnId: 'turn-a' }), true)
  assert.equal(state.transition('THINKING', { turnId: 'turn-a' }), true)
  assert.equal(state.transition('SPEAKING', { turnId: 'turn-a', generationId: 'generation-a' }), true)
  assert.equal(state.transition('LISTENING', { turnId: 'turn-a' }), true)
  assert.equal(state.snapshot().state, 'LISTENING')
})

test('interruption, recovery, and stale lifecycle work cannot revive', () => {
  const state = new AvatarStateMachine()
  state.transition('CALIBRATING')
  state.transition('IDLE')
  state.beginLifecycle({ sessionId: 'session-a', turnId: 'turn-a', generationId: 'generation-a' })
  state.transition('ATTENTIVE', { sessionId: 'session-a' })
  state.transition('LISTENING', { turnId: 'turn-a' })
  state.transition('THINKING', { turnId: 'turn-a' })
  state.transition('SPEAKING', { generationId: 'generation-a' })
  assert.equal(state.transition('INTERRUPTED', { turnId: 'turn-a' }), true)
  assert.equal(state.transition('RECOVERING', { turnId: 'turn-a' }), true)
  state.beginLifecycle({ sessionId: 'session-a', turnId: 'turn-b', generationId: 'generation-b' })
  assert.equal(state.transition('LISTENING', { turnId: 'turn-b', generationId: 'generation-b' }), true)
  assert.equal(state.transition('SPEAKING', { turnId: 'turn-a', generationId: 'generation-a' }), false)
  assert.equal(state.canAccept({ turnId: 'turn-a' }), false)
  assert.equal(state.snapshot().state, 'LISTENING')
})

test('error and recovery use explicit legal fallback transitions', () => {
  const state = new AvatarStateMachine()
  state.fromRuntime('READY')
  state.fromRuntime('LISTENING')
  assert.equal(state.fromRuntime('ERROR'), true)
  assert.equal(state.snapshot().state, 'ERROR')
  assert.equal(state.transition('RECOVERING', {}, 'owned-recovery'), true)
  assert.equal(state.transition('IDLE', {}, 'recovered'), true)
  assert.equal(state.transition('SPEAKING'), false)
})

test('runtime transport state maps without treating generated speech as audible speech', () => {
  const state = new AvatarStateMachine()
  state.fromRuntime('READY')
  state.fromRuntime('LISTENING')
  state.fromRuntime('ENDPOINTING')
  state.fromRuntime('THINKING')
  assert.equal(state.fromRuntime('SPEAKING', {}, false), true)
  assert.equal(state.snapshot().state, 'THINKING')
  assert.equal(state.fromRuntime('SPEAKING', {}, true), true)
  assert.equal(state.snapshot().state, 'SPEAKING')
  assert.equal(state.fromRuntime('INTERRUPTING'), true)
  assert.equal(state.snapshot().state, 'INTERRUPTED')
})
