/*
 * 뭔데음감 UI 컨트롤러 (app.js)
 * - 설정 화면, 1~20번 문제 풀이 게임 루프, 20문항 복습 리스트 및 문항별 소리 다시 듣기
 * - 로컬 서버 실행 시 하트비트·닫힘 감지·수동 프로그램 종료 연동 (정적 웹 호스팅에서는 자동 비활성)
 * - macOS/iOS 보이스오버 접근성 규칙 준수 (라디오 카드 클릭 위임, hidden 연동, live 상태 안내)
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
  const quizView = document.getElementById('quiz-view');
  const resultView = document.getElementById('result-view');

  const setupHeading = document.getElementById('setup-heading');
  const presetButtons = Array.from(document.querySelectorAll('.preset-btn'));
  const minNoteValueEl = document.getElementById('min-note-value');
  const maxNoteValueEl = document.getElementById('max-note-value');
  const btnMinDown = document.getElementById('btn-min-down');
  const btnMinUp = document.getElementById('btn-min-up');
  const btnMaxDown = document.getElementById('btn-max-down');
  const btnMaxUp = document.getElementById('btn-max-up');
  const setupLiveEl = document.getElementById('setup-live');

  const rangeErrorBox = document.getElementById('range-error-box');
  const rangeErrorText = document.getElementById('range-error-text');
  const btnFixRange = document.getElementById('btn-fix-range');

  const radioCards = Array.from(document.querySelectorAll('.option-card[data-radio-card]'));
  const keyRadios = Array.from(document.querySelectorAll('input[name="keyRange"]'));
  const modeRadios = Array.from(document.querySelectorAll('input[name="quizMode"]'));

  const settingsSummaryEl = document.getElementById('settings-summary');
  const btnStartGame = document.getElementById('btn-start-game');

  const quizHeading = document.getElementById('quiz-heading');
  const quizProgressText = document.getElementById('quiz-progress-text');
  const quizTypeBadge = document.getElementById('quiz-type-badge');
  const progressFill = document.getElementById('progress-fill');
  const btnReplay = document.getElementById('btn-replay');
  const btnArpeggio = document.getElementById('btn-arpeggio');
  const quizStatusEl = document.getElementById('quiz-status');
  const answerAreaEl = document.getElementById('answer-area');
  const btnQuitQuiz = document.getElementById('btn-quit-quiz');

  const resultHeading = document.getElementById('result-heading');
  const resultScoreText = document.getElementById('result-score-text');
  const resultDetailText = document.getElementById('result-detail-text');
  const resultSettingsText = document.getElementById('result-settings-text');
  const btnRetrySame = document.getElementById('btn-retry-same');
  const btnBackSetup = document.getElementById('btn-back-setup');

  const btnFilterAll = document.getElementById('btn-filter-all');
  const btnFilterWrong = document.getElementById('btn-filter-wrong');
  const resultStatusEl = document.getElementById('result-status');
  const reviewEmptyNote = document.getElementById('review-empty-note');
  const reviewListEl = document.getElementById('review-list');

  const btnShutdownServer = document.getElementById('btn-shutdown-server');
  const shutdownStatusEl = document.getElementById('shutdown-status');

  // 앱 상태
  const settings = {
    minNote: Engine.DEFAULT_SETTINGS.minNote,
    maxNote: Engine.DEFAULT_SETTINGS.maxNote,
    includeAccidentals: Engine.DEFAULT_SETTINGS.includeAccidentals,
    mode: Engine.DEFAULT_SETTINGS.mode,
    totalQuestions: Engine.DEFAULT_SETTINGS.totalQuestions,
  };

  let lastSuggestedSettings = null;
  let currentSession = null;
  let isTransitioning = false;
  let advanceTimer = null;
  let autoPlayTimer = null;
  let reviewFilter = 'all'; // 'all' | 'wrong'
  let activeReviewButton = null;

  // 로컬 서버 연동 상태 (로컬 실행기에서만 활성화)
  let localServerActive = false;
  let heartbeatTimer = null;
  let closingSent = false;

  function clearTimers() {
    if (advanceTimer !== null) {
      window.clearTimeout(advanceTimer);
      advanceTimer = null;
    }
    if (autoPlayTimer !== null) {
      window.clearTimeout(autoPlayTimer);
      autoPlayTimer = null;
    }
  }

  function announceSetup(message) {
    setupLiveEl.textContent = '';
    window.requestAnimationFrame(function () {
      setupLiveEl.textContent = message;
    });
  }

  function getBoundaryList() {
    return Engine.getSelectableBoundaryNotes(settings.includeAccidentals);
  }

  function findClosestBoundaryIndex(list, noteName) {
    const targetMidi = Engine.noteNameToMidi(noteName);
    if (targetMidi === null || list.length === 0) {
      return 0;
    }
    let bestIdx = 0;
    let bestDist = Math.abs(list[0].midi - targetMidi);
    for (let i = 1; i < list.length; i += 1) {
      const dist = Math.abs(list[i].midi - targetMidi);
      if (dist < bestDist) {
        bestIdx = i;
        bestDist = dist;
      }
    }
    return bestIdx;
  }

  function snapRangeToBoundaryList() {
    const list = getBoundaryList();
    if (list.length === 0) {
      return;
    }
    const minIdx = findClosestBoundaryIndex(list, settings.minNote);
    const maxIdx = findClosestBoundaryIndex(list, settings.maxNote);
    settings.minNote = list[minIdx].note;
    settings.maxNote = list[maxIdx].note;
  }

  function syncOptionCardStyles() {
    radioCards.forEach(function (card) {
      const input = card.querySelector('input[type="radio"]');
      if (input) {
        card.classList.toggle('is-selected', Boolean(input.checked));
      }
    });
  }

  function syncPresetButtons() {
    presetButtons.forEach(function (btn) {
      const pMin = btn.getAttribute('data-preset-min');
      const pMax = btn.getAttribute('data-preset-max');
      const isActive = settings.minNote === pMin && settings.maxNote === pMax;
      btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
    });
  }

  function renderSetupState() {
    const list = getBoundaryList();
    const minIdx = findClosestBoundaryIndex(list, settings.minNote);
    const maxIdx = findClosestBoundaryIndex(list, settings.maxNote);

    const minItem = list[minIdx];
    const maxItem = list[maxIdx];

    minNoteValueEl.textContent = '시작 음: ' + (minItem ? minItem.display : settings.minNote);
    maxNoteValueEl.textContent = '끝 음: ' + (maxItem ? maxItem.display : settings.maxNote);

    btnMinDown.disabled = minIdx <= 0;
    btnMinUp.disabled = minIdx >= list.length - 1;
    btnMaxDown.disabled = maxIdx <= 0;
    btnMaxUp.disabled = maxIdx >= list.length - 1;

    syncPresetButtons();
    syncOptionCardStyles();

    settingsSummaryEl.textContent = Engine.describeSettings(settings);

    const check = Engine.validateSettings(settings);
    if (!check.valid) {
      lastSuggestedSettings = check.suggestedSettings || null;
      rangeErrorText.textContent = check.message;
      rangeErrorBox.hidden = false;
      btnFixRange.hidden = !lastSuggestedSettings;
      btnStartGame.disabled = true;
    } else {
      lastSuggestedSettings = null;
      rangeErrorText.textContent = '';
      rangeErrorBox.hidden = true;
      btnStartGame.disabled = false;
    }
  }

  function stepNote(which, delta) {
    const list = getBoundaryList();
    if (list.length === 0) {
      return;
    }
    const currentNote = which === 'min' ? settings.minNote : settings.maxNote;
    const currentIdx = findClosestBoundaryIndex(list, currentNote);
    const nextIdx = Math.max(0, Math.min(list.length - 1, currentIdx + delta));
    const nextItem = list[nextIdx];

    if (which === 'min') {
      settings.minNote = nextItem.note;
      announceSetup('시작 음 ' + nextItem.spoken);
    } else {
      settings.maxNote = nextItem.note;
      announceSetup('끝 음 ' + nextItem.spoken);
    }
    renderSetupState();
  }

  function switchView(viewName) {
    setupView.hidden = viewName !== 'setup';
    quizView.hidden = viewName !== 'quiz';
    resultView.hidden = viewName !== 'result';
  }

  function setQuizStatus(kind, message) {
    quizStatusEl.classList.remove('is-correct', 'is-wrong');
    if (kind === 'correct') {
      quizStatusEl.classList.add('is-correct');
    } else if (kind === 'wrong') {
      quizStatusEl.classList.add('is-wrong');
    }
    quizStatusEl.textContent = message;
  }

  function playCurrentQuestionAudio(mode) {
    if (!currentSession || currentSession.isFinished) {
      return;
    }
    const question = Engine.getCurrentQuestion(currentSession);
    if (!question) {
      return;
    }
    AudioEngine.unlock();
    AudioEngine.playNotes(question.targetNotes, {
      mode: mode === 'arpeggio' ? 'arpeggio' : 'simultaneous',
    });
  }

  function renderAnswerButtons(question) {
    answerAreaEl.innerHTML = '';

    if (question.type === 'single') {
      const choices = Engine.getSingleNoteChoices(currentSession.settings.includeAccidentals);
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
          handleAnswerClick(choice.id, btn);
        });
        grid.appendChild(btn);
      });

      answerAreaEl.appendChild(grid);
    } else {
      const list = document.createElement('div');
      list.className = 'chord-list';
      list.setAttribute('role', 'presentation');

      (question.options || []).forEach(function (opt) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'chord-btn';
        btn.setAttribute('data-answer-id', opt.id);
        btn.setAttribute('aria-label', opt.spoken);

        const labelSpan = document.createElement('span');
        labelSpan.setAttribute('aria-hidden', 'true');
        labelSpan.textContent = opt.label;

        btn.appendChild(labelSpan);
        btn.addEventListener('click', function () {
          handleAnswerClick(opt.id, btn);
        });
        list.appendChild(btn);
      });

      answerAreaEl.appendChild(list);
    }
  }

  function renderCurrentQuestion(shouldAutoPlay) {
    if (!currentSession || currentSession.isFinished) {
      showResultScreen();
      return;
    }

    clearTimers();
    isTransitioning = false;

    const question = Engine.getCurrentQuestion(currentSession);
    const summary = Engine.getSessionSummary(currentSession);

    quizHeading.textContent = question.index + '번 문제';
    quizProgressText.textContent =
      question.index +
      ' / ' +
      summary.totalQuestions +
      '문제 · 점수 ' +
      summary.totalScore +
      '점 · 정답 ' +
      summary.correctCount +
      '개';

    quizTypeBadge.textContent = question.type === 'chord' ? '화음 문제' : '단음 문제';
    progressFill.style.width = Math.round((question.index / summary.totalQuestions) * 100) + '%';

    btnReplay.disabled = false;
    btnArpeggio.hidden = question.type !== 'chord';
    btnArpeggio.disabled = false;

    setQuizStatus(
      'idle',
      question.type === 'chord'
        ? question.index + '번 화음 문제입니다. 소리를 듣고 알맞은 화음을 선택해 주세요.'
        : question.index + '번 단음 문제입니다. 소리를 듣고 알맞은 음 이름을 선택해 주세요.'
    );

    renderAnswerButtons(question);
    btnReplay.focus();

    if (shouldAutoPlay) {
      autoPlayTimer = window.setTimeout(function () {
        autoPlayTimer = null;
        playCurrentQuestionAudio('simultaneous');
      }, 180);
    }
  }

  function handleAnswerClick(answerId, clickedButton) {
    if (!currentSession || currentSession.isFinished || isTransitioning) {
      return;
    }

    clearTimers();
    isTransitioning = true;

    const result = Engine.submitAnswer(currentSession, answerId);
    if (!result) {
      isTransitioning = false;
      return;
    }

    // 답안 및 재생 버튼 일시 잠금 (연속 터치 충돌 방지)
    btnReplay.disabled = true;
    btnArpeggio.disabled = true;
    const allButtons = Array.from(answerAreaEl.querySelectorAll('button'));
    allButtons.forEach(function (btn) {
      btn.disabled = true;
      if (btn.getAttribute('data-answer-id') === result.question.correctAnswerId) {
        btn.classList.add('is-correct');
      }
    });

    if (result.isCorrect) {
      clickedButton.classList.add('is-correct');
      AudioEngine.playCorrectSfx({ stopNotes: true });
      setQuizStatus('correct', '정답입니다! ' + result.question.correctAnswer);
    } else {
      clickedButton.classList.add('is-wrong');
      AudioEngine.playWrongSfx({ stopNotes: true });
      setQuizStatus('wrong', '오답입니다. 정답은 ' + result.question.correctAnswer + '입니다.');
    }

    // 점수 현황 즉시 갱신
    quizProgressText.textContent =
      result.question.index +
      ' / ' +
      result.summary.totalQuestions +
      '문제 · 점수 ' +
      result.summary.totalScore +
      '점 · 정답 ' +
      result.summary.correctCount +
      '개';

    const delayMs = result.isCorrect ? 1150 : 2100;
    advanceTimer = window.setTimeout(function () {
      advanceTimer = null;
      if (!currentSession) {
        return;
      }
      if (result.hasNext) {
        renderCurrentQuestion(true);
      } else {
        showResultScreen();
      }
    }, delayMs);
  }

  function clearActiveReviewButton() {
    if (activeReviewButton) {
      activeReviewButton.classList.remove('is-playing');
      activeReviewButton = null;
    }
  }

  function playReviewQuestion(question, mode, triggerBtn) {
    AudioEngine.unlock();
    clearActiveReviewButton();

    if (triggerBtn) {
      triggerBtn.classList.add('is-playing');
      activeReviewButton = triggerBtn;
    }

    const modeLabel = mode === 'arpeggio' ? '펼침화음' : '소리';
    resultStatusEl.textContent =
      question.index + '번 문제(' + question.correctAnswer + ') ' + modeLabel + '을(를) 재생합니다.';

    AudioEngine.playNotes(question.targetNotes, {
      mode: mode === 'arpeggio' ? 'arpeggio' : 'simultaneous',
      onEnd: function () {
        if (activeReviewButton === triggerBtn) {
          clearActiveReviewButton();
        }
      },
    });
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
      title.textContent = q.index + '번 문제 · ' + (q.type === 'chord' ? '화음' : '단음');

      const badge = document.createElement('span');
      badge.className = q.isCorrect ? 'review-badge review-badge--correct' : 'review-badge review-badge--wrong';
      badge.textContent = q.isCorrect ? '정답 (+' + q.scoreEarned + '점)' : '오답';

      head.appendChild(title);
      head.appendChild(badge);

      const body = document.createElement('div');
      body.className = 'review-item-body';
      body.setAttribute('role', 'presentation');

      const answerLine = document.createElement('p');
      answerLine.className = 'review-line';
      answerLine.textContent =
        '출제 정답: ' + q.correctAnswer + ' · 내가 선택한 답: ' + (q.userAnswer || '미선택');

      body.appendChild(answerLine);

      const actions = document.createElement('div');
      actions.className = 'review-item-actions';
      actions.setAttribute('role', 'presentation');

      const replayBtn = document.createElement('button');
      replayBtn.type = 'button';
      replayBtn.className = 'review-play-btn';
      replayBtn.textContent = '다시 듣기';
      replayBtn.setAttribute(
        'aria-label',
        q.index + '번 다시 듣기, ' + (q.correctAnswerSpoken || q.correctAnswer)
      );
      replayBtn.addEventListener('click', function () {
        playReviewQuestion(q, 'simultaneous', replayBtn);
      });
      actions.appendChild(replayBtn);

      if (q.type === 'chord') {
        const arpBtn = document.createElement('button');
        arpBtn.type = 'button';
        arpBtn.className = 'review-play-btn';
        arpBtn.textContent = '펼침화음 듣기';
        arpBtn.setAttribute(
          'aria-label',
          q.index + '번 펼침화음 듣기, ' + (q.correctAnswerSpoken || q.correctAnswer)
        );
        arpBtn.addEventListener('click', function () {
          playReviewQuestion(q, 'arpeggio', arpBtn);
        });
        actions.appendChild(arpBtn);
      }

      li.appendChild(head);
      li.appendChild(body);
      li.appendChild(actions);
      reviewListEl.appendChild(li);
    });
  }

  function showResultScreen() {
    clearTimers();
    AudioEngine.stop();
    clearActiveReviewButton();
    isTransitioning = false;
    reviewFilter = 'all';

    const summary = currentSession ? Engine.getSessionSummary(currentSession) : null;
    if (summary) {
      resultScoreText.textContent = summary.totalScore + '점 / ' + summary.maxScore + '점';
      resultDetailText.textContent =
        '총 ' + summary.totalQuestions + '문제 중 ' + summary.correctCount + '문제를 맞혔습니다.';
      resultSettingsText.textContent = Engine.describeSettings(currentSession.settings);
    }

    resultStatusEl.textContent = '각 문항의 다시 듣기를 눌러 헷갈렸던 음을 복습해 보세요.';
    renderReviewList();

    switchView('result');
    resultHeading.focus();
  }

  function startGame() {
    AudioEngine.unlock();

    const check = Engine.validateSettings(settings);
    if (!check.valid) {
      renderSetupState();
      if (!btnFixRange.hidden) {
        btnFixRange.focus();
      }
      return;
    }

    clearTimers();
    AudioEngine.stop();
    AudioEngine.stopSfx();
    clearActiveReviewButton();

    currentSession = Engine.createQuizSession(settings);

    // 20문제에 필요한 피아노 샘플 미리 디코딩
    const allMidis = [];
    currentSession.questionHistory.forEach(function (q) {
      q.targetNotes.forEach(function (m) {
        allMidis.push(m);
      });
    });
    AudioEngine.preload(allMidis);

    switchView('quiz');
    renderCurrentQuestion(true);
  }

  function returnToSetup() {
    clearTimers();
    AudioEngine.stop();
    AudioEngine.stopSfx();
    clearActiveReviewButton();
    isTransitioning = false;
    currentSession = null;

    switchView('setup');
    renderSetupState();
    setupHeading.focus();
  }

  // 이벤트 연결: 프리셋 버튼
  presetButtons.forEach(function (btn) {
    btn.addEventListener('click', function () {
      const pMin = btn.getAttribute('data-preset-min');
      const pMax = btn.getAttribute('data-preset-max');
      if (pMin && pMax) {
        settings.minNote = pMin;
        settings.maxNote = pMax;
        renderSetupState();
        announceSetup('음역 구간 ' + pMin + '부터 ' + pMax + '까지 선택됨');
      }
    });
  });

  // 이벤트 연결: 음역 스텝 버튼
  btnMinDown.addEventListener('click', function () {
    stepNote('min', -1);
  });
  btnMinUp.addEventListener('click', function () {
    stepNote('min', 1);
  });
  btnMaxDown.addEventListener('click', function () {
    stepNote('max', -1);
  });
  btnMaxUp.addEventListener('click', function () {
    stepNote('max', 1);
  });

  // 이벤트 연결: 권장 음역 보정 버튼
  btnFixRange.addEventListener('click', function () {
    if (!lastSuggestedSettings) {
      return;
    }
    settings.minNote = lastSuggestedSettings.minNote;
    settings.maxNote = lastSuggestedSettings.maxNote;
    renderSetupState();
    announceSetup('권장 음역 ' + settings.minNote + '부터 ' + settings.maxNote + '로 보정되었습니다.');
    btnStartGame.focus();
  });

  // 이벤트 연결: 라디오 옵션 카드 클릭 위임 (보이스오버 중복 낭독 방지 + 마우스/터치 편의)
  radioCards.forEach(function (card) {
    card.addEventListener('click', function (ev) {
      const input = card.querySelector('input[type="radio"]');
      if (!input || ev.target === input) {
        return;
      }
      input.checked = true;
      input.focus();
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
  });

  keyRadios.forEach(function (radio) {
    radio.addEventListener('change', function () {
      if (!radio.checked) {
        return;
      }
      settings.includeAccidentals = radio.value === 'all';
      snapRangeToBoundaryList();
      renderSetupState();
    });
  });

  modeRadios.forEach(function (radio) {
    radio.addEventListener('change', function () {
      if (!radio.checked) {
        return;
      }
      settings.mode = radio.value;
      renderSetupState();
    });
  });

  // 이벤트 연결: 게임 시작 / 재생 / 종료 / 재시작
  btnStartGame.addEventListener('click', startGame);

  btnReplay.addEventListener('click', function () {
    if (!isTransitioning) {
      playCurrentQuestionAudio('simultaneous');
    }
  });

  btnArpeggio.addEventListener('click', function () {
    if (!isTransitioning) {
      playCurrentQuestionAudio('arpeggio');
    }
  });

  btnQuitQuiz.addEventListener('click', returnToSetup);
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
    resultStatusEl.textContent = '전체 20문항 복습 목록을 표시합니다.';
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

  // 데스크톱 키보드 단축키 (R: 다시 듣기, A: 펼침화음 듣기)
  document.addEventListener('keydown', function (ev) {
    if (quizView.hidden || isTransitioning) {
      return;
    }
    if (ev.metaKey || ev.ctrlKey || ev.altKey) {
      return;
    }
    const key = ev.key.toLowerCase();
    if (key === 'r') {
      ev.preventDefault();
      playCurrentQuestionAudio('simultaneous');
    } else if (key === 'a' && !btnArpeggio.hidden) {
      ev.preventDefault();
      playCurrentQuestionAudio('arpeggio');
    }
  });

  // 초기화
  renderSetupState();
  initLocalServerBridge();
})();
