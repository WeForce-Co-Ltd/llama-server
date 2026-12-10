/*
 * Code Attribution:
 * Timestamp: 2026-12-10
 * Author: Gemini CLI
 * Note: Browser-side WebAudio sentence-streaming TTS player with real-time a/i/u/e/o
 *       vowel lip-sync (WLipSyncEngine when AudioWorklet is available; FFT formant
 *       band fallback on plain HTTP LAN so vowel lip-sync always works).
 */
import type { VisemeWeights, WLipSyncEngine } from 'three-vrm-lip-sync'
import type { SpeechMouth } from '../types'

interface QueuedSentence {
  generation: number
  audioPromise: Promise<ArrayBuffer | null>
}

export class WeForceSpeechPlayer {
  private context?: AudioContext
  private analyser?: AnalyserNode
  private lipSync?: WLipSyncEngine
  private lipSyncReady?: Promise<void>
  private activeSource?: AudioBufferSourceNode
  private queue: QueuedSentence[] = []
  private draining = false
  private playing = false
  private generation = 0
  private controllers = new Set<AbortController>()
  private freqBins?: Uint8Array<ArrayBuffer>
  private timeBins?: Float32Array<ArrayBuffer>
  private smoothVowels: VisemeWeights = { aa: 0, ih: 0, ou: 0, ee: 0, oh: 0 }
  private smoothLevel = 0
  onPlayingChange?: (playing: boolean) => void

  private ensureContext(): AudioContext {
    if (!this.context) {
      this.context = new AudioContext()
      this.analyser = this.context.createAnalyser()
      this.analyser.fftSize = 512
      this.analyser.smoothingTimeConstant = 0.45
      this.analyser.connect(this.context.destination)
      this.freqBins = new Uint8Array(new ArrayBuffer(this.analyser.frequencyBinCount))
      this.timeBins = new Float32Array(new ArrayBuffer(this.analyser.fftSize * 4))
    }
    return this.context
  }

  async unlock(): Promise<void> {
    const ctx = this.ensureContext()
    if (ctx.state === 'suspended') {
      await ctx.resume().catch(() => undefined)
    }
    if (!ctx.audioWorklet || !this.analyser) return
    this.lipSyncReady ??= import('three-vrm-lip-sync')
      .then(async ({ WLipSyncEngine }) => {
        const engine = await WLipSyncEngine.create(ctx, { smoothness: 0.03 })
        this.analyser?.connect(engine.input)
        this.lipSync = engine
      })
      .catch(() => {
        // Plain HTTP or unsupported AudioWorklet falls back seamlessly to FFT formants.
      })
    await this.lipSyncReady
  }

