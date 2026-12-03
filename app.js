// --- STATE MANAGEMENT ---
let allQuestions = [];
let filteredQuestions = [];
let currentIndex = 0;

let selectedOption = null;     // Currently highlighted option in the bottom dock
let userPlacements = {};       // { targetId: ["Option 1", "Option 2"] }
let isChecked = false;         // Whether the current question has been graded
let filterMode = 'all';        // 'all' | 'weak' | 'unseen' | 'bookmarked'

// 1. Per-question cumulative stats: { [qId]: { attempts, correct, streak, targetHits, targetTotal } }
let questionStats = JSON.parse(localStorage.getItem('pmp_stats_v2') || '{}');

// 2. Past Completed Rounds History: [ { roundNum, date, answered, correct, passRate, targetHits, targetTotal, targetRate } ]
let roundHistory = JSON.parse(localStorage.getItem('pmp_round_history') || '[]');

// 3. Current Active Round Tracker
let currentRound = JSON.parse(localStorage.getItem('pmp_current_round') || 'null') || createFreshRound(roundHistory.length + 1);

// 4. Bookmarked Questions AND Starred Individual Concepts/Targets ("qId:targetId", e.g., "19:t5")
let bookmarkedIds = JSON.parse(localStorage.getItem('pmp_bookmarks') || '[]');
let starredConcepts = JSON.parse(localStorage.getItem('pmp_starred_concepts') || '[]');

let savedQuestionId = parseInt(localStorage.getItem('pmp_last_q') || '1', 10);

function createFreshRound(roundNum) {
  return {
    roundNum: roundNum,
    startedAt: new Date().toISOString(),
    results: {}
  };
}

// --- INITIALIZATION ---
document.addEventListener('DOMContentLoaded', async () => {
  await loadQuestions();
  updateTopStatsUI();
  applyFilter('all', savedQuestionId);
  setupEventListeners();
});

async function loadQuestions() {
  const cacheBuster = '?t=' + Date.now();

  try {
    const resMd = await fetch('questions.md' + cacheBuster, { cache: 'no-store' });
    if (resMd.ok) {
      const mdText = await resMd.text();
      const parsed = parseMarkdownToJSON(mdText);
      if (parsed.length > 0) {
        allQuestions = parsed;
        return;
      }
    }

    const resJson = await fetch('questions.json' + cacheBuster, { cache: 'no-store' });
    if (resJson.ok) {
      allQuestions = await resJson.json();
      return;
    }

    document.getElementById('scenario-text').textContent =
      'Could not find questions.md or questions.json in your repository.';
  } catch (err) {
    console.error('Error loading questions:', err);
    document.getElementById('scenario-text').textContent =
      'Error loading questions. Ensure questions.md is in the same folder.';
  }
}

// Smart helper: splits a mapping string into an array of options
function extractMappedAnswers(rawAnswerStr, validOptions) {
  if (!rawAnswerStr) return [];
  const trimmed = rawAnswerStr.trim();

  if (validOptions.includes(trimmed)) {
    return [trimmed];
  }

  const matched = [];
  let remaining = trimmed;

  const sortedOpts = [...validOptions].sort((a, b) => b.length - a.length);
  sortedOpts.forEach(opt => {
    if (remaining.includes(opt)) {
      matched.push(opt);
      remaining = remaining.replace(opt, '');
    }
  });

  if (matched.length > 0) return matched;

  return trimmed.split(',').map(s => s.trim()).filter(Boolean);
}

function getTargetExpectedAnswers(target, validOptions = []) {
  if (Array.isArray(target.answers) && target.answers.length > 0) {
    return target.answers;
  }
  if (typeof target.answer === 'string' && target.answer.trim()) {
    return extractMappedAnswers(target.answer, validOptions);
  }
  return [];
}

