/*
 * 뭔데음감 공용 오디오 재생 모듈 (piano_audio.js)
 * - 피아노(Salamander Grand Piano), 통기타(University of Iowa MIS), 첼로(flcellogrl) 경량 MP3 샘플 + Web Audio API 피치 시프트·합성 폴백 기반
 * - 단음·화음 동시 재생, 펼침화음·연속음 순차 재생, 즉시 재생 중단, 정답·오답·챌린지 효과음 제공
 * - 공통 호출 인터페이스(playNotes)와 악기 레지스트리(piano, guitar, cello) 지원
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.PianoAudio = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const DEFAULT_BASE_PATH = './audio/piano';
  const DEFAULT_GUITAR_BASE_PATH = './audio/guitar';
  const DEFAULT_CELLO_BASE_PATH = './audio/cello';
  const DEFAULT_ARPEGGIO_STEP_SEC = 0.34;
  const MIN_MIDI = 21;  // A0
  const MAX_MIDI = 108; // C8

  // Salamander Grand Piano (Yamaha C5) 88건반 3반음 간격 경량 샘플 매핑
  const PIANO_SAMPLE_ENTRIES = [
    { midi: 21, file: 'A0.mp3' },
    { midi: 24, file: 'C1.mp3' },
    { midi: 27, file: 'Ds1.mp3' },
    { midi: 30, file: 'Fs1.mp3' },
    { midi: 33, file: 'A1.mp3' },
    { midi: 36, file: 'C2.mp3' },
    { midi: 39, file: 'Ds2.mp3' },
    { midi: 42, file: 'Fs2.mp3' },
    { midi: 45, file: 'A2.mp3' },
    { midi: 48, file: 'C3.mp3' },
    { midi: 51, file: 'Ds3.mp3' },
    { midi: 54, file: 'Fs3.mp3' },
    { midi: 57, file: 'A3.mp3' },
    { midi: 60, file: 'C4.mp3' },
    { midi: 63, file: 'Ds4.mp3' },
    { midi: 66, file: 'Fs4.mp3' },
    { midi: 69, file: 'A4.mp3' },
    { midi: 72, file: 'C5.mp3' },
    { midi: 75, file: 'Ds5.mp3' },
    { midi: 78, file: 'Fs5.mp3' },
    { midi: 81, file: 'A5.mp3' },
    { midi: 84, file: 'C6.mp3' },
    { midi: 87, file: 'Ds6.mp3' },
    { midi: 90, file: 'Fs6.mp3' },
    { midi: 93, file: 'A6.mp3' },
    { midi: 96, file: 'C7.mp3' },
    { midi: 99, file: 'Ds7.mp3' },
    { midi: 102, file: 'Fs7.mp3' },
    { midi: 105, file: 'A7.mp3' },
    { midi: 108, file: 'C8.mp3' },
  ];

  // 통기타 (University of Iowa MIS / tonejs-instruments) 3반음 간격 경량 샘플 매핑 (D2~D5)
  const GUITAR_SAMPLE_ENTRIES = [
    { midi: 38, file: 'D2.mp3' },
    { midi: 40, file: 'E2.mp3' },
    { midi: 43, file: 'G2.mp3' },
    { midi: 46, file: 'As2.mp3' },
    { midi: 49, file: 'Cs3.mp3' },
    { midi: 52, file: 'E3.mp3' },
    { midi: 55, file: 'G3.mp3' },
    { midi: 58, file: 'As3.mp3' },
    { midi: 61, file: 'Cs4.mp3' },
    { midi: 64, file: 'E4.mp3' },
    { midi: 67, file: 'G4.mp3' },
    { midi: 70, file: 'As4.mp3' },
    { midi: 73, file: 'Cs5.mp3' },
    { midi: 74, file: 'D5.mp3' },
  ];

  // 첼로 (flcellogrl / tonejs-instruments) 3반음 간격 경량 샘플 매핑 (C2~C5)
  const CELLO_SAMPLE_ENTRIES = [
    { midi: 36, file: 'C2.mp3' },
    { midi: 39, file: 'Ds2.mp3' },
    { midi: 43, file: 'G2.mp3' },
    { midi: 45, file: 'A2.mp3' },
    { midi: 48, file: 'C3.mp3' },
    { midi: 51, file: 'Ds3.mp3' },
    { midi: 54, file: 'Fs3.mp3' },
    { midi: 57, file: 'A3.mp3' },
    { midi: 60, file: 'C4.mp3' },
    { midi: 63, file: 'Ds4.mp3' },
    { midi: 66, file: 'Fs4.mp3' },
    { midi: 69, file: 'A4.mp3' },
    { midi: 72, file: 'C5.mp3' },
  ];

  const NOTE_SEMITONE_MAP = {
    C: 0,
    'C#': 1,
    DB: 1,
    D: 2,
    'D#': 3,
    EB: 3,
    E: 4,
    F: 5,
    'F#': 6,
    GB: 6,
    G: 7,
    'G#': 8,
    AB: 8,
    A: 9,
    'A#': 10,
    BB: 10,
    B: 11,
  };

  const SHARP_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

  let audioCtx = null;
  let audioUnlocked = false;
  let sampleBasePath = DEFAULT_BASE_PATH;
  let currentInstrument = 'piano';

  // 재생 상태 및 연속 재생 충돌 방지용 세대 토큰
  let activeNoteSources = [];
  let activeSfxSources = [];
  let playbackFinishTimer = null;
  let playbackGeneration = 0;
  let playingState = false;

  // 샘플 캐시
  const rawSamplePromises = Object.create(null);
  const decodedSampleBuffers = Object.create(null);
  const decodeSamplePromises = Object.create(null);

  // 악기 확장용 레지스트리 (기본: piano)
  const instrumentRegistry = Object.create(null);

  function midiToFreq(midi) {
    return 440.0 * Math.pow(2, (midi - 69) / 12);
  }

  function noteNameToMidi(input) {
    if (typeof input === 'number' && Number.isFinite(input)) {
      const rounded = Math.round(input);
      return rounded >= MIN_MIDI && rounded <= MAX_MIDI ? rounded : null;
    }
    if (typeof input !== 'string') {
      return null;
    }
    const normalized = input.trim().replace(/♯/g, '#').replace(/♭/g, 'b');
    const match = /^([A-Ga-g])([#b]?)(-?\d)$/.exec(normalized);
    if (!match) {
      return null;
    }
    const key = (match[1] + match[2]).toUpperCase();
    const semitone = NOTE_SEMITONE_MAP[key];
    if (typeof semitone !== 'number') {
      return null;
    }
    const octave = parseInt(match[3], 10);
    const midi = (octave + 1) * 12 + semitone;
    return midi >= MIN_MIDI && midi <= MAX_MIDI ? midi : null;
  }

  function midiToNoteName(midi) {
    if (typeof midi !== 'number' || !Number.isFinite(midi)) {
      return null;
    }
    const rounded = Math.round(midi);
    if (rounded < MIN_MIDI || rounded > MAX_MIDI) {
      return null;
    }
    const semitone = ((rounded % 12) + 12) % 12;
    const octave = Math.floor(rounded / 12) - 1;
    return SHARP_NAMES[semitone] + octave;
  }

  function normalizeMidiList(noteList) {
    const rawList = Array.isArray(noteList) ? noteList : [noteList];
    const result = [];
    for (let i = 0; i < rawList.length; i += 1) {
      const midi = noteNameToMidi(rawList[i]);
      if (midi !== null) {
        result.push(midi);
      }
    }
    return result;
  }

  function canFetchLocalSamples() {
    if (typeof fetch !== 'function') {
      return false;
    }
    if (typeof window !== 'undefined' && window.location && window.location.protocol === 'file:') {
      return false;
    }
    return true;
  }

  function getAudioContextClass() {
    if (typeof window === 'undefined') {
      return null;
    }
    return window.AudioContext || window.webkitAudioContext || null;
  }

  function ensureAudioContext() {
    const AudioCtxClass = getAudioContextClass();
    if (!AudioCtxClass) {
      return null;
    }
    if (!audioCtx) {
      audioCtx = new AudioCtxClass();
    }
    if (audioCtx.state === 'suspended') {
      audioCtx.resume().catch(function () {});
    }
    // iOS Safari 등 모바일 환경에서 사용자 제스처 시점 오디오 출력 활성화
    if (!audioUnlocked && audioCtx) {
      try {
        const silentBuf = audioCtx.createBuffer(1, 1, 22050);
        const src = audioCtx.createBufferSource();
        src.buffer = silentBuf;
        src.connect(audioCtx.destination);
        src.start(0);
        audioUnlocked = true;
      } catch (_err) {
        // 무시
      }
    }
    return audioCtx;
  }

  function decodeAudioBufferSafe(ctx, arrayBuffer) {
    const cloned = arrayBuffer.slice(0);
    return new Promise(function (resolve) {
      try {
        const maybePromise = ctx.decodeAudioData(
          cloned,
          function (decoded) {
            resolve(decoded || null);
          },
          function () {
            resolve(null);
          }
        );
        if (maybePromise && typeof maybePromise.then === 'function') {
          maybePromise.then(
            function (decoded) {
              resolve(decoded || null);
            },
            function () {
              resolve(null);
            }
          );
        }
      } catch (_err) {
        resolve(null);
      }
    });
  }

  function findClosestEntry(entries, targetMidi) {
    let best = entries[0];
    let bestDist = Math.abs(targetMidi - best.midi);
    for (let i = 1; i < entries.length; i += 1) {
      const entry = entries[i];
      const dist = Math.abs(targetMidi - entry.midi);
      if (dist < bestDist) {
        best = entry;
        bestDist = dist;
      }
    }
    return best;
  }

  function fetchRawSample(basePath, entry) {
    if (!canFetchLocalSamples()) {
      return Promise.resolve(null);
    }
    const cacheKey = basePath + '/' + entry.file;
    if (!rawSamplePromises[cacheKey]) {
      rawSamplePromises[cacheKey] = fetch(cacheKey)
        .then(function (res) {
          if (!res.ok) {
            throw new Error('Sample load failed: ' + cacheKey);
          }
          return res.arrayBuffer();
        })
        .catch(function () {
          return null;
        });
    }
    return rawSamplePromises[cacheKey];
  }

  function loadSampleBuffer(ctx, basePath, entry) {
    const cacheKey = basePath + '/' + entry.file;
    if (decodedSampleBuffers[cacheKey]) {
      return Promise.resolve(decodedSampleBuffers[cacheKey]);
    }
    if (!decodeSamplePromises[cacheKey]) {
      decodeSamplePromises[cacheKey] = fetchRawSample(basePath, entry)
        .then(function (arrBuf) {
          if (!arrBuf) {
            return null;
          }
          return decodeAudioBufferSafe(ctx, arrBuf);
        })
        .then(function (audioBuf) {
          if (audioBuf) {
            decodedSampleBuffers[cacheKey] = audioBuf;
          }
          return audioBuf;
        })
        .catch(function () {
          return null;
        });
    }
    return decodeSamplePromises[cacheKey];
  }

  // 샘플 로딩 실패 또는 file:// 직접 실행 시 자동 폴백되는 합성 톤 (피아노·통기타·첼로)
  function scheduleSynthFallbackNote(ctx, masterGain, midi, startTime, durationSec, peakGain, style) {
    const freq = midiToFreq(midi);
    const isCello = style === 'cello';
    const isGuitar = style === 'guitar';
    const attack = isCello ? 0.045 : 0.009;
    const release = isCello ? 0.16 : isGuitar ? 0.12 : 0.08;
    const playDur = Math.max(0.06, durationSec - Math.min(0.03, durationSec * 0.1));

    const noteFilter = ctx.createBiquadFilter();
    noteFilter.type = 'lowpass';
    if (isCello) {
      noteFilter.frequency.setValueAtTime(Math.min(1800, freq * 4.2), startTime);
      noteFilter.frequency.linearRampToValueAtTime(Math.min(1400, freq * 3.1), startTime + playDur);
    } else if (isGuitar) {
      noteFilter.frequency.setValueAtTime(Math.min(3600, freq * 5.8), startTime);
      noteFilter.frequency.exponentialRampToValueAtTime(
        Math.max(360, freq * 1.6),
        startTime + Math.min(playDur, 0.72)
      );
    } else {
      noteFilter.frequency.setValueAtTime(Math.min(4400, freq * 6.5), startTime);
      noteFilter.frequency.exponentialRampToValueAtTime(
        Math.max(420, freq * 1.9),
        startTime + Math.min(playDur, 0.85)
      );
    }

    const noteEnv = ctx.createGain();
    const sustainGain = isCello
      ? Math.max(0.04, peakGain * 0.82)
      : Math.max(0.03, peakGain * Math.exp(-playDur * (isGuitar ? 0.85 : 0.65)));

    noteEnv.gain.setValueAtTime(0.0001, startTime);
    noteEnv.gain.linearRampToValueAtTime(peakGain, startTime + attack);
    noteEnv.gain.exponentialRampToValueAtTime(sustainGain, startTime + playDur);
    noteEnv.gain.exponentialRampToValueAtTime(0.0001, startTime + playDur + release);

    noteFilter.connect(noteEnv);
    noteEnv.connect(masterGain);

    const harmonics = isCello
      ? [
          { type: 'sawtooth', mult: 1.0, vol: 0.48 },
          { type: 'triangle', mult: 1.0, vol: 0.42 },
          { type: 'sine', mult: 2.0, vol: 0.14 },
        ]
      : isGuitar
        ? [
            { type: 'triangle', mult: 1.0, vol: 0.68 },
            { type: 'sine', mult: 2.0, vol: 0.28 },
            { type: 'triangle', mult: 3.0, vol: 0.08 },
          ]
        : [
            { type: 'triangle', mult: 1.0, vol: 0.72 },
            { type: 'sine', mult: 2.0, vol: 0.22 },
            { type: 'sine', mult: 3.0, vol: 0.07 },
          ];

    harmonics.forEach(function (h) {
      const osc = ctx.createOscillator();
      const hGain = ctx.createGain();
      osc.type = h.type;
      osc.frequency.setValueAtTime(freq * h.mult, startTime);
      hGain.gain.setValueAtTime(h.vol, startTime);
      osc.connect(hGain);
      hGain.connect(noteFilter);
      osc.start(startTime);
      osc.stop(startTime + playDur + release + 0.03);
      activeNoteSources.push({ source: osc, gainNode: noteEnv });
    });
  }

  // 공용 다중 악기 샘플 엔진 생성기 (피치 시프트 + 악기별 음량 보정 + 자연스러운 어택/릴리즈)
  function createSampleInstrumentEngine(config) {
    const entries = config.entries;
    const getBasePath = config.getBasePath;
    const gainScale = typeof config.gainScale === 'number' ? config.gainScale : 1.0;
    const attackSec = typeof config.attackSec === 'number' ? config.attackSec : 0.004;
    const releaseSec = typeof config.releaseSec === 'number' ? config.releaseSec : 0.16;
    const offsetSec = typeof config.offsetSec === 'number' ? config.offsetSec : 0;
    const fallbackStyle = config.fallbackStyle || 'piano';

    return {
      label: config.label,
      ensureSamples: function (ctx, midiList) {
        if (!canFetchLocalSamples()) {
          return Promise.resolve();
        }
        const basePath = getBasePath();
        const uniqueEntries = [];
        const seen = Object.create(null);
        for (let i = 0; i < midiList.length; i += 1) {
          const entry = findClosestEntry(entries, midiList[i]);
          if (!seen[entry.midi]) {
            seen[entry.midi] = true;
            uniqueEntries.push(entry);
          }
        }
        if (uniqueEntries.length === 0) {
          return Promise.resolve();
        }
        return Promise.all(
          uniqueEntries.map(function (entry) {
            return loadSampleBuffer(ctx, basePath, entry);
          })
        ).then(function () {});
      },
      scheduleNote: function (ctx, masterGain, midi, startTime, durationSec, sampleGain, fallbackGain) {
        const basePath = getBasePath();
        const entry = findClosestEntry(entries, midi);
        const cacheKey = basePath + '/' + entry.file;
        const buffer = decodedSampleBuffers[cacheKey];

        if (!buffer) {
          scheduleSynthFallbackNote(
            ctx,
            masterGain,
            midi,
            startTime,
            durationSec,
            fallbackGain,
            fallbackStyle
          );
          return;
        }

        const src = ctx.createBufferSource();
        src.buffer = buffer;
        src.playbackRate.value = Math.pow(2, (midi - entry.midi) / 12);

        const playDur = Math.max(0.08, durationSec - Math.min(0.025, durationSec * 0.08));
        const calibratedGain = Math.min(0.95, sampleGain * gainScale);
        const safeOffset =
          offsetSec > 0 && buffer.duration > offsetSec + 0.5 ? offsetSec : 0;

        const noteEnv = ctx.createGain();
        noteEnv.gain.setValueAtTime(0.0001, startTime);
        noteEnv.gain.linearRampToValueAtTime(calibratedGain, startTime + attackSec);
        noteEnv.gain.setValueAtTime(calibratedGain, startTime + playDur);
        noteEnv.gain.exponentialRampToValueAtTime(0.0001, startTime + playDur + releaseSec);

        src.connect(noteEnv);
        noteEnv.connect(masterGain);

        src.start(startTime, safeOffset);
        src.stop(startTime + playDur + releaseSec + 0.04);
        activeNoteSources.push({ source: src, gainNode: noteEnv });
      },
    };
  }

  // 기본 3종 악기 엔진 등록 (피아노 · 통기타 · 첼로)
  instrumentRegistry.piano = createSampleInstrumentEngine({
    label: '어쿠스틱 그랜드 피아노',
    entries: PIANO_SAMPLE_ENTRIES,
    getBasePath: function () {
      return sampleBasePath;
    },
    gainScale: 1.0,
    attackSec: 0.004,
    releaseSec: 0.16,
    offsetSec: 0,
    fallbackStyle: 'piano',
  });

  instrumentRegistry.guitar = createSampleInstrumentEngine({
    label: '통기타',
    entries: GUITAR_SAMPLE_ENTRIES,
    getBasePath: function () {
      return DEFAULT_GUITAR_BASE_PATH;
    },
    gainScale: 0.45,
    attackSec: 0.004,
    releaseSec: 0.22,
    offsetSec: 0.015,
    fallbackStyle: 'guitar',
  });

  instrumentRegistry.cello = createSampleInstrumentEngine({
    label: '첼로',
    entries: CELLO_SAMPLE_ENTRIES,
    getBasePath: function () {
      return DEFAULT_CELLO_BASE_PATH;
    },
    gainScale: 0.36,
    attackSec: 0.022,
    releaseSec: 0.24,
    offsetSec: 0.015,
    fallbackStyle: 'cello',
  });

  function fadeOutAndStopList(sourceList) {
    const now = audioCtx ? audioCtx.currentTime : 0;
    for (let i = 0; i < sourceList.length; i += 1) {
      const item = sourceList[i];
      try {
        if (item.gainNode && audioCtx) {
          item.gainNode.gain.cancelScheduledValues(now);
          item.gainNode.gain.setTargetAtTime(0.0001, now, 0.015);
        }
        if (item.source) {
          item.source.stop(audioCtx ? now + 0.05 : 0);
        }
      } catch (_err) {
        // 이미 정지된 노드 무시
      }
    }
  }

  function stop() {
    playbackGeneration += 1;
    if (playbackFinishTimer !== null) {
      clearTimeout(playbackFinishTimer);
      playbackFinishTimer = null;
    }
    fadeOutAndStopList(activeNoteSources);
    activeNoteSources = [];
    playingState = false;
  }

  function stopSfx() {
    fadeOutAndStopList(activeSfxSources);
    activeSfxSources = [];
  }

  function unlock() {
    return ensureAudioContext();
  }

  function preload(noteList) {
    const ctx = ensureAudioContext();
    const midis = normalizeMidiList(noteList && noteList.length ? noteList : [48, 54, 60, 66, 72]);
    if (!ctx) {
      return Promise.resolve();
    }
    const engine = instrumentRegistry[currentInstrument] || instrumentRegistry.piano;
    return engine.ensureSamples(ctx, midis);
  }

  function setSampleBasePath(path) {
    if (typeof path === 'string' && path.trim()) {
      sampleBasePath = path.trim().replace(/\/+$/, '');
    }
  }

  function registerInstrument(id, engine) {
    if (typeof id === 'string' && id.trim() && engine && typeof engine.scheduleNote === 'function') {
      instrumentRegistry[id.trim()] = {
        label: engine.label || id.trim(),
        ensureSamples:
          typeof engine.ensureSamples === 'function'
            ? engine.ensureSamples
            : function () {
                return Promise.resolve();
              },
        scheduleNote: engine.scheduleNote,
      };
    }
  }

  function setInstrument(id) {
    if (instrumentRegistry[id]) {
      currentInstrument = id;
      return true;
    }
    return false;
  }

  function getInstrument() {
    return currentInstrument;
  }

  function isPlaying() {
    return playingState;
  }

  /**
   * 공용 음 재생 함수
   * @param {Array<number|string>|number|string} noteList MIDI 번호 또는 음이름('C4' 등) 목록
   * @param {Object} [options]
   * @param {'simultaneous'|'arpeggio'} [options.mode='simultaneous'] 동시 화음 / 순차 펼침화음
   * @param {number} [options.durationSec] 음 길이(초)
   * @param {number} [options.stepSec=0.34] 펼침화음·순차 재생 음 간격(초)
   * @param {number} [options.stepMultiplier=1] 기본 펼침화음 간격 대비 배율 (stepSec 미지정 시 적용)
   * @param {number} [options.gain=0.88] 기본 음량 계수
   * @param {boolean} [options.preserveOrder=false] 펼침화음 시 입력 순서 유지 여부 (기본은 낮은 음부터 오름차순)
   * @param {boolean} [options.interrupt=true] 이전 재생 즉시 중단 여부
   * @param {string} [options.instrument] 일회성 악기 지정
   * @param {Function} [options.onEnd] 자연 종료 시 콜백
   * @returns {Promise<{played: boolean, cancelled: boolean, durationSec: number}>}
   */
  async function playNotes(noteList, options) {
    const opts = options || {};
    const midis = normalizeMidiList(noteList);
    if (midis.length === 0) {
      return { played: false, cancelled: false, durationSec: 0 };
    }

    const interrupt = opts.interrupt !== false;
    if (interrupt) {
      stop();
    } else {
      playbackGeneration += 1;
    }

    const myGen = playbackGeneration;
    const ctx = ensureAudioContext();
    if (!ctx) {
      return { played: false, cancelled: false, durationSec: 0 };
    }

    const engine = instrumentRegistry[opts.instrument || currentInstrument] || instrumentRegistry.piano;
    playingState = true;

    try {
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      await engine.ensureSamples(ctx, midis);
    } catch (_err) {
      // 샘플 로딩 실패 시 합성 폴백으로 계속 진행
    }

    // 샘플 로딩 대기 중 새 재생이나 stop()이 호출되었으면 즉시 취소
    if (myGen !== playbackGeneration) {
      return { played: false, cancelled: true, durationSec: 0 };
    }

    const mode = opts.mode === 'arpeggio' ? 'arpeggio' : 'simultaneous';
    const orderedMidis =
      mode === 'arpeggio' && !opts.preserveOrder
        ? midis.slice().sort(function (a, b) {
            return a - b;
          })
        : midis.slice();

    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.setValueAtTime(-12, ctx.currentTime);
    compressor.ratio.setValueAtTime(3.5, ctx.currentTime);
    compressor.connect(ctx.destination);

    const masterGain = ctx.createGain();
    masterGain.gain.setValueAtTime(0.92, ctx.currentTime);
    masterGain.connect(compressor);

    const baseTime = ctx.currentTime + 0.04;
    const baseGain = typeof opts.gain === 'number' ? opts.gain : 0.88;
    const chordScale = mode === 'simultaneous' && orderedMidis.length > 1
      ? 1 / Math.pow(orderedMidis.length, 0.34)
      : 1;
    const noteSampleGain = Math.min(0.95, baseGain * chordScale);
    const noteFallbackGain = Math.min(0.32, 0.28 * chordScale);

    let totalDurationSec = 0;

    if (mode === 'arpeggio') {
      const stepMultiplier =
        typeof opts.stepMultiplier === 'number' && opts.stepMultiplier > 0
          ? opts.stepMultiplier
          : 1;
      const stepSec =
        typeof opts.stepSec === 'number' && opts.stepSec > 0
          ? opts.stepSec
          : DEFAULT_ARPEGGIO_STEP_SEC * stepMultiplier;
      const eachDur = typeof opts.durationSec === 'number' && opts.durationSec > 0 ? opts.durationSec : 0.95;

      orderedMidis.forEach(function (midi, idx) {
        const relStart = idx * stepSec;
        const isLast = idx === orderedMidis.length - 1;
        const dur = isLast ? Math.max(eachDur, 1.25) : eachDur;
        engine.scheduleNote(ctx, masterGain, midi, baseTime + relStart, dur, noteSampleGain, noteFallbackGain);
        totalDurationSec = Math.max(totalDurationSec, relStart + dur);
      });
    } else {
      const dur =
        typeof opts.durationSec === 'number' && opts.durationSec > 0
          ? opts.durationSec
          : orderedMidis.length > 1
            ? 1.55
            : 1.25;

      orderedMidis.forEach(function (midi) {
        engine.scheduleNote(ctx, masterGain, midi, baseTime, dur, noteSampleGain, noteFallbackGain);
      });
      totalDurationSec = dur;
    }

    const finishDelayMs = Math.ceil((totalDurationSec + 0.22) * 1000);
    if (playbackFinishTimer !== null) {
      clearTimeout(playbackFinishTimer);
    }
    playbackFinishTimer = setTimeout(function () {
      if (myGen === playbackGeneration) {
        playingState = false;
        activeNoteSources = [];
        playbackFinishTimer = null;
        if (typeof opts.onEnd === 'function') {
          opts.onEnd();
        }
      }
    }, finishDelayMs);

    return { played: true, cancelled: false, durationSec: totalDurationSec };
  }

  function playNote(note, options) {
    return playNotes([note], options);
  }

  function playArpeggio(noteList, options) {
    const merged = Object.assign({}, options || {}, { mode: 'arpeggio' });
    return playNotes(noteList, merged);
  }

  // 뭔데음감 전용 정답 효과음 (맑고 경쾌한 2음 상승 차임)
  function playCorrectSfx(options) {
    const opts = options || {};
    if (opts.stopNotes !== false) {
      stop();
    }
    stopSfx();

    const ctx = ensureAudioContext();
    if (!ctx) {
      return false;
    }

    const now = ctx.currentTime + 0.015;
    const tones = [
      { freq: 587.33, start: 0.0, dur: 0.14, peak: 0.225, type: 'sine' },   // D5
      { freq: 880.0, start: 0.095, dur: 0.24, peak: 0.25, type: 'sine' },  // A5
      { freq: 1174.66, start: 0.095, dur: 0.16, peak: 0.075, type: 'triangle' }, // D6 배음
    ];

    tones.forEach(function (t) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = t.type;
      osc.frequency.setValueAtTime(t.freq, now + t.start);

      gain.gain.setValueAtTime(0.0001, now + t.start);
      gain.gain.linearRampToValueAtTime(t.peak, now + t.start + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + t.start + t.dur);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + t.start);
      osc.stop(now + t.start + t.dur + 0.02);
      activeSfxSources.push({ source: osc, gainNode: gain });
    });

    return true;
  }

  // 뭔데음감 전용 오답 효과음 (부드럽지만 구분이 분명한 하강 2음 버즈)
  function playWrongSfx(options) {
    const opts = options || {};
    if (opts.stopNotes !== false) {
      stop();
    }
    stopSfx();

    const ctx = ensureAudioContext();
    if (!ctx) {
      return false;
    }

    const now = ctx.currentTime + 0.015;
    const tones = [
      { freq: 329.63, endFreq: 311.13, start: 0.0, dur: 0.14, peak: 0.245 },  // E4 -> D#4
      { freq: 246.94, endFreq: 220.0, start: 0.13, dur: 0.24, peak: 0.27 },  // B3 -> A3
    ];

    tones.forEach(function (t) {
      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();

      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(t.freq, now + t.start);
      osc.frequency.linearRampToValueAtTime(t.endFreq, now + t.start + t.dur);

      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(820, now + t.start);

      gain.gain.setValueAtTime(0.0001, now + t.start);
      gain.gain.linearRampToValueAtTime(t.peak, now + t.start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + t.start + t.dur);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + t.start);
      osc.stop(now + t.start + t.dur + 0.02);
      activeSfxSources.push({ source: osc, gainNode: gain });
    });

    return true;
  }

  // 챌린지 단계(코스) 클리어 효과음 (가볍고 경쾌한 상승 아르페지오 차임)
  function playStageClearSfx(options) {
    const opts = options || {};
    if (opts.stopNotes !== false) {
      stop();
    }
    stopSfx();

    const ctx = ensureAudioContext();
    if (!ctx) {
      return false;
    }

    const now = ctx.currentTime + 0.02;
    const tones = [
      { freq: 523.25, start: 0.0, dur: 0.16, peak: 0.195, type: 'sine' },      // C5
      { freq: 659.25, start: 0.09, dur: 0.17, peak: 0.21, type: 'sine' },     // E5
      { freq: 783.99, start: 0.18, dur: 0.20, peak: 0.22, type: 'sine' },     // G5
      { freq: 1046.5, start: 0.27, dur: 0.42, peak: 0.245, type: 'sine' },     // C6
      { freq: 1567.98, start: 0.27, dur: 0.30, peak: 0.072, type: 'triangle' }, // G6 배음
    ];

    tones.forEach(function (t) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = t.type;
      osc.frequency.setValueAtTime(t.freq, now + t.start);

      gain.gain.setValueAtTime(0.0001, now + t.start);
      gain.gain.linearRampToValueAtTime(t.peak, now + t.start + 0.014);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + t.start + t.dur);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + t.start);
      osc.stop(now + t.start + t.dur + 0.03);
      activeSfxSources.push({ source: osc, gainNode: gain });
    });

    return true;
  }

  // 챌린지 최종(12단계) 클리어 팡파레 효과음 (화려한 브라스·차임 팡파레)
  function playFanfareSfx(options) {
    const opts = options || {};
    if (opts.stopNotes !== false) {
      stop();
    }
    stopSfx();

    const ctx = ensureAudioContext();
    if (!ctx) {
      return false;
    }

    const now = ctx.currentTime + 0.02;
    const brassFilter = ctx.createBiquadFilter();
    brassFilter.type = 'lowpass';
    brassFilter.frequency.setValueAtTime(2400, now);
    brassFilter.connect(ctx.destination);

    // 팡파레 리듬: C5 - E5 - G5 - C6(짧게) - G5 - C6(풍성한 화음 롱톤)
    const motif = [
      { freq: 523.25, start: 0.0, dur: 0.13, peak: 0.13, type: 'triangle', filtered: true },
      { freq: 659.25, start: 0.13, dur: 0.13, peak: 0.14, type: 'triangle', filtered: true },
      { freq: 783.99, start: 0.26, dur: 0.14, peak: 0.15, type: 'triangle', filtered: true },
      { freq: 1046.5, start: 0.40, dur: 0.22, peak: 0.17, type: 'triangle', filtered: true },
      { freq: 783.99, start: 0.64, dur: 0.14, peak: 0.15, type: 'triangle', filtered: true },
      // 최종 C 메이저 팡파레 화음 (C4 + G4 + C5 + E5 + G5 + C6)
      { freq: 261.63, start: 0.80, dur: 1.05, peak: 0.09, type: 'sawtooth', filtered: true },
      { freq: 392.0, start: 0.80, dur: 1.05, peak: 0.08, type: 'triangle', filtered: true },
      { freq: 523.25, start: 0.80, dur: 1.05, peak: 0.10, type: 'triangle', filtered: true },
      { freq: 659.25, start: 0.80, dur: 1.05, peak: 0.10, type: 'triangle', filtered: true },
      { freq: 783.99, start: 0.80, dur: 1.05, peak: 0.10, type: 'sine', filtered: false },
      { freq: 1046.5, start: 0.80, dur: 1.10, peak: 0.15, type: 'sine', filtered: false },
      { freq: 1318.51, start: 0.86, dur: 0.90, peak: 0.05, type: 'sine', filtered: false },
      { freq: 1567.98, start: 0.92, dur: 0.82, peak: 0.045, type: 'sine', filtered: false },
    ];

    motif.forEach(function (t) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = t.type;
      osc.frequency.setValueAtTime(t.freq, now + t.start);

      gain.gain.setValueAtTime(0.0001, now + t.start);
      gain.gain.linearRampToValueAtTime(t.peak, now + t.start + 0.02);
      if (t.dur > 0.5) {
        gain.gain.setValueAtTime(t.peak * 0.88, now + t.start + t.dur * 0.62);
      }
      gain.gain.exponentialRampToValueAtTime(0.0001, now + t.start + t.dur);

      osc.connect(gain);
      gain.connect(t.filtered ? brassFilter : ctx.destination);
      osc.start(now + t.start);
      osc.stop(now + t.start + t.dur + 0.04);
      activeSfxSources.push({ source: osc, gainNode: gain });
    });

    return true;
  }

  // 챌린지 탈락(실패) 전용 효과음 (안타까움을 담은 부드러운 반음 하강 4음)
  function playChallengeFailSfx(options) {
    const opts = options || {};
    if (opts.stopNotes !== false) {
      stop();
    }
    stopSfx();

    const ctx = ensureAudioContext();
    if (!ctx) {
      return false;
    }

    const now = ctx.currentTime + 0.02;
    const warmFilter = ctx.createBiquadFilter();
    warmFilter.type = 'lowpass';
    warmFilter.frequency.setValueAtTime(1150, now);
    warmFilter.connect(ctx.destination);

    // 반음 하강 4음: G4 -> F#4 -> F4 -> E4(부드럽게 내려앉는 롱톤)
    const motif = [
      { freq: 392.0, endFreq: 389.0, start: 0.0, dur: 0.19, peak: 0.15, type: 'triangle' },
      { freq: 392.0, endFreq: 389.0, start: 0.0, dur: 0.19, peak: 0.055, type: 'sawtooth' },
      { freq: 369.99, endFreq: 367.0, start: 0.21, dur: 0.19, peak: 0.15, type: 'triangle' },
      { freq: 369.99, endFreq: 367.0, start: 0.21, dur: 0.19, peak: 0.055, type: 'sawtooth' },
      { freq: 349.23, endFreq: 346.0, start: 0.42, dur: 0.19, peak: 0.15, type: 'triangle' },
      { freq: 349.23, endFreq: 346.0, start: 0.42, dur: 0.19, peak: 0.055, type: 'sawtooth' },
      { freq: 329.63, endFreq: 314.0, start: 0.63, dur: 0.52, peak: 0.16, type: 'triangle' },
      { freq: 329.63, endFreq: 314.0, start: 0.63, dur: 0.52, peak: 0.06, type: 'sawtooth' },
      { freq: 164.81, endFreq: 157.0, start: 0.63, dur: 0.50, peak: 0.08, type: 'sine' },
    ];

    motif.forEach(function (t) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = t.type;
      osc.frequency.setValueAtTime(t.freq, now + t.start);
      if (typeof t.endFreq === 'number' && t.endFreq !== t.freq) {
        const droopStart = t.dur > 0.3 ? now + t.start + 0.12 : now + t.start;
        osc.frequency.setValueAtTime(t.freq, droopStart);
        osc.frequency.linearRampToValueAtTime(t.endFreq, now + t.start + t.dur);
      }

      gain.gain.setValueAtTime(0.0001, now + t.start);
      gain.gain.linearRampToValueAtTime(t.peak, now + t.start + 0.018);
      if (t.dur > 0.3) {
        gain.gain.setValueAtTime(t.peak * 0.85, now + t.start + t.dur * 0.55);
      }
      gain.gain.exponentialRampToValueAtTime(0.0001, now + t.start + t.dur);

      osc.connect(gain);
      gain.connect(t.type === 'sine' ? ctx.destination : warmFilter);
      osc.start(now + t.start);
      osc.stop(now + t.start + t.dur + 0.04);
      activeSfxSources.push({ source: osc, gainNode: gain });
    });

    return true;
  }

  // 페이지 로드 시 불필요한 대량 프리패치를 피하고, 실제 선택한 악기의 출제 음만 지연 로딩으로 확보

  return {
    PIANO_SAMPLE_ENTRIES: PIANO_SAMPLE_ENTRIES,
    GUITAR_SAMPLE_ENTRIES: GUITAR_SAMPLE_ENTRIES,
    CELLO_SAMPLE_ENTRIES: CELLO_SAMPLE_ENTRIES,
    DEFAULT_ARPEGGIO_STEP_SEC: DEFAULT_ARPEGGIO_STEP_SEC,
    MIN_MIDI: MIN_MIDI,
    MAX_MIDI: MAX_MIDI,
    midiToFreq: midiToFreq,
    noteNameToMidi: noteNameToMidi,
    midiToNoteName: midiToNoteName,
    unlock: unlock,
    preload: preload,
    stop: stop,
    stopSfx: stopSfx,
    isPlaying: isPlaying,
    playNotes: playNotes,
    playNote: playNote,
    playArpeggio: playArpeggio,
    playCorrectSfx: playCorrectSfx,
    playWrongSfx: playWrongSfx,
    playStageClearSfx: playStageClearSfx,
    playFanfareSfx: playFanfareSfx,
    playChallengeFailSfx: playChallengeFailSfx,
    setSampleBasePath: setSampleBasePath,
    registerInstrument: registerInstrument,
    setInstrument: setInstrument,
    getInstrument: getInstrument,
  };
});
