// Audio Worklet Processor for capturing microphone audio
class AudioProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.bufferSize = 4096;
    this.buffer = new Float32Array(this.bufferSize);
    this.bufferIndex = 0;
  }

  process(inputs, outputs, parameters) {
    const input = inputs[0];

    if (input && input.length > 0) {
      const inputChannel = input[0];

      for (let i = 0; i < inputChannel.length; i++) {
        this.buffer[this.bufferIndex++] = inputChannel[i];

        // When buffer is full, convert to PCM16 and send
        if (this.bufferIndex >= this.bufferSize) {
          const pcm16 = new Int16Array(this.bufferSize);
          for (let j = 0; j < this.bufferSize; j++) {
            // Convert float (-1 to 1) to PCM16 (-32768 to 32767)
            const sample = Math.max(-1, Math.min(1, this.buffer[j]));
            pcm16[j] = sample < 0 ? sample * 32768 : sample * 32767;
          }

          // Send to main thread
          this.port.postMessage(pcm16);

          // Reset buffer
          this.bufferIndex = 0;
        }
      }
    }

    return true; // Keep processor alive
  }
}

registerProcessor('audio-processor', AudioProcessor);
