let audioCtx: AudioContext | null = null;

function ctx(): AudioContext {
  if (!audioCtx) audioCtx = new AudioContext();
  return audioCtx;
}

export function playCollision(volume = 0.55) {
  const ac = ctx();
  // Short noise burst shaped to decay quickly → percussive thud
  const bufLen = Math.floor(ac.sampleRate * 0.18);
  const buf = ac.createBuffer(1, bufLen, ac.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < bufLen; i++) {
    const decay = Math.pow(1 - i / bufLen, 3);
    data[i] = (Math.random() * 2 - 1) * decay;
  }

  const src = ac.createBufferSource();
  src.buffer = buf;

  // Low-pass to get a dull "thud" rather than a hiss
  const lp = ac.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.value = 220;
  lp.Q.value = 1.2;

  const gain = ac.createGain();
  gain.gain.setValueAtTime(volume, ac.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + 0.18);

  src.connect(lp);
  lp.connect(gain);
  gain.connect(ac.destination);
  src.start();
}
