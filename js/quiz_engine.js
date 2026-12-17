/*
 * 뭔데음감 출제 풀 및 퀴즈 세션 엔진 (quiz_engine.js)
 * - 음역 구간(MIDI 인덱스 기반 경계 처리), 흰·검은 건반 필터링, 단음·연속음(3음·5음)·화음 10문항 생성
 * - 화음 4지선다 중복 방지 보기 생성, 3음 자유 연속음·5음 멜로디성 시퀀스 생성, 답안 채점 및 점수·문항별 기록(questionHistory) 관리
 * - 브라우저 전역(window.QuizEngine) 및 Node.js(module.exports) 겸용
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.QuizEngine = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MIN_SUPPORTED_MIDI = 21;  // A0
  const MAX_SUPPORTED_MIDI = 108; // C8
  const SELECTABLE_MIN_MIDI = 36; // C2
  const SELECTABLE_MAX_MIDI = 96; // C7

  const RANGE_PRESETS = Object.freeze([
    Object.freeze({
      id: 'guitar',
      label: '통기타 음역대',
      minNote: 'E2',
      maxNote: 'E5',
      desc: 'E2 ~ E5 (중저음~중고음)',
    }),
    Object.freeze({
      id: 'violin',
      label: '바이올린 음역대',
      minNote: 'G3',
      maxNote: 'E6',
      desc: 'G3 ~ E6 (중음~고음)',
    }),
    Object.freeze({
      id: 'piano',
      label: '피아노 음역대',
      minNote: 'C2',
      maxNote: 'C7',
      desc: 'C2 ~ C7 (실용 5옥타브)',
    }),
  ]);

  const DEFAULT_SETTINGS = Object.freeze({
    rangePresetId: 'guitar',
    minNote: 'E2',
    maxNote: 'E5',
    includeAccidentals: false,
    mode: 'single', // 'single' | 'melody3' | 'melody5' | 'chord'
    totalQuestions: 10,
  });

  const VALID_MODES = ['single', 'melody3', 'melody5', 'chord'];
  const MELODY_3_LENGTH = 3;
  const MELODY_3_MAX_LEAP_SEMITONES = 12; // 인접 음 최대 1옥타브(12반음) 간격 이동 허용
  const MELODY_5_LENGTH = 5;
  const MELODY_LENGTH = MELODY_5_LENGTH;
  const MELODY_MAX_LEAP_SEMITONES = 7; // 5음 연속음: 최대 완전5도(7반음) 이내 도약
  const MELODY_MAX_SPAN_SEMITONES = 12; // 5음 연속음: 전체 음폭 1옥타브(12반음) 이내 집중
  const C_MAJOR_SCALE_INTERVALS = Object.freeze([0, 2, 4, 5, 7, 9, 11, 12]);

  // 12반음 메타데이터 (화면 표기 + 보이스오버 낭독용 텍스트 분리)
  const PITCH_CLASSES = [
    { pc: 0, id: 'C', alpha: 'C', alphaSpoken: 'C', solfege: '도', solfegeSpoken: '도', display: '도 (C)', spoken: '도, C', isAccidental: false },
    { pc: 1, id: 'C#', alpha: 'C#', alphaSpoken: 'C 샵', solfege: '도#', solfegeSpoken: '도 샵', display: '도# (C#)', spoken: '도 샵, C 샵', isAccidental: true },
    { pc: 2, id: 'D', alpha: 'D', alphaSpoken: 'D', solfege: '레', solfegeSpoken: '레', display: '레 (D)', spoken: '레, D', isAccidental: false },
    { pc: 3, id: 'D#', alpha: 'D#', alphaSpoken: 'D 샵', solfege: '레#', solfegeSpoken: '레 샵', display: '레# (D#)', spoken: '레 샵, D 샵', isAccidental: true },
    { pc: 4, id: 'E', alpha: 'E', alphaSpoken: 'E', solfege: '미', solfegeSpoken: '미', display: '미 (E)', spoken: '미, E', isAccidental: false },
    { pc: 5, id: 'F', alpha: 'F', alphaSpoken: 'F', solfege: '파', solfegeSpoken: '파', display: '파 (F)', spoken: '파, F', isAccidental: false },
    { pc: 6, id: 'F#', alpha: 'F#', alphaSpoken: 'F 샵', solfege: '파#', solfegeSpoken: '파 샵', display: '파# (F#)', spoken: '파 샵, F 샵', isAccidental: true },
    { pc: 7, id: 'G', alpha: 'G', alphaSpoken: 'G', solfege: '솔', solfegeSpoken: '솔', display: '솔 (G)', spoken: '솔, G', isAccidental: false },
    { pc: 8, id: 'G#', alpha: 'G#', alphaSpoken: 'G 샵', solfege: '솔#', solfegeSpoken: '솔 샵', display: '솔# (G#)', spoken: '솔 샵, G 샵', isAccidental: true },
    { pc: 9, id: 'A', alpha: 'A', alphaSpoken: 'A', solfege: '라', solfegeSpoken: '라', display: '라 (A)', spoken: '라, A', isAccidental: false },
    { pc: 10, id: 'A#', alpha: 'A#', alphaSpoken: 'A 샵', solfege: '라#', solfegeSpoken: '라 샵', display: '라# (A#)', spoken: '라 샵, A 샵', isAccidental: true },
    { pc: 11, id: 'B', alpha: 'B', alphaSpoken: 'B', solfege: '시', solfegeSpoken: '시', display: '시 (B)', spoken: '시, B', isAccidental: false },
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

  // 기본 화음 정의 (장3화음, 단3화음 — 추후 7화음·자리바꿈 등으로 확장 가능한 구조)
  const CHORD_QUALITIES = [
    {
      key: 'major',
      suffix: '',
      nameKo: '장3화음',
      nameEn: 'major',
      intervals: [0, 4, 7],
    },
    {
      key: 'minor',
      suffix: 'm',
      nameKo: '단3화음',
      nameEn: 'minor',
      intervals: [0, 3, 7],
    },
  ];

  function noteNameToMidi(input) {
    if (typeof input === 'number' && Number.isFinite(input)) {
      const rounded = Math.round(input);
      return rounded >= MIN_SUPPORTED_MIDI && rounded <= MAX_SUPPORTED_MIDI ? rounded : null;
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
    return midi >= MIN_SUPPORTED_MIDI && midi <= MAX_SUPPORTED_MIDI ? midi : null;
  }

  function midiToPitchClass(midi) {
    const rounded = Math.round(midi);
    const pc = ((rounded % 12) + 12) % 12;
    return PITCH_CLASSES[pc];
  }

  function midiToNoteName(midi) {
    if (typeof midi !== 'number' || !Number.isFinite(midi)) {
      return null;
    }
    const rounded = Math.round(midi);
    if (rounded < MIN_SUPPORTED_MIDI || rounded > MAX_SUPPORTED_MIDI) {
      return null;
    }
    const info = midiToPitchClass(rounded);
    const octave = Math.floor(rounded / 12) - 1;
    return info.alpha + octave;
  }

  function midiToDisplayLabel(midi) {
    const rounded = Math.round(midi);
    const info = midiToPitchClass(rounded);
    const octave = Math.floor(rounded / 12) - 1;
    if (rounded === 60) {
      return 'C4 (4옥타브 도, 가운데 도)';
    }
    return info.alpha + octave + ' (' + info.solfege + octave + ')';
  }

  function midiToSpokenLabel(midi) {
    const rounded = Math.round(midi);
    const info = midiToPitchClass(rounded);
    const octave = Math.floor(rounded / 12) - 1;
    if (rounded === 60) {
      return 'C4, 4옥타브의 도, 가운데 도';
    }
    return info.alphaSpoken + ' ' + octave + '옥타브, ' + info.solfegeSpoken;
  }

  function isAccidentalMidi(midi) {
    return midiToPitchClass(midi).isAccidental;
  }

  function getPitchClassById(id) {
    if (typeof id !== 'string') {
      return null;
    }
    const normalized = id.trim().toUpperCase().replace(/♯/g, '#');
    for (let i = 0; i < PITCH_CLASSES.length; i += 1) {
      if (PITCH_CLASSES[i].id === normalized) {
        return PITCH_CLASSES[i];
      }
    }
    return null;
  }

  function getSingleNoteChoices(includeAccidentals) {
    return PITCH_CLASSES.filter(function (item) {
      return includeAccidentals || !item.isAccidental;
    }).map(function (item) {
      return {
        id: item.id,
        alpha: item.alpha,
        solfege: item.solfege,
        display: item.display,
        spoken: item.spoken,
        isAccidental: item.isAccidental,
      };
    });
  }

  function getSelectableBoundaryNotes(includeAccidentals) {
    const result = [];
    for (let midi = SELECTABLE_MIN_MIDI; midi <= SELECTABLE_MAX_MIDI; midi += 1) {
      if (!includeAccidentals && isAccidentalMidi(midi)) {
        continue;
      }
      result.push({
        midi: midi,
        note: midiToNoteName(midi),
        display: midiToDisplayLabel(midi),
        spoken: midiToSpokenLabel(midi),
        isAccidental: isAccidentalMidi(midi),
      });
    }
    return result;
  }

  function formatChordDescriptor(rootPcInfo, quality) {
    const chordId = rootPcInfo.alpha + quality.suffix;
    const label = rootPcInfo.alpha + ' ' + quality.nameEn;
    const spoken = rootPcInfo.alphaSpoken + ' ' + quality.nameEn;
    return {
      id: chordId,
      rootId: rootPcInfo.id,
      qualityKey: quality.key,
      label: label,
      spoken: spoken,
    };
  }

  function getRangePresetById(id) {
    if (typeof id !== 'string') {
      return null;
    }
    for (let i = 0; i < RANGE_PRESETS.length; i += 1) {
      if (RANGE_PRESETS[i].id === id) {
        return RANGE_PRESETS[i];
      }
    }
    return null;
  }

  function findRangePresetByNotes(minNote, maxNote) {
    for (let i = 0; i < RANGE_PRESETS.length; i += 1) {
      if (RANGE_PRESETS[i].minNote === minNote && RANGE_PRESETS[i].maxNote === maxNote) {
        return RANGE_PRESETS[i];
      }
    }
    return null;
  }

  function normalizeSettings(rawSettings) {
    const src = rawSettings || {};
    const presetById = getRangePresetById(src.rangePresetId);
    const minNote =
      typeof src.minNote === 'string' && src.minNote.trim()
        ? src.minNote.trim()
        : presetById
          ? presetById.minNote
          : DEFAULT_SETTINGS.minNote;
    const maxNote =
      typeof src.maxNote === 'string' && src.maxNote.trim()
        ? src.maxNote.trim()
        : presetById
          ? presetById.maxNote
          : DEFAULT_SETTINGS.maxNote;
    const matchedPreset = presetById || findRangePresetByNotes(minNote, maxNote);
    const includeAccidentals = Boolean(src.includeAccidentals);
    const rawMode = src.mode === 'melody' ? 'melody5' : src.mode;
    const mode = VALID_MODES.indexOf(rawMode) >= 0 ? rawMode : DEFAULT_SETTINGS.mode;
    const totalQuestions =
      typeof src.totalQuestions === 'number' && Number.isFinite(src.totalQuestions) && src.totalQuestions >= 1
        ? Math.min(100, Math.round(src.totalQuestions))
        : DEFAULT_SETTINGS.totalQuestions;

    return {
      rangePresetId: matchedPreset ? matchedPreset.id : null,
      minNote: minNote,
      maxNote: maxNote,
      includeAccidentals: includeAccidentals,
      mode: mode,
      totalQuestions: totalQuestions,
    };
  }

  // 설정된 음역 [minMidi, maxMidi] 내 모든 도(C, MIDI % 12 === 0) 음을 낮은 음부터 추출
  function getReferenceNotes(rawSettings) {
    const settings = normalizeSettings(rawSettings);
    const minMidi = noteNameToMidi(settings.minNote);
    const maxMidi = noteNameToMidi(settings.maxNote);
    if (minMidi === null || maxMidi === null || minMidi > maxMidi) {
      return [];
    }

    const notes = [];
    for (let midi = minMidi; midi <= maxMidi; midi += 1) {
      if (((midi % 12) + 12) % 12 === 0) {
        notes.push(midi);
      }
    }
    return notes;
  }

  // 출제 음이 속한 옥타브의 기준음 도(C) MIDI 번호 반환
  // (출제 음이 도이면 해당 음 그대로, 그 외에는 바로 아래 도를 반환)
  function getReferenceNoteForNote(noteInput) {
    const midi = noteNameToMidi(noteInput);
    if (midi === null) {
      return null;
    }

    let baseC = Math.floor(midi / 12) * 12;
    if (baseC < MIN_SUPPORTED_MIDI) {
      baseC = Math.ceil(MIN_SUPPORTED_MIDI / 12) * 12;
    }
    return baseC;
  }

  // 출제 음이 속한 옥타브 기준 C 장음계 8음(도~한 옥타브 위 도) MIDI 배열 반환
  function getScaleNotesForNote(noteInput) {
    const midi = noteNameToMidi(noteInput);
    if (midi === null) {
      return [];
    }

    let baseC = Math.floor(midi / 12) * 12;
    if (baseC < MIN_SUPPORTED_MIDI) {
      baseC = Math.ceil(MIN_SUPPORTED_MIDI / 12) * 12;
    }
    if (baseC + 12 > MAX_SUPPORTED_MIDI) {
      baseC = Math.floor((MAX_SUPPORTED_MIDI - 12) / 12) * 12;
    }

    return C_MAJOR_SCALE_INTERVALS.map(function (iv) {
      return baseC + iv;
    });
  }

  // 음역 [minMidi, maxMidi] 및 흰·검은 건반 조건에 맞는 단음 후보 목록 생성
  function buildSingleNotePool(rawSettings) {
    const settings = normalizeSettings(rawSettings);
    const minMidi = noteNameToMidi(settings.minNote);
    const maxMidi = noteNameToMidi(settings.maxNote);
    if (minMidi === null || maxMidi === null || minMidi >= maxMidi) {
      return [];
    }

    const pool = [];
    for (let midi = minMidi; midi <= maxMidi; midi += 1) {
      const info = midiToPitchClass(midi);
      if (!settings.includeAccidentals && info.isAccidental) {
        continue;
      }
      pool.push({
        midi: midi,
        noteName: midiToNoteName(midi),
        answerId: info.id,
        label: info.display,
        spoken: info.spoken,
        isAccidental: info.isAccidental,
      });
    }
    return pool;
  }

  // 조건(흰 건반만 / 검은 건반 포함)에서 논리적으로 허용되는 전체 화음 사전 (오답 보기 후보 풀)
  function buildChordCatalog(includeAccidentals) {
    const catalog = [];
    for (let pc = 0; pc < 12; pc += 1) {
      const rootInfo = PITCH_CLASSES[pc];
      for (let q = 0; q < CHORD_QUALITIES.length; q += 1) {
        const quality = CHORD_QUALITIES[q];
        const allAllowed = quality.intervals.every(function (iv) {
          const notePc = (pc + iv) % 12;
          return includeAccidentals || !PITCH_CLASSES[notePc].isAccidental;
        });
        if (!allAllowed) {
          continue;
        }
        catalog.push(formatChordDescriptor(rootInfo, quality));
      }
    }
    return catalog;
  }

  // 음역 [minMidi, maxMidi] 안에 구성음 전체가 들어가고 건반 조건을 만족하는 화음 후보 목록 생성
  function buildChordPool(rawSettings) {
    const settings = normalizeSettings(rawSettings);
    const minMidi = noteNameToMidi(settings.minNote);
    const maxMidi = noteNameToMidi(settings.maxNote);
    if (minMidi === null || maxMidi === null || minMidi >= maxMidi) {
      return [];
    }

    const pool = [];
    for (let rootMidi = minMidi; rootMidi <= maxMidi; rootMidi += 1) {
      const rootInfo = midiToPitchClass(rootMidi);
      for (let q = 0; q < CHORD_QUALITIES.length; q += 1) {
        const quality = CHORD_QUALITIES[q];
        const targetNotes = quality.intervals.map(function (iv) {
          return rootMidi + iv;
        });

        // 경계값 검사: 모든 구성음이 [minMidi, maxMidi] 안이고 건반 필터를 통과해야 함
        const inBoundsAndValid = targetNotes.every(function (m) {
          if (m < minMidi || m > maxMidi) {
            return false;
          }
          if (!settings.includeAccidentals && isAccidentalMidi(m)) {
            return false;
          }
          return true;
        });

        if (!inBoundsAndValid) {
          continue;
        }

        const desc = formatChordDescriptor(rootInfo, quality);
        pool.push({
          rootMidi: rootMidi,
          targetNotes: targetNotes,
          targetNoteNames: targetNotes.map(midiToNoteName),
          answerId: desc.id,
          rootId: desc.rootId,
          qualityKey: desc.qualityKey,
          label: desc.label,
          spoken: desc.spoken,
        });
      }
    }
    return pool;
  }

  function suggestValidRange(minMidi, maxMidi, minSpanSemitones) {
    const span = Math.max(2, minSpanSemitones || 12);
    let nextMin = minMidi;
    let nextMax = maxMidi;
    if (nextMin >= nextMax || nextMax - nextMin < span) {
      if (nextMin + span <= SELECTABLE_MAX_MIDI) {
        nextMax = nextMin + span;
      } else {
        nextMax = Math.min(SELECTABLE_MAX_MIDI, Math.max(nextMax, SELECTABLE_MIN_MIDI + span));
        nextMin = Math.max(SELECTABLE_MIN_MIDI, nextMax - span);
      }
    }
    return {
      minNote: midiToNoteName(nextMin),
      maxNote: midiToNoteName(nextMax),
    };
  }

  function validateSettings(rawSettings) {
    const settings = normalizeSettings(rawSettings);
    const minMidi = noteNameToMidi(settings.minNote);
    const maxMidi = noteNameToMidi(settings.maxNote);

    if (minMidi === null || maxMidi === null) {
      return {
        valid: false,
        reason: 'invalid_note',
        message: '시작 음과 끝 음을 올바르게 선택해 주세요.',
        settings: settings,
        suggestedSettings: Object.assign({}, settings, {
          minNote: DEFAULT_SETTINGS.minNote,
          maxNote: DEFAULT_SETTINGS.maxNote,
        }),
      };
    }

    if (minMidi >= maxMidi) {
      const suggested = suggestValidRange(minMidi, maxMidi, 12);
      return {
        valid: false,
        reason: 'invalid_range',
        message:
          '시작 음(' +
          settings.minNote +
          ')은 끝 음(' +
          settings.maxNote +
          ')보다 낮아야 합니다. 끝 음을 높이거나 시작 음을 낮춰 주세요.',
        settings: settings,
        suggestedSettings: Object.assign({}, settings, suggested),
      };
    }

    const singlePool = buildSingleNotePool(settings);
    const chordPool = buildChordPool(settings);

    if (settings.mode === 'single' && singlePool.length < 2) {
      const suggested = suggestValidRange(minMidi, maxMidi, 12);
      return {
        valid: false,
        reason: 'insufficient_notes',
        message: '선택한 음역 구간에 출제할 수 있는 음이 너무 적습니다. 음역을 조금 더 넓혀 주세요.',
        settings: settings,
        suggestedSettings: Object.assign({}, settings, suggested),
      };
    }

    if (
      (settings.mode === 'melody3' && singlePool.length < 2) ||
      (settings.mode === 'melody5' && singlePool.length < 3)
    ) {
      const suggested = suggestValidRange(minMidi, maxMidi, 12);
      return {
        valid: false,
        reason: 'insufficient_melody_notes',
        message: '연속음 문제를 구성하기에 음역 구간이 너무 좁습니다. 음역을 조금 더 넓혀 주세요.',
        settings: settings,
        suggestedSettings: Object.assign({}, settings, suggested),
      };
    }

    if (settings.mode === 'chord' && chordPool.length < 1) {
      const suggested = suggestValidRange(minMidi, maxMidi, 12);
      return {
        valid: false,
        reason: 'insufficient_chords',
        message:
          '선택한 음역 구간에는 기본 3화음을 구성할 수 없습니다. 음역을 한 옥타브(예: ' +
          suggested.minNote +
          ' ~ ' +
          suggested.maxNote +
          ') 이상으로 넓혀 주세요.',
        settings: settings,
        suggestedSettings: Object.assign({}, settings, suggested),
      };
    }

    return {
      valid: true,
      reason: null,
      message: '',
      settings: settings,
      stats: {
        minMidi: minMidi,
        maxMidi: maxMidi,
        singlePoolCount: singlePool.length,
        chordPoolCount: chordPool.length,
      },
    };
  }

  function shuffleArray(list, rng) {
    const random = typeof rng === 'function' ? rng : Math.random;
    const arr = list.slice();
    for (let i = arr.length - 1; i > 0; i -= 1) {
      const j = Math.floor(random() * (i + 1));
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr;
  }

  function pickRandomItem(pool, prevAnswerId, rng) {
    const random = typeof rng === 'function' ? rng : Math.random;
    if (pool.length === 0) {
      return null;
    }
    if (pool.length === 1 || !prevAnswerId) {
      return pool[Math.floor(random() * pool.length)];
    }

    // 직전 문항과 같은 정답이 연속 출제되지 않도록 가급적 필터링
    const filtered = pool.filter(function (item) {
      return item.answerId !== prevAnswerId;
    });
    const source = filtered.length > 0 ? filtered : pool;
    return source[Math.floor(random() * source.length)];
  }

  // 화음 객관식 보기 구성: 정답 필수 포함 + 중복 제거 + 무작위 섞기
  function buildChordOptions(correctChord, catalog, optionCount, rng) {
    const count = Math.max(2, Math.min(optionCount || 4, catalog.length));
    const chosenMap = Object.create(null);
    const chosen = [];

    const correctOption = {
      id: correctChord.answerId,
      label: correctChord.label,
      spoken: correctChord.spoken,
    };
    chosenMap[correctOption.id] = true;
    chosen.push(correctOption);

    const distractors = catalog.filter(function (item) {
      return !chosenMap[item.id];
    });
    const shuffledDistractors = shuffleArray(distractors, rng);

    for (let i = 0; i < shuffledDistractors.length && chosen.length < count; i += 1) {
      const item = shuffledDistractors[i];
      if (!chosenMap[item.id]) {
        chosenMap[item.id] = true;
        chosen.push({
          id: item.id,
          label: item.label,
          spoken: item.spoken,
        });
      }
    }

    return shuffleArray(chosen, rng);
  }

  function pickWeightedItem(weightedItems, rng) {
    const random = typeof rng === 'function' ? rng : Math.random;
    let totalWeight = 0;
    for (let i = 0; i < weightedItems.length; i += 1) {
      totalWeight += weightedItems[i].weight;
    }
    if (totalWeight <= 0) {
      return weightedItems[0].item;
    }
    let threshold = random() * totalWeight;
    for (let i = 0; i < weightedItems.length; i += 1) {
      threshold -= weightedItems[i].weight;
      if (threshold <= 0) {
        return weightedItems[i].item;
      }
    }
    return weightedItems[weightedItems.length - 1].item;
  }

  function formatMelodyAnswer(answerIds) {
    const solfegeList = [];
    const spokenList = [];
    for (let i = 0; i < answerIds.length; i += 1) {
      const pcInfo = getPitchClassById(answerIds[i]);
      if (pcInfo) {
        solfegeList.push(pcInfo.solfege);
        spokenList.push(pcInfo.solfegeSpoken);
      } else {
        solfegeList.push(String(answerIds[i]));
        spokenList.push(String(answerIds[i]));
      }
    }
    return {
      label: solfegeList.join(', '),
      spoken: spokenList.join(', '),
    };
  }

  // 자유 무작위 3음 연속음 생성: 인접 음 최대 1옥타브(12반음) 이동 허용, 동일음 반복 제한 없음, 전체 음폭은 선택 음역 내 자유
  function generateMelody3Item(singlePool, prevAnswerId, rng) {
    const random = typeof rng === 'function' ? rng : Math.random;

    function buildOnce() {
      const firstIndex = Math.floor(random() * singlePool.length);
      const chosen = [singlePool[firstIndex]];

      for (let step = 1; step < MELODY_3_LENGTH; step += 1) {
        const prev = chosen[step - 1];
        const candidates = [];
        for (let i = 0; i < singlePool.length; i += 1) {
          const cand = singlePool[i];
          if (Math.abs(cand.midi - prev.midi) <= MELODY_3_MAX_LEAP_SEMITONES) {
            candidates.push(cand);
          }
        }
        const source = candidates.length > 0 ? candidates : singlePool;
        chosen.push(source[Math.floor(random() * source.length)]);
      }

      const answerIds = chosen.map(function (item) {
        return item.answerId;
      });
      const formatted = formatMelodyAnswer(answerIds);

      return {
        targetNotes: chosen.map(function (item) {
          return item.midi;
        }),
        targetNoteNames: chosen.map(function (item) {
          return item.noteName;
        }),
        answerIds: answerIds,
        answerId: answerIds.join(','),
        label: formatted.label,
        spoken: formatted.spoken,
      };
    }

    let best = null;
    for (let attempt = 0; attempt < 12; attempt += 1) {
      const candidate = buildOnce();
      best = candidate;
      if (!prevAnswerId || candidate.answerId !== prevAnswerId) {
        return candidate;
      }
    }
    return best;
  }

  // 멜로디성 5음 시퀀스 생성: 1옥타브(12반음) 음폭 집중 + 순차 진행 위주·최대 5도(7반음) 도약 + 같은 음 3연속 방지
  function generateMelodyItem(singlePool, prevAnswerId, rng) {
    const random = typeof rng === 'function' ? rng : Math.random;
    const minDistinctRequired = Math.min(3, singlePool.length);

    function buildOnce() {
      const firstIndex = Math.floor(random() * singlePool.length);
      const chosen = [singlePool[firstIndex]];
      let minSeen = chosen[0].midi;
      let maxSeen = chosen[0].midi;

      for (let step = 1; step < MELODY_5_LENGTH; step += 1) {
        const prev = chosen[step - 1];
        const prevPrev = step >= 2 ? chosen[step - 2] : null;
        const blockRepeat = Boolean(prevPrev && prevPrev.midi === prev.midi);

        const weighted = [];
        for (let i = 0; i < singlePool.length; i += 1) {
          const cand = singlePool[i];
          const diff = Math.abs(cand.midi - prev.midi);
          if (diff > MELODY_MAX_LEAP_SEMITONES) {
            continue;
          }
          const nextMin = Math.min(minSeen, cand.midi);
          const nextMax = Math.max(maxSeen, cand.midi);
          if (nextMax - nextMin > MELODY_MAX_SPAN_SEMITONES) {
            continue;
          }
          if (blockRepeat && cand.midi === prev.midi) {
            continue;
          }

          let weight = 1;
          if (diff === 0) {
            weight = 0.45;
          } else if (diff <= 2) {
            weight = 6;
          } else if (diff <= 4) {
            weight = 4;
          } else {
            weight = 2;
          }
          weighted.push({ item: cand, weight: weight });
        }

        let nextNote = null;
        if (weighted.length > 0) {
          nextNote = pickWeightedItem(weighted, random);
        } else {
          // 협소 음역대 폴백: 같은 음 3연속만 피해서 후보 선택
          const fallback = singlePool.filter(function (cand) {
            return !(blockRepeat && cand.midi === prev.midi);
          });
          const pool = fallback.length > 0 ? fallback : singlePool;
          nextNote = pool[Math.floor(random() * pool.length)];
        }

        chosen.push(nextNote);
        if (nextNote.midi < minSeen) {
          minSeen = nextNote.midi;
        }
        if (nextNote.midi > maxSeen) {
          maxSeen = nextNote.midi;
        }
      }

      const answerIds = chosen.map(function (item) {
        return item.answerId;
      });
      const formatted = formatMelodyAnswer(answerIds);
      const distinctMidis = Object.create(null);
      let distinctCount = 0;
      for (let i = 0; i < chosen.length; i += 1) {
        if (!distinctMidis[chosen[i].midi]) {
          distinctMidis[chosen[i].midi] = true;
          distinctCount += 1;
        }
      }

      return {
        targetNotes: chosen.map(function (item) {
          return item.midi;
        }),
        targetNoteNames: chosen.map(function (item) {
          return item.noteName;
        }),
        answerIds: answerIds,
        answerId: answerIds.join(','),
        label: formatted.label,
        spoken: formatted.spoken,
        distinctCount: distinctCount,
      };
    }

    let best = null;
    for (let attempt = 0; attempt < 16; attempt += 1) {
      const candidate = buildOnce();
      best = candidate;
      const isDistinctEnough = candidate.distinctCount >= minDistinctRequired;
      const isNotRepeatedQuestion = !prevAnswerId || candidate.answerId !== prevAnswerId;
      if (isDistinctEnough && isNotRepeatedQuestion) {
        return candidate;
      }
    }
    return best;
  }

  function buildQuestionTypePlan(mode, totalQuestions) {
    const plan = [];
    const targetType =
      mode === 'chord'
        ? 'chord'
        : mode === 'melody3'
          ? 'melody3'
          : mode === 'melody5'
            ? 'melody5'
            : 'single';
    for (let i = 0; i < totalQuestions; i += 1) {
      plan.push(targetType);
    }
    return plan;
  }

  function generateQuestions(rawSettings, rng) {
    const check = validateSettings(rawSettings);
    if (!check.valid) {
      throw new Error(check.message);
    }

    const settings = check.settings;
    const singlePool = buildSingleNotePool(settings);
    const chordPool = buildChordPool(settings);
    const chordCatalog = buildChordCatalog(settings.includeAccidentals);
    const typePlan = buildQuestionTypePlan(settings.mode, settings.totalQuestions);

    const questions = [];
    let prevSingleAnswerId = null;
    let prevChordAnswerId = null;
    let prevMelodyAnswerId = null;

    for (let i = 0; i < typePlan.length; i += 1) {
      const qType = typePlan[i];
      if (qType === 'single') {
        const picked = pickRandomItem(singlePool, prevSingleAnswerId, rng);
        prevSingleAnswerId = picked.answerId;
        questions.push({
          index: i + 1,
          type: 'single',
          targetNotes: [picked.midi],
          targetNoteNames: [picked.noteName],
          correctAnswerId: picked.answerId,
          correctAnswer: picked.label,
          correctAnswerSpoken: picked.spoken,
          options: null,
          userAnswerId: null,
          userAnswer: null,
          isCorrect: null,
        });
      } else if (qType === 'melody3' || qType === 'melody5') {
        const melodyLen = qType === 'melody3' ? MELODY_3_LENGTH : MELODY_5_LENGTH;
        const pickedMelody =
          qType === 'melody3'
            ? generateMelody3Item(singlePool, prevMelodyAnswerId, rng)
            : generateMelodyItem(singlePool, prevMelodyAnswerId, rng);
        prevMelodyAnswerId = pickedMelody.answerId;
        questions.push({
          index: i + 1,
          type: 'melody',
          melodyLength: melodyLen,
          targetNotes: pickedMelody.targetNotes.slice(),
          targetNoteNames: pickedMelody.targetNoteNames.slice(),
          correctAnswerIds: pickedMelody.answerIds.slice(),
          correctAnswerId: pickedMelody.answerId,
          correctAnswer: pickedMelody.label,
          correctAnswerSpoken: pickedMelody.spoken,
          options: null,
          userAnswerId: null,
          userAnswer: null,
          isCorrect: null,
        });
      } else {
        const picked = pickRandomItem(chordPool, prevChordAnswerId, rng);
        prevChordAnswerId = picked.answerId;
        const options = buildChordOptions(picked, chordCatalog, 4, rng);
        questions.push({
          index: i + 1,
          type: 'chord',
          targetNotes: picked.targetNotes.slice(),
          targetNoteNames: picked.targetNoteNames.slice(),
          correctAnswerId: picked.answerId,
          correctAnswer: picked.label,
          correctAnswerSpoken: picked.spoken,
          options: options,
          userAnswerId: null,
          userAnswer: null,
          isCorrect: null,
        });
      }
    }

    return questions;
  }

  // 점수 계산 (100점 만점, 기본 10문제 기준 1문제당 10점)
  function calculateScore(correctCount, totalCount) {
    if (!totalCount || totalCount <= 0 || !correctCount || correctCount <= 0) {
      return 0;
    }
    return Math.round((correctCount * 100) / totalCount);
  }

  function formatScore(correctCount, totalCount) {
    return String(calculateScore(correctCount, totalCount)) + '점';
  }

  // 정답률(%) 계산: 소수점 둘째 자리에서 반올림하여 소수점 첫째 자리까지 산출
  function calculateAccuracy(correctCount, totalCount) {
    if (!totalCount || totalCount <= 0 || !correctCount || correctCount <= 0) {
      return 0;
    }
    return Math.round((correctCount * 1000) / totalCount) / 10;
  }

  // 정답률(%) 문자열 포맷: 나누어떨어지는 정수(0%, 20%, 100% 등)는 소수점 생략
  function formatAccuracy(correctCount, totalCount) {
    if (!totalCount || totalCount <= 0 || !correctCount || correctCount <= 0) {
      return '0%';
    }
    const roundedTenths = Math.round((correctCount * 1000) / totalCount);
    if (roundedTenths % 10 === 0) {
      return String(roundedTenths / 10) + '%';
    }
    return (roundedTenths / 10).toFixed(1) + '%';
  }

  function createQuizSession(rawSettings, rng) {
    const check = validateSettings(rawSettings);
    if (!check.valid) {
      throw new Error(check.message);
    }
    const settings = check.settings;
    const questionHistory = generateQuestions(settings, rng);

    return {
      settings: settings,
      currentIndex: 0,
      isFinished: false,
      questionHistory: questionHistory,
    };
  }

  function getCurrentQuestion(session) {
    if (!session || session.isFinished) {
      return null;
    }
    return session.questionHistory[session.currentIndex] || null;
  }

  function resolveAnswerDisplay(question, answerId) {
    if (question.type === 'melody') {
      const parts = Array.isArray(answerId)
        ? answerId
        : String(answerId || '')
            .split(',')
            .map(function (s) {
              return s.trim();
            })
            .filter(Boolean);
      return formatMelodyAnswer(parts);
    }
    if (question.type === 'chord' && Array.isArray(question.options)) {
      for (let i = 0; i < question.options.length; i += 1) {
        if (question.options[i].id === answerId) {
          return {
            label: question.options[i].label,
            spoken: question.options[i].spoken,
          };
        }
      }
    }
    const pcInfo = getPitchClassById(answerId);
    if (pcInfo) {
      return {
        label: pcInfo.display,
        spoken: pcInfo.spoken,
      };
    }
    return {
      label: String(answerId),
      spoken: String(answerId),
    };
  }

  function getSessionSummary(session) {
    let answeredCount = 0;
    let correctCount = 0;

    for (let i = 0; i < session.questionHistory.length; i += 1) {
      const q = session.questionHistory[i];
      if (q.userAnswerId !== null) {
        answeredCount += 1;
      }
      if (q.isCorrect === true) {
        correctCount += 1;
      }
    }

    const totalQuestions = session.questionHistory.length;

    return {
      totalQuestions: totalQuestions,
      answeredCount: answeredCount,
      correctCount: correctCount,
      wrongCount: answeredCount - correctCount,
      score: calculateScore(correctCount, totalQuestions),
      scoreText: formatScore(correctCount, totalQuestions),
      maxScore: 100,
      accuracy: calculateAccuracy(correctCount, totalQuestions),
      accuracyText: formatAccuracy(correctCount, totalQuestions),
      currentAccuracy: calculateAccuracy(correctCount, answeredCount),
      currentAccuracyText: formatAccuracy(correctCount, answeredCount),
      isFinished: session.isFinished,
    };
  }

  function submitAnswer(session, answerId) {
    const question = getCurrentQuestion(session);
    if (!question) {
      return null;
    }
    if (question.userAnswerId !== null) {
      return {
        question: question,
        isCorrect: question.isCorrect,
        alreadyAnswered: true,
        summary: getSessionSummary(session),
      };
    }

    const normalizedAnswerId =
      question.type === 'melody' && Array.isArray(answerId)
        ? answerId.join(',')
        : String(answerId);
    const resolved = resolveAnswerDisplay(question, normalizedAnswerId);
    const isCorrect = normalizedAnswerId === question.correctAnswerId;

    question.userAnswerId = normalizedAnswerId;
    question.userAnswer = resolved.label;
    question.userAnswerSpoken = resolved.spoken;
    question.isCorrect = isCorrect;

    const hasNext = session.currentIndex + 1 < session.questionHistory.length;
    if (hasNext) {
      session.currentIndex += 1;
    } else {
      session.isFinished = true;
    }

    return {
      question: question,
      isCorrect: isCorrect,
      alreadyAnswered: false,
      hasNext: hasNext,
      summary: getSessionSummary(session),
    };
  }

  function describeSettings(rawSettings) {
    const settings = normalizeSettings(rawSettings);
    const preset = getRangePresetById(settings.rangePresetId) || findRangePresetByNotes(settings.minNote, settings.maxNote);
    const rangeText = preset
      ? preset.label + ' (' + settings.minNote + ' ~ ' + settings.maxNote + ')'
      : '음역 ' + settings.minNote + ' ~ ' + settings.maxNote;
    const keyText = settings.includeAccidentals ? '검은 건반 포함(12음)' : '흰 건반만(7음)';
    const modeMap = {
      single: '단음만',
      melody3: '연속음 (3음)',
      melody5: '연속음 (5음)',
      chord: '화음만',
    };
    return (
      rangeText +
      ' · ' +
      keyText +
      ' · ' +
      (modeMap[settings.mode] || '단음만') +
      ' · 총 ' +
      settings.totalQuestions +
      '문제'
    );
  }

  return {
    DEFAULT_SETTINGS: DEFAULT_SETTINGS,
    RANGE_PRESETS: RANGE_PRESETS,
    MIN_SUPPORTED_MIDI: MIN_SUPPORTED_MIDI,
    MAX_SUPPORTED_MIDI: MAX_SUPPORTED_MIDI,
    SELECTABLE_MIN_MIDI: SELECTABLE_MIN_MIDI,
    SELECTABLE_MAX_MIDI: SELECTABLE_MAX_MIDI,
    PITCH_CLASSES: PITCH_CLASSES,
    CHORD_QUALITIES: CHORD_QUALITIES,
    MELODY_3_LENGTH: MELODY_3_LENGTH,
    MELODY_5_LENGTH: MELODY_5_LENGTH,
    MELODY_LENGTH: MELODY_LENGTH,
    C_MAJOR_SCALE_INTERVALS: C_MAJOR_SCALE_INTERVALS,
    noteNameToMidi: noteNameToMidi,
    midiToNoteName: midiToNoteName,
    midiToDisplayLabel: midiToDisplayLabel,
    midiToSpokenLabel: midiToSpokenLabel,
    getPitchClassById: getPitchClassById,
    formatMelodyAnswer: formatMelodyAnswer,
    isAccidentalMidi: isAccidentalMidi,
    getRangePresetById: getRangePresetById,
    getSingleNoteChoices: getSingleNoteChoices,
    getSelectableBoundaryNotes: getSelectableBoundaryNotes,
    getReferenceNotes: getReferenceNotes,
    getReferenceNoteForNote: getReferenceNoteForNote,
    getScaleNotesForNote: getScaleNotesForNote,
    normalizeSettings: normalizeSettings,
    buildSingleNotePool: buildSingleNotePool,
    buildChordCatalog: buildChordCatalog,
    buildChordPool: buildChordPool,
    validateSettings: validateSettings,
    buildChordOptions: buildChordOptions,
    generateQuestions: generateQuestions,
    createQuizSession: createQuizSession,
    getCurrentQuestion: getCurrentQuestion,
    submitAnswer: submitAnswer,
    getSessionSummary: getSessionSummary,
    calculateScore: calculateScore,
    formatScore: formatScore,
    calculateAccuracy: calculateAccuracy,
    formatAccuracy: formatAccuracy,
    describeSettings: describeSettings,
  };
});
