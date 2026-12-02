// --- STATE MANAGEMENT ---
let allQuestions = [];
let filteredQuestions = [];
let currentIndex = 0;

let selectedOption = null;     // Currently highlighted option in the bottom dock
let userPlacements = {};       // { targetId: "Option Text" }
let isChecked = false;         // Whether the current question has been graded
let filterMode = 'all';        // 'all' | 'weak' | 'unseen' | 'bookmarked'

// Load detailed stats & bookmarks from localStorage
// stats structure: { [qId]: { attempts: 0, correct: 0, streak: 0, targetHits: 0, targetTotal: 0 } }
let questionStats = JSON.parse(localStorage.getItem('pmp_stats_v2') || '{}');
let bookmarkedIds = JSON.parse(localStorage.getItem('pmp_bookmarks') || '[]');
let savedQuestionId = parseInt(localStorage.getItem('pmp_last_q') || '1', 10);

// Migrate legacy pmp_wrong if present
const legacyWrong = JSON.parse(localStorage.getItem('pmp_wrong') || '[]');
legacyWrong.forEach(id => {
  if (!questionStats[id]) {
    questionStats[id] = { attempts: 1, correct: 0, streak: 0, targetHits: 0, targetTotal: 4 };
  }
});

// --- INITIALIZATION ---
document.addEventListener('DOMContentLoaded', async () => {
  await loadQuestions();
  updateTopStatsUI();
  applyFilter('all', savedQuestionId);
  setupEventListeners();
});

async function loadQuestions() {
  try {
    const res = await fetch('questions.json');
    if (res.ok) {
      allQuestions = await res.json();
      return;
    }
  } catch (e) { /* fallback to markdown */ }

  try {
    const resMd = await fetch('questions.md');
    if (resMd.ok) {
      const mdText = await resMd.text();
      allQuestions = parseMarkdownToJSON(mdText);
      return;
    }
  } catch (e) {
    document.getElementById('scenario-text').textContent =
      'Error loading questions. Ensure questions.md or questions.json is in the repository.';
  }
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
        answersMap[match[1].trim().replace(/:$/, '')] = match[2].trim();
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
        if (label.toLowerCase().startsWith('step')) type = 'ordering';
        targets.push({ id: `t${tIdx++}`, label, prompt, answer: answersMap[label] || '' });
      }
    });

    const explanation = sections['Explanation'] || '';
    questions.push({ id, type, scenario, options, targets, explanation });
  }
  return questions;
}

// --- MASTERY & ACCURACY HELPERS ---
function getQStat(qId) {
  return questionStats[qId] || { attempts: 0, correct: 0, streak: 0, targetHits: 0, targetTotal: 0 };
}

function getQuestionStatus(qId) {
  const s = getQStat(qId);
  if (s.attempts === 0) return 'unseen';
  const acc = s.correct / s.attempts;
  // Mastered if streak >= 2 OR (attempts >= 1 and accuracy >= 0.8 and last attempt was correct)
  if (s.streak >= 2 || (acc >= 0.8 && s.streak >= 1)) return 'mastered';
  return 'weak';
}

function getAccuracyRatio(qId) {
  const s = getQStat(qId);
  if (s.attempts === 0) return 0;
  return s.correct / s.attempts;
}

