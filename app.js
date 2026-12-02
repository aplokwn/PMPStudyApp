// --- STATE MANAGEMENT ---
let allQuestions = [];
let filteredQuestions = [];
let currentIndex = 0;

let selectedOption = null;     // Currently highlighted option in the bottom dock
let userPlacements = {};       // { targetId: "Option Text" }
let isChecked = false;         // Whether the current question has been graded
let filterMode = 'all';        // 'all' | 'wrong' | 'bookmarked'

// Load saved state from localStorage
let wrongIds = JSON.parse(localStorage.getItem('pmp_wrong') || '[]');
let bookmarkedIds = JSON.parse(localStorage.getItem('pmp_bookmarks') || '[]');
let savedQuestionId = parseInt(localStorage.getItem('pmp_last_q') || '1', 10);

// --- INITIALIZATION ---
document.addEventListener('DOMContentLoaded', async () => {
  await loadQuestions();
  applyFilter('all', savedQuestionId);
  setupEventListeners();
});

// Try loading questions.json first; if missing, load and parse questions.md directly!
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
      'Error loading questions. Make sure questions.md or questions.json is in the same folder and served via a local server or GitHub Pages.';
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

// --- FILTERING & NAVIGATION ---
function applyFilter(mode, targetQuestionId = null) {
  filterMode = mode;
  if (mode === 'wrong') {
    filteredQuestions = allQuestions.filter(q => wrongIds.includes(q.id));
  } else if (mode === 'bookmarked') {
    filteredQuestions = allQuestions.filter(q => bookmarkedIds.includes(q.id));
  } else {
    filteredQuestions = [...allQuestions];
  }

  if (filteredQuestions.length === 0) {
    alert(`No questions in "${mode}" list yet! Returning to All Questions.`);
    filterMode = 'all';
    filteredQuestions = [...allQuestions];
  }

  // Find index of targetQuestionId if provided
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
  if (filterMode === 'all') {
    btn.textContent = `All (${allQuestions.length})`;
    btn.className = 'px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 bg-white text-slate-700';
  } else if (filterMode === 'wrong') {
    btn.textContent = `❌ Weak (${wrongIds.length})`;
    btn.className = 'px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-red-300 bg-red-50 text-red-700';
  } else {
    btn.textContent = `★ Saved (${bookmarkedIds.length})`;
    btn.className = 'px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-amber-300 bg-amber-50 text-amber-700';
  }
}

// --- QUESTION RENDERING ---
function loadCurrentQuestion(shuffleOptions = false) {
  if (!filteredQuestions.length) return;
  const q = filteredQuestions[currentIndex];

  // Save current ID to localStorage
  localStorage.setItem('pmp_last_q', q.id);

  // Reset state for new question
  selectedOption = null;
  userPlacements = {};
  isChecked = false;

  if (shuffleOptions) {
    q.options = [...q.options].sort(() => Math.random() - 0.5);
  }

  // Populate top dropdown
  const select = document.getElementById('question-select');
  select.innerHTML = filteredQuestions
    .map((item, idx) => `<option value="${idx}" ${idx === currentIndex ? 'selected' : ''}>Q${item.id} (${idx + 1}/${filteredQuestions.length})</option>`)
    .join('');

  // Bookmark button status
  const bmBtn = document.getElementById('bookmark-btn');
  const isBm = bookmarkedIds.includes(q.id);
  bmBtn.textContent = isBm ? '★' : '☆';
  bmBtn.className = isBm
    ? 'p-2 text-sm rounded-lg border border-amber-300 bg-amber-50 text-amber-500 font-bold'
    : 'p-2 text-sm rounded-lg border border-slate-300 bg-white text-slate-400';

  // Badge & Scenario
  document.getElementById('q-badge').textContent = q.type === 'ordering' ? 'Sequential Order' : 'Matching';
  document.getElementById('scenario-text').innerHTML = formatInlineMarkdown(q.scenario);

  // Hide explanation
  document.getElementById('explanation-card').classList.add('hidden');

  renderInteractiveArea();
}

function renderInteractiveArea() {
  const q = filteredQuestions[currentIndex];
  const targetsContainer = document.getElementById('targets-container');
  const optionsPool = document.getElementById('options-pool');
  const actionBtn = document.getElementById('action-btn');

  // Determine which options are already placed in targets
  const placedValues = Object.values(userPlacements);
  const availableOptions = q.options.filter(opt => !placedValues.includes(opt));

  // 1. Render Targets
  targetsContainer.innerHTML = q.targets.map(t => {
    const placedOpt = userPlacements[t.id];
    const isCorrect = placedOpt === t.answer;

    // Styling based on state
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
          
          <!-- Drop Slot -->
          <div class="mt-1 px-3 py-2.5 rounded-lg border-2 text-sm flex items-center justify-between ${slotStyle}">
            <span>${placedOpt ? placedOpt : (selectedOption ? `Tap to place "${selectedOption}"` : 'Tap to place option')}</span>
            ${placedOpt && !isChecked ? '<span class="text-xs text-slate-400 ml-2">✕</span>' : ''}
            ${isChecked ? (isCorrect ? '<span>✅</span>' : '<span>❌</span>') : ''}
          </div>

          <!-- Show correct answer if wrong -->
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

// --- INTERACTION HANDLERS (TAP & PLACE) ---
window.handleOptionTap = function(opt) {
  if (isChecked) return;
  selectedOption = (selectedOption === opt) ? null : opt;
  renderInteractiveArea();
};

window.handleTargetTap = function(targetId) {
  if (isChecked) return;

  // If an option is selected in the dock, place it into this target
  if (selectedOption) {
    userPlacements[targetId] = selectedOption;
    selectedOption = null;
    renderInteractiveArea();
    return;
  }

  // If no option is selected, tapping a filled target removes its option back to the dock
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

  // Update Wrong Answers Bank in localStorage
  if (!allCorrect && !wrongIds.includes(q.id)) {
    wrongIds.push(q.id);
    localStorage.setItem('pmp_wrong', JSON.stringify(wrongIds));
  } else if (allCorrect && wrongIds.includes(q.id)) {
    wrongIds = wrongIds.filter(id => id !== q.id);
    localStorage.setItem('pmp_wrong', JSON.stringify(wrongIds));
  }

  updateFilterButtonUI();
  renderInteractiveArea();

  // Show explanation card
  const expCard = document.getElementById('explanation-card');
  const scoreBanner = document.getElementById('score-banner');
  const expText = document.getElementById('explanation-text');

  scoreBanner.innerHTML = allCorrect
    ? `<span class="text-emerald-700">🎉 Perfect! (${correctCount}/${q.targets.length} correct)</span>`
    : `<span class="text-rose-700">Keep practicing! You got ${correctCount} of ${q.targets.length} correct.</span>`;

  expText.innerHTML = formatInlineMarkdown(q.explanation || 'No explanation provided.');
  expCard.classList.remove('hidden');

  // Smooth scroll down to show explanation
  setTimeout(() => expCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 100);
}

// Simple formatter for bold/italic Markdown inside strings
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

  // Cycle through All -> Weak -> Bookmarked
  document.getElementById('filter-btn').addEventListener('click', () => {
    const nextMode = filterMode === 'all' ? 'wrong' : (filterMode === 'wrong' ? 'bookmarked' : 'all');
    applyFilter(nextMode);
  });
}