  enqueue(sentence: string, apiBase: string): void {
    const text = sentence.trim()
    if (!text) return
    const gen = this.generation
    const controller = new AbortController()
    this.controllers.add(controller)
    const base = apiBase.trim().replace(/\/+$/, '')

    const audioPromise = fetch(`${base}/v1/audio/speech`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: text, speed: 1.05 }),
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) return null
        return await res.arrayBuffer()
      })
      .catch(() => null)
      .finally(() => {
        this.controllers.delete(controller)
      })

    this.queue.push({ generation: gen, audioPromise })
    if (!this.draining) {
      void this.drainQueue()
    }
  }

  stop(): void {
    this.generation += 1
    for (const ctrl of this.controllers) ctrl.abort()
    this.controllers.clear()
    this.queue = []
    if (this.activeSource) {
      try {
        this.activeSource.onended = null
        this.activeSource.stop()
      } catch {
        // Already stopped
      }
      try {
        this.activeSource.disconnect()
      } catch {
        // Ignore
      }
      this.activeSource = undefined
    }
    this.smoothLevel = 0
    this.smoothVowels = { aa: 0, ih: 0, ou: 0, ee: 0, oh: 0 }
    this.setPlaying(false)
  }

  dispose(): void {
    this.stop()
    void this.context?.close().catch(() => undefined)
    this.context = undefined
    this.analyser = undefined
    this.lipSync = undefined
  }

  isPlaying(): boolean {
    return this.playing
  }

  speechMouth(): SpeechMouth {
    if (!this.playing || !this.activeSource) {
      return { active: false, level: 0 }
    }
    if (this.lipSync) {
      return {
        active: true,
        level: this.lipSync.volume,
        vowels: this.lipSync.weights,
      }
    }
    return this.computeFormantMouth()
  }

  private setPlaying(next: boolean): void {
    if (this.playing === next) return
    this.playing = next
    this.onPlayingChange?.(next)
  }

  private async drainQueue(): Promise<void> {
    this.draining = true
    try {
      while (this.queue.length > 0) {
        const item = this.queue.shift()!
        if (item.generation !== this.generation) continue
        const wavBytes = await item.audioPromise
        if (!wavBytes || item.generation !== this.generation) continue

        await this.unlock()
        if (item.generation !== this.generation || !this.context || !this.analyser) continue

        let decoded: AudioBuffer
        try {
          decoded = await this.context.decodeAudioData(wavBytes.slice(0))
        } catch {
          continue
        }
        if (item.generation !== this.generation) continue

        await this.playDecoded(decoded, item.generation)
      }
    } finally {
      this.draining = false
      if (this.queue.length === 0) {
        this.setPlaying(false)
      }
    }
  }

  private playDecoded(buffer: AudioBuffer, gen: number): Promise<void> {
    return new Promise<void>((resolve) => {
      if (gen !== this.generation || !this.context || !this.analyser) {
        resolve()
        return
      }
      const source = this.context.createBufferSource()
      source.buffer = buffer
      source.connect(this.analyser)
      this.activeSource = source
      this.setPlaying(true)
      source.onended = () => {
        if (this.activeSource === source) {
          this.activeSource = undefined
        }
        try {
          source.disconnect()
        } catch {
          // Ignore
        }
        resolve()
      }
      source.start()
    })
  }

  private computeFormantMouth(): SpeechMouth {
    if (!this.analyser || !this.context || !this.freqBins || !this.timeBins) {
      return { active: false, level: 0 }
    }
    this.analyser.getFloatTimeDomainData(this.timeBins)
    let sq = 0
    for (let i = 0; i < this.timeBins.length; i += 1) {
      const s = this.timeBins[i]
      sq += s * s
    }
    const rms = Math.sqrt(sq / this.timeBins.length)
    const rawLevel = Math.min(1, Math.max(0, (rms - 0.012) * 7.5))
    this.smoothLevel += (rawLevel - this.smoothLevel) * (rawLevel > this.smoothLevel ? 0.55 : 0.25)

    this.analyser.getByteFrequencyData(this.freqBins)
    const binHz = this.context.sampleRate / this.analyser.fftSize
    const bandAvg = (loHz: number, hiHz: number): number => {
      const lo = Math.max(1, Math.floor(loHz / binHz))
      const hi = Math.min(this.freqBins!.length - 1, Math.ceil(hiHz / binHz))
      if (hi < lo) return 0
      let sum = 0
      for (let i = lo; i <= hi; i += 1) sum += this.freqBins![i]
      return sum / ((hi - lo + 1) * 255)
    }

    const ouRaw = bandAvg(240, 560)
    const ohRaw = bandAvg(480, 900)
    const aaRaw = bandAvg(750, 1450)
    const eeRaw = bandAvg(1450, 2400)
    const ihRaw = bandAvg(2200, 3600)
    const total = ouRaw + ohRaw + aaRaw + eeRaw + ihRaw + 1e-4

    const target: VisemeWeights = {
      aa: Math.min(1, (aaRaw / total) * this.smoothLevel * 2.1),
      ih: Math.min(1, (ihRaw / total) * this.smoothLevel * 1.9),
      ou: Math.min(1, (ouRaw / total) * this.smoothLevel * 1.8),
      ee: Math.min(1, (eeRaw / total) * this.smoothLevel * 1.9),
      oh: Math.min(1, (ohRaw / total) * this.smoothLevel * 1.9),
    }
    const alpha = 0.42
    this.smoothVowels = {
      aa: this.smoothVowels.aa + (target.aa - this.smoothVowels.aa) * alpha,
      ih: this.smoothVowels.ih + (target.ih - this.smoothVowels.ih) * alpha,
      ou: this.smoothVowels.ou + (target.ou - this.smoothVowels.ou) * alpha,
      ee: this.smoothVowels.ee + (target.ee - this.smoothVowels.ee) * alpha,
      oh: this.smoothVowels.oh + (target.oh - this.smoothVowels.oh) * alpha,
    }
    return { active: true, level: this.smoothLevel, vowels: this.smoothVowels }
  }
}

/**
 * Extract complete sentences from a streaming buffer for low-latency TTS synthesis.
 */
export function extractSpeakableSentences(buffer: string): { sentences: string[]; remainder: string } {
  const sentences: string[] = []
  let rest = buffer
  while (true) {
    const hardIdx = rest.search(/[。！？!?\n]/)
    if (hardIdx !== -1) {
      const piece = rest.slice(0, hardIdx + 1).trim()
      rest = rest.slice(hardIdx + 1)
      if (piece.length >= 2) sentences.push(piece)
      continue
    }
    if (rest.length >= 32) {
      const softIdx = rest.search(/[，；,;]/)
      if (softIdx !== -1 && softIdx >= 14) {
        const piece = rest.slice(0, softIdx + 1).trim()
        rest = rest.slice(softIdx + 1)
        if (piece.length >= 2) sentences.push(piece)
        continue
      }
    }
    break
  }
  return { sentences, remainder: rest }
}
