Good catch! That was happening because the bookmark button listener was calling `loadCurrentQuestion()` at the end, which wipes out your current placements and resets the question state.

To fix this so toggling a bookmark **only updates the star button (☆ / ★)** without touching your placed answers or explanation card:

### How to Fix It in `app.js`:

1. Create a tiny helper function `updateBookmarkButtonUI()` right above `loadCurrentQuestion()`.
2. Update the `bookmark-btn` click listener at the bottom of `app.js` to call `updateBookmarkButtonUI()` instead of `loadCurrentQuestion()`.

Here is the exact code to replace in **`app.js`**:

#### 1. Add this helper function (or replace the bookmark block inside `loadCurrentQuestion`):
```javascript
function updateBookmarkButtonUI() {
  if (!filteredQuestions.length) return;
  const q = filteredQuestions[currentIndex];
  const bmBtn = document.getElementById('bookmark-btn');
  const isBm = bookmarkedIds.includes(q.id);
  bmBtn.textContent = isBm ? '★' : '☆';
  bmBtn.className = isBm
    ? 'p-1.5 text-sm rounded-lg border border-amber-300 bg-amber-50 text-amber-500 font-bold'
    : 'p-1.5 text-sm rounded-lg border border-slate-300 bg-white text-slate-400';
}
```

#### 2. Update the `bookmark-btn` listener near the bottom of `app.js` (inside `setupEventListeners()`):
Find this block near the bottom of `app.js`:
```javascript
  document.getElementById('bookmark-btn').addEventListener('click', () => {
    const q = filteredQuestions[currentIndex];
    if (bookmarkedIds.includes(q.id)) {
      bookmarkedIds = bookmarkedIds.filter(id => id !== q.id);
    } else {
      bookmarkedIds.push(q.id);
    }
    localStorage.setItem('pmp_bookmarks', JSON.stringify(bookmarkedIds));
    updateFilterButtonUI();
    loadCurrentQuestion(); // <-- THIS WAS RESETTING YOUR ANSWERS!
  });
```

And replace it with this:
```javascript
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
    updateBookmarkButtonUI(); // <-- Only updates the star icon, leaves your answers untouched!
  });
```

---

### 💡 Want the complete `app.js` with BOTH the Cache-Buster fix and this Bookmark fix already combined?
If you prefer to just copy-paste the whole `app.js` file in one go so you don't have to hunt for line numbers, here is the complete, updated **`app.js`**:

