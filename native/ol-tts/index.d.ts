export declare class Chatterbox {
  constructor(modelDir: string)
  /** Speak `text` in the voice of the reference WAV at `refWavPath`. Little-endian Float32 PCM bytes at sampleRate. */
  synthesize(text: string, refWavPath: string): Buffer
  readonly sampleRate: number
}