function updateTopStatsUI() {
  let totalAttempts = 0;
  let totalCorrect = 0;
  let masteredCount = 0;
  let weakCount = 0;

  allQuestions.forEach(q => {
    const s = getQStat(q.id);
    totalAttempts += s.attempts;
    totalCorrect += s.correct;
    const status = getQuestionStatus(q.id);
    if (status === 'mastered') masteredCount++;
    else if (status === 'weak') weakCount++;
  });

  const passRate = totalAttempts > 0 ? Math.round((totalCorrect / totalAttempts) * 100) : null;
  document.getElementById('nav-pass-rate').textContent = passRate !== null ? `${passRate}%` : '--%';

  // Top progress bar widths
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
      // Sort weakest accuracy first!
      .sort((a, b) => getAccuracyRatio(a.id) - getAccuracyRatio(b.id));
  } else if (mode === 'unseen') {
    filteredQuestions = allQuestions.filter(q => getQuestionStatus(q.id) === 'unseen');
  } else if (mode === 'bookmarked') {
    filteredQuestions = allQuestions.filter(q => bookmarkedIds.includes(q.id));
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
    btn.textContent = `★ Saved (${bookmarkedIds.length})`;
    btn.className = 'px-2 py-1.5 text-xs font-semibold rounded-lg border border-amber-300 bg-amber-50 text-amber-700';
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

  // Populate top dropdown with status icons
  const select = document.getElementById('question-select');
  select.innerHTML = filteredQuestions
    .map((item, idx) => {
      const st = getQuestionStatus(item.id);
      const icon = st === 'mastered' ? '🟢' : (st === 'weak' ? '🔴' : '⚪');
      return `<option value="${idx}" ${idx === currentIndex ? 'selected' : ''}>${icon} Q${item.id} (${idx + 1}/${filteredQuestions.length})</option>`;
    })
    .join('');

  // Bookmark button status
  const bmBtn = document.getElementById('bookmark-btn');
  const isBm = bookmarkedIds.includes(q.id);
  bmBtn.textContent = isBm ? '★' : '☆';
  bmBtn.className = isBm
    ? 'p-1.5 text-sm rounded-lg border border-amber-300 bg-amber-50 text-amber-500 font-bold'
    : 'p-1.5 text-sm rounded-lg border border-slate-300 bg-white text-slate-400';

  // Badge & Personal History Badge
  document.getElementById('q-badge').textContent = q.type === 'ordering' ? 'Sequential Order' : 'Matching';
  renderQuestionHistoryBadge(q.id);

  document.getElementById('scenario-text').innerHTML = formatInlineMarkdown(q.scenario);
  document.getElementById('explanation-card').classList.add('hidden');

  renderInteractiveArea();
}

