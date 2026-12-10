import assert from 'node:assert/strict'
import test from 'node:test'
import type { VRM } from '@pixiv/three-vrm'
import { ExpressionArbiter, LipSyncController } from '../src/avatar/controllers.ts'

function mouthRig(expressions: string[]) {
  const applied = new Map<string, number>()
  const vrm = { expressionManager: {
    expressions: expressions.map(expressionName => ({
      expressionName, overrideMouth: expressionName === 'happy' ? 'blend' : 'none',
    })),
    setValue: (name: string, value: number) => applied.set(name, value),
  } } as unknown as VRM
  const arbiter = new ExpressionArbiter()
  arbiter.attach(vrm)
  const lips = new LipSyncController()
  lips.attach(arbiter)
  return { applied, vrm, arbiter, lips }
}

test('speech selects the audible vowel during a smile and releases the face after playback', () => {
  const { applied, vrm, arbiter, lips } = mouthRig(['aa', 'ih', 'ou', 'ee', 'oh', 'happy'])
  arbiter.set('emotion', 'happy', 1)
  for (const vowel of ['ih', 'ou'] as const) {
    const vowels = { aa: 0, ih: 0, ou: 0, ee: 0, oh: 0, [vowel]: 0.9 }
    lips.update({ active: true, level: 0.9, vowels }, arbiter)
    arbiter.update(vrm, 1, true)
    assert.ok(applied.get(vowel)! > 0.89)
    assert.ok(applied.get(vowel === 'ih' ? 'ou' : 'ih')! < 0.001)
    assert.ok(applied.get('happy')! <= 0.25)
  }
  lips.update({ active: false, level: 0 }, arbiter)
  arbiter.update(vrm, 1)
  assert.ok(applied.get('ou')! < 0.001)
  assert.ok(applied.get('happy')! > 0.99)
})

test('an avatar with only a legacy A target still opens during rounded vowels', () => {
  const { applied, vrm, arbiter, lips } = mouthRig(['A'])
  lips.update({ active: true, level: 0.8, vowels: { aa: 0, ih: 0, ou: 0.8, ee: 0, oh: 0 } }, arbiter)
  arbiter.update(vrm, 1, true)
  assert.ok(applied.get('A')! > 0.79)
})
