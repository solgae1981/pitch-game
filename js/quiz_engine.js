/*
 * 뭔데음감 출제 풀 및 퀴즈 세션 엔진 (quiz_engine.js)
 * - 음역 구간(MIDI 인덱스 기반 경계 처리), 흰·검은 건반 필터링
 * - 단음 문제 4종(단음만·연속음 2/3/5음) 및 화음 문제 8종(2화음·3화음·4화음 객관식/주관식) 10문항 생성
 * - 4지선다 중복 방지 보기 생성, 순서 무관 화음 주관식 채점, 점수 및 문항별 기록(questionHistory) 관리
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

  const MODE_DEFINITIONS = Object.freeze([
    // 단음 문제 (4종)
    Object.freeze({ id: 'single', category: 'single', label: '단음만' }),
    Object.freeze({ id: 'melody2', category: 'single', label: '연속음(2음)' }),
    Object.freeze({ id: 'melody3', category: 'single', label: '연속음(3음)' }),
    Object.freeze({ id: 'melody5', category: 'single', label: '연속음(5음)' }),
    // 화음 문제 (8종)
    Object.freeze({ id: 'interval_mc', category: 'chord', label: '2화음(객관식)' }),
    Object.freeze({ id: 'interval_sub', category: 'chord', label: '2화음(주관식)' }),
    Object.freeze({ id: 'triad_quality', category: 'chord', label: '3화음(종류 객관식)' }),
    Object.freeze({ id: 'triad_code', category: 'chord', label: '3화음(코드 객관식)' }),
    Object.freeze({ id: 'triad_sub', category: 'chord', label: '3화음(주관식)' }),
    Object.freeze({ id: 'seventh_quality', category: 'chord', label: '4화음(종류 객관식)' }),
    Object.freeze({ id: 'seventh_code', category: 'chord', label: '4화음(코드 객관식)' }),
    Object.freeze({ id: 'seventh_sub', category: 'chord', label: '4화음(주관식)' }),
  ]);

  const VALID_MODES = MODE_DEFINITIONS.map(function (item) {
    return item.id;
  });

  const CHALLENGE_COURSES = Object.freeze([
    Object.freeze({ id: 'challenge_5', label: '5문제 코스', totalQuestions: 5 }),
    Object.freeze({ id: 'challenge_10', label: '10문제 코스', totalQuestions: 10 }),
  ]);

  const CHALLENGE_STAGES = Object.freeze(
    MODE_DEFINITIONS.map(function (item, idx) {
      return Object.freeze({
        stageNumber: idx + 1,
        totalStages: MODE_DEFINITIONS.length,
        mode: item.id,
        category: item.category,
        label: item.label,
      });
    })
  );

  const DEFAULT_SETTINGS = Object.freeze({
    rangePresetId: 'guitar',
    minNote: 'E2',
    maxNote: 'E5',
    includeAccidentals: false,
    modeCategory: 'single', // 'single' | 'chord'
    mode: 'single',
    totalQuestions: 10,
  });

  const MELODY_2_LENGTH = 2;
  const MELODY_3_LENGTH = 3;
  const MELODY_3_MAX_LEAP_SEMITONES = 12; // 2음·3음 자유 연속음: 인접 음 최대 1옥타브(12반음) 이동 허용
  const MELODY_5_LENGTH = 5;
  const MELODY_LENGTH = MELODY_5_LENGTH;
  const MELODY_MAX_LEAP_SEMITONES = 7; // 5음 연속음: 최대 완전5도(7반음) 이내 도약
  const MELODY_MAX_SPAN_SEMITONES = 12; // 5음 연속음: 전체 음폭 1옥타브(12반음) 이내 집중
  const C_MAJOR_SCALE_INTERVALS = Object.freeze([0, 2, 4, 5, 7, 9, 11, 12]);
  const CHORD_BASS_MAX_MIDI = 62; // D4 (4옥타브 레 이하)
  const PIANO_BASS_MIN_GAP_SEMITONES = 7; // 피아노 화음: 베이스와 바로 위 성부 최소 완전5도(7반음)
  const GUITAR_MIN_MIDI = 40; // E2
  const GUITAR_MAX_MIDI = 76; // E5
  const VIOLIN_CHORD_ERROR_MESSAGE = '화음 문제는 통기타 또는 피아노 음역대에서만 출제됩니다.';
  const VIOLIN_CHALLENGE_ERROR_MESSAGE =
    '챌린지 모드는 화음 문제가 포함되어 있어 통기타 또는 피아노 음역대에서만 출제됩니다.';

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

  // 2화음 음정 정의 (장7도 이내 11종, 옥타브 무관 같은 음 제외)
  const INTERVAL_QUALITIES = Object.freeze([
    Object.freeze({ semitones: 1, key: 'm2', label: '단2도', spoken: '단2도' }),
    Object.freeze({ semitones: 2, key: 'M2', label: '장2도', spoken: '장2도' }),
    Object.freeze({ semitones: 3, key: 'm3', label: '단3도', spoken: '단3도' }),
    Object.freeze({ semitones: 4, key: 'M3', label: '장3도', spoken: '장3도' }),
    Object.freeze({ semitones: 5, key: 'P4', label: '완전4도', spoken: '완전4도' }),
    Object.freeze({ semitones: 6, key: 'TT', label: '증4도(감5도)', spoken: '증4도, 감5도' }),
    Object.freeze({ semitones: 7, key: 'P5', label: '완전5도', spoken: '완전5도' }),
    Object.freeze({ semitones: 8, key: 'm6', label: '단6도', spoken: '단6도' }),
    Object.freeze({ semitones: 9, key: 'M6', label: '장6도', spoken: '장6도' }),
    Object.freeze({ semitones: 10, key: 'm7', label: '단7도', spoken: '단7도' }),
    Object.freeze({ semitones: 11, key: 'M7', label: '장7도', spoken: '장7도' }),
  ]);

  // 3화음 정의 (메이저, 마이너, 어그먼트, 디미니쉬)
  // guitarVoicings: 기본 밀집 위치 + 개방 위치 허용 (3음 유지)
  // pianoVoicings: 베이스~위 성부 완전5도(7반음) 이상 + 개방 위치 전용 (3음 유지)
  const TRIAD_QUALITIES = Object.freeze([
    Object.freeze({
      key: 'major',
      suffix: '',
      nameKo: '메이저',
      nameEn: 'major',
      spokenCodeSuffix: 'major',
      intervals: [0, 4, 7],
      guitarVoicings: [
        [0, 4, 7],
        [0, 7, 16],
      ],
      pianoVoicings: [
        [0, 7, 16],
        [0, 19, 28],
      ],
      requiresAccidentals: false,
    }),
    Object.freeze({
      key: 'minor',
      suffix: 'm',
      nameKo: '마이너',
      nameEn: 'minor',
      spokenCodeSuffix: 'minor',
      intervals: [0, 3, 7],
      guitarVoicings: [
        [0, 3, 7],
        [0, 7, 15],
      ],
      pianoVoicings: [
        [0, 7, 15],
        [0, 19, 27],
      ],
      requiresAccidentals: false,
    }),
    Object.freeze({
      key: 'augmented',
      suffix: 'aug',
      nameKo: '어그먼트',
      nameEn: 'augmented',
      spokenCodeSuffix: 'augmented',
      intervals: [0, 4, 8],
      guitarVoicings: [
        [0, 4, 8],
        [0, 8, 16],
      ],
      pianoVoicings: [
        [0, 8, 16],
        [0, 20, 28],
      ],
      requiresAccidentals: true,
    }),
    Object.freeze({
      key: 'diminished',
      suffix: 'dim',
      nameKo: '디미니쉬',
      nameEn: 'diminished',
      spokenCodeSuffix: 'diminished',
      intervals: [0, 3, 6],
      guitarVoicings: [
        [0, 3, 6],
        [0, 15, 18],
      ],
      pianoVoicings: [
        [0, 18, 27],
      ],
      requiresAccidentals: false,
    }),
  ]);

  // 4화음 정의 (메이저 세븐, 세븐, 마이너 세븐, 마이너 세븐 플랫 파이브)
  // guitarVoicings: 기본 밀집 위치 + 개방 위치 허용 (4음 유지)
  // pianoVoicings: 베이스~위 성부 완전5도(7반음) 이상 + 상성부 개방 위치 전용 (4음 유지)
  const SEVENTH_QUALITIES = Object.freeze([
    Object.freeze({
      key: 'maj7',
      suffix: 'maj7',
      nameKo: '메이저 세븐',
      nameEn: 'maj7',
      spokenCodeSuffix: '메이저 세븐',
      intervals: [0, 4, 7, 11],
      guitarVoicings: [
        [0, 4, 7, 11],
        [0, 7, 11, 16],
        [0, 7, 16, 23],
      ],
      pianoVoicings: [
        [0, 7, 16, 23],
        [0, 11, 19, 28],
      ],
      requiresAccidentals: false,
    }),
    Object.freeze({
      key: 'dom7',
      suffix: '7',
      nameKo: '세븐',
      nameEn: '7',
      spokenCodeSuffix: '세븐',
      intervals: [0, 4, 7, 10],
      guitarVoicings: [
        [0, 4, 7, 10],
        [0, 7, 10, 16],
        [0, 7, 16, 22],
      ],
      pianoVoicings: [
        [0, 7, 16, 22],
        [0, 10, 19, 28],
      ],
      requiresAccidentals: false,
    }),
    Object.freeze({
      key: 'm7',
      suffix: 'm7',
      nameKo: '마이너 세븐',
      nameEn: 'm7',
      spokenCodeSuffix: '마이너 세븐',
      intervals: [0, 3, 7, 10],
      guitarVoicings: [
        [0, 3, 7, 10],
        [0, 7, 10, 15],
        [0, 7, 15, 22],
      ],
      pianoVoicings: [
        [0, 7, 15, 22],
        [0, 10, 19, 27],
      ],
      requiresAccidentals: false,
    }),
    Object.freeze({
      key: 'm7b5',
      suffix: 'm7b5',
      nameKo: '마이너 세븐 플랫 파이브',
      nameEn: 'm7b5',
      spokenCodeSuffix: '마이너 세븐 플랫 파이브',
      intervals: [0, 3, 6, 10],
      guitarVoicings: [
        [0, 3, 6, 10],
        [0, 10, 15, 18],
      ],
      pianoVoicings: [
        [0, 10, 18, 27],
        [0, 15, 22, 30],
      ],
      requiresAccidentals: false,
    }),
  ]);

  // 하위 호환 별칭
  const CHORD_QUALITIES = TRIAD_QUALITIES;

  function getModeDefinition(modeId) {
    for (let i = 0; i < MODE_DEFINITIONS.length; i += 1) {
      if (MODE_DEFINITIONS[i].id === modeId) {
        return MODE_DEFINITIONS[i];
      }
    }
    return MODE_DEFINITIONS[0];
  }

  function getChallengeCourseById(courseId) {
    for (let i = 0; i < CHALLENGE_COURSES.length; i += 1) {
      if (CHALLENGE_COURSES[i].id === courseId) {
        return CHALLENGE_COURSES[i];
      }
    }
    return CHALLENGE_COURSES[0];
  }

  function getChallengeStage(stageIndex) {
    if (
      typeof stageIndex !== 'number' ||
      !Number.isFinite(stageIndex) ||
      stageIndex < 0 ||
      stageIndex >= CHALLENGE_STAGES.length
    ) {
      return null;
    }
    return CHALLENGE_STAGES[stageIndex];
  }

  function getModesByCategory(category) {
    if (category === 'challenge') {
      return CHALLENGE_COURSES.slice();
    }
    const target = category === 'chord' ? 'chord' : 'single';
    return MODE_DEFINITIONS.filter(function (item) {
      return item.category === target;
    });
  }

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
    const spoken = rootPcInfo.alphaSpoken + ' ' + (quality.spokenCodeSuffix || quality.nameEn);
    return {
      id: chordId,
      rootId: rootPcInfo.id,
      qualityKey: quality.key,
      qualityNameKo: quality.nameKo,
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

  function normalizeModeId(rawMode) {
    if (rawMode === 'melody') {
      return 'melody5';
    }
    if (rawMode === 'chord') {
      return 'triad_code';
    }
    return VALID_MODES.indexOf(rawMode) >= 0 ? rawMode : DEFAULT_SETTINGS.mode;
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
    const isChallenge =
      src.modeCategory === 'challenge' ||
      src.mode === 'challenge_5' ||
      src.mode === 'challenge_10';

    if (isChallenge) {
      const course = getChallengeCourseById(src.challengeCourse || src.mode);
      return {
        rangePresetId: matchedPreset ? matchedPreset.id : null,
        minNote: minNote,
        maxNote: maxNote,
        includeAccidentals: includeAccidentals,
        modeCategory: 'challenge',
        mode: course.id,
        challengeCourse: course.id,
        totalQuestions: course.totalQuestions,
      };
    }

    const mode = normalizeModeId(src.mode);
    const modeDef = getModeDefinition(mode);
    const totalQuestions =
      typeof src.totalQuestions === 'number' && Number.isFinite(src.totalQuestions) && src.totalQuestions >= 1
        ? Math.min(100, Math.round(src.totalQuestions))
        : DEFAULT_SETTINGS.totalQuestions;

    return {
      rangePresetId: matchedPreset ? matchedPreset.id : null,
      minNote: minNote,
      maxNote: maxNote,
      includeAccidentals: includeAccidentals,
      modeCategory: modeDef.category,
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

  // 2화음(음정) 후보 목록 생성: 음역대 설정과 무관하게 항상 통기타 음역대(E2~E5)에서 출제
  // 옥타브에 무관하게 같은 음(동일 피치 클래스)은 출제하지 않음
  function buildIntervalPool(rawSettings, maxSemitones) {
    const settings = normalizeSettings(rawSettings);
    const minMidi = GUITAR_MIN_MIDI;
    const maxMidi = GUITAR_MAX_MIDI;
    const cap = typeof maxSemitones === 'number' && maxSemitones > 0 ? maxSemitones : 11;
    const pool = [];

    for (let rootMidi = minMidi; rootMidi <= maxMidi; rootMidi += 1) {
      if (!settings.includeAccidentals && isAccidentalMidi(rootMidi)) {
        continue;
      }
      for (let i = 0; i < INTERVAL_QUALITIES.length; i += 1) {
        const iv = INTERVAL_QUALITIES[i];
        if (iv.semitones > cap) {
          continue;
        }
        const topMidi = rootMidi + iv.semitones;
        if (topMidi > maxMidi) {
          continue;
        }
        if (!settings.includeAccidentals && isAccidentalMidi(topMidi)) {
          continue;
        }
        if (midiToPitchClass(rootMidi).pc === midiToPitchClass(topMidi).pc) {
          continue;
        }
        const targetNotes = [rootMidi, topMidi];
        const noteIds = targetNotes.map(function (m) {
          return midiToPitchClass(m).id;
        });
        pool.push({
          rootMidi: rootMidi,
          targetNotes: targetNotes,
          targetNoteNames: targetNotes.map(midiToNoteName),
          noteIds: noteIds,
          intervalKey: iv.key,
          semitones: iv.semitones,
          answerId: iv.key,
          label: iv.label,
          spoken: iv.spoken,
        });
      }
    }
    return pool;
  }

  // 조건(흰 건반만 / 검은 건반 포함)에서 논리적으로 허용되는 전체 화음 사전 (오답 보기 후보 풀)
  function buildChordCatalog(includeAccidentals, qualities) {
    const list = Array.isArray(qualities) && qualities.length > 0 ? qualities : TRIAD_QUALITIES;
    const catalog = [];
    for (let pc = 0; pc < 12; pc += 1) {
      const rootInfo = PITCH_CLASSES[pc];
      for (let q = 0; q < list.length; q += 1) {
        const quality = list[q];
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

  // 3·4화음 후보 목록 생성:
  // - 베이스는 4옥타브 레(D4, MIDI 62) 이하로 제한
  // - 통기타 음역: 밀집 위치 + 개방 위치 허용
  // - 피아노 음역: 베이스~바로 위 성부 완전5도(7반음) 이상 + 개방 위치 전용
  function buildChordPool(rawSettings, qualities) {
    const settings = normalizeSettings(rawSettings);
    const minMidi = noteNameToMidi(settings.minNote);
    const maxMidi = noteNameToMidi(settings.maxNote);
    if (minMidi === null || maxMidi === null || minMidi >= maxMidi) {
      return [];
    }
    const list = Array.isArray(qualities) && qualities.length > 0 ? qualities : TRIAD_QUALITIES;
    const isPianoRange = settings.rangePresetId === 'piano';
    const maxBassMidi = Math.min(maxMidi, CHORD_BASS_MAX_MIDI);

    const pool = [];
    for (let rootMidi = minMidi; rootMidi <= maxBassMidi; rootMidi += 1) {
      const rootInfo = midiToPitchClass(rootMidi);
      for (let q = 0; q < list.length; q += 1) {
        const quality = list[q];
        const voicingPatterns = isPianoRange
          ? quality.pianoVoicings || [quality.intervals]
          : quality.guitarVoicings || [quality.intervals];

        for (let v = 0; v < voicingPatterns.length; v += 1) {
          const pattern = voicingPatterns[v];
          const targetNotes = pattern.map(function (iv) {
            return rootMidi + iv;
          });

          if (isPianoRange && targetNotes.length >= 2) {
            if (targetNotes[1] - targetNotes[0] < PIANO_BASS_MIN_GAP_SEMITONES) {
              continue;
            }
          }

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
          const noteIds = targetNotes.map(function (m) {
            return midiToPitchClass(m).id;
          });
          pool.push({
            rootMidi: rootMidi,
            targetNotes: targetNotes,
            targetNoteNames: targetNotes.map(midiToNoteName),
            noteIds: noteIds,
            voicingType: isPianoRange ? 'open' : pattern[pattern.length - 1] > 12 ? 'open' : 'close',
            answerId: desc.id,
            rootId: desc.rootId,
            qualityKey: desc.qualityKey,
            qualityNameKo: desc.qualityNameKo,
            label: desc.label,
            spoken: desc.spoken,
          });
        }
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

    if (settings.modeCategory === 'chord' && settings.rangePresetId === 'violin') {
      return {
        valid: false,
        reason: 'unsupported_range_for_chord',
        message: VIOLIN_CHORD_ERROR_MESSAGE,
        settings: settings,
        suggestedSettings: Object.assign({}, settings, {
          rangePresetId: 'guitar',
          minNote: 'E2',
          maxNote: 'E5',
        }),
      };
    }

    if (settings.modeCategory === 'challenge' && settings.rangePresetId === 'violin') {
      return {
        valid: false,
        reason: 'unsupported_range_for_challenge',
        message: VIOLIN_CHALLENGE_ERROR_MESSAGE,
        settings: settings,
        suggestedSettings: Object.assign({}, settings, {
          rangePresetId: 'guitar',
          minNote: 'E2',
          maxNote: 'E5',
        }),
      };
    }

    const singlePool = buildSingleNotePool(settings);
    const intervalMcPool = buildIntervalPool(settings, 11);
    const intervalSubPool = buildIntervalPool(settings, 11);
    const triadPool = buildChordPool(settings, TRIAD_QUALITIES);
    const seventhPool = buildChordPool(settings, SEVENTH_QUALITIES);

    if (settings.modeCategory === 'challenge') {
      if (singlePool.length < 3 || intervalMcPool.length < 1 || triadPool.length < 1 || seventhPool.length < 1) {
        const suggested = suggestValidRange(minMidi, maxMidi, 12);
        return {
          valid: false,
          reason: 'insufficient_challenge_pool',
          message: '선택한 음역 구간에서는 챌린지 모드의 모든 단계를 구성할 수 없습니다. 통기타 또는 피아노 음역대를 선택해 주세요.',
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
          intervalPoolCount: intervalMcPool.length,
          chordPoolCount: triadPool.length,
          seventhPoolCount: seventhPool.length,
        },
      };
    }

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
      ((settings.mode === 'melody2' || settings.mode === 'melody3') && singlePool.length < 2) ||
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

    if (
      (settings.mode === 'interval_mc' && intervalMcPool.length < 1) ||
      (settings.mode === 'interval_sub' && intervalSubPool.length < 1)
    ) {
      const suggested = suggestValidRange(minMidi, maxMidi, 12);
      return {
        valid: false,
        reason: 'insufficient_intervals',
        message: '선택한 음역 구간에는 2화음을 구성할 수 없습니다. 음역을 더 넓혀 주세요.',
        settings: settings,
        suggestedSettings: Object.assign({}, settings, suggested),
      };
    }

    if (
      (settings.mode === 'triad_quality' ||
        settings.mode === 'triad_code' ||
        settings.mode === 'triad_sub') &&
      triadPool.length < 1
    ) {
      const suggested = suggestValidRange(minMidi, maxMidi, 12);
      return {
        valid: false,
        reason: 'insufficient_chords',
        message:
          '선택한 음역 구간에는 3화음을 구성할 수 없습니다. 음역을 한 옥타브(예: ' +
          suggested.minNote +
          ' ~ ' +
          suggested.maxNote +
          ') 이상으로 넓혀 주세요.',
        settings: settings,
        suggestedSettings: Object.assign({}, settings, suggested),
      };
    }

    if (
      (settings.mode === 'seventh_quality' ||
        settings.mode === 'seventh_code' ||
        settings.mode === 'seventh_sub') &&
      seventhPool.length < 1
    ) {
      const suggested = suggestValidRange(minMidi, maxMidi, 12);
      return {
        valid: false,
        reason: 'insufficient_sevenths',
        message:
          '선택한 음역 구간에는 4화음을 구성할 수 없습니다. 음역을 한 옥타브(예: ' +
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
        intervalPoolCount: intervalMcPool.length,
        chordPoolCount: triadPool.length,
        seventhPoolCount: seventhPool.length,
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

    const filtered = pool.filter(function (item) {
      return item.answerId !== prevAnswerId;
    });
    const source = filtered.length > 0 ? filtered : pool;
    return source[Math.floor(random() * source.length)];
  }

  // 그룹 키(예: 음정 종류 또는 화음 종류)별로 균등하게 하나를 고른 뒤, 그 그룹 내 실제 보이싱을 무작위 선택
  function pickBalancedByKey(pool, keyFn, prevKey, rng) {
    const random = typeof rng === 'function' ? rng : Math.random;
    const groups = Object.create(null);
    const keys = [];
    for (let i = 0; i < pool.length; i += 1) {
      const item = pool[i];
      const k = keyFn(item);
      if (!groups[k]) {
        groups[k] = [];
        keys.push(k);
      }
      groups[k].push(item);
    }
    if (keys.length === 0) {
      return null;
    }
    const candidateKeys =
      keys.length > 1 && prevKey
        ? keys.filter(function (k) {
            return k !== prevKey;
          })
        : keys;
    const chosenKey = candidateKeys[Math.floor(random() * candidateKeys.length)];
    const bucket = groups[chosenKey];
    return bucket[Math.floor(random() * bucket.length)];
  }

  // 객관식 보기 구성: 정답 필수 포함 + 중복 제거 + 무작위 섞기
  function buildChordOptions(correctItem, catalog, optionCount, rng) {
    const count = Math.max(2, Math.min(optionCount || 4, catalog.length));
    const chosenMap = Object.create(null);
    const chosen = [];

    const correctOption = {
      id: correctItem.answerId,
      label: correctItem.label,
      spoken: correctItem.spoken,
      disabled: false,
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
          disabled: false,
        });
      }
    }

    return shuffleArray(chosen, rng);
  }

  function buildQualityOptions(qualities, includeAccidentals) {
    return qualities.map(function (q) {
      const isDisabled = Boolean(q.requiresAccidentals && !includeAccidentals);
      return {
        id: q.key,
        label: isDisabled ? q.nameKo + ' (검은 건반 필요함)' : q.nameKo,
        spoken: isDisabled ? q.nameKo + ', 검은 건반 필요함' : q.nameKo,
        disabled: isDisabled,
      };
    });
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

  function normalizeNoteIdList(input) {
    const raw = Array.isArray(input)
      ? input
      : String(input || '')
          .split(',')
          .map(function (s) {
            return s.trim();
          })
          .filter(Boolean);
    return raw.map(function (id) {
      const pcInfo = getPitchClassById(id);
      return pcInfo ? pcInfo.id : String(id).trim();
    });
  }

  function buildCanonicalNoteSetKey(noteIds) {
    return normalizeNoteIdList(noteIds)
      .slice()
      .sort()
      .join(',');
  }

  // 자유 무작위 연속음(2음·3음) 생성:
  // - 인접 음 최대 1옥타브(12반음) 이동 허용
  // - disallowConsecutiveSameMidi가 true인 경우(연속음 2음) 같은 옥타브의 동일 음(MIDI 동일) 연속 출제 금지
  //   (옥타브가 다른 같은 계이름, 예: C4 -> C5는 12반음 차이이므로 허용)
  function generateFreeMelodyItem(singlePool, length, prevAnswerId, rng, options) {
    const random = typeof rng === 'function' ? rng : Math.random;
    const count = Math.max(2, length || MELODY_3_LENGTH);
    const disallowConsecutiveSameMidi = Boolean(options && options.disallowConsecutiveSameMidi);

    function buildOnce() {
      const firstIndex = Math.floor(random() * singlePool.length);
      const chosen = [singlePool[firstIndex]];

      for (let step = 1; step < count; step += 1) {
        const prev = chosen[step - 1];
        const candidates = [];
        for (let i = 0; i < singlePool.length; i += 1) {
          const cand = singlePool[i];
          if (disallowConsecutiveSameMidi && cand.midi === prev.midi) {
            continue;
          }
          if (Math.abs(cand.midi - prev.midi) <= MELODY_3_MAX_LEAP_SEMITONES) {
            candidates.push(cand);
          }
        }
        let source = candidates;
        if (source.length === 0) {
          if (disallowConsecutiveSameMidi) {
            const nonSamePool = singlePool.filter(function (cand) {
              return cand.midi !== prev.midi;
            });
            source = nonSamePool.length > 0 ? nonSamePool : singlePool;
          } else {
            source = singlePool;
          }
        }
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

  function generateQuestions(rawSettings, rng) {
    const check = validateSettings(rawSettings);
    if (!check.valid) {
      throw new Error(check.message);
    }

    const settings = check.settings;
    const mode = settings.mode;
    const modeDef = getModeDefinition(mode);
    const total = settings.totalQuestions;

    if (settings.modeCategory === 'chord' && settings.rangePresetId === 'violin') {
      return {
        valid: false,
        reason: 'unsupported_range_for_chord',
        message: VIOLIN_CHORD_ERROR_MESSAGE,
        settings: settings,
        suggestedSettings: Object.assign({}, settings, {
          rangePresetId: 'guitar',
          minNote: 'E2',
          maxNote: 'E5',
        }),
      };
    }

    const singlePool = buildSingleNotePool(settings);
    const intervalMcPool = buildIntervalPool(settings, 11);
    const intervalSubPool = buildIntervalPool(settings, 11);
    const intervalCatalog = INTERVAL_QUALITIES.map(function (iv) {
      return { id: iv.key, label: iv.label, spoken: iv.spoken };
    });
    const triadPool = buildChordPool(settings, TRIAD_QUALITIES);
    const triadCatalog = buildChordCatalog(settings.includeAccidentals, TRIAD_QUALITIES);
    const seventhPool = buildChordPool(settings, SEVENTH_QUALITIES);
    const seventhCatalog = buildChordCatalog(settings.includeAccidentals, SEVENTH_QUALITIES);

    const questions = [];
    let prevKey = null;

    for (let i = 0; i < total; i += 1) {
      const index = i + 1;

      if (mode === 'single') {
        const picked = pickRandomItem(singlePool, prevKey, rng);
        prevKey = picked.answerId;
        questions.push({
          index: index,
          type: 'single',
          mode: mode,
          inputKind: 'single_note',
          requiredNoteCount: 1,
          orderMatters: true,
          supportsAuxNotes: true,
          supportsArpeggio: false,
          reviewTypeLabel: modeDef.label,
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
      } else if (mode === 'melody2' || mode === 'melody3' || mode === 'melody5') {
        const melodyLen =
          mode === 'melody2'
            ? MELODY_2_LENGTH
            : mode === 'melody3'
              ? MELODY_3_LENGTH
              : MELODY_5_LENGTH;
        const pickedMelody =
          mode === 'melody5'
            ? generateMelodyItem(singlePool, prevKey, rng)
            : generateFreeMelodyItem(singlePool, melodyLen, prevKey, rng, {
                disallowConsecutiveSameMidi: mode === 'melody2',
              });
        prevKey = pickedMelody.answerId;
        questions.push({
          index: index,
          type: 'melody',
          mode: mode,
          inputKind: 'note_sequence',
          melodyLength: melodyLen,
          requiredNoteCount: melodyLen,
          orderMatters: true,
          supportsAuxNotes: true,
          supportsArpeggio: false,
          reviewTypeLabel: modeDef.label,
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
      } else if (mode === 'interval_mc') {
        const picked = pickBalancedByKey(
          intervalMcPool,
          function (item) {
            return item.intervalKey;
          },
          prevKey,
          rng
        );
        prevKey = picked.intervalKey;
        const options = buildChordOptions(picked, intervalCatalog, 4, rng);
        questions.push({
          index: index,
          type: 'chord',
          mode: mode,
          inputKind: 'choice',
          requiredNoteCount: 2,
          orderMatters: false,
          supportsAuxNotes: false,
          supportsArpeggio: true,
          reviewTypeLabel: modeDef.label,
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
      } else if (mode === 'interval_sub') {
        const picked = pickBalancedByKey(
          intervalSubPool,
          function (item) {
            return buildCanonicalNoteSetKey(item.noteIds);
          },
          prevKey,
          rng
        );
        const setKey = buildCanonicalNoteSetKey(picked.noteIds);
        prevKey = setKey;
        const formatted = formatMelodyAnswer(picked.noteIds);
        questions.push({
          index: index,
          type: 'chord',
          mode: mode,
          inputKind: 'note_set',
          requiredNoteCount: 2,
          orderMatters: false,
          supportsAuxNotes: true,
          supportsArpeggio: true,
          reviewTypeLabel: modeDef.label,
          targetNotes: picked.targetNotes.slice(),
          targetNoteNames: picked.targetNoteNames.slice(),
          correctAnswerIds: picked.noteIds.slice(),
          correctAnswerId: setKey,
          correctAnswer: formatted.label,
          correctAnswerSpoken: formatted.spoken,
          options: null,
          userAnswerId: null,
          userAnswer: null,
          isCorrect: null,
        });
      } else if (mode === 'triad_quality' || mode === 'seventh_quality') {
        const isSeventh = mode === 'seventh_quality';
        const pool = isSeventh ? seventhPool : triadPool;
        const qualities = isSeventh ? SEVENTH_QUALITIES : TRIAD_QUALITIES;
        const picked = pickBalancedByKey(
          pool,
          function (item) {
            return item.qualityKey;
          },
          prevKey,
          rng
        );
        prevKey = picked.qualityKey;
        const options = buildQualityOptions(qualities, settings.includeAccidentals);
        questions.push({
          index: index,
          type: 'chord',
          mode: mode,
          inputKind: 'choice',
          requiredNoteCount: isSeventh ? 4 : 3,
          orderMatters: false,
          supportsAuxNotes: false,
          supportsArpeggio: true,
          reviewTypeLabel: modeDef.label,
          targetNotes: picked.targetNotes.slice(),
          targetNoteNames: picked.targetNoteNames.slice(),
          correctAnswerId: picked.qualityKey,
          correctAnswer: picked.qualityNameKo,
          correctAnswerSpoken: picked.qualityNameKo,
          options: options,
          userAnswerId: null,
          userAnswer: null,
          isCorrect: null,
        });
      } else if (mode === 'triad_code' || mode === 'seventh_code') {
        const isSeventh = mode === 'seventh_code';
        const pool = isSeventh ? seventhPool : triadPool;
        const catalog = isSeventh ? seventhCatalog : triadCatalog;
        const picked = pickRandomItem(pool, prevKey, rng);
        prevKey = picked.answerId;
        const options = buildChordOptions(picked, catalog, 4, rng);
        questions.push({
          index: index,
          type: 'chord',
          mode: mode,
          inputKind: 'choice',
          requiredNoteCount: isSeventh ? 4 : 3,
          orderMatters: false,
          supportsAuxNotes: false,
          supportsArpeggio: true,
          reviewTypeLabel: modeDef.label,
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
      } else {
        // triad_sub | seventh_sub
        const isSeventh = mode === 'seventh_sub';
        const pool = isSeventh ? seventhPool : triadPool;
        const picked = pickRandomItem(pool, prevKey, rng);
        prevKey = picked.answerId;
        const setKey = buildCanonicalNoteSetKey(picked.noteIds);
        const formatted = formatMelodyAnswer(picked.noteIds);
        questions.push({
          index: index,
          type: 'chord',
          mode: mode,
          inputKind: 'note_set',
          requiredNoteCount: isSeventh ? 4 : 3,
          orderMatters: false,
          supportsAuxNotes: true,
          supportsArpeggio: true,
          reviewTypeLabel: modeDef.label,
          targetNotes: picked.targetNotes.slice(),
          targetNoteNames: picked.targetNoteNames.slice(),
          correctAnswerIds: picked.noteIds.slice(),
          correctAnswerId: setKey,
          correctAnswer: formatted.label,
          correctAnswerSpoken: formatted.spoken,
          options: null,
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
    if (question.inputKind === 'note_sequence' || question.inputKind === 'note_set' || question.type === 'melody') {
      const parts = normalizeNoteIdList(answerId);
      return formatMelodyAnswer(parts);
    }
    if (Array.isArray(question.options)) {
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

    // 비활성화된 보기(예: 흰 건반만 선택 시 어그먼트)는 제출 차단
    if (Array.isArray(question.options)) {
      for (let i = 0; i < question.options.length; i += 1) {
        if (question.options[i].id === answerId && question.options[i].disabled) {
          return null;
        }
      }
    }

    let normalizedAnswerId;
    let isCorrect;

    if (question.inputKind === 'note_set') {
      const parts = normalizeNoteIdList(answerId);
      normalizedAnswerId = parts.join(',');
      isCorrect = buildCanonicalNoteSetKey(parts) === question.correctAnswerId;
    } else if (question.inputKind === 'note_sequence' || question.type === 'melody') {
      const parts = normalizeNoteIdList(answerId);
      normalizedAnswerId = parts.join(',');
      isCorrect = normalizedAnswerId === question.correctAnswerId;
    } else {
      normalizedAnswerId = String(answerId);
      isCorrect = normalizedAnswerId === question.correctAnswerId;
    }

    const resolved = resolveAnswerDisplay(question, normalizedAnswerId);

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
    const isIntervalMode = settings.mode === 'interval_mc' || settings.mode === 'interval_sub';
    const preset = isIntervalMode
      ? getRangePresetById('guitar')
      : getRangePresetById(settings.rangePresetId) ||
        findRangePresetByNotes(settings.minNote, settings.maxNote);
    const rangeText = preset
      ? preset.label + ' (' + preset.minNote + ' ~ ' + preset.maxNote + ')'
      : '음역 ' + settings.minNote + ' ~ ' + settings.maxNote;
    const keyText = settings.includeAccidentals ? '검은 건반 포함' : '흰 건반만';
    if (settings.modeCategory === 'challenge') {
      const course = getChallengeCourseById(settings.challengeCourse || settings.mode);
      return rangeText + ' · ' + keyText + ' · 챌린지 모드 · ' + course.label;
    }
    const categoryText = settings.modeCategory === 'chord' ? '화음 문제' : '단음 문제';
    const modeDef = getModeDefinition(settings.mode);
    return (
      rangeText +
      ' · ' +
      keyText +
      ' · ' +
      categoryText +
      ' · ' +
      modeDef.label +
      ' · 총 ' +
      settings.totalQuestions +
      '문제'
    );
  }

  return {
    DEFAULT_SETTINGS: DEFAULT_SETTINGS,
    RANGE_PRESETS: RANGE_PRESETS,
    MODE_DEFINITIONS: MODE_DEFINITIONS,
    VALID_MODES: VALID_MODES,
    CHALLENGE_COURSES: CHALLENGE_COURSES,
    CHALLENGE_STAGES: CHALLENGE_STAGES,
    MIN_SUPPORTED_MIDI: MIN_SUPPORTED_MIDI,
    MAX_SUPPORTED_MIDI: MAX_SUPPORTED_MIDI,
    SELECTABLE_MIN_MIDI: SELECTABLE_MIN_MIDI,
    SELECTABLE_MAX_MIDI: SELECTABLE_MAX_MIDI,
    PITCH_CLASSES: PITCH_CLASSES,
    INTERVAL_QUALITIES: INTERVAL_QUALITIES,
    TRIAD_QUALITIES: TRIAD_QUALITIES,
    SEVENTH_QUALITIES: SEVENTH_QUALITIES,
    CHORD_QUALITIES: CHORD_QUALITIES,
    MELODY_2_LENGTH: MELODY_2_LENGTH,
    MELODY_3_LENGTH: MELODY_3_LENGTH,
    MELODY_5_LENGTH: MELODY_5_LENGTH,
    MELODY_LENGTH: MELODY_LENGTH,
    C_MAJOR_SCALE_INTERVALS: C_MAJOR_SCALE_INTERVALS,
    CHORD_BASS_MAX_MIDI: CHORD_BASS_MAX_MIDI,
    PIANO_BASS_MIN_GAP_SEMITONES: PIANO_BASS_MIN_GAP_SEMITONES,
    VIOLIN_CHORD_ERROR_MESSAGE: VIOLIN_CHORD_ERROR_MESSAGE,
    VIOLIN_CHALLENGE_ERROR_MESSAGE: VIOLIN_CHALLENGE_ERROR_MESSAGE,
    getModeDefinition: getModeDefinition,
    getChallengeCourseById: getChallengeCourseById,
    getChallengeStage: getChallengeStage,
    getModesByCategory: getModesByCategory,
    noteNameToMidi: noteNameToMidi,
    midiToNoteName: midiToNoteName,
    midiToDisplayLabel: midiToDisplayLabel,
    midiToSpokenLabel: midiToSpokenLabel,
    getPitchClassById: getPitchClassById,
    formatMelodyAnswer: formatMelodyAnswer,
    buildCanonicalNoteSetKey: buildCanonicalNoteSetKey,
    isAccidentalMidi: isAccidentalMidi,
    getRangePresetById: getRangePresetById,
    getSingleNoteChoices: getSingleNoteChoices,
    getSelectableBoundaryNotes: getSelectableBoundaryNotes,
    getReferenceNotes: getReferenceNotes,
    getReferenceNoteForNote: getReferenceNoteForNote,
    getScaleNotesForNote: getScaleNotesForNote,
    normalizeSettings: normalizeSettings,
    buildSingleNotePool: buildSingleNotePool,
    buildIntervalPool: buildIntervalPool,
    buildChordCatalog: buildChordCatalog,
    buildChordPool: buildChordPool,
    validateSettings: validateSettings,
    buildChordOptions: buildChordOptions,
    buildQualityOptions: buildQualityOptions,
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
