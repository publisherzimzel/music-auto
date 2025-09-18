(() => {
  const form = document.getElementById('generator-form');
  const input = document.getElementById('phrase');
  const statusEl = document.getElementById('status');
  const playBtn = document.getElementById('play-btn');
  const stopBtn = document.getElementById('stop-btn');

  let currentSequence = null;
  let synth = null;
  let kick = null;
  let snare = null;
  let hat = null;
  let bass = null;
  let isReady = false;

  // Map letters to scale degrees (C major pentatonic) for pleasant results
  const scale = ['C4','D4','E4','G4','A4','C5','D5','E5','G5','A5'];
  const tempoBase = 90;

  function seededRandomFromString(str) {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return () => {
      h += 0x6D2B79F5;
      let t = Math.imul(h ^ (h >>> 15), 1 | h);
      t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function mapCharToNote(ch) {
    const code = ch.toLowerCase().charCodeAt(0);
    if (code >= 97 && code <= 122) {
      return scale[(code - 97) % scale.length];
    }
    if (ch === ' ' || ch === '-') return 'R';
    return scale[code % scale.length];
  }

  function buildPatternFromText(text) {
    const rand = seededRandomFromString(text);
    const cleaned = text.trim();
    const notes = [];
    const durations = [];

    for (let i = 0; i < cleaned.length; i++) {
      const n = mapCharToNote(cleaned[i]);
      notes.push(n);
      const r = rand();
      const dur = r < 0.1 ? '2n' : r < 0.5 ? '8n' : '4n';
      durations.push(dur);
    }

    const bpm = Math.min(150, Math.max(70, Math.round(tempoBase + (rand() - 0.5) * 60)));
    return { notes, durations, bpm };
  }

  function mapMidiToSpeechPitch(midi) {
    if (!Number.isFinite(midi)) return 1.0;
    const center = 60; // C4
    let factor = 1.0 + (midi - center) / 24; // +/- 1 over two octaves
    factor = Math.max(0.6, Math.min(1.6, factor));
    return factor;
  }

  function durationToSpeechRate(dur) {
    switch (dur) {
      case '2n': return 0.9;
      case '4n': return 1.0;
      case '8n': return 1.2;
      case '16n': return 1.4;
      default: return 1.0;
    }
  }

  function ensureAudio() {
    if (synth) return;
    // eslint-disable-next-line no-undef
    synth = new Tone.PolySynth(Tone.Synth, {
      oscillator: { type: 'triangle8' },
      envelope: { attack: 0.01, decay: 0.1, sustain: 0.2, release: 0.8 }
    }).toDestination();

    // eslint-disable-next-line no-undef
    kick = new Tone.MembraneSynth({
      pitchDecay: 0.02,
      octaves: 10,
      oscillator: { type: 'sine' },
      envelope: { attack: 0.001, decay: 0.4, sustain: 0.0, release: 0.1 }
    }).toDestination();

    // eslint-disable-next-line no-undef
    snare = new Tone.NoiseSynth({
      noise: { type: 'white' },
      envelope: { attack: 0.001, decay: 0.2, sustain: 0 }
    });
    // eslint-disable-next-line no-undef
    const snareFilter = new Tone.Filter(1800, 'bandpass');
    snare.connect(snareFilter).connect(Tone.Destination);

    // eslint-disable-next-line no-undef
    hat = new Tone.MetalSynth({
      frequency: 250,
      envelope: { attack: 0.001, decay: 0.12, release: 0.02 },
      harmonicity: 5.1,
      modulationIndex: 32,
      resonance: 8000,
      octaves: 1.5
    }).toDestination();

    // eslint-disable-next-line no-undef
    bass = new Tone.MonoSynth({
      oscillator: { type: 'square' },
      filter: { Q: 2, type: 'lowpass', rolloff: -24 },
      filterEnvelope: { attack: 0.01, decay: 0.1, sustain: 0.2, release: 0.3, baseFrequency: 100, octaves: 2.5 },
      envelope: { attack: 0.01, decay: 0.2, sustain: 0.4, release: 0.4 }
    }).toDestination();
  }

  async function scheduleSequence(pattern) {
    // eslint-disable-next-line no-undef
    Tone.Transport.cancel();
    // eslint-disable-next-line no-undef
    Tone.Transport.stop();
    // eslint-disable-next-line no-undef
    Tone.Transport.position = 0;
    // eslint-disable-next-line no-undef
    Tone.Transport.bpm.value = pattern.bpm;

    const events = [];
    let time = 0;
    for (let i = 0; i < pattern.notes.length; i++) {
      const n = pattern.notes[i];
      const d = pattern.durations[i] || '4n';
      events.push({ time, note: n, dur: d });
      // eslint-disable-next-line no-undef
      time += Tone.Time(d).toSeconds();
    }

    // Build accompanying beat and bass within the melody duration
    // eslint-disable-next-line no-undef
    const step8 = Tone.Time('8n').toSeconds();
    // eslint-disable-next-line no-undef
    const step4 = Tone.Time('4n').toSeconds();
    const total = Math.max(time, step4 * 4); // at least one bar

    // Seeded bass root selection from text
    const lowScale = ['C2','D2','E2','G2','A2','C3','D3','E3'];
    const text = input.value || '';
    const rand = seededRandomFromString(text);
    const bassRoot = lowScale[Math.floor(rand() * lowScale.length)];

    // Schedule 8th-note hats and backbeat snare; kick on 1 & 3
    for (let t = 0, idx = 0; t < total + 1e-6; t += step8, idx++) {
      const eightInBar = idx % 8; // 8 eighths per bar
      // Hat every 8th
      events.push({ time: t, drum: 'hat', dur: '16n', vel: eightInBar % 2 === 0 ? 0.3 : 0.2 });
      // Snare on beats 2 and 4 (8th indices 2 and 6)
      if (eightInBar === 2 || eightInBar === 6) {
        events.push({ time: t, drum: 'snare', dur: '16n', vel: 0.35 });
      }
      // Kick on beats 1 and 3 (8th indices 0 and 4)
      if (eightInBar === 0 || eightInBar === 4) {
        events.push({ time: t, drum: 'kick', dur: '8n', vel: 0.6 });
      }
    }

    // Schedule quarter-note bass pattern alternating root and fifth
    // eslint-disable-next-line no-undef
    const fifthUp = Tone.Frequency(bassRoot).transpose(7).toNote();
    for (let t = 0, q = 0; t < total + 1e-6; t += step4, q++) {
      const note = q % 2 === 0 ? bassRoot : fifthUp;
      events.push({ time: t, bass: note, dur: '8n', vel: 0.5 });
    }

    const words = (input.value || '')
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    let wordIndex = 0;

    currentSequence = {
      start: async () => {
        for (const ev of events) {
          // eslint-disable-next-line no-undef
          Tone.Transport.scheduleOnce((t) => {
            if (ev.note) {
              if (ev.note === 'R') return; // rest
              synth.triggerAttackRelease(ev.note, ev.dur, t);
              // Speak next word aligned to note onset
              if (words.length && 'speechSynthesis' in window) {
                try {
                  const text = words[wordIndex % words.length];
                  wordIndex += 1;
                  const utt = new SpeechSynthesisUtterance(text);
                  utt.lang = 'en-US';
                  // eslint-disable-next-line no-undef
                  const midi = Tone.Frequency(ev.note).toMidi();
                  utt.pitch = mapMidiToSpeechPitch(midi);
                  utt.rate = durationToSpeechRate(ev.dur);
                  utt.volume = 0.9;
                  // Queue slightly after note onset to avoid click
                  const delayMs = Math.max(0, (t - Tone.now()) * 1000 + 10);
                  setTimeout(() => window.speechSynthesis.speak(utt), delayMs);
                } catch (_) { /* ignore speech errors */ }
              }
              return;
            }
            if (ev.drum === 'kick') {
              kick.triggerAttackRelease('C1', ev.dur, t, ev.vel ?? 0.6);
              return;
            }
            if (ev.drum === 'snare') {
              snare.triggerAttackRelease(ev.dur, t, ev.vel ?? 0.35);
              return;
            }
            if (ev.drum === 'hat') {
              hat.triggerAttackRelease(ev.dur, t, ev.vel ?? 0.25);
              return;
            }
            if (ev.bass) {
              bass.triggerAttackRelease(ev.bass, ev.dur, t, ev.vel ?? 0.5);
            }
          }, ev.time);
        }
        // eslint-disable-next-line no-undef
        Tone.Transport.start('+0.05');
      },
      stop: () => {
        // eslint-disable-next-line no-undef
        Tone.Transport.stop();
        // eslint-disable-next-line no-undef
        Tone.Transport.cancel();
        if ('speechSynthesis' in window) {
          try { window.speechSynthesis.cancel(); } catch (_) { /* noop */ }
        }
      }
    };
  }

  async function onGenerate(text) {
    if (!text || !text.trim()) {
      statusEl.textContent = 'Please enter some text.';
      return;
    }
    ensureAudio();
    try {
      // eslint-disable-next-line no-undef
      await Tone.start();
      isReady = true;
      const pattern = buildPatternFromText(text);
      await scheduleSequence(pattern);
      playBtn.disabled = false;
      stopBtn.disabled = false;
      statusEl.textContent = `Generated at ~${pattern.bpm} BPM with ${pattern.notes.length} notes.`;
    } catch (err) {
      console.error(err);
      statusEl.textContent = 'Audio initialization failed. Check browser permissions.';
    }
  }

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    onGenerate(input.value);
  });

  playBtn.addEventListener('click', async () => {
    if (!isReady) {
      // eslint-disable-next-line no-undef
      await Tone.start();
      isReady = true;
    }
    if (currentSequence) {
      currentSequence.start();
      statusEl.textContent = 'Playing...';
    }
  });

  stopBtn.addEventListener('click', () => {
    if (currentSequence) {
      currentSequence.stop();
      statusEl.textContent = 'Stopped.';
    }
  });
})();