// --- BUILT-IN MARKDOWN TO JSON PARSER ---
function parseMarkdownToJSON(mdText) {
  const blocks = mdText.split(/^##\s+Question\s+(\d+)/m);
  const questions = [];

  for (let i = 1; i < blocks.length; i += 2) {
    const id = parseInt(blocks[i].trim(), 10);
    const content = blocks[i + 1].replace(/---\s*$/, '').trim();

    const sectionParts = content.split(/^###\s+/m);
    const sections = {};
    sectionParts.forEach(part => {
      if (!part.trim()) return;
      const lines = part.split(/\r?\n/);
      const header = lines[0].trim();
      sections[header] = lines.slice(1).join('\n').trim();
    });

    const scenario = sections['Scenario / Question Prompt'] || '';
    const options = (sections['Draggable Options'] || '')
      .split(/\r?\n/)
      .map(l => l.replace(/^[\*\-]\s+/, '').trim())
      .filter(Boolean);

    const answersMap = {};
    (sections['Correct Answer Mapping'] || '').split(/\r?\n/).forEach(line => {
      const match = line.trim().match(/^[\*\-]\s+\*\*(.*?)\*\*\s*->\s*(.*)/);
      if (match) {
        const key = match[1].trim().replace(/:$/, '');
        const rawVal = match[2].trim();
        answersMap[key] = extractMappedAnswers(rawVal, options);
      }
    });

    let type = 'matching';
    const targets = [];
    let tIdx = 1;

    (sections['Drop Targets'] || '').split(/\r?\n/).forEach(line => {
      const match = line.trim().match(/^[\*\-]\s+\*\*(.*?)\*\*(.*)/);
      if (match) {
        const label = match[1].trim().replace(/:$/, '');
        const prompt = match[2].trim().replace(/^:\s*/, '');
        const expectedArr = answersMap[label] || [];

        if (label.toLowerCase().startsWith('step')) type = 'ordering';
        if (expectedArr.length > 1) type = 'categorization';

        targets.push({
          id: `t${tIdx++}`,
          label,
          prompt,
          answer: expectedArr.join(', '),
          answers: expectedArr
        });
      }
    });

    const explanation = sections['Explanation'] || '';
    questions.push({ id, type, scenario, options, targets, explanation });
  }
  return questions;
}

// --- STARRED CONCEPTS & BOOKMARK HELPERS ---
function isConceptStarred(qId, targetId) {
  return starredConcepts.includes(`${qId}:${targetId}`);
}

function hasAnyStarredConceptInQuestion(qId) {
  const prefix = `${qId}:`;
  return starredConcepts.some(key => key.startsWith(prefix));
}

function isQuestionInSavedFilter(qId) {
  return bookmarkedIds.includes(qId) || hasAnyStarredConceptInQuestion(qId);
}

function getSavedQuestionsCount() {
  return allQuestions.filter(q => isQuestionInSavedFilter(q.id)).length;
}

window.toggleConceptStar = function(qId, targetId) {
  const key = `${qId}:${targetId}`;
  if (starredConcepts.includes(key)) {
    starredConcepts = starredConcepts.filter(k => k !== key);
  } else {
    starredConcepts.push(key);
  }
  localStorage.setItem('pmp_starred_concepts', JSON.stringify(starredConcepts));
  updateFilterButtonUI();
  updateBookmarkButtonUI();
  renderInteractiveArea(); // Re-renders the star icon on the target without touching answers!
};

window.removeStarredConceptFromModal = function(key) {
  starredConcepts = starredConcepts.filter(k => k !== key);
  localStorage.setItem('pmp_starred_concepts', JSON.stringify(starredConcepts));
  updateFilterButtonUI();
  updateBookmarkButtonUI();
  renderInteractiveArea();
  openStatsModal();
};

// --- MASTERY, ROUND & ACCURACY HELPERS ---
function getQStat(qId) {
  return questionStats[qId] || { attempts: 0, correct: 0, streak: 0, targetHits: 0, targetTotal: 0 };
}

function getQuestionStatus(qId) {
  const s = getQStat(qId);
  if (s.attempts === 0) return 'unseen';
  const acc = s.correct / s.attempts;
  if (s.streak >= 2 || (acc >= 0.8 && s.streak >= 1)) return 'mastered';
  return 'weak';
}

function getAccuracyRatio(qId) {
  const s = getQStat(qId);
  if (s.attempts === 0) return 0;
  return s.correct / s.attempts;
}

function getCurrentRoundMetrics() {
  const entries = Object.values(currentRound.results || {});
  const answered = entries.length;
  let correct = 0;
  let targetHits = 0;
  let targetTotal = 0;

  entries.forEach(r => {
    if (r.isPerfect) correct++;
    targetHits += r.targetHits;
    targetTotal += r.targetTotal;
  });

  const passRate = answered > 0 ? Math.round((correct / answered) * 100) : null;
  const targetRate = targetTotal > 0 ? Math.round((targetHits / targetTotal) * 100) : null;

  return {
    roundNum: currentRound.roundNum,
    answered,
    correct,
    passRate,
    targetHits,
    targetTotal,
    targetRate
  };
}

function finishAndLogCurrentRound() {
  const m = getCurrentRoundMetrics();
  if (m.answered === 0) {
    alert('Answer at least 1 question in the current round before logging it!');
    return;
  }

  const dateStr = new Date().toLocaleDateString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

  roundHistory.push({
    roundNum: m.roundNum,
    date: dateStr,
    answered: m.answered,
    totalBank: allQuestions.length,
    correct: m.correct,
    passRate: m.passRate,
    targetHits: m.targetHits,
    targetTotal: m.targetTotal,
    targetRate: m.targetRate
  });

  localStorage.setItem('pmp_round_history', JSON.stringify(roundHistory));

  currentRound = createFreshRound(roundHistory.length + 1);
  localStorage.setItem('pmp_current_round', JSON.stringify(currentRound));

  updateTopStatsUI();
  loadCurrentQuestion();
  openStatsModal();
}

function updateTopStatsUI() {
  let masteredCount = 0;
  let weakCount = 0;

  allQuestions.forEach(q => {
    const status = getQuestionStatus(q.id);
    if (status === 'mastered') masteredCount++;
    else if (status === 'weak') weakCount++;
  });

  const rm = getCurrentRoundMetrics();
  if (rm.passRate !== null) {
    document.getElementById('nav-pass-rate').textContent = `R${rm.roundNum}: ${rm.passRate}%`;
  } else if (roundHistory.length > 0) {
    const lastR = roundHistory[roundHistory.length - 1];
    document.getElementById('nav-pass-rate').textContent = `R${lastR.roundNum}: ${lastR.passRate}%`;
  } else {
    document.getElementById('nav-pass-rate').textContent = `R1: --%`;
  }

  const totalQ = allQuestions.length || 1;
  document.getElementById('bar-mastered').style.width = `${(masteredCount / totalQ) * 100}%`;
  document.getElementById('bar-weak').style.width = `${(weakCount / totalQ) * 100}%`;
}

// --- FILTERING & NAVIGATION ---
function applyFilter(mode, targetQuestionId = null) {
  filterMode = mode;

  if (mode === 'weak') {
    filteredQuestions = allQuestions
      .filter(q => getQuestionStatus(q.id) === 'weak')
      .sort((a, b) => getAccuracyRatio(a.id) - getAccuracyRatio(b.id));
  } else if (mode === 'unseen') {
    filteredQuestions = allQuestions.filter(q => getQuestionStatus(q.id) === 'unseen');
  } else if (mode === 'bookmarked') {
    // Includes both whole-bookmarked questions AND questions with starred sub-concepts!
    filteredQuestions = allQuestions.filter(q => isQuestionInSavedFilter(q.id));
  } else {
    filteredQuestions = [...allQuestions];
  }

  if (filteredQuestions.length === 0) {
    alert(`No questions in the "${mode.toUpperCase()}" list right now! Switching back to All Questions.`);
    filterMode = 'all';
    filteredQuestions = [...allQuestions];
  }

  if (targetQuestionId) {
    const foundIdx = filteredQuestions.findIndex(q => q.id === targetQuestionId);
    currentIndex = foundIdx >= 0 ? foundIdx : 0;
  } else {
    currentIndex = 0;
  }

  updateFilterButtonUI();
  loadCurrentQuestion();
}

function updateFilterButtonUI() {
  const btn = document.getElementById('filter-btn');
  const weakCount = allQuestions.filter(q => getQuestionStatus(q.id) === 'weak').length;
  const unseenCount = allQuestions.filter(q => getQuestionStatus(q.id) === 'unseen').length;
  const savedCount = getSavedQuestionsCount();

  if (filterMode === 'all') {
    btn.textContent = `All (${allQuestions.length})`;
    btn.className = 'px-2 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 bg-white text-slate-700';
  } else if (filterMode === 'weak') {
    btn.textContent = `🔴 Weak (${weakCount})`;
    btn.className = 'px-2 py-1.5 text-xs font-semibold rounded-lg border border-rose-300 bg-rose-50 text-rose-700';
  } else if (filterMode === 'unseen') {
    btn.textContent = `⚪ Unseen (${unseenCount})`;
    btn.className = 'px-2 py-1.5 text-xs font-semibold rounded-lg border border-slate-400 bg-slate-100 text-slate-800';
  } else {
    btn.textContent = `★ Saved (${savedCount})`;
    btn.className = 'px-2 py-1.5 text-xs font-semibold rounded-lg border border-amber-300 bg-amber-50 text-amber-700';
  }
}

function updateBookmarkButtonUI() {
  if (!filteredQuestions.length) return;
  const q = filteredQuestions[currentIndex];
  const bmBtn = document.getElementById('bookmark-btn');
  const isBm = bookmarkedIds.includes(q.id);
  const hasStarredSub = hasAnyStarredConceptInQuestion(q.id);

  bmBtn.textContent = (isBm || hasStarredSub) ? '★' : '☆';
  bmBtn.className = (isBm || hasStarredSub)
    ? 'p-1.5 text-sm rounded-lg border border-amber-300 bg-amber-50 text-amber-500 font-bold'
    : 'p-1.5 text-sm rounded-lg border border-slate-300 bg-white text-slate-400';

  // Update dropdown option label if starred state changed
  const select = document.getElementById('question-select');
  if (select && select.options[currentIndex]) {
    const st = getQuestionStatus(q.id);
    const icon = st === 'mastered' ? '🟢' : (st === 'weak' ? '🔴' : '⚪');
    const starTag = isQuestionInSavedFilter(q.id) ? ' ★' : '';
    select.options[currentIndex].text = `${icon} Q${q.id}${starTag} (${currentIndex + 1}/${filteredQuestions.length})`;
  }
}

// --- QUESTION RENDERING ---
function loadCurrentQuestion(shuffleOptions = false) {
  if (!filteredQuestions.length) return;
  const q = filteredQuestions[currentIndex];

  localStorage.setItem('pmp_last_q', q.id);

  selectedOption = null;
  userPlacements = {};
  isChecked = false;

  if (shuffleOptions) {
    q.options = [...q.options].sort(() => Math.random() - 0.5);
  }

  const select = document.getElementById('question-select');
  select.innerHTML = filteredQuestions
    .map((item, idx) => {
      const st = getQuestionStatus(item.id);
      const icon = st === 'mastered' ? '🟢' : (st === 'weak' ? '🔴' : '⚪');
      const starTag = isQuestionInSavedFilter(item.id) ? ' ★' : '';
      return `<option value="${idx}" ${idx === currentIndex ? 'selected' : ''}>${icon} Q${item.id}${starTag} (${idx + 1}/${filteredQuestions.length})</option>`;
    })
    .join('');

  updateBookmarkButtonUI();

  const hasMultiTarget = q.targets.some(t => getTargetExpectedAnswers(t, q.options).length > 1);
  if (hasMultiTarget) {
    document.getElementById('q-badge').textContent = 'Categorization (Multi-Drop)';
  } else if (q.type === 'ordering') {
    document.getElementById('q-badge').textContent = 'Sequential Order';
  } else {
    document.getElementById('q-badge').textContent = 'Matching';
  }

  renderQuestionHistoryBadge(q.id);

  document.getElementById('scenario-text').innerHTML = formatInlineMarkdown(q.scenario);
  document.getElementById('explanation-card').classList.add('hidden');

  renderInteractiveArea();
}

function renderQuestionHistoryBadge(qId) {
  const badge = document.getElementById('q-history-badge');
  const roundBadge = document.getElementById('q-round-badge');
  const s = getQStat(qId);
  const status = getQuestionStatus(qId);

  const inRound = currentRound.results && currentRound.results[qId];
  if (inRound) {
    roundBadge.classList.remove('hidden');
    roundBadge.textContent = `R${currentRound.roundNum} ${inRound.isPerfect ? '✓' : '✗'}`;
    roundBadge.className = inRound.isPerfect
      ? 'text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800'
      : 'text-[10px] font-bold px-1.5 py-0.5 rounded bg-rose-100 text-rose-800';
  } else {
    roundBadge.classList.add('hidden');
  }

  if (s.attempts === 0) {
    badge.textContent = '🆕 Unseen';
    badge.className = 'text-[11px] font-semibold px-2 py-0.5 rounded bg-slate-100 text-slate-500';
    return;
  }

  const pct = Math.round((s.correct / s.attempts) * 100);
  if (status === 'mastered') {
    badge.textContent = `🟢 ${pct}% (${s.correct}/${s.attempts}) • 🔥${s.streak}`;
    badge.className = 'text-[11px] font-semibold px-2 py-0.5 rounded bg-emerald-100 text-emerald-800';
  } else {
    badge.textContent = `🔴 ${pct}% (${s.correct}/${s.attempts}) • Streak: ${s.streak}`;
    badge.className = 'text-[11px] font-semibold px-2 py-0.5 rounded bg-rose-100 text-rose-800';
  }
}

function renderInteractiveArea() {
  const q = filteredQuestions[currentIndex];
  const targetsContainer = document.getElementById('targets-container');
  const optionsPool = document.getElementById('options-pool');
  const actionBtn = document.getElementById('action-btn');

  const placedValues = Object.values(userPlacements).flat();
  const availableOptions = q.options.filter(opt => !placedValues.includes(opt));

  targetsContainer.innerHTML = q.targets.map(t => {
    const expectedArr = getTargetExpectedAnswers(t, q.options);
    const maxItems = Math.max(1, expectedArr.length);
    const placedArr = userPlacements[t.id] || [];
    const isMulti = maxItems > 1;
    const isStarred = isConceptStarred(q.id, t.id);

    const isTargetPerfect =
      placedArr.length === expectedArr.length &&
      expectedArr.every(ans => placedArr.includes(ans));

    let cardBorder = isStarred
      ? 'border-amber-300 bg-amber-50/20 ring-1 ring-amber-200'
      : 'border-slate-200 bg-white';

    if (isChecked) {
      cardBorder = isTargetPerfect
        ? 'border-emerald-300 bg-emerald-50/30'
        : 'border-rose-300 bg-rose-50/30';
    }

    const starBtnClass = isStarred
      ? 'text-amber-500 bg-amber-50 border-amber-200 font-bold'
      : 'text-slate-300 bg-slate-50 border-slate-200 hover:text-amber-400';

    const placedPillsHTML = placedArr.map(item => {
      const isItemCorrect = expectedArr.includes(item);
      const escapedItem = item.replace(/'/g, "\\'");

      let pillStyle = 'border-indigo-500 bg-indigo-50 text-indigo-900 font-semibold';
      if (isChecked) {
        pillStyle = isItemCorrect
          ? 'border-emerald-500 bg-emerald-100 text-emerald-900 font-semibold'
          : 'border-rose-500 bg-rose-100 text-rose-900 font-semibold';
      }

      return `
        <div onclick="event.stopPropagation(); removePlacedItem('${t.id}', '${escapedItem}')"
          class="px-3 py-2 rounded-lg border-2 text-sm flex items-center justify-between ${pillStyle}">
          <span>${item}</span>
          ${!isChecked ? '<span class="text-xs text-slate-400 ml-2">✕</span>' : ''}
          ${isChecked ? (isItemCorrect ? '<span class="ml-2">✅</span>' : '<span class="ml-2">❌</span>') : ''}
        </div>
      `;
    }).join('');

    let emptySlotHTML = '';
    if (!isChecked && placedArr.length < maxItems) {
      const canDropNow = Boolean(selectedOption);
      const slotStyle = canDropNow
        ? 'border-dashed border-indigo-400 bg-indigo-50/50 text-indigo-600 animate-pulse'
        : 'border-dashed border-slate-300 bg-slate-50 text-slate-400';

      const placeholderText = selectedOption
        ? `Tap to place "${selectedOption}"`
        : (isMulti ? `Tap to place item (${placedArr.length}/${maxItems})` : 'Tap to place option');

      emptySlotHTML = `
        <div class="px-3 py-2.5 rounded-lg border-2 text-sm flex items-center justify-between ${slotStyle}">
          <span>${placeholderText}</span>
        </div>
      `;
    } else if (isChecked && placedArr.length === 0) {
      emptySlotHTML = `
        <div class="px-3 py-2.5 rounded-lg border-2 border-rose-500 bg-rose-100 text-rose-900 font-semibold text-sm flex items-center justify-between">
          <span>(No option placed)</span>
          <span>❌</span>
        </div>
      `;
    }

    return `
      <div onclick="handleTargetTap('${t.id}')" class="rounded-xl p-3.5 shadow-sm border ${cardBorder} transition cursor-pointer select-none">
        <div class="flex flex-col gap-2">
          
          <!-- Target Header Row + Concept Star Button -->
          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center gap-2">
              <span class="text-xs font-bold uppercase tracking-wide text-slate-400">${t.label}</span>
              ${isMulti ? `<span class="text-[11px] font-semibold text-slate-400">(${placedArr.length}/${maxItems})</span>` : ''}
            </div>
            <button onclick="event.stopPropagation(); toggleConceptStar(${q.id}, '${t.id}')"
              title="Star this specific concept for review"
              class="px-2 py-0.5 rounded-md border text-xs transition active:scale-90 ${starBtnClass}">
              ${isStarred ? '★ Concept Saved' : '☆ Star Concept'}
            </button>
          </div>

          ${t.prompt ? `<div class="text-sm text-slate-700 leading-snug">${formatInlineMarkdown(t.prompt)}</div>` : ''}
          
          <div class="mt-1 space-y-1.5">
            ${placedPillsHTML}
            ${emptySlotHTML}
          </div>

          ${isChecked && !isTargetPerfect ? `
            <div class="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1.5 mt-1">
              <strong>Correct (${expectedArr.length}):</strong> ${expectedArr.join(' • ')}
            </div>
          ` : ''}
        </div>
      </div>
    `;
  }).join('');

  document.getElementById('remaining-count').textContent = `${availableOptions.length} left`;

  if (availableOptions.length === 0) {
    optionsPool.innerHTML = `<div class="text-xs text-slate-400 italic py-2">All options placed! Tap any placed item above to remove it.</div>`;
  } else {
    optionsPool.innerHTML = availableOptions.map(opt => {
      const isSelected = selectedOption === opt;
      const pillClass = isSelected
        ? 'bg-indigo-600 text-white border-indigo-600 ring-2 ring-indigo-300'
        : 'bg-slate-100 text-slate-700 border-slate-300 hover:bg-slate-200';
      const escapedOpt = opt.replace(/'/g, "\\'");

      return `
        <button onclick="handleOptionTap('${escapedOpt}')" ${isChecked ? 'disabled' : ''}
          class="px-3 py-1.5 rounded-full text-xs sm:text-sm font-medium border transition active:scale-95 ${pillClass}">
          ${opt}
        </button>
      `;
    }).join('');
  }

  if (!isChecked) {
    actionBtn.textContent = 'Check Answer';
    actionBtn.className = 'w-full py-3 rounded-xl font-bold text-white bg-indigo-600 hover:bg-indigo-700 active:scale-[0.99] transition shadow-sm text-sm sm:text-base';
  } else {
    actionBtn.textContent = 'Next Question →';
    actionBtn.className = 'w-full py-3 rounded-xl font-bold text-white bg-emerald-600 hover:bg-emerald-700 active:scale-[0.99] transition shadow-sm text-sm sm:text-base';
  }
}

// --- INTERACTION HANDLERS ---
window.handleOptionTap = function(opt) {
  if (isChecked) return;
  selectedOption = (selectedOption === opt) ? null : opt;
  renderInteractiveArea();
};

window.removePlacedItem = function(targetId, itemText) {
  if (isChecked) return;
  if (!userPlacements[targetId]) return;
  userPlacements[targetId] = userPlacements[targetId].filter(val => val !== itemText);
  if (userPlacements[targetId].length === 0) {
    delete userPlacements[targetId];
  }
  renderInteractiveArea();
};

window.handleTargetTap = function(targetId) {
  if (isChecked) return;

  const q = filteredQuestions[currentIndex];
  const targetObj = q.targets.find(t => t.id === targetId);
  if (!targetObj) return;

  const expectedArr = getTargetExpectedAnswers(targetObj, q.options);
  const maxItems = Math.max(1, expectedArr.length);
  const currentArr = userPlacements[targetId] ? [...userPlacements[targetId]] : [];

  if (selectedOption) {
    if (maxItems === 1) {
      userPlacements[targetId] = [selectedOption];
      selectedOption = null;
      renderInteractiveArea();
      return;
    } else {
      if (currentArr.length < maxItems && !currentArr.includes(selectedOption)) {
        currentArr.push(selectedOption);
        userPlacements[targetId] = currentArr;
        selectedOption = null;
        renderInteractiveArea();
        return;
      }
    }
  }

  if (!selectedOption && maxItems === 1 && currentArr.length > 0) {
    delete userPlacements[targetId];
    renderInteractiveArea();
  }
};

function checkCurrentAnswer() {
  const q = filteredQuestions[currentIndex];
  isChecked = true;
  selectedOption = null;

  let correctHits = 0;
  let totalExpectedItems = 0;

  q.targets.forEach(t => {
    const expectedArr = getTargetExpectedAnswers(t, q.options);
    const placedArr = userPlacements[t.id] || [];

    totalExpectedItems += expectedArr.length;
    expectedArr.forEach(ans => {
      if (placedArr.includes(ans)) correctHits++;
    });
  });

  const allCorrect = correctHits === totalExpectedItems && totalExpectedItems > 0;

  const prev = getQStat(q.id);
  questionStats[q.id] = {
    attempts: prev.attempts + 1,
    correct: prev.correct + (allCorrect ? 1 : 0),
    streak: allCorrect ? prev.streak + 1 : 0,
    targetHits: prev.targetHits + correctHits,
    targetTotal: prev.targetTotal + totalExpectedItems
  };
  localStorage.setItem('pmp_stats_v2', JSON.stringify(questionStats));

  if (!currentRound.results) currentRound.results = {};
  currentRound.results[q.id] = {
    isPerfect: allCorrect,
    targetHits: correctHits,
    targetTotal: totalExpectedItems
  };
  localStorage.setItem('pmp_current_round', JSON.stringify(currentRound));

  updateTopStatsUI();
  updateFilterButtonUI();
  renderQuestionHistoryBadge(q.id);
  renderInteractiveArea();

  const expCard = document.getElementById('explanation-card');
  const scoreBanner = document.getElementById('score-banner');
  const expText = document.getElementById('explanation-text');

  scoreBanner.innerHTML = allCorrect
    ? `<span class="text-emerald-700">🎉 Perfect! (${correctHits}/${totalExpectedItems} correct) • Streak: 🔥${questionStats[q.id].streak}</span>`
    : `<span class="text-rose-700">Keep practicing! You got ${correctHits} of ${totalExpectedItems} items right.</span>`;

  expText.innerHTML = formatInlineMarkdown(q.explanation || 'No explanation provided.');
  expCard.classList.remove('hidden');

  setTimeout(() => expCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 100);

  const rm = getCurrentRoundMetrics();
  if (rm.answered === allQuestions.length && allQuestions.length > 0) {
    setTimeout(() => {
      if (confirm(`🏆 Congratulations! You have answered all ${allQuestions.length} questions in Round #${rm.roundNum} with a ${rm.passRate}% Pass Rate!\n\nWould you like to log Round #${rm.roundNum} to your history and start Round #${rm.roundNum + 1}?`)) {
        finishAndLogCurrentRound();
      }
    }, 600);
  }
}

// --- STATS, ROUNDS & STARRED CONCEPTS MODAL ---
function openStatsModal() {
  // 1. Current Active Round Card
  const rm = getCurrentRoundMetrics();
  const totalBank = allQuestions.length || 110;
  document.getElementById('cur-round-title').textContent = `🏁 Current Round #${rm.roundNum}`;
  document.getElementById('cur-round-progress').textContent = `${rm.answered} / ${totalBank} Questions Answered`;
  document.getElementById('cur-round-rate').textContent = rm.passRate !== null ? `${rm.passRate}%` : '--%';
  document.getElementById('cur-round-bar').style.width = `${Math.min(100, (rm.answered / totalBank) * 100)}%`;
  document.getElementById('cur-round-targets').textContent = rm.targetRate !== null
    ? `Target Acc: ${rm.targetRate}% (${rm.targetHits}/${rm.targetTotal})`
    : `Target Acc: --%`;

  // 2. Populate Starred Sub-Concepts Flashcard List
  const starredListEl = document.getElementById('starred-concepts-list');
  const starredCountEl = document.getElementById('starred-concepts-count');
  starredCountEl.textContent = `${starredConcepts.length} Starred`;

  if (starredConcepts.length === 0) {
    starredListEl.innerHTML = `<div class="text-xs text-slate-400 italic py-2.5 px-3 rounded-lg bg-slate-50 border border-slate-200">Tap <strong>"☆ Star Concept"</strong> on any target box inside a question to save specific concept mappings here for quick flashcard review!</div>`;
  } else {
    const itemsHTML = starredConcepts.map(key => {
      const [qIdStr, tId] = key.split(':');
      const qId = parseInt(qIdStr, 10);
      const qObj = allQuestions.find(item => item.id === qId);
      if (!qObj) return '';
      const tObj = qObj.targets.find(t => t.id === tId);
      if (!tObj) return '';

      const expectedArr = getTargetExpectedAnswers(tObj, qObj.options);

      return `
        <div onclick="jumpToQuestionFromModal(${qObj.id})" class="p-2.5 rounded-xl border border-amber-200 bg-amber-50/60 hover:bg-amber-100/70 transition cursor-pointer flex items-start justify-between gap-2">
          <div class="space-y-1">
            <div class="flex items-center gap-1.5">
              <span class="text-[11px] font-extrabold px-1.5 py-0.5 rounded bg-amber-200 text-amber-900">Q${qObj.id} • ${tObj.label}</span>
              <span class="text-xs font-bold text-indigo-700">&rarr; ${expectedArr.join(' • ')}</span>
            </div>
            ${tObj.prompt ? `<div class="text-xs text-slate-700 leading-snug">${formatInlineMarkdown(tObj.prompt)}</div>` : `<div class="text-xs text-slate-500 italic">${formatInlineMarkdown(qObj.scenario)}</div>`}
          </div>
          <button onclick="event.stopPropagation(); removeStarredConceptFromModal('${key}')" title="Unstar Concept" class="text-xs text-slate-400 hover:text-rose-600 px-1.5 py-0.5">
            ✕
          </button>
        </div>
      `;
    }).filter(Boolean).join('');

    starredListEl.innerHTML = itemsHTML || `<div class="text-xs text-slate-400 italic py-2">No matching starred concepts found.</div>`;
  }

  // 3. Populate Past Rounds History Log
  document.getElementById('rounds-completed-badge').textContent = `${roundHistory.length} Completed`;
  const historyList = document.getElementById('round-history-list');

  if (roundHistory.length === 0) {
    historyList.innerHTML = `<div class="text-xs text-slate-400 italic py-2.5 px-3 rounded-lg bg-slate-50 border border-slate-200">No rounds logged yet. Click <strong>"✓ Log Round & Start Next"</strong> above whenever you finish a practice pass!</div>`;
  } else {
    const reversedHistory = [...roundHistory].reverse();
    historyList.innerHTML = reversedHistory.map((r, idx) => {
      const prevRound = reversedHistory[idx + 1];
      let deltaBadge = '';
      if (prevRound && prevRound.passRate !== null && r.passRate !== null) {
        const diff = r.passRate - prevRound.passRate;
        if (diff > 0) {
          deltaBadge = `<span class="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700">+${diff}% 📈</span>`;
        } else if (diff < 0) {
          deltaBadge = `<span class="text-[10px] font-bold px-1.5 py-0.5 rounded bg-rose-100 text-rose-700">${diff}%</span>`;
        } else {
          deltaBadge = `<span class="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-200 text-slate-600">0%</span>`;
        }
      }

      const rateColor = r.passRate >= 80 ? 'text-emerald-700 bg-emerald-100' : (r.passRate >= 65 ? 'text-amber-800 bg-amber-100' : 'text-rose-700 bg-rose-100');

      return `
        <div class="p-2.5 rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-between">
          <div>
            <div class="flex items-center gap-1.5">
              <span class="text-xs font-bold text-slate-800">Round #${r.roundNum}</span>
              <span class="text-[11px] text-slate-400">• ${r.date}</span>
              ${deltaBadge}
            </div>
            <div class="text-[11px] text-slate-500 mt-0.5">
              Answered: <strong>${r.answered}/${r.totalBank || totalBank}</strong> (${r.correct} perfect) • Targets: <strong>${r.targetRate}%</strong>
            </div>
          </div>
          <div class="shrink-0 text-xs font-extrabold px-2.5 py-1 rounded-lg ${rateColor}">
            ${r.passRate}%
          </div>
        </div>
      `;
    }).join('');
  }

  // 4. All-Time Cumulative Metrics
  let totalAttempts = 0;
  let totalCorrect = 0;
  let totalTargetHits = 0;
  let totalTargets = 0;
  let masteredCount = 0;
  let weakCount = 0;
  let unseenCount = 0;

  const attemptedQuestions = [];

  allQuestions.forEach(q => {
    const s = getQStat(q.id);
    totalAttempts += s.attempts;
    totalCorrect += s.correct;
    totalTargetHits += s.targetHits;
    totalTargets += s.targetTotal;

    const status = getQuestionStatus(q.id);
    if (status === 'mastered') masteredCount++;
    else if (status === 'weak') weakCount++;
    else unseenCount++;

    if (s.attempts > 0) {
      attemptedQuestions.push({ q, s, acc: Math.round((s.correct / s.attempts) * 100) });
    }
  });

  const qRate = totalAttempts > 0 ? Math.round((totalCorrect / totalAttempts) * 100) : 0;
  const tRate = totalTargets > 0 ? Math.round((totalTargetHits / totalTargets) * 100) : 0;

  document.getElementById('stat-q-rate').textContent = `${qRate}%`;
  document.getElementById('stat-q-sub').textContent = `${totalCorrect} / ${totalAttempts} perfect`;
  document.getElementById('stat-t-rate').textContent = `${tRate}%`;
  document.getElementById('stat-t-sub').textContent = `${totalTargetHits} / ${totalTargets} targets`;

  document.getElementById('stat-mastered-count').textContent = masteredCount;
  document.getElementById('stat-weak-count').textContent = weakCount;
  document.getElementById('stat-unseen-count').textContent = unseenCount;
  document.getElementById('stat-saved-count').textContent = getSavedQuestionsCount();

  // 5. Weakest Questions list
  const weakestList = document.getElementById('weakest-list');
  const weakest = attemptedQuestions
    .filter(item => getQuestionStatus(item.q.id) === 'weak')
    .sort((a, b) => a.acc - b.acc)
    .slice(0, 8);

  if (weakest.length === 0) {
    weakestList.innerHTML = `<div class="text-xs text-slate-400 italic py-2">No weak questions recorded yet!</div>`;
  } else {
    weakestList.innerHTML = weakest.map(item => `
      <div onclick="jumpToQuestionFromModal(${item.q.id})" class="p-2 rounded-lg border border-rose-200 bg-rose-50/50 hover:bg-rose-100/70 flex items-center justify-between cursor-pointer transition">
        <div class="text-xs font-medium text-slate-800 truncate pr-2">
          <strong>Q${item.q.id}:</strong> ${item.q.scenario.replace(/\*\*/g, '')}
        </div>
        <span class="shrink-0 text-[11px] font-bold px-2 py-0.5 rounded bg-rose-200 text-rose-800">
          ${item.acc}% (${item.s.correct}/${item.s.attempts})
        </span>
      </div>
    `).join('');
  }

  document.getElementById('stats-modal').classList.remove('hidden');
}

window.selectFilterFromModal = function(mode) {
  document.getElementById('stats-modal').classList.add('hidden');
  applyFilter(mode);
};

window.jumpToQuestionFromModal = function(qId) {
  document.getElementById('stats-modal').classList.add('hidden');
  applyFilter('all', qId);
};

function formatInlineMarkdown(text) {
  return text
    .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*(.*?)\*/g, '<em>$1</em>');
}

// --- BUTTON LISTENERS ---
function setupEventListeners() {
  document.getElementById('action-btn').addEventListener('click', () => {
    if (!isChecked) {
      checkCurrentAnswer();
    } else if (currentIndex < filteredQuestions.length - 1) {
      currentIndex++;
      loadCurrentQuestion();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  });

  document.getElementById('prev-btn').addEventListener('click', () => {
    if (currentIndex > 0) {
      currentIndex--;
      loadCurrentQuestion();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  });

  document.getElementById('next-btn').addEventListener('click', () => {
    if (currentIndex < filteredQuestions.length - 1) {
      currentIndex++;
      loadCurrentQuestion();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  });

  document.getElementById('question-select').addEventListener('change', (e) => {
    currentIndex = parseInt(e.target.value, 10);
    loadCurrentQuestion();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  document.getElementById('reset-q-btn').addEventListener('click', () => {
    loadCurrentQuestion(false);
  });

  document.getElementById('shuffle-btn').addEventListener('click', () => {
    loadCurrentQuestion(true);
  });

  document.getElementById('bookmark-btn').addEventListener('click', () => {
    if (!filteredQuestions.length) return;
    const q = filteredQuestions[currentIndex];
    if (bookmarkedIds.includes(q.id)) {
      bookmarkedIds = bookmarkedIds.filter(id => id !== q.id);
    } else {
      bookmarkedIds.push(q.id);
    }
    localStorage.setItem('pmp_bookmarks', JSON.stringify(bookmarkedIds));
    updateFilterButtonUI();
    updateBookmarkButtonUI();
  });

  // Cycle through All -> Weak -> Unseen -> Bookmarked
  document.getElementById('filter-btn').addEventListener('click', () => {
    const order = ['all', 'weak', 'unseen', 'bookmarked'];
    const nextMode = order[(order.indexOf(filterMode) + 1) % order.length];
    applyFilter(nextMode);
  });

  // Stats & Round History Modal Listeners
  document.getElementById('stats-btn').addEventListener('click', openStatsModal);
  document.getElementById('close-stats-btn').addEventListener('click', () => {
    document.getElementById('stats-modal').classList.add('hidden');
  });

  document.getElementById('finish-round-btn').addEventListener('click', () => {
    const rm = getCurrentRoundMetrics();
    if (rm.answered === 0) {
      alert('Answer at least 1 question in this round before logging it!');
      return;
    }
    if (confirm(`Finish and log Round #${rm.roundNum} (${rm.answered}/${allQuestions.length} answered, ${rm.passRate}% Pass Rate) and start Round #${rm.roundNum + 1}?`)) {
      finishAndLogCurrentRound();
    }
  });

  document.getElementById('reset-stats-btn').addEventListener('click', () => {
    if (confirm('Are you sure you want to reset ALL study history, rounds history, and mastery stats?')) {
      questionStats = {};
      roundHistory = [];
      currentRound = createFreshRound(1);
      localStorage.removeItem('pmp_stats_v2');
      localStorage.removeItem('pmp_round_history');
      localStorage.removeItem('pmp_current_round');
      localStorage.removeItem('pmp_wrong');
      updateTopStatsUI();
      openStatsModal();
      loadCurrentQuestion();
    }
  });
}
