/*
 * 뭔데음감 UI 컨트롤러 (app.js)
 * - 설정 화면, 1~10번 문제 풀이 게임 루프(단음·연속음 3음·연속음 5음·화음), 10문항 복습 리스트 및 문항별 소리 다시 듣기
 * - 로컬 서버 실행 시 하트비트·닫힘 감지·수동 프로그램 종료 연동 (정적 웹 호스팅에서는 자동 비활성)
 * - macOS/iOS 보이스오버 접근성 규칙 준수 (바딩이 콤보상자 규격, hidden 연동, live 상태 안내)
 */
(function () {
  'use strict';

  const AudioEngine = window.PianoAudio;
  const Engine = window.QuizEngine;

  if (!AudioEngine || !Engine) {
    return;
  }

  // DOM 참조
  const setupView = document.getElementById('setup-view');
  const guideView = document.getElementById('guide-view');
  const quizView = document.getElementById('quiz-view');
  const challengeClearView = document.getElementById('challenge-clear-view');
  const resultView = document.getElementById('result-view');
  const appsView = document.getElementById('apps-view');
  const solgaeAppsContainer = document.getElementById('solgae-apps-container');
  const appFooter = document.querySelector('.app-footer');

  const btnOpenGuide = document.getElementById('btn-open-guide');
  const rangePickerTrigger = document.getElementById('range-picker-trigger');
  const rangePickerPanel = document.getElementById('range-picker-panel');
  const keyPickerTrigger = document.getElementById('key-picker-trigger');
  const keyPickerPanel = document.getElementById('key-picker-panel');
  const radioCategorySingle = document.getElementById('radio-category-single');
  const radioCategoryChord = document.getElementById('radio-category-chord');
  const radioCategoryChallenge = document.getElementById('radio-category-challenge');
  const modePickerTrigger = document.getElementById('mode-picker-trigger');
  const modePickerPanel = document.getElementById('mode-picker-panel');
  const btnSolgaeApps = document.getElementById('btn-solgae-apps');
  const guideHeading = document.getElementById('guide-heading');
  const btnCloseGuideTop = document.getElementById('btn-close-guide-top');
  const btnCloseGuide = document.getElementById('btn-close-guide');

  const setupValidationMessage = document.getElementById('setup-validation-message');
  const btnStartGame = document.getElementById('btn-start-game');

  const btnQuizBack = document.getElementById('btn-quiz-back');
  const quizHeading = document.getElementById('quiz-heading');
  const quizProgressText = document.getElementById('quiz-progress-text');
  const progressFill = document.getElementById('progress-fill');
  const audioControlsEl = document.getElementById('audio-controls');
  const btnReplay = document.getElementById('btn-replay');
  const btnReference = document.getElementById('btn-reference');
  const btnScale = document.getElementById('btn-scale');
  const btnArpeggio = document.getElementById('btn-arpeggio');
  const quizStatusEl = document.getElementById('quiz-status');
  const melodyInputBar = document.getElementById('melody-input-bar');
  const melodyInputText = document.getElementById('melody-input-text');
  const btnMelodyBackspace = document.getElementById('btn-melody-backspace');
  const answerAreaEl = document.getElementById('answer-area');
  const btnQuitQuiz = document.getElementById('btn-quit-quiz');

  const challengeClearCard = document.getElementById('challenge-clear-card');
  const challengeClearHeading = document.getElementById('challenge-clear-heading');
  const challengeClearMessage = document.getElementById('challenge-clear-message');
  const challengeClearNext = document.getElementById('challenge-clear-next');
  const challengeClearSettings = document.getElementById('challenge-clear-settings');
  const btnChallengeNext = document.getElementById('btn-challenge-next');
  const btnChallengeBackSetup = document.getElementById('btn-challenge-back-setup');

  const resultHeading = document.getElementById('result-heading');
  const resultScoreText = document.getElementById('result-score-text');
  const resultDetailText = document.getElementById('result-detail-text');
  const resultSettingsText = document.getElementById('result-settings-text');
  const btnRetrySameTop = document.getElementById('btn-retry-same-top');
  const btnBackSetupTop = document.getElementById('btn-back-setup-top');
  const btnRetrySame = document.getElementById('btn-retry-same');
  const btnBackSetup = document.getElementById('btn-back-setup');

  const btnFilterAll = document.getElementById('btn-filter-all');
  const btnFilterWrong = document.getElementById('btn-filter-wrong');
  const resultStatusEl = document.getElementById('result-status');
  const reviewEmptyNote = document.getElementById('review-empty-note');
  const reviewListEl = document.getElementById('review-list');

  const btnShutdownServer = document.getElementById('btn-shutdown-server');
  const shutdownStatusEl = document.getElementById('shutdown-status');
  const btnCopyEmail = document.getElementById('btn-copy-email');
  const copyEmailStatusEl = document.getElementById('copy-email-status');

  const MELODY_NOTE_DURATION_SEC = 1.08; // 연속음·펼침화음·스케일 앞선 음 유지시간 (기존 0.72초의 1.5배, 마지막 음은 1.25초 유지)
  const MELODY_STEP_SEC = 1.08; // 연속음·펼침화음·스케일 음 시작 간격 (유지시간과 맞춰 무음 공백·음 겹침 최소화)
  const AUDIO_BUTTON_DELAY_MS = 2500; // 모든 기기 공통: 음 재생 버튼 클릭 시 2.5초 지연 후 재생

  // 앱 상태
  const settings = {
    rangePresetId: Engine.DEFAULT_SETTINGS.rangePresetId,
    minNote: Engine.DEFAULT_SETTINGS.minNote,
    maxNote: Engine.DEFAULT_SETTINGS.maxNote,
    includeAccidentals: Engine.DEFAULT_SETTINGS.includeAccidentals,
    modeCategory: Engine.DEFAULT_SETTINGS.modeCategory,
    mode: Engine.DEFAULT_SETTINGS.mode,
    totalQuestions: Engine.DEFAULT_SETTINGS.totalQuestions,
  };

  const lastModeByCategory = {
    single: 'single',
    chord: 'interval_mc',
    challenge: 'challenge_5_normal',
  };

  let currentSession = null;
  let challengeState = null;
  let challengePrimaryAction = 'next'; // 'next' | 'retry'
  let isTransitioning = false;
  let isAnswerInputLocked = false;
  let advanceTimer = null;
  let autoPlayTimer = null;
  let reviewPlayTimer = null;
  let preloadTimer = null;
  let focusTimer = null;
  let focusRafId = null;
  let renderedAnswerLayout = null;
  let melodyInputIds = [];
  let reviewFilter = 'all'; // 'all' | 'wrong'
  let activeReviewButton = null;

  // 로컬 서버 연동 상태 (로컬 실행기에서만 활성화)
  let localServerActive = false;
  let heartbeatTimer = null;
  let closingSent = false;
  let copyStatusTimer = null;

  function clearFocusSchedule() {
    if (focusRafId !== null) {
      window.cancelAnimationFrame(focusRafId);
      focusRafId = null;
    }
    if (focusTimer !== null) {
      window.clearTimeout(focusTimer);
      focusTimer = null;
    }
  }

  function cancelAutoPlayTimer() {
    if (autoPlayTimer !== null) {
      window.clearTimeout(autoPlayTimer);
      autoPlayTimer = null;
    }
  }

  function cancelReviewPlayTimer() {
    if (reviewPlayTimer !== null) {
      window.clearTimeout(reviewPlayTimer);
      reviewPlayTimer = null;
    }
  }

  function cancelBackgroundPreload() {
    if (preloadTimer !== null) {
      window.clearTimeout(preloadTimer);
      preloadTimer = null;
    }
  }

  function clearTimers() {
    if (advanceTimer !== null) {
      window.clearTimeout(advanceTimer);
      advanceTimer = null;
    }
    cancelAutoPlayTimer();
    cancelReviewPlayTimer();
    clearFocusSchedule();
  }

  // 바딩이 콤보상자(createDisclosurePicker) 규격: 펼침 버튼 + 인라인 선택지 버튼 패널
  const disclosurePickers = [];

  function closeAllPickers(exceptPicker, shouldFocus) {
    disclosurePickers.forEach(function (picker) {
      if (picker && picker !== exceptPicker && picker.isOpen()) {
        picker.setOpen(false, Boolean(shouldFocus));
      }
    });
  }

  function createDisclosurePicker(config) {
    const trigger = config.trigger;
    const panel = config.panel;
    const onSelect = config.onSelect;
    if (!trigger || !panel) {
      return null;
    }

    const prefixLabel = String(config.prefixLabel || '');
    let options = Array.from(panel.querySelectorAll('.picker-option'));
    let currentValue = String(config.initialValue || '');
    let isDisabled = Boolean(trigger.disabled);

    function findOption(val) {
      return (
        options.find(function (btn) {
          return btn.getAttribute('data-value') === String(val);
        }) ||
        options[0] ||
        null
      );
    }

    function updateTriggerText(matched) {
      const shortLabel = matched
        ? matched.getAttribute('data-short-label') || matched.textContent.trim()
        : '';
      trigger.textContent = shortLabel ? prefixLabel + ': ' + shortLabel : prefixLabel;
    }

    function setValue(val) {
      const matched = findOption(val);
      if (!matched) {
        currentValue = '';
        updateTriggerText(null);
        return;
      }
      currentValue = String(matched.getAttribute('data-value') || '');
      updateTriggerText(matched);
      options.forEach(function (btn) {
        const selected = btn === matched;
        btn.classList.toggle('is-selected', selected);
        btn.setAttribute('aria-pressed', selected ? 'true' : 'false');
      });
    }

    function isOpen() {
      return !panel.hidden;
    }

    function setOpen(open, shouldFocus) {
      const willOpen = Boolean(open) && !isDisabled && options.length > 0;
      if (willOpen) {
        closeAllPickers(api, false);
      }
      panel.hidden = !willOpen;
      trigger.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
      if (willOpen && shouldFocus) {
        const activeBtn = findOption(currentValue);
        if (activeBtn) {
          activeBtn.focus();
          if (typeof activeBtn.scrollIntoView === 'function') {
            activeBtn.scrollIntoView({ block: 'nearest' });
          }
        }
      } else if (!willOpen && shouldFocus) {
        trigger.focus();
      }
    }

    function bindOptionButton(btn) {
      btn.disabled = isDisabled;
      btn.addEventListener('click', function () {
        const nextVal = String(btn.getAttribute('data-value') || '');
        const shortLabel = btn.getAttribute('data-short-label') || btn.textContent.trim();
        setValue(nextVal);
        setOpen(false, true);
        if (typeof onSelect === 'function') {
          onSelect(nextVal, shortLabel);
        }
      });
    }

    function setOptions(items, nextVal) {
      setOpen(false, false);
      panel.innerHTML = '';
      const nextList = Array.isArray(items) ? items : [];
      options = nextList.map(function (item) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'picker-option';
        btn.setAttribute('data-value', String(item.value));
        btn.setAttribute('data-short-label', String(item.shortLabel || item.label));
        btn.setAttribute('aria-pressed', 'false');
        btn.textContent = String(item.label);
        bindOptionButton(btn);
        panel.appendChild(btn);
        return btn;
      });
      setValue(nextVal !== undefined ? nextVal : currentValue);
    }

    options.forEach(bindOptionButton);

    trigger.addEventListener('click', function () {
      setOpen(!isOpen(), true);
    });

    trigger.addEventListener('keydown', function (ev) {
      if (ev.key === 'ArrowDown' && !isOpen()) {
        ev.preventDefault();
        setOpen(true, true);
      } else if (ev.key === 'Escape' && isOpen()) {
        ev.preventDefault();
        setOpen(false, true);
      }
    });

    panel.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        setOpen(false, true);
        return;
      }
      if (options.length === 0) {
        return;
      }
      const idx = options.indexOf(document.activeElement);
      if (idx === -1) {
        return;
      }
      if (ev.key === 'ArrowDown') {
        ev.preventDefault();
        options[(idx + 1) % options.length].focus();
      } else if (ev.key === 'ArrowUp') {
        ev.preventDefault();
        options[(idx - 1 + options.length) % options.length].focus();
      } else if (ev.key === 'Home') {
        ev.preventDefault();
        options[0].focus();
      } else if (ev.key === 'End') {
        ev.preventDefault();
        options[options.length - 1].focus();
      }
    });

    const api = {
      getValue: function () {
        return currentValue;
      },
      setValue: setValue,
      setOptions: setOptions,
      isOpen: isOpen,
      setOpen: setOpen,
      contains: function (node) {
        return trigger.contains(node) || panel.contains(node);
      },
    };

    setValue(currentValue);
    disclosurePickers.push(api);
    return api;
  }

  const rangePicker = createDisclosurePicker({
    trigger: rangePickerTrigger,
    panel: rangePickerPanel,
    prefixLabel: '악기 선택',
    initialValue: settings.rangePresetId,
    onSelect: function (val) {
      const preset = Engine.getRangePresetById(val);
      if (preset) {
        settings.rangePresetId = preset.id;
        settings.minNote = preset.minNote;
        settings.maxNote = preset.maxNote;
        if (typeof AudioEngine.setInstrument === 'function') {
          AudioEngine.setInstrument(preset.instrument || preset.id);
        }
      }
      renderSetupState();
    },
  });

  const keyPicker = createDisclosurePicker({
    trigger: keyPickerTrigger,
    panel: keyPickerPanel,
    prefixLabel: '건반 범위',
    initialValue: settings.includeAccidentals ? 'all' : 'white',
    onSelect: function (val) {
      settings.includeAccidentals = val === 'all';
      renderSetupState();
    },
  });

  const modePicker = createDisclosurePicker({
    trigger: modePickerTrigger,
    panel: modePickerPanel,
    prefixLabel: '문제 방식',
    initialValue: settings.mode,
    onSelect: function (val) {
      settings.mode = val;
      lastModeByCategory[settings.modeCategory] = val;
      renderSetupState();
    },
  });

  let renderedModeCategory = null;

  function syncCategoryAndModePicker(category) {
    const nextCategory =
      category === 'chord' ? 'chord' : category === 'challenge' ? 'challenge' : 'single';
    settings.modeCategory = nextCategory;

    [radioCategorySingle, radioCategoryChord, radioCategoryChallenge].forEach(function (radio) {
      if (!radio) {
        return;
      }
      const checked = radio.value === nextCategory;
      radio.checked = checked;
      if (radio.parentElement) {
        radio.parentElement.classList.toggle('is-checked', checked);
      }
    });

    const modes = Engine.getModesByCategory(nextCategory);
    const hasCurrent = modes.some(function (m) {
      return m.id === settings.mode;
    });
    if (!hasCurrent) {
      const saved = lastModeByCategory[nextCategory];
      const hasSaved = modes.some(function (m) {
        return m.id === saved;
      });
      settings.mode = hasSaved ? saved : modes[0].id;
    }
    lastModeByCategory[nextCategory] = settings.mode;

    if (nextCategory === 'challenge') {
      const course = Engine.getChallengeCourseById(settings.mode);
      settings.totalQuestions = course.totalQuestions;
    } else {
      settings.totalQuestions = Engine.DEFAULT_SETTINGS.totalQuestions;
    }

    if (modePicker) {
      if (renderedModeCategory !== nextCategory) {
        renderedModeCategory = nextCategory;
        modePicker.setOptions(
          modes.map(function (m) {
            return {
              value: m.id,
              label: m.label,
              shortLabel: m.label,
            };
          }),
          settings.mode
        );
      } else {
        modePicker.setValue(settings.mode);
      }
    }
  }

  function renderSetupState() {
    if (rangePicker && settings.rangePresetId) {
      rangePicker.setValue(settings.rangePresetId);
    }
    if (typeof AudioEngine.setInstrument === 'function') {
      const activePreset = Engine.getRangePresetById(settings.rangePresetId);
      AudioEngine.setInstrument(
        (activePreset && (activePreset.instrument || activePreset.id)) || 'guitar'
      );
    }
    if (keyPicker) {
      keyPicker.setValue(settings.includeAccidentals ? 'all' : 'white');
    }
    syncCategoryAndModePicker(settings.modeCategory);
    btnStartGame.textContent = '게임 시작';
    const check = Engine.validateSettings(settings);
    if (setupValidationMessage) {
      if (!check.valid && check.message) {
        setupValidationMessage.textContent = check.message;
        setupValidationMessage.hidden = false;
      } else {
        setupValidationMessage.textContent = '';
        setupValidationMessage.hidden = true;
      }
    }
    btnStartGame.disabled = false;
    if (check.valid) {
      btnStartGame.removeAttribute('aria-disabled');
    } else {
      btnStartGame.setAttribute('aria-disabled', 'true');
    }
  }

  const SOLGAE_APPS_SCRIPT_URL = 'https://solgae1981.github.io/solgae-apps/showcase.js?v=1.3.0';
  let solgaeAppsScriptPromise = null;
  let appsReturnView = 'setup';

  function loadSolgaeAppsScript() {
    if (window.SolgaeApps && typeof window.SolgaeApps.render === 'function') {
      return Promise.resolve(window.SolgaeApps);
    }
    if (solgaeAppsScriptPromise) {
      return solgaeAppsScriptPromise;
    }
    solgaeAppsScriptPromise = new Promise(function (resolve, reject) {
      const script = document.createElement('script');
      script.src = SOLGAE_APPS_SCRIPT_URL;
      script.async = true;
      script.onload = function () {
        if (window.SolgaeApps && typeof window.SolgaeApps.render === 'function') {
          resolve(window.SolgaeApps);
        } else {
          solgaeAppsScriptPromise = null;
          reject(new Error('SolgaeApps renderer missing'));
        }
      };
      script.onerror = function () {
        solgaeAppsScriptPromise = null;
        reject(new Error('Failed to load showcase.js'));
      };
      document.head.appendChild(script);
    });
    return solgaeAppsScriptPromise;
  }

  function updateAppsHash(showApps) {
    const nextHash = showApps ? '#apps' : '';
    const curHash = window.location.hash || '';
    if (curHash === nextHash) {
      return;
    }
    try {
      if (nextHash) {
        history.pushState(null, '', nextHash);
      } else {
        history.pushState(null, '', window.location.pathname + window.location.search);
      }
    } catch (_err) {
      if (nextHash) {
        window.location.hash = nextHash;
      }
    }
  }

  function switchView(viewName) {
    closeAllPickers(null, false);
    setupView.hidden = viewName !== 'setup';
    guideView.hidden = viewName !== 'guide';
    quizView.hidden = viewName !== 'quiz';
    if (challengeClearView) {
      challengeClearView.hidden = viewName !== 'challenge-clear';
    }
    resultView.hidden = viewName !== 'result';
    if (appsView) {
      appsView.hidden = viewName !== 'apps';
    }
    if (appFooter) {
      appFooter.hidden = viewName === 'apps';
    }
    if (typeof window.scrollTo === 'function') {
      window.scrollTo(0, 0);
    }
  }

  function openAppsView(options) {
    if (!appsView || !solgaeAppsContainer) {
      return;
    }
    const opts = options || {};
    const fromGuide = Boolean(opts.fromGuide);
    const updateHash = opts.updateHash !== false;
    const moveFocus = opts.moveFocus !== false;

    clearTimers();
    cancelBackgroundPreload();
    AudioEngine.stop();
    AudioEngine.stopSfx();
    appsReturnView = fromGuide ? 'guide' : 'setup';
    switchView('apps');
    if (updateHash) {
      updateAppsHash(true);
    }

    loadSolgaeAppsScript()
      .then(function (api) {
        return api.render(solgaeAppsContainer, {
          appId: 'pitch-game',
          closeLabel: '닫기',
          onClose: function () {
            closeAppsView({ updateHash: true });
          },
        });
      })
      .then(function (headingEl) {
        if (moveFocus && headingEl) {
          focusAfterViewSwitch(headingEl);
        }
      })
      .catch(function () {
        solgaeAppsContainer.innerHTML = '';
        const h2 = document.createElement('h2');
        h2.className = 'guide-title';
        h2.tabIndex = -1;
        h2.textContent = "'솔개의 공방' 소개 페이지";
        const p = document.createElement('p');
        p.className = 'guide-text';
        p.textContent = '프로그램 목록을 불러오지 못했습니다. 인터넷 연결 상태를 확인한 뒤 다시 시도해 주세요.';
        const closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.className = 'action-btn action-btn--primary';
        closeBtn.textContent = '닫기';
        closeBtn.addEventListener('click', function () {
          closeAppsView({ updateHash: true });
        });
        solgaeAppsContainer.appendChild(h2);
        solgaeAppsContainer.appendChild(p);
        solgaeAppsContainer.appendChild(closeBtn);
        if (moveFocus) {
          focusAfterViewSwitch(h2);
        }
      });
  }

  function closeAppsView(options) {
    const opts = options || {};
    const updateHash = opts.updateHash !== false;
    clearTimers();
    if (updateHash) {
      updateAppsHash(false);
    }
    if (appsReturnView === 'guide') {
      switchView('guide');
      focusAfterViewSwitch(guideHeading);
    } else {
      switchView('setup');
      focusAfterViewSwitch(btnSolgaeApps || btnOpenGuide || rangePickerTrigger);
    }
  }

  function openGuide() {
    clearTimers();
    switchView('guide');
    focusAfterViewSwitch(guideHeading);
  }

  function closeGuide() {
    clearTimers();
    switchView('setup');
    focusAfterViewSwitch(btnOpenGuide);
  }

  function focusQuizStatus() {
    if (!quizStatusEl || quizView.hidden) {
      return;
    }
    clearFocusSchedule();
    // 문구 갱신 직후 iOS Safari 보이스오버가 영역을 인식하도록 레이아웃 확정
    void quizView.offsetHeight;
    try {
      quizStatusEl.focus({ preventScroll: true });
    } catch (_err) {
      quizStatusEl.focus();
    }
  }

  function focusAfterViewSwitch(targetEl) {
    if (!targetEl) {
      return;
    }
    clearFocusSchedule();
    // hidden 해제 직후 iOS WebKit 접근성 트리(AXTree) 반영이 끝난 뒤 초점을 이동
    focusRafId = window.requestAnimationFrame(function () {
      focusRafId = null;
      focusTimer = window.setTimeout(function () {
        focusTimer = null;
        if (!targetEl || (targetEl.closest && targetEl.closest('[hidden]'))) {
          return;
        }
        try {
          targetEl.focus({ preventScroll: false });
        } catch (_err) {
          targetEl.focus();
        }
      }, 100);
    });
  }

  function setQuizStatus(kind, message) {
    quizStatusEl.classList.remove('is-correct', 'is-wrong');
    if (kind === 'correct') {
      quizStatusEl.classList.add('is-correct');
    } else if (kind === 'wrong') {
      quizStatusEl.classList.add('is-wrong');
    }
    if (typeof message === 'string' && message.length > 0) {
      quizStatusEl.textContent = message;
    }
  }

  function relaxQuizStatusStyle() {
    quizStatusEl.classList.remove('is-correct', 'is-wrong');
  }

  function isMultiNoteInput(question) {
    return Boolean(
      question &&
        (question.inputKind === 'note_sequence' ||
          question.inputKind === 'note_set' ||
          question.type === 'melody')
    );
  }

  function getRequiredNoteCount(question) {
    return (
      (question && (question.requiredNoteCount || question.melodyLength)) ||
      Engine.MELODY_LENGTH ||
      5
    );
  }

  function isChallengeHardMode() {
    return Boolean(challengeState && challengeState.difficulty === 'hard');
  }

  function supportsNoteAuxForQuestion(question) {
    if (!question) {
      return false;
    }
    if (typeof question.supportsAuxNotes === 'boolean') {
      return question.supportsAuxNotes;
    }
    return question.type === 'single' || question.type === 'melody';
  }

  function supportsArpeggioForQuestion(question) {
    if (!question) {
      return false;
    }
    if (typeof question.supportsArpeggio === 'boolean') {
      return question.supportsArpeggio;
    }
    return question.type === 'chord';
  }

  function syncNoteSetPickedVisuals(question) {
    const isNoteSet = Boolean(question && question.inputKind === 'note_set');
    const noteBtns = answerAreaEl.querySelectorAll('button.note-btn');
    noteBtns.forEach(function (btn) {
      const id = btn.getAttribute('data-answer-id');
      const picked = isNoteSet && melodyInputIds.indexOf(id) >= 0;
      btn.classList.toggle('is-picked', picked);
    });
  }

  function updateMelodyInputUI(resultKind, targetQuestion) {
    if (!melodyInputBar || !melodyInputText || !btnMelodyBackspace) {
      return;
    }
    const question =
      targetQuestion || (currentSession ? Engine.getCurrentQuestion(currentSession) : null);
    const isMultiActive = Boolean(isMultiNoteInput(question) && !quizView.hidden);
    const keepVisibleForResult = Boolean(resultKind === 'correct' || resultKind === 'wrong');

    if (!isMultiActive && !keepVisibleForResult) {
      melodyInputBar.hidden = true;
      melodyInputBar.classList.remove('is-correct', 'is-wrong');
      return;
    }

    const targetLength = getRequiredNoteCount(question);
    const isNoteSet = Boolean(question && question.inputKind === 'note_set');
    melodyInputBar.hidden = false;
    melodyInputBar.classList.remove('is-correct', 'is-wrong');
    if (resultKind === 'correct') {
      melodyInputBar.classList.add('is-correct');
    } else if (resultKind === 'wrong') {
      melodyInputBar.classList.add('is-wrong');
    }

    if (melodyInputIds.length === 0) {
      melodyInputText.textContent = isNoteSet
        ? '입력 현황 (0 / ' + targetLength + '): 구성음을 선택하세요.'
        : '입력 현황 (0 / ' + targetLength + '): 음을 차례대로 선택하세요.';
    } else {
      const formatted = Engine.formatMelodyAnswer(melodyInputIds);
      melodyInputText.textContent =
        '입력 현황 (' +
        melodyInputIds.length +
        ' / ' +
        targetLength +
        '): ' +
        formatted.spoken;
    }

    const isLocked = isTransitioning || isAnswerInputLocked;
    btnMelodyBackspace.disabled = isLocked;
    btnMelodyBackspace.setAttribute(
      'aria-disabled',
      isLocked || melodyInputIds.length === 0 ? 'true' : 'false'
    );
    syncNoteSetPickedVisuals(question);
  }

  function handleMelodyBackspace() {
    if (
      !currentSession ||
      currentSession.isFinished ||
      isTransitioning ||
      isAnswerInputLocked ||
      melodyInputIds.length === 0
    ) {
      return;
    }
    const question = Engine.getCurrentQuestion(currentSession);
    if (!isMultiNoteInput(question)) {
      return;
    }
    melodyInputIds.pop();
    updateMelodyInputUI();
  }

  function setAnswerButtonsInteractive(enabled) {
    isAnswerInputLocked = !enabled;
    const buttons = answerAreaEl.querySelectorAll('button');
    buttons.forEach(function (btn) {
      btn.disabled = !enabled;
    });
    if (melodyInputBar && !melodyInputBar.hidden) {
      updateMelodyInputUI();
    }
  }

  function unlockAnswerInput() {
    if (!isAnswerInputLocked || isTransitioning) {
      return;
    }
    setAnswerButtonsInteractive(true);
  }

  function scheduleQuizAudioPlayback(options, playFn) {
    if (!currentSession || currentSession.isFinished || isTransitioning) {
      return;
    }
    const question = Engine.getCurrentQuestion(currentSession);
    if (!question) {
      return;
    }
    const opts = options || {};
    const delayMs = typeof opts.delayMs === 'number' && opts.delayMs > 0 ? opts.delayMs : 0;

    cancelAutoPlayTimer();
    AudioEngine.unlock();

    if (delayMs > 0) {
      AudioEngine.stop();
      const targetSession = currentSession;
      autoPlayTimer = window.setTimeout(function () {
        autoPlayTimer = null;
        if (
          !currentSession ||
          currentSession !== targetSession ||
          currentSession.isFinished ||
          isTransitioning ||
          quizView.hidden
        ) {
          return;
        }
        if (Engine.getCurrentQuestion(currentSession) !== question) {
          return;
        }
        unlockAnswerInput();
        playFn(question);
      }, delayMs);
      return;
    }

    unlockAnswerInput();
    playFn(question);
  }

  function playCurrentQuestionAudio(mode, options) {
    const targetMode = mode === 'arpeggio' ? 'arpeggio' : 'simultaneous';
    scheduleQuizAudioPlayback(options, function (question) {
      if (question.type === 'melody') {
        AudioEngine.playNotes(question.targetNotes, {
          mode: 'arpeggio',
          preserveOrder: true,
          stepSec: MELODY_STEP_SEC,
          durationSec: MELODY_NOTE_DURATION_SEC,
        });
        return;
      }
      const playOpts =
        targetMode === 'arpeggio'
          ? {
              mode: 'arpeggio',
              stepSec: MELODY_STEP_SEC,
              durationSec: MELODY_NOTE_DURATION_SEC,
            }
          : {
              mode: 'simultaneous',
            };
      AudioEngine.playNotes(question.targetNotes, playOpts);
    });
  }

  // 단음·연속음·화음 주관식 보조 기능: 출제 음(연속음·화음은 첫/가장 낮은 음)의 바로 아래 도(C) 기준음 1음을 재생 (초점·상태 문구 비변경)
  function playReferenceNote(options) {
    if (!currentSession || currentSession.isFinished || isTransitioning) {
      return;
    }
    const question = Engine.getCurrentQuestion(currentSession);
    if (
      !question ||
      !supportsNoteAuxForQuestion(question) ||
      !question.targetNotes ||
      question.targetNotes.length === 0
    ) {
      return;
    }
    const refMidi = Engine.getReferenceNoteForNote(question.targetNotes[0]);
    if (refMidi === null) {
      return;
    }
    scheduleQuizAudioPlayback(options, function () {
      AudioEngine.playNotes([refMidi], {
        mode: 'simultaneous',
      });
    });
  }

  // 단음·연속음·화음 주관식 보조 기능: 출제 음(연속음·화음은 첫/가장 낮은 음)이 속한 옥타브의 C 장음계 8음을 순차 재생 (초점·상태 문구 비변경)
  function playCurrentScale(options) {
    if (!currentSession || currentSession.isFinished || isTransitioning) {
      return;
    }
    const question = Engine.getCurrentQuestion(currentSession);
    if (
      !question ||
      !supportsNoteAuxForQuestion(question) ||
      !question.targetNotes ||
      question.targetNotes.length === 0
    ) {
      return;
    }
    const scaleNotes = Engine.getScaleNotesForNote(question.targetNotes[0]);
    if (scaleNotes.length === 0) {
      return;
    }
    scheduleQuizAudioPlayback(options, function () {
      AudioEngine.playNotes(scaleNotes, {
        mode: 'arpeggio',
        stepSec: MELODY_STEP_SEC,
        durationSec: MELODY_NOTE_DURATION_SEC,
      });
    });
  }

  function renderAnswerButtons(question) {
    const usesNoteGrid =
      question.inputKind === 'single_note' ||
      question.inputKind === 'note_sequence' ||
      question.inputKind === 'note_set' ||
      question.type === 'single' ||
      question.type === 'melody';

    if (usesNoteGrid) {
      const layoutKey = currentSession.settings.includeAccidentals ? 'note-all' : 'note-white';
      const choices = Engine.getSingleNoteChoices(currentSession.settings.includeAccidentals);
      const existingButtons =
        renderedAnswerLayout === layoutKey
          ? Array.from(answerAreaEl.querySelectorAll('button.note-btn'))
          : [];

      if (existingButtons.length === choices.length) {
        existingButtons.forEach(function (btn, idx) {
          const choice = choices[idx];
          btn.disabled = false;
          btn.removeAttribute('aria-disabled');
          btn.classList.remove('is-correct', 'is-wrong', 'is-picked');
          btn.setAttribute('data-answer-id', choice.id);
          btn.setAttribute('aria-label', choice.spoken);
        });
        return;
      }

      answerAreaEl.innerHTML = '';
      renderedAnswerLayout = layoutKey;

      const grid = document.createElement('div');
      grid.className = currentSession.settings.includeAccidentals ? 'note-grid' : 'note-grid note-grid--white';
      grid.setAttribute('role', 'presentation');

      choices.forEach(function (choice) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = choice.isAccidental ? 'note-btn note-btn--accidental' : 'note-btn';
        btn.setAttribute('data-answer-id', choice.id);
        btn.setAttribute('aria-label', choice.spoken);

        const primarySpan = document.createElement('span');
        primarySpan.className = 'note-btn-primary';
        primarySpan.setAttribute('aria-hidden', 'true');
        primarySpan.textContent = choice.solfege;

        const secondarySpan = document.createElement('span');
        secondarySpan.className = 'note-btn-secondary';
        secondarySpan.setAttribute('aria-hidden', 'true');
        secondarySpan.textContent = choice.alpha;

        btn.appendChild(primarySpan);
        btn.appendChild(secondarySpan);
        btn.addEventListener('click', function () {
          handleAnswerClick(btn.getAttribute('data-answer-id'), btn);
        });
        grid.appendChild(btn);
      });

      answerAreaEl.appendChild(grid);
    } else {
      const options = question.options || [];
      const existingButtons =
        renderedAnswerLayout === 'chord'
          ? Array.from(answerAreaEl.querySelectorAll('button.chord-btn'))
          : [];

      if (existingButtons.length === options.length && options.length > 0) {
        existingButtons.forEach(function (btn, idx) {
          const opt = options[idx];
          btn.disabled = false;
          btn.classList.remove('is-correct', 'is-wrong');
          btn.setAttribute('data-answer-id', opt.id);
          btn.setAttribute('aria-label', opt.spoken);
          if (opt.disabled) {
            btn.setAttribute('aria-disabled', 'true');
          } else {
            btn.removeAttribute('aria-disabled');
          }
          const labelSpan = btn.querySelector('span');
          if (labelSpan) {
            labelSpan.textContent = opt.label;
          }
        });
        return;
      }

      answerAreaEl.innerHTML = '';
      renderedAnswerLayout = 'chord';

      const list = document.createElement('div');
      list.className = 'chord-list';
      list.setAttribute('role', 'presentation');

      options.forEach(function (opt) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'chord-btn';
        btn.setAttribute('data-answer-id', opt.id);
        btn.setAttribute('aria-label', opt.spoken);
        if (opt.disabled) {
          btn.setAttribute('aria-disabled', 'true');
        }

        const labelSpan = document.createElement('span');
        labelSpan.setAttribute('aria-hidden', 'true');
        labelSpan.textContent = opt.label;

        btn.appendChild(labelSpan);
        btn.addEventListener('click', function () {
          handleAnswerClick(btn.getAttribute('data-answer-id'), btn);
        });
        list.appendChild(btn);
      });

      answerAreaEl.appendChild(list);
    }
  }

  function renderCurrentQuestion(shouldAutoPlay, options) {
    if (!currentSession || currentSession.isFinished) {
      handleSessionComplete();
      return;
    }

    const opts = options || {};
    const shouldMoveFocus = Boolean(opts.moveFocus);
    const autoPlayDelayMs =
      typeof opts.autoPlayDelayMs === 'number' ? opts.autoPlayDelayMs : 220;
    const lockAnswersUntilAudio = Boolean(opts.lockAnswersUntilAudio && shouldAutoPlay);

    clearTimers();
    isTransitioning = false;
    isAnswerInputLocked = false;
    melodyInputIds = [];

    const question = Engine.getCurrentQuestion(currentSession);
    const summary = Engine.getSessionSummary(currentSession);

    if (challengeState) {
      const stage = Engine.getChallengeStage(challengeState.stageIndex);
      quizHeading.textContent = stage
        ? stage.stageNumber + '단계 ' + stage.label + ' · ' + question.index + '번 문제'
        : question.index + '번 문제';
      quizProgressText.textContent =
        summary.totalQuestions + '문제 중 ' + question.index + '번 진행 중';
    } else {
      quizHeading.textContent = question.index + '번 문제';
      quizProgressText.textContent =
        question.index +
        ' / ' +
        summary.totalQuestions +
        '문제 · 정답 ' +
        summary.correctCount +
        '개 · ' +
        summary.scoreText;
    }

    progressFill.style.width = Math.round((question.index / summary.totalQuestions) * 100) + '%';

    const hardMode = isChallengeHardMode();
    const supportsNoteAux = !hardMode && supportsNoteAuxForQuestion(question);
    const supportsArpeggio = !hardMode && supportsArpeggioForQuestion(question);

    if (audioControlsEl) {
      audioControlsEl.hidden = hardMode;
      audioControlsEl.classList.toggle('audio-controls--single', supportsNoteAux && !supportsArpeggio);
      audioControlsEl.classList.toggle('audio-controls--chord-sub', supportsNoteAux && supportsArpeggio);
    }
    btnReplay.hidden = hardMode;
    btnReplay.disabled = hardMode;
    btnReference.hidden = !supportsNoteAux;
    btnReference.disabled = !supportsNoteAux;
    btnScale.hidden = !supportsNoteAux;
    btnScale.disabled = !supportsNoteAux;
    btnArpeggio.hidden = !supportsArpeggio;
    btnArpeggio.disabled = !supportsArpeggio;

    if (typeof opts.statusMessage === 'string' && opts.statusMessage.length > 0) {
      setQuizStatus('neutral', opts.statusMessage);
    } else {
      // 다음 문제 전환 시 텍스트는 유지하고 강조색만 해제해 보이스오버 초점 이탈·재낭독 방지
      relaxQuizStatusStyle();
    }

    renderAnswerButtons(question);
    updateMelodyInputUI();
    if (lockAnswersUntilAudio) {
      setAnswerButtonsInteractive(false);
    }
    if (shouldMoveFocus) {
      focusAfterViewSwitch(quizStatusEl);
    }

    if (shouldAutoPlay) {
      autoPlayTimer = window.setTimeout(function () {
        autoPlayTimer = null;
        playCurrentQuestionAudio('simultaneous');
      }, autoPlayDelayMs);
    }

    if (currentSession.currentIndex > 0) {
      const nextQuestion = currentSession.questionHistory[currentSession.currentIndex + 1];
      if (nextQuestion) {
        AudioEngine.preload(collectQuestionMidis(nextQuestion, false));
      }
    }
  }

  function getAdvanceDelayMs(question, isCorrect) {
    const mode = question && question.mode ? question.mode : null;
    if (mode === 'melody5') {
      return isCorrect ? 3900 : 5300;
    }
    if (mode === 'seventh_sub' || mode === 'seventh_code' || mode === 'seventh_quality') {
      return isCorrect ? 3600 : 4900;
    }
    if (mode === 'melody3' || mode === 'triad_sub') {
      return isCorrect ? 3400 : 4600;
    }
    if (mode === 'melody2' || mode === 'interval_sub') {
      return isCorrect ? 3100 : 4200;
    }
    return isCorrect ? 2850 : 3750;
  }

  function handleAnswerClick(answerId, clickedButton) {
    if (!currentSession || currentSession.isFinished || isTransitioning || isAnswerInputLocked) {
      return;
    }
    if (clickedButton && clickedButton.getAttribute('aria-disabled') === 'true') {
      return;
    }

    const currentQuestion = Engine.getCurrentQuestion(currentSession);
    if (!currentQuestion) {
      return;
    }

    let submittedAnswer = answerId;
    if (isMultiNoteInput(currentQuestion)) {
      // 화음 주관식(note_set)은 같은 구성음 중복 입력 방지
      if (currentQuestion.inputKind === 'note_set' && melodyInputIds.indexOf(answerId) >= 0) {
        return;
      }
      const targetLength = getRequiredNoteCount(currentQuestion);
      melodyInputIds.push(answerId);
      if (melodyInputIds.length < targetLength) {
        updateMelodyInputUI();
        return;
      }
      submittedAnswer = melodyInputIds.slice();
    }

    clearTimers();
    isTransitioning = true;

    const result = Engine.submitAnswer(currentSession, submittedAnswer);
    if (!result) {
      isTransitioning = false;
      return;
    }

    const isMultiResult = isMultiNoteInput(result.question);
    if (isMultiResult) {
      updateMelodyInputUI(result.isCorrect ? 'correct' : 'wrong', result.question);
    }

    // 결과 문구를 먼저 갱신한 뒤 동기 클릭 시점에 메시지 영역으로 초점 이동
    // (보이스오버가 결과만 1회 낭독하고 '#'을 '숫자기호'로 읽지 않도록 낭독용 표기 사용)
    const correctAnswerText = result.question.correctAnswerSpoken || result.question.correctAnswer;
    if (result.isCorrect) {
      setQuizStatus('correct', '정답입니다! ' + correctAnswerText);
    } else {
      const suffix = result.question.mode === 'triad_code' ? ' 입니다.' : '입니다.';
      setQuizStatus('wrong', '오답입니다. 정답은 ' + correctAnswerText + suffix);
    }
    focusQuizStatus();

    // 답안 및 재생 버튼 일시 잠금 (연속 터치 충돌 방지)
    btnReplay.disabled = true;
    btnReference.disabled = true;
    btnScale.disabled = true;
    btnArpeggio.disabled = true;
    const allButtons = Array.from(answerAreaEl.querySelectorAll('button'));
    allButtons.forEach(function (btn) {
      btn.disabled = true;
      if (
        !isMultiResult &&
        btn.getAttribute('data-answer-id') === result.question.correctAnswerId
      ) {
        btn.classList.add('is-correct');
      }
    });

    if (result.isCorrect) {
      if (!isMultiResult && clickedButton) {
        clickedButton.classList.add('is-correct');
      }
      AudioEngine.playCorrectSfx({ stopNotes: true });
    } else {
      if (!isMultiResult && clickedButton) {
        clickedButton.classList.add('is-wrong');
      }
      AudioEngine.playWrongSfx({ stopNotes: true });
    }

    // 진행 및 점수 현황 즉시 갱신 (챌린지 모드는 점수 표기 제외)
    if (challengeState) {
      quizProgressText.textContent =
        result.summary.totalQuestions + '문제 중 ' + result.question.index + '번 진행 중';
    } else {
      quizProgressText.textContent =
        result.question.index +
        ' / ' +
        result.summary.totalQuestions +
        '문제 · 정답 ' +
        result.summary.correctCount +
        '개 · ' +
        result.summary.scoreText;
    }

    const delayMs = getAdvanceDelayMs(result.question, result.isCorrect);
    advanceTimer = window.setTimeout(function () {
      advanceTimer = null;
      if (!currentSession) {
        return;
      }
      if (challengeState && !result.isCorrect) {
        showChallengeFailScreen(result.question);
        return;
      }
      if (result.hasNext) {
        renderCurrentQuestion(true, {
          moveFocus: false,
          autoPlayDelayMs: 220,
          lockAnswersUntilAudio: true,
        });
      } else {
        handleSessionComplete();
      }
    }, delayMs);
  }

  function clearActiveReviewButton() {
    cancelReviewPlayTimer();
    if (activeReviewButton) {
      activeReviewButton.classList.remove('is-playing');
      activeReviewButton = null;
    }
  }

  function playReviewQuestion(question, mode, triggerBtn, options) {
    const opts = options || {};
    const delayMs = typeof opts.delayMs === 'number' && opts.delayMs > 0 ? opts.delayMs : 0;
    const targetMode = mode === 'arpeggio' ? 'arpeggio' : 'simultaneous';

    AudioEngine.unlock();
    clearActiveReviewButton();

    if (triggerBtn) {
      triggerBtn.classList.add('is-playing');
      activeReviewButton = triggerBtn;
    }

    const startPlayback = function () {
      const handleEnd = function () {
        if (activeReviewButton === triggerBtn) {
          clearActiveReviewButton();
        }
      };
      const playOpts =
        question.type === 'melody'
          ? {
              mode: 'arpeggio',
              preserveOrder: true,
              stepSec: MELODY_STEP_SEC,
              durationSec: MELODY_NOTE_DURATION_SEC,
              onEnd: handleEnd,
            }
          : targetMode === 'arpeggio'
            ? {
                mode: 'arpeggio',
                stepSec: MELODY_STEP_SEC,
                durationSec: MELODY_NOTE_DURATION_SEC,
                onEnd: handleEnd,
              }
            : {
                mode: 'simultaneous',
                onEnd: handleEnd,
              };
      AudioEngine.playNotes(question.targetNotes, playOpts);
    };

    if (delayMs > 0) {
      AudioEngine.stop();
      const targetSession = currentSession;
      reviewPlayTimer = window.setTimeout(function () {
        reviewPlayTimer = null;
        if (!currentSession || currentSession !== targetSession || resultView.hidden) {
          return;
        }
        startPlayback();
      }, delayMs);
      return;
    }

    startPlayback();
  }

  function renderReviewList() {
    clearActiveReviewButton();
    reviewListEl.innerHTML = '';

    if (!currentSession) {
      reviewListEl.hidden = true;
      reviewEmptyNote.hidden = true;
      return;
    }

    const history = currentSession.questionHistory || [];
    const wrongItems = history.filter(function (q) {
      return q.isCorrect === false;
    });

    btnFilterAll.textContent = '전체 보기 (' + history.length + ')';
    btnFilterWrong.textContent = '오답만 보기 (' + wrongItems.length + ')';
    btnFilterAll.setAttribute('aria-pressed', reviewFilter === 'all' ? 'true' : 'false');
    btnFilterWrong.setAttribute('aria-pressed', reviewFilter === 'wrong' ? 'true' : 'false');

    const visibleItems = reviewFilter === 'wrong' ? wrongItems : history;
    if (visibleItems.length === 0) {
      reviewListEl.hidden = true;
      reviewEmptyNote.hidden = false;
      return;
    }

    reviewEmptyNote.hidden = true;
    reviewListEl.hidden = false;

    visibleItems.forEach(function (q) {
      const li = document.createElement('li');
      li.className = q.isCorrect ? 'review-item is-correct' : 'review-item is-wrong';

      const head = document.createElement('div');
      head.className = 'review-item-head';
      head.setAttribute('role', 'presentation');

      const title = document.createElement('p');
      title.className = 'review-item-title';
      const typeLabel =
        q.reviewTypeLabel ||
        (q.type === 'chord'
          ? '화음'
          : q.type === 'melody'
            ? '연속음(' + (q.melodyLength || Engine.MELODY_LENGTH || 5) + '음)'
            : '단음만');
      title.textContent = q.index + '번 문제 · ' + typeLabel;

      const badge = document.createElement('span');
      badge.className = q.isCorrect ? 'review-badge review-badge--correct' : 'review-badge review-badge--wrong';
      badge.textContent = q.isCorrect ? '정답' : '오답';

      head.appendChild(title);
      head.appendChild(badge);

      const body = document.createElement('div');
      body.className = 'review-item-body';
      body.setAttribute('role', 'presentation');

      const answerLine = document.createElement('p');
      answerLine.className = 'review-line';
      const correctAnswerText = q.correctAnswerSpoken || q.correctAnswer;
      const userAnswerText = q.userAnswerSpoken || q.userAnswer || '미선택';
      answerLine.textContent =
        '출제 정답: ' + correctAnswerText + ' · 내가 선택한 답: ' + userAnswerText;

      body.appendChild(answerLine);

      const actions = document.createElement('div');
      actions.className = 'review-item-actions';
      actions.setAttribute('role', 'presentation');

      const replayBtn = document.createElement('button');
      replayBtn.type = 'button';
      replayBtn.className = 'review-play-btn';
      replayBtn.textContent = '다시 듣기';
      replayBtn.addEventListener('click', function () {
        playReviewQuestion(q, 'simultaneous', replayBtn, {
          delayMs: AUDIO_BUTTON_DELAY_MS,
        });
      });
      actions.appendChild(replayBtn);

      if (supportsArpeggioForQuestion(q)) {
        const arpBtn = document.createElement('button');
        arpBtn.type = 'button';
        arpBtn.className = 'review-play-btn';
        arpBtn.textContent = '펼침화음 듣기';
        arpBtn.addEventListener('click', function () {
          playReviewQuestion(q, 'arpeggio', arpBtn, {
            delayMs: AUDIO_BUTTON_DELAY_MS,
          });
        });
        actions.appendChild(arpBtn);
      }

      li.appendChild(head);
      li.appendChild(body);
      li.appendChild(actions);
      reviewListEl.appendChild(li);
    });
  }

  function describeChallengeStageSettings(stage) {
    if (!challengeState) {
      return '';
    }
    const isIntervalMode = stage && (stage.mode === 'interval_mc' || stage.mode === 'interval_sub');
    const preset = Engine.getRangePresetById(challengeState.baseRangePresetId);
    const rangeSpanText =
      isIntervalMode && preset && preset.id === 'piano'
        ? 'E2 ~ E5'
        : preset
          ? preset.minNote + ' ~ ' + preset.maxNote
          : challengeState.baseMinNote + ' ~ ' + challengeState.baseMaxNote;
    const rangeText = preset
      ? preset.label + ' (' + rangeSpanText + ')'
      : '음역 ' + rangeSpanText;
    const keyText = challengeState.includeAccidentals ? '검은 건반 포함' : '흰 건반만';
    const stageText = stage ? stage.stageNumber + '단계 ' + stage.label : '';
    return (
      rangeText +
      ' · ' +
      keyText +
      ' · 챌린지 모드 (' +
      challengeState.courseLabel +
      ')' +
      (stageText ? ' · ' + stageText : '')
    );
  }

  function showChallengeClearScreen(isFinalClear) {
    clearTimers();
    cancelBackgroundPreload();
    clearActiveReviewButton();
    relaxQuizStatusStyle();
    isTransitioning = false;
    isAnswerInputLocked = false;

    const stage = challengeState ? Engine.getChallengeStage(challengeState.stageIndex) : null;
    const nextStage = challengeState
      ? Engine.getChallengeStage(challengeState.stageIndex + 1)
      : null;

    if (challengeClearCard) {
      challengeClearCard.classList.remove('is-challenge-fail');
    }

    if (isFinalClear) {
      challengePrimaryAction = 'next';
      AudioEngine.playFanfareSfx({ stopNotes: true });
      if (challengeClearCard) {
        challengeClearCard.classList.add('is-final-clear');
      }
      if (challengeClearHeading) {
        challengeClearHeading.textContent = '챌린지 최종 클리어';
      }
      if (challengeClearMessage) {
        challengeClearMessage.textContent = isChallengeHardMode()
          ? '대단합니다! 당신은 신의 귀를 가지셨군요! 더이상 뭔데음감이 필요없는 경지입니다!'
          : '축하합니다! 12단계 전 과정을 모두 통과하셨습니다! 정말 뛰어난 음감이시네요. 이제 난이도 높음에도 도전해 보세요!';
      }
      if (challengeClearNext) {
        challengeClearNext.textContent = '';
        challengeClearNext.hidden = true;
      }
      if (btnChallengeNext) {
        btnChallengeNext.hidden = true;
      }
      if (btnChallengeBackSetup) {
        btnChallengeBackSetup.textContent = '첫 화면으로 돌아가기';
        btnChallengeBackSetup.classList.remove('action-btn--secondary');
        btnChallengeBackSetup.classList.add('action-btn--primary');
      }
    } else {
      challengePrimaryAction = 'next';
      AudioEngine.playStageClearSfx({ stopNotes: true });
      if (challengeClearCard) {
        challengeClearCard.classList.remove('is-final-clear');
      }
      if (challengeClearHeading) {
        challengeClearHeading.textContent = stage
          ? stage.stageNumber + '단계 ' + stage.label + ' 클리어'
          : '단계 클리어';
      }
      if (challengeClearMessage) {
        challengeClearMessage.textContent =
          '축하합니다. 모든 문제를 맞혔습니다. 다음 단계로 넘어가겠습니다.';
      }
      if (challengeClearNext) {
        challengeClearNext.textContent = nextStage
          ? '다음 단계: ' +
            nextStage.stageNumber +
            '단계 ' +
            nextStage.label +
            ' (' +
            challengeState.totalQuestions +
            '문제)'
          : '';
        challengeClearNext.hidden = !nextStage;
      }
      if (btnChallengeNext) {
        btnChallengeNext.textContent = '다음 단계 진행하기';
        btnChallengeNext.hidden = false;
      }
      if (btnChallengeBackSetup) {
        btnChallengeBackSetup.textContent = '설정 화면으로 돌아가기';
        btnChallengeBackSetup.classList.remove('action-btn--primary');
        btnChallengeBackSetup.classList.add('action-btn--secondary');
      }
    }

    if (challengeClearSettings) {
      challengeClearSettings.textContent = describeChallengeStageSettings(stage);
    }

    switchView('challenge-clear');
    focusAfterViewSwitch(challengeClearMessage || challengeClearHeading);
  }

  function showChallengeFailScreen(failedQuestion) {
    clearTimers();
    cancelBackgroundPreload();
    clearActiveReviewButton();
    relaxQuizStatusStyle();
    isTransitioning = false;
    isAnswerInputLocked = false;
    challengePrimaryAction = 'retry';

    if (currentSession) {
      currentSession.isFinished = true;
    }

    const stage = challengeState ? Engine.getChallengeStage(challengeState.stageIndex) : null;
    const questionNumber =
      failedQuestion && typeof failedQuestion.index === 'number' ? failedQuestion.index : 1;

    AudioEngine.playChallengeFailSfx({ stopNotes: true });

    if (challengeClearCard) {
      challengeClearCard.classList.remove('is-final-clear');
      challengeClearCard.classList.add('is-challenge-fail');
    }
    if (challengeClearHeading) {
      challengeClearHeading.textContent = stage
        ? '챌린지 종료 (' + stage.stageNumber + '단계 ' + stage.label + ')'
        : '챌린지 종료';
    }
    if (challengeClearMessage) {
      challengeClearMessage.textContent = stage
        ? stage.stageNumber +
          '단계 ' +
          stage.label +
          ' ' +
          questionNumber +
          '번 문제에서 오답이 나와 이번 챌린지는 여기서 종료됩니다. 다음에 다시 도전해 주세요!'
        : questionNumber +
          '번 문제에서 오답이 나와 이번 챌린지는 여기서 종료됩니다. 다음에 다시 도전해 주세요!';
    }
    if (challengeClearNext) {
      challengeClearNext.textContent = '';
      challengeClearNext.hidden = true;
    }
    if (challengeClearSettings) {
      challengeClearSettings.textContent = describeChallengeStageSettings(stage);
    }
    if (btnChallengeNext) {
      btnChallengeNext.textContent = '챌린지 재도전';
      btnChallengeNext.hidden = false;
    }
    if (btnChallengeBackSetup) {
      btnChallengeBackSetup.textContent = '설정 화면으로 돌아가기';
      btnChallengeBackSetup.classList.remove('action-btn--primary');
      btnChallengeBackSetup.classList.add('action-btn--secondary');
    }

    switchView('challenge-clear');
    focusAfterViewSwitch(challengeClearMessage || challengeClearHeading);
  }

  function handleSessionComplete() {
    if (!currentSession) {
      return;
    }
    if (!challengeState) {
      showResultScreen();
      return;
    }
    const summary = Engine.getSessionSummary(currentSession);
    if (summary.wrongCount === 0 && summary.correctCount === summary.totalQuestions) {
      const hasNextStage = challengeState.stageIndex + 1 < Engine.CHALLENGE_STAGES.length;
      showChallengeClearScreen(!hasNextStage);
      return;
    }
    const failedQuestion =
      currentSession.questionHistory.find(function (q) {
        return q.isCorrect === false;
      }) || currentSession.questionHistory[currentSession.questionHistory.length - 1];
    showChallengeFailScreen(failedQuestion);
  }

  function showResultScreen() {
    clearTimers();
    cancelBackgroundPreload();
    AudioEngine.stop();
    clearActiveReviewButton();
    relaxQuizStatusStyle();
    isTransitioning = false;
    isAnswerInputLocked = false;
    reviewFilter = 'all';

    const summary = currentSession ? Engine.getSessionSummary(currentSession) : null;
    if (btnRetrySameTop) {
      btnRetrySameTop.textContent = '같은 설정으로 게임 시작하기';
    }
    if (btnRetrySame) {
      btnRetrySame.textContent = '같은 설정으로 게임 시작하기';
    }

    if (summary) {
      resultHeading.textContent = summary.totalQuestions + '문제 훈련 완료';
      resultScoreText.textContent = summary.scoreText;
      resultDetailText.textContent =
        '총 ' + summary.totalQuestions + '문제 중 ' + summary.correctCount + '문제를 맞혔습니다.';
      resultSettingsText.textContent = Engine.describeSettings(currentSession.settings);
    }

    resultStatusEl.textContent = '각 문항의 다시 듣기를 눌러 헷갈렸던 음을 복습해 보세요.';
    renderReviewList();

    switchView('result');
    focusAfterViewSwitch(resultHeading);
  }

  function collectQuestionMidis(question, includeAux) {
    const midis = [];
    if (!question || !Array.isArray(question.targetNotes)) {
      return midis;
    }
    question.targetNotes.forEach(function (m) {
      midis.push(m);
    });
    if (
      includeAux &&
      supportsNoteAuxForQuestion(question) &&
      question.targetNotes.length > 0
    ) {
      const refMidi = Engine.getReferenceNoteForNote(question.targetNotes[0]);
      if (refMidi !== null) {
        midis.push(refMidi);
      }
      Engine.getScaleNotesForNote(question.targetNotes[0]).forEach(function (m) {
        midis.push(m);
      });
    }
    return midis;
  }

  function scheduleProgressivePreload(session) {
    cancelBackgroundPreload();
    if (!session || !Array.isArray(session.questionHistory) || session.questionHistory.length === 0) {
      return;
    }

    // 게임 시작 직후에는 1번 문제 출제 음만 즉시 프리로드해 초기 디코딩 부하를 최소화
    const firstQuestion = session.questionHistory[0];
    AudioEngine.preload(collectQuestionMidis(firstQuestion, false));

    // 1번 보조 음원(기준음·스케일)과 2~10번 문항 음원은 백그라운드에서 소량씩 순차 프리로드
    const includeAuxPreload = !isChallengeHardMode();
    const batches = [];
    if (includeAuxPreload) {
      const firstAux = collectQuestionMidis(firstQuestion, true);
      if (firstAux.length > 0) {
        batches.push(firstAux);
      }
    }
    for (let i = 1; i < session.questionHistory.length; i += 2) {
      const batch = collectQuestionMidis(session.questionHistory[i], includeAuxPreload);
      if (i + 1 < session.questionHistory.length) {
        collectQuestionMidis(session.questionHistory[i + 1], includeAuxPreload).forEach(function (m) {
          batch.push(m);
        });
      }
      if (batch.length > 0) {
        batches.push(batch);
      }
    }

    let batchIndex = 0;
    function runNextBatch() {
      preloadTimer = null;
      if (!currentSession || currentSession !== session || currentSession.isFinished || quizView.hidden) {
        return;
      }
      if (batchIndex >= batches.length) {
        return;
      }
      const currentBatch = batches[batchIndex];
      batchIndex += 1;
      AudioEngine.preload(currentBatch);
      if (batchIndex < batches.length) {
        preloadTimer = window.setTimeout(runNextBatch, 600);
      }
    }

    if (batches.length > 0) {
      preloadTimer = window.setTimeout(runNextBatch, 1000);
    }
  }

  function startChallengeStage(stageIndex) {
    if (!challengeState) {
      return;
    }
    const stage = Engine.getChallengeStage(stageIndex);
    if (!stage) {
      returnToSetup();
      return;
    }

    AudioEngine.unlock();
    if (typeof AudioEngine.setInstrument === 'function') {
      const stagePreset = Engine.getRangePresetById(challengeState.baseRangePresetId);
      AudioEngine.setInstrument(
        (stagePreset && (stagePreset.instrument || stagePreset.id)) || 'guitar'
      );
    }
    clearTimers();
    cancelBackgroundPreload();
    AudioEngine.stop();
    AudioEngine.stopSfx();
    clearActiveReviewButton();

    challengeState.stageIndex = stageIndex;
    renderedAnswerLayout = null;

    const stageSettings = {
      rangePresetId: challengeState.baseRangePresetId,
      minNote: challengeState.baseMinNote,
      maxNote: challengeState.baseMaxNote,
      includeAccidentals: challengeState.includeAccidentals,
      modeCategory: stage.category,
      mode: stage.mode,
      totalQuestions: challengeState.totalQuestions,
    };

    currentSession = Engine.createQuizSession(stageSettings);

    switchView('quiz');
    renderCurrentQuestion(true, {
      moveFocus: true,
      autoPlayDelayMs: 2250,
      statusMessage: stage.stageNumber + '단계 ' + stage.label + ' 게임을 시작합니다.',
      lockAnswersUntilAudio: true,
    });
    scheduleProgressivePreload(currentSession);
  }

  function startGame() {
    AudioEngine.unlock();
    if (typeof AudioEngine.setInstrument === 'function') {
      const startPreset = Engine.getRangePresetById(settings.rangePresetId);
      AudioEngine.setInstrument(
        (startPreset && (startPreset.instrument || startPreset.id)) || 'guitar'
      );
    }

    const check = Engine.validateSettings(settings);
    if (!check.valid) {
      renderSetupState();
      if (setupValidationMessage && !setupValidationMessage.hidden) {
        try {
          setupValidationMessage.focus({ preventScroll: false });
        } catch (_err) {
          setupValidationMessage.focus();
        }
      }
      return;
    }

    if (settings.modeCategory === 'challenge') {
      const course = Engine.getChallengeCourseById(settings.mode);
      challengeState = {
        courseId: course.id,
        courseLabel: course.label,
        difficulty: course.difficulty || 'normal',
        totalQuestions: course.totalQuestions,
        stageIndex: 0,
        baseRangePresetId: settings.rangePresetId,
        baseMinNote: settings.minNote,
        baseMaxNote: settings.maxNote,
        includeAccidentals: settings.includeAccidentals,
      };
      startChallengeStage(0);
      return;
    }

    challengeState = null;

    clearTimers();
    cancelBackgroundPreload();
    AudioEngine.stop();
    AudioEngine.stopSfx();
    clearActiveReviewButton();

    currentSession = Engine.createQuizSession(settings);

    switchView('quiz');
    renderCurrentQuestion(true, {
      moveFocus: true,
      autoPlayDelayMs: 2250,
      statusMessage: '게임을 시작합니다.',
      lockAnswersUntilAudio: true,
    });
    scheduleProgressivePreload(currentSession);
  }

  function returnToSetup() {
    clearTimers();
    cancelBackgroundPreload();
    AudioEngine.stop();
    AudioEngine.stopSfx();
    clearActiveReviewButton();
    setQuizStatus('neutral', '게임을 시작합니다.');
    isTransitioning = false;
    isAnswerInputLocked = false;
    currentSession = null;
    challengeState = null;
    challengePrimaryAction = 'next';
    renderedAnswerLayout = null;
    melodyInputIds = [];
    if (melodyInputBar) {
      melodyInputBar.hidden = true;
      melodyInputBar.classList.remove('is-correct', 'is-wrong');
    }
    answerAreaEl.innerHTML = '';

    switchView('setup');
    renderSetupState();
    focusAfterViewSwitch(rangePickerTrigger || btnOpenGuide);
  }

  // 이벤트 연결: 바딩이 콤보상자 바깥 클릭 시 열려 있는 패널 닫기
  document.addEventListener('click', function (ev) {
    if (setupView.hidden) {
      return;
    }
    const clickedInsidePicker = disclosurePickers.some(function (picker) {
      return picker && picker.contains(ev.target);
    });
    if (!clickedInsidePicker) {
      closeAllPickers(null, false);
    }
  });

  // 이벤트 연결: 문제 유형 라디오버튼 (단음 문제 / 화음 문제 / 챌린지 모드)
  [radioCategorySingle, radioCategoryChord, radioCategoryChallenge].forEach(function (radio) {
    if (!radio) {
      return;
    }
    radio.addEventListener('change', function () {
      if (!radio.checked) {
        return;
      }
      closeAllPickers(null, false);
      const nextCategory =
        radio.value === 'chord' ? 'chord' : radio.value === 'challenge' ? 'challenge' : 'single';
      settings.modeCategory = nextCategory;
      settings.mode = lastModeByCategory[nextCategory];
      renderSetupState();
    });
  });

  // 이벤트 연결: 사용방법 및 앱 소개 / 게임 시작 / 재생 / 종료 / 재시작
  btnOpenGuide.addEventListener('click', openGuide);
  if (btnCloseGuideTop) {
    btnCloseGuideTop.addEventListener('click', closeGuide);
  }
  btnCloseGuide.addEventListener('click', closeGuide);
  btnStartGame.addEventListener('click', startGame);

  btnReplay.addEventListener('click', function () {
    if (!isTransitioning && !isChallengeHardMode()) {
      playCurrentQuestionAudio('simultaneous', {
        delayMs: AUDIO_BUTTON_DELAY_MS,
      });
    }
  });

  btnReference.addEventListener('click', function () {
    if (!isTransitioning && !isChallengeHardMode()) {
      playReferenceNote({
        delayMs: AUDIO_BUTTON_DELAY_MS,
      });
    }
  });

  btnScale.addEventListener('click', function () {
    if (!isTransitioning && !isChallengeHardMode()) {
      playCurrentScale({
        delayMs: AUDIO_BUTTON_DELAY_MS,
      });
    }
  });

  btnArpeggio.addEventListener('click', function () {
    if (!isTransitioning && !isChallengeHardMode()) {
      playCurrentQuestionAudio('arpeggio', {
        delayMs: AUDIO_BUTTON_DELAY_MS,
      });
    }
  });

  if (btnMelodyBackspace) {
    btnMelodyBackspace.addEventListener('click', handleMelodyBackspace);
  }

  if (btnQuizBack) {
    btnQuizBack.addEventListener('click', returnToSetup);
  }
  btnQuitQuiz.addEventListener('click', returnToSetup);
  if (btnChallengeNext) {
    btnChallengeNext.addEventListener('click', function () {
      if (challengePrimaryAction === 'retry') {
        startGame();
        return;
      }
      if (!challengeState) {
        returnToSetup();
        return;
      }
      startChallengeStage(challengeState.stageIndex + 1);
    });
  }
  if (btnChallengeBackSetup) {
    btnChallengeBackSetup.addEventListener('click', returnToSetup);
  }
  if (btnRetrySameTop) {
    btnRetrySameTop.addEventListener('click', startGame);
  }
  if (btnBackSetupTop) {
    btnBackSetupTop.addEventListener('click', returnToSetup);
  }
  btnRetrySame.addEventListener('click', startGame);
  btnBackSetup.addEventListener('click', returnToSetup);

  // 이벤트 연결: 결과 화면 복습 필터
  btnFilterAll.addEventListener('click', function () {
    if (reviewFilter === 'all') {
      return;
    }
    AudioEngine.stop();
    reviewFilter = 'all';
    renderReviewList();
    const totalCount = currentSession ? currentSession.questionHistory.length : settings.totalQuestions;
    resultStatusEl.textContent = '전체 ' + totalCount + '문항 복습 목록을 표시합니다.';
  });

  btnFilterWrong.addEventListener('click', function () {
    if (reviewFilter === 'wrong') {
      return;
    }
    AudioEngine.stop();
    reviewFilter = 'wrong';
    renderReviewList();
    const wrongCount = currentSession ? Engine.getSessionSummary(currentSession).wrongCount : 0;
    resultStatusEl.textContent =
      wrongCount > 0
        ? '오답 ' + wrongCount + '문항만 모아 표시합니다.'
        : '틀린 문항이 없습니다.';
  });

  // 로컬 서버 실행 시 생존 신호·자동 종료·수동 종료 버튼 연동
  function stopLocalHeartbeat() {
    if (heartbeatTimer !== null) {
      window.clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
  }

  function sendClosingBeacon() {
    if (!localServerActive || closingSent) {
      return;
    }
    closingSent = true;
    stopLocalHeartbeat();
    try {
      if (navigator.sendBeacon) {
        navigator.sendBeacon('/closing', '');
      } else {
        fetch('/closing', { method: 'POST', keepalive: true }).catch(function () {});
      }
    } catch (_err) {
      // 무시
    }
  }

  function initLocalServerBridge() {
    const loc = window.location;
    if (!loc || (loc.protocol !== 'http:' && loc.protocol !== 'https:')) {
      return;
    }
    const host = loc.hostname;
    if (host !== '127.0.0.1' && host !== 'localhost') {
      return;
    }

    fetch('/health', { cache: 'no-store' })
      .then(function (res) {
        if (!res.ok) {
          return null;
        }
        return res.json();
      })
      .then(function (data) {
        if (!data || data.app !== 'mwonde-eumgam') {
          return;
        }
        localServerActive = true;
        btnShutdownServer.hidden = false;

        heartbeatTimer = window.setInterval(function () {
          if (!localServerActive) {
            return;
          }
          fetch('/heartbeat', { method: 'POST', cache: 'no-store' }).catch(function () {});
        }, 10000);

        window.addEventListener('pagehide', sendClosingBeacon);
        window.addEventListener('beforeunload', sendClosingBeacon);
      })
      .catch(function () {
        // 정적 웹 서버 환경이면 로컬 종료 버튼 비노출 유지
      });
  }

  btnShutdownServer.addEventListener('click', function () {
    if (!localServerActive) {
      return;
    }
    clearTimers();
    cancelBackgroundPreload();
    AudioEngine.stop();
    AudioEngine.stopSfx();
    localServerActive = false;
    closingSent = true;
    stopLocalHeartbeat();

    btnShutdownServer.disabled = true;
    shutdownStatusEl.hidden = false;
    shutdownStatusEl.textContent = '로컬 서버를 종료했습니다. 이제 브라우저 창을 닫으셔도 됩니다.';

    fetch('/shutdown', { method: 'POST', keepalive: true }).catch(function () {});
  });

  // 하단 문의 메일 주소 동적 조합 및 클립보드 복사 (무단 수집 방지)
  function buildContactAddress() {
    const localPart = [112, 108, 117, 115, 107, 121, 109];
    const sep = [64];
    const domainPart = [110, 97, 118, 101, 114, 46, 99, 111, 109];
    return String.fromCharCode.apply(null, localPart.concat(sep, domainPart));
  }

  function showCopyEmailStatus(message) {
    if (!copyEmailStatusEl) {
      return;
    }
    if (copyStatusTimer !== null) {
      window.clearTimeout(copyStatusTimer);
      copyStatusTimer = null;
    }
    copyEmailStatusEl.hidden = false;
    copyEmailStatusEl.textContent = '';
    window.requestAnimationFrame(function () {
      copyEmailStatusEl.textContent = message;
    });
    copyStatusTimer = window.setTimeout(function () {
      copyStatusTimer = null;
      copyEmailStatusEl.textContent = '';
      copyEmailStatusEl.hidden = true;
    }, 4500);
  }

  function copyTextFallback(text) {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.setAttribute('aria-hidden', 'true');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.left = '-9999px';
    textarea.style.fontSize = '16px';
    document.body.appendChild(textarea);
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    let copied = false;
    try {
      copied = document.execCommand('copy');
    } catch (_err) {
      copied = false;
    }
    document.body.removeChild(textarea);
    return copied;
  }

  if (btnCopyEmail) {
    btnCopyEmail.addEventListener('click', function () {
      const address = buildContactAddress();
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        navigator.clipboard
          .writeText(address)
          .then(function () {
            showCopyEmailStatus('메일 주소가 클립보드에 복사되었습니다.');
          })
          .catch(function () {
            if (copyTextFallback(address)) {
              showCopyEmailStatus('메일 주소가 클립보드에 복사되었습니다.');
            } else {
              showCopyEmailStatus('자동 복사에 실패했습니다. 브라우저 권한을 확인해 주세요.');
            }
          });
      } else if (copyTextFallback(address)) {
        showCopyEmailStatus('메일 주소가 클립보드에 복사되었습니다.');
      } else {
        showCopyEmailStatus('자동 복사에 실패했습니다. 브라우저 권한을 확인해 주세요.');
      }
    });
  }

  // 데스크톱 키보드 단축키 (Esc: 설명·소개 닫기, R: 다시 듣기, C: 기준음 듣기, S: 스케일 듣기, A: 펼침화음 듣기)
  document.addEventListener('keydown', function (ev) {
    if (appsView && !appsView.hidden && ev.key === 'Escape') {
      ev.preventDefault();
      closeAppsView({ updateHash: true });
      return;
    }
    if (!guideView.hidden && ev.key === 'Escape') {
      ev.preventDefault();
      closeGuide();
      return;
    }
    if (!setupView.hidden && ev.key === 'Escape') {
      const openPicker = disclosurePickers.find(function (picker) {
        return picker && picker.isOpen();
      });
      if (openPicker) {
        ev.preventDefault();
        openPicker.setOpen(false, true);
        return;
      }
    }
    if (quizView.hidden || isTransitioning) {
      return;
    }
    if (ev.metaKey || ev.ctrlKey || ev.altKey) {
      return;
    }
    if (ev.key === 'Backspace' && melodyInputBar && !melodyInputBar.hidden) {
      ev.preventDefault();
      handleMelodyBackspace();
      return;
    }
    if (isChallengeHardMode()) {
      return;
    }
    const key = ev.key.toLowerCase();
    if (key === 'r') {
      ev.preventDefault();
      playCurrentQuestionAudio('simultaneous');
    } else if (key === 'c' && !btnReference.hidden) {
      ev.preventDefault();
      playReferenceNote();
    } else if (key === 's' && !btnScale.hidden) {
      ev.preventDefault();
      playCurrentScale();
    } else if (key === 'a' && !btnArpeggio.hidden) {
      ev.preventDefault();
      playCurrentQuestionAudio('arpeggio');
    }
  });

  if (btnSolgaeApps) {
    btnSolgaeApps.addEventListener('click', function () {
      openAppsView({ fromGuide: false, updateHash: true, moveFocus: true });
    });
  }

  function syncAppsRouteFromHash(moveFocus) {
    const isAppsHash = (window.location.hash || '').trim().toLowerCase() === '#apps';
    if (isAppsHash) {
      if (appsView && appsView.hidden) {
        openAppsView({ fromGuide: false, updateHash: false, moveFocus: moveFocus });
      }
    } else if (appsView && !appsView.hidden) {
      closeAppsView({ updateHash: false });
    }
  }

  window.addEventListener('hashchange', function () {
    syncAppsRouteFromHash(true);
  });
  window.addEventListener('popstate', function () {
    syncAppsRouteFromHash(true);
  });

  // 초기화
  renderSetupState();
  initLocalServerBridge();
  syncAppsRouteFromHash(false);
})();