function renderQuestionHistoryBadge(qId) {
  const badge = document.getElementById('q-history-badge');
  const s = getQStat(qId);
  const status = getQuestionStatus(qId);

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

  const placedValues = Object.values(userPlacements);
  const availableOptions = q.options.filter(opt => !placedValues.includes(opt));

  // 1. Render Targets
  targetsContainer.innerHTML = q.targets.map(t => {
    const placedOpt = userPlacements[t.id];
    const isCorrect = placedOpt === t.answer;

    let cardBorder = 'border-slate-200 bg-white';
    let slotStyle = 'border-dashed border-slate-300 bg-slate-50 text-slate-400';

    if (selectedOption && !placedOpt && !isChecked) {
      slotStyle = 'border-dashed border-indigo-400 bg-indigo-50/50 text-indigo-600 animate-pulse';
    }
    if (placedOpt && !isChecked) {
      slotStyle = 'border-solid border-indigo-500 bg-indigo-50 text-indigo-900 font-semibold';
    }
    if (isChecked) {
      if (isCorrect) {
        cardBorder = 'border-emerald-300 bg-emerald-50/30';
        slotStyle = 'border-solid border-emerald-500 bg-emerald-100 text-emerald-900 font-semibold';
      } else {
        cardBorder = 'border-rose-300 bg-rose-50/30';
        slotStyle = 'border-solid border-rose-500 bg-rose-100 text-rose-900 font-semibold';
      }
    }

    return `
      <div onclick="handleTargetTap('${t.id}')" class="rounded-xl p-3.5 shadow-sm border ${cardBorder} transition cursor-pointer select-none">
        <div class="flex flex-col gap-2">
          <div class="text-xs font-bold uppercase tracking-wide text-slate-400">${t.label}</div>
          ${t.prompt ? `<div class="text-sm text-slate-700 leading-snug">${formatInlineMarkdown(t.prompt)}</div>` : ''}
          
          <div class="mt-1 px-3 py-2.5 rounded-lg border-2 text-sm flex items-center justify-between ${slotStyle}">
            <span>${placedOpt ? placedOpt : (selectedOption ? `Tap to place "${selectedOption}"` : 'Tap to place option')}</span>
            ${placedOpt && !isChecked ? '<span class="text-xs text-slate-400 ml-2">✕</span>' : ''}
            ${isChecked ? (isCorrect ? '<span>✅</span>' : '<span>❌</span>') : ''}
          </div>

          ${isChecked && !isCorrect ? `
            <div class="text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1.5 mt-1">
              <strong>Correct Answer:</strong> ${t.answer}
            </div>
          ` : ''}
        </div>
      </div>
    `;
  }).join('');

  // 2. Render Options Pool in Bottom Dock
  document.getElementById('remaining-count').textContent = `${availableOptions.length} left`;

  if (availableOptions.length === 0) {
    optionsPool.innerHTML = `<div class="text-xs text-slate-400 italic py-2">All options placed! Tap a target box above if you want to remove an item.</div>`;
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

  // 3. Action Button State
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

window.handleTargetTap = function(targetId) {
  if (isChecked) return;

  if (selectedOption) {
    userPlacements[targetId] = selectedOption;
    selectedOption = null;
    renderInteractiveArea();
    return;
  }

  if (userPlacements[targetId]) {
    delete userPlacements[targetId];
    renderInteractiveArea();
  }
};

function checkCurrentAnswer() {
  const q = filteredQuestions[currentIndex];
  isChecked = true;
  selectedOption = null;

  let correctCount = 0;
  q.targets.forEach(t => {
    if (userPlacements[t.id] === t.answer) correctCount++;
  });

  const allCorrect = correctCount === q.targets.length;

  // Record Detailed Accuracy Stats
  const prev = getQStat(q.id);
  questionStats[q.id] = {
    attempts: prev.attempts + 1,
    correct: prev.correct + (allCorrect ? 1 : 0),
    streak: allCorrect ? prev.streak + 1 : 0,
    targetHits: prev.targetHits + correctCount,
    targetTotal: prev.targetTotal + q.targets.length
  };
  localStorage.setItem('pmp_stats_v2', JSON.stringify(questionStats));

  updateTopStatsUI();
  updateFilterButtonUI();
  renderQuestionHistoryBadge(q.id);
  renderInteractiveArea();

  // Show explanation card
  const expCard = document.getElementById('explanation-card');
  const scoreBanner = document.getElementById('score-banner');
  const expText = document.getElementById('explanation-text');

  scoreBanner.innerHTML = allCorrect
    ? `<span class="text-emerald-700">🎉 Perfect! (${correctCount}/${q.targets.length} correct) • Streak: 🔥${questionStats[q.id].streak}</span>`
    : `<span class="text-rose-700">Keep practicing! You got ${correctCount} of ${q.targets.length} targets right.</span>`;

  expText.innerHTML = formatInlineMarkdown(q.explanation || 'No explanation provided.');
  expCard.classList.remove('hidden');

  setTimeout(() => expCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 100);
}

// --- STATS DASHBOARD MODAL ---
function openStatsModal() {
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
  document.getElementById('stat-q-sub').textContent = `${totalCorrect} / ${totalAttempts} perfect attempts`;
  document.getElementById('stat-t-rate').textContent = `${tRate}%`;
  document.getElementById('stat-t-sub').textContent = `${totalTargetHits} / ${totalTargets} targets matched`;

  document.getElementById('stat-mastered-count').textContent = masteredCount;
  document.getElementById('stat-weak-count').textContent = weakCount;
  document.getElementById('stat-unseen-count').textContent = unseenCount;

  // Populate Weakest Questions list (lowest accuracy first)
  const weakestList = document.getElementById('weakest-list');
  const weakest = attemptedQuestions
    .filter(item => getQuestionStatus(item.q.id) === 'weak')
    .sort((a, b) => a.acc - b.acc)
    .slice(0, 8);

  if (weakest.length === 0) {
    weakestList.innerHTML = `<div class="text-xs text-slate-400 italic py-2">No weak questions recorded yet! Answer some questions to see your weak spots here.</div>`;
  } else {
    weakestList.innerHTML = weakest.map(item => `
      <div onclick="jumpToQuestionFromModal(${item.q.id})" class="p-2.5 rounded-lg border border-rose-200 bg-rose-50/50 hover:bg-rose-100/70 flex items-center justify-between cursor-pointer transition">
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
    const q = filteredQuestions[currentIndex];
    if (bookmarkedIds.includes(q.id)) {
      bookmarkedIds = bookmarkedIds.filter(id => id !== q.id);
    } else {
      bookmarkedIds.push(q.id);
    }
    localStorage.setItem('pmp_bookmarks', JSON.stringify(bookmarkedIds));
    updateFilterButtonUI();
    loadCurrentQuestion();
  });

  // Cycle through All -> Weak -> Unseen -> Bookmarked
  document.getElementById('filter-btn').addEventListener('click', () => {
    const order = ['all', 'weak', 'unseen', 'bookmarked'];
    const nextMode = order[(order.indexOf(filterMode) + 1) % order.length];
    applyFilter(nextMode);
  });

  // Stats Modal Listeners
  document.getElementById('stats-btn').addEventListener('click', openStatsModal);
  document.getElementById('close-stats-btn').addEventListener('click', () => {
    document.getElementById('stats-modal').classList.add('hidden');
  });

  document.getElementById('reset-stats-btn').addEventListener('click', () => {
    if (confirm('Are you sure you want to reset all your accuracy and mastery statistics?')) {
      questionStats = {};
      localStorage.removeItem('pmp_stats_v2');
      localStorage.removeItem('pmp_wrong');
      updateTopStatsUI();
      openStatsModal();
      loadCurrentQuestion();
    }
  });
}