```javascript
// --- STATE MANAGEMENT ---
let allQuestions = [];
let filteredQuestions = [];
let currentIndex = 0;

let selectedOption = null;     // Currently highlighted option in the bottom dock
let userPlacements = {};       // { targetId: "Option Text" }
let isChecked = false;         // Whether the current question has been graded
let filterMode = 'all';        // 'all' | 'weak' | 'unseen' | 'bookmarked'

// 1. Per-question cumulative stats: { [qId]: { attempts, correct, streak, targetHits, targetTotal } }
let questionStats = JSON.parse(localStorage.getItem('pmp_stats_v2') || '{}');

// 2. Past Completed Rounds History: [ { roundNum, date, answered, correct, passRate, targetHits, targetTotal, targetRate } ]
let roundHistory = JSON.parse(localStorage.getItem('pmp_round_history') || '[]');

// 3. Current Active Round Tracker: { roundNum, results: { [qId]: { isPerfect: bool, targetHits: num, targetTotal: num } }, startedAt }
let currentRound = JSON.parse(localStorage.getItem('pmp_current_round') || 'null') || createFreshRound(roundHistory.length + 1);

let bookmarkedIds = JSON.parse(localStorage.getItem('pmp_bookmarks') || '[]');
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
  // Cache-buster ensures mobile browsers always fetch the latest questions.md
  const cacheBuster = `?t=${Date.now()}`;

  try {
    const resMd = await fetch(`questions.md${cacheBuster}`, { cache: 'no-store' });
    if (resMd.ok) {
      const mdText = await resMd.text();
      allQuestions = parseMarkdownToJSON(mdText);
      return;
    }
  } catch (e) { /* fallback to json */ }

  try {
    const res = await fetch(`questions.json${cacheBuster}`, { cache: 'no-store' });
    if (res.ok) {
      allQuestions = await res.json();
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
      const header = lines.trim();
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
        answersMap[match.trim().replace(/:$/, '')] = match.trim();
      }
    });

    let type = 'matching';
    const targets = [];
    let tIdx = 1;

    (sections['Drop Targets'] || '').split(/\r?\n/).forEach(line => {
      const match = line.trim().match(/^[\*\-]\s+\*\*(.*?)\*\*(.*)/);
      if (match) {
        const label = match.trim().replace(/:$/, '');
        const prompt = match.trim().replace(/^:\s*/, '');
        if (label.toLowerCase().startsWith('step')) type = 'ordering';
        targets.push({ id: `t${tIdx++}`, label, prompt, answer: answersMap[label] || '' });
      }
    });

    const explanation = sections['Explanation'] || '';
    questions.push({ id, type, scenario, options, targets, explanation });
  }
  return questions;
}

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

function updateBookmarkButtonUI() {
  if (!filteredQuestions.length) return;
  const q = filteredQuestions[currentIndex];
  const bmBtn = document.getElementById('bookmark-btn');
  const isBm = bookmarkedIds.includes(q.id);
  bmBtn.textContent = isBm ? '★' : '☆';
  bmBtn.className = isBm
    ? 'p-1.5 text-sm rounded-lg border border-amber-300 bg-amber-50 text-amber-500 font-bold'
    : 'p-1.5 text-sm rounded-lg border border-slate-300 bg-white text-slate-400';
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
      return `<option value="${idx}" ${idx === currentIndex ? 'selected' : ''}>${icon} Q${item.id} (${idx + 1}/${filteredQuestions.length})</option>`;
    })
    .join('');

  updateBookmarkButtonUI();

  document.getElementById('q-badge').textContent = q.type === 'ordering' ? 'Sequential Order' : 'Matching';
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

  const placedValues = Object.values(userPlacements);
  const availableOptions = q.options.filter(opt => !placedValues.includes(opt));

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

  const prev = getQStat(q.id);
  questionStats[q.id] = {
    attempts: prev.attempts + 1,
    correct: prev.correct + (allCorrect ? 1 : 0),
    streak: allCorrect ? prev.streak + 1 : 0,
    targetHits: prev.targetHits + correctCount,
    targetTotal: prev.targetTotal + q.targets.length
  };
  localStorage.setItem('pmp_stats_v2', JSON.stringify(questionStats));

  if (!currentRound.results) currentRound.results = {};
  currentRound.results[q.id] = {
    isPerfect: allCorrect,
    targetHits: correctCount,
    targetTotal: q.targets.length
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
    ? `<span class="text-emerald-700">🎉 Perfect! (${correctCount}/${q.targets.length} correct) • Streak: 🔥${questionStats[q.id].streak}</span>`
    : `<span class="text-rose-700">Keep practicing! You got ${correctCount} of ${q.targets.length} targets right.</span>`;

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

// --- STATS & ROUNDS DASHBOARD MODAL ---
function openStatsModal() {
  const rm = getCurrentRoundMetrics();
  const totalBank = allQuestions.length || 110;
  document.getElementById('cur-round-title').textContent = `🏁 Current Round #${rm.roundNum}`;
  document.getElementById('cur-round-progress').textContent = `${rm.answered} / ${totalBank} Questions Answered`;
  document.getElementById('cur-round-rate').textContent = rm.passRate !== null ? `${rm.passRate}%` : '--%';
  document.getElementById('cur-round-bar').style.width = `${Math.min(100, (rm.answered / totalBank) * 100)}%`;
  document.getElementById('cur-round-targets').textContent = rm.targetRate !== null
    ? `Target Acc: ${rm.targetRate}% (${rm.targetHits}/${rm.targetTotal})`
    : `Target Acc: --%`;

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

  // FIXED: Bookmark button now updates only the star & filter count without resetting your answers!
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
```
