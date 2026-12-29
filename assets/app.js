// Deployed GAS Web App URL (ending with /exec)
const GAS_URL = "https://script.google.com/macros/s/AKfycbz2WOqbbnW0AKYaj9gRAFJK-wfvrCnnZp49PokZFjbh8GC1B7_sepvG72t56awF1GwNGA/exec";

const currentMode = document.body.dataset.defaultMode || "general";
const wordCountEl = document.getElementById("word-count");
const textInput = document.getElementById("text-input");
const dropzone = document.getElementById("dropzone");
const imageInput = document.getElementById("image-input");
const cameraInput = document.getElementById("camera-input");
const ocrStatus = document.getElementById("ocr-status");
const previewWrapper = document.getElementById("preview-wrapper");
const previewImg = document.getElementById("preview-img");
const submitBtn = document.getElementById("submit-btn");
const resultCard = document.getElementById("result-card");
const resultContent = document.getElementById("result-content");
const copyBtn = document.getElementById("copy-btn");

let usedOCR = false;
let clientIP = "pending";
let lastRawReply = "";
let isReading = false;
let isSending = false;

// チェック済みの内容と結果（モードごとに直近20件）
const SENT_KEY = "grammar-check-sent:" + (document.body.dataset.defaultMode || "general");
let sentLog = [];
try {
  const saved = JSON.parse(localStorage.getItem(SENT_KEY));
  if (Array.isArray(saved)) sentLog = saved;
} catch (err) {
  // 読み込めない場合は、この画面を開いている間だけ覚える
}

// 送信に必要な最低語数
const MIN_WORDS = {
  general: 5,
  eiken_1: 200,
  eiken_pre1: 120,
  eiken_2: 80,
  eiken_pre2: 50,
  eiken_3: 25,
  eiken_pre2plus: 50,
  university: 50,
  high_school: 15,
  diary: 5,
  teap: 150,
  gtec: 30,
  cambridge_b2: 140,
  duolingo: 50,
  pte: 200,
  ielts: 150,
  toefl: 80,
  business_email: 20
};
let minWords = MIN_WORDS[currentMode] || MIN_WORDS.general;

// 目安の上限語数（超えても送信できます）
const MAX_WORDS = { eiken_1: 240, eiken_pre1: 150, eiken_2: 100, eiken_pre2: 60, eiken_pre2plus: 60, cambridge_b2: 190, pte: 300, eiken_3: 35 };
let maxWords = MAX_WORDS[currentMode];

// 入力中の英文は、このブラウザに保存します（全モード共通）
const DRAFT_KEY = "grammar-check-draft";
const inputMessage = document.getElementById("input-message");

// ひらがな・カタカナ・漢字・全角文字
const JAPANESE = /[\u3000-\u30ff\u3400-\u9fff\uf900-\ufaff\uff00-\uffef]/;

// 要約問題があるモード [最低語数, 上限語数]
const SUMMARY = {
  eiken_1: [90, 110],
  eiken_pre1: [60, 70],
  eiken_2: [45, 55],
  eiken_pre2plus: [25, 35],
  teap: [60, 75]
};
// 問題文を入れられないモード
const NO_QUESTION = ["general", "business_email", "diary"];
const MIN_SOURCE_WORDS = 30;
const EXTRA_KEY = "grammar-check-extra:" + currentMode;

// 大学・高校受験は、問題文だけ日本語も使える
const JAPANESE_QUESTION = ["university", "high_school"].includes(currentMode);
let extraReading = 0;
const essayLimits = [minWords, maxWords];
const hasQuestion = !NO_QUESTION.includes(currentMode);
let task = "essay";
let extra = null;

function imageButton(target) {
  return `<label class="extra-image">画像から読み取る<input type="file" accept="image/*" data-target="${target}" class="visually-hidden"></label>
      <span class="extra-status" id="${target}-status" aria-live="polite"></span>`;
}

// 問題文・元の英文を画像から読み取る
async function readIntoField(file, field) {
  if (!file || !file.type.startsWith("image/")) return;
  const status = document.getElementById(field.id + "-status");
  const lang = field === questionInput && JAPANESE_QUESTION ? "jpn+eng" : "eng";
  status.textContent = "読み取っています...";
  extraReading++;
  updateWordCount();
  try {
    const result = await Tesseract.recognize(file, lang);
    const extracted = result.data.text.trim();
    if (extracted) {
      field.value = field.value ? field.value + "\n" + extracted : extracted;
      status.textContent = "読み取りました。間違いがあれば直してください。";
    } else {
      status.textContent = "文字が見つかりませんでした。";
    }
  } catch (err) {
    console.error(err);
    status.textContent = "画像を読み取れませんでした。もう一度お試しください。";
  } finally {
    extraReading--;
    updateWordCount();
  }
}

// 問題文・要約の元の文の入力欄を作る
if (hasQuestion) {
  extra = document.createElement("div");
  extra.className = "extra";
  extra.innerHTML = `
    ${SUMMARY[currentMode] ? `
    <div class="task-switch" role="group" aria-label="問題の種類">
      <button type="button" data-task="essay" aria-pressed="true">意見を書く</button>
      <button type="button" data-task="summary" aria-pressed="false">要約する</button>
    </div>` : ""}
    <details id="question-box">
      <summary>問題文を追加する（任意）</summary>
      <p>入れると、問題に答えているかも確認できます。</p>
      <textarea id="question-input" aria-label="問題文" placeholder="${JAPANESE_QUESTION ? "問題文を貼り付けてください（日本語も使えます）" : "英語の問題文を貼り付けてください"}"></textarea>
      ${imageButton("question-input")}
    </details>
    <div id="source-box" hidden>
      <label for="source-input">要約する元の英文</label>
      <textarea id="source-input" placeholder="要約のもとになる英文を貼り付けてください"></textarea>
      ${imageButton("source-input")}
    </div>
    <label for="text-input">あなたの英文</label>`;
  textInput.before(extra);
}

const questionInput = document.getElementById("question-input");
const sourceInput = document.getElementById("source-input");
const modeBadge = document.querySelector(".mode-badge");
const essayBadge = modeBadge ? modeBadge.textContent : "";

function setTask(next) {
  task = next;
  const summary = task === "summary";
  [minWords, maxWords] = summary ? SUMMARY[currentMode] : essayLimits;
  extra.querySelectorAll("[data-task]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.task === task)));
  document.getElementById("question-box").hidden = summary;
  document.getElementById("source-box").hidden = !summary;
  if (modeBadge) {
    modeBadge.textContent = summary ? `要約（${currentMode.startsWith("eiken") ? "指定" : "目安"}: ${minWords}〜${maxWords}語）` : essayBadge;
  }
}

function saveExtra() {
  if (!hasQuestion) return;
  try {
    localStorage.setItem(EXTRA_KEY, JSON.stringify({ task, question: questionInput.value, source: sourceInput.value }));
  } catch (err) {
    // 保存できなくても使えるようにする
  }
}

function loadExtra() {
  if (!hasQuestion) return;
  try {
    const saved = JSON.parse(localStorage.getItem(EXTRA_KEY));
    if (!saved) return;
    questionInput.value = saved.question || "";
    sourceInput.value = saved.source || "";
    document.getElementById("question-box").open = !!saved.question;
    if (saved.task === "summary" && SUMMARY[currentMode]) setTask("summary");
  } catch (err) {
    // 読み込めない場合は空欄から始める
  }
}

// 送信できない理由（問題文・元の文）。なければ空文字
function extraProblem() {
  if (!hasQuestion) return "";
  const value = task === "summary" ? sourceInput.value : questionInput.value;
  const name = task === "summary" ? "元の英文" : "問題文";
  if (JAPANESE.test(value) && (task === "summary" || !JAPANESE_QUESTION)) return `${name}は半角の英語で入力してください。`;
  if (task === "summary" && countWords(value) < MIN_SOURCE_WORDS) return `要約する元の英文を${MIN_SOURCE_WORDS}語以上入力してください。`;
  return "";
}

// 送る文章（問題文などがあれば一緒に送る）
function buildText(answer) {
  if (task === "summary") {
    return `[Task: Summarize the source text]\n[Source text]\n${sourceInput.value.trim()}\n\n[Student's summary]\n${answer}`;
  }
  const question = hasQuestion ? questionInput.value.trim() : "";
  return question ? `[Question]\n${question}\n\n[Student's answer]\n${answer}` : answer;
}

function countWords(text) {
  return text.split(/\s+/).filter(w => /[A-Za-z0-9]/.test(w)).length;
}

// Configure marked.js options
marked.setOptions({
  breaks: true,
  gfm: true
});

// Fetch client IP address on load
fetch("https://api.ipify.org?format=json")
  .then(res => res.json())
  .then(data => { clientIP = data.ip || "unavailable"; })
  .catch(() => { clientIP = "unavailable"; });

// 空白や改行だけの違いは、同じ内容とみなす
function sentKey() {
  return buildText(textInput.value.trim()).replace(/\s+/g, " ").trim();
}

function updateWordCount() {
  const words = countWords(textInput.value);
  const hasJapanese = JAPANESE.test(textInput.value);
  const problem = extraProblem();
  const ready = !hasJapanese && !problem && words >= minWords;

  wordCountEl.textContent = words < minWords ? `${words} / ${minWords}語` : `${words}語`;

  if (hasJapanese) {
    inputMessage.textContent = "日本語や全角文字は使えません。半角の英語で入力してください。";
  } else if (problem) {
    inputMessage.textContent = problem;
  } else if (ready) {
    inputMessage.textContent = maxWords && words > maxWords
      ? task === "summary" && currentMode.startsWith("eiken")
        ? `指定の${minWords}〜${maxWords}語を超えています。本番では減点されるおそれがあるので、${words - maxWords}語減らすことをおすすめします。`
        : `目安の上限（${maxWords}語）を超えています。このままでもチェックできます。`
      : "チェックできます。";
  } else if (words === 0) {
    inputMessage.textContent = `英語で${minWords}語以上入力すると、チェックできます。`;
  } else {
    inputMessage.textContent = `あと${minWords - words}語でチェックできます。`;
  }
  const overSpecified = task === "summary" && currentMode.startsWith("eiken") && words > maxWords;
  inputMessage.classList.toggle("error", hasJapanese || problem.includes("半角") || overSpecified);
  const key = sentKey();
  const done = ready && !isSending && sentLog.find(item => item.key === key);
  if (done) {
    inputMessage.textContent = "この内容はチェック済みです。書き直すと、もう一度チェックできます。";
    if (lastRawReply !== done.reply) {
      lastRawReply = done.reply;
      resultContent.innerHTML = renderMarkdown(done.reply);
      showMarkedAnswer(done.reply, textInput.value.trim());
      resultCard.style.display = "block";
      copyBtn.style.display = "inline-block";
    }
  }
  submitBtn.disabled = !ready || !!done || isReading || isSending || extraReading > 0;
  saveDraft();
  saveExtra();
}

function saveDraft() {
  try {
    if (textInput.value) {
      localStorage.setItem(DRAFT_KEY, JSON.stringify({ text: textInput.value, usedOCR }));
    } else {
      localStorage.removeItem(DRAFT_KEY);
    }
  } catch (err) {
    // 保存できない環境でも、そのまま使えるようにする
  }
}

function loadDraft() {
  try {
    const draft = JSON.parse(localStorage.getItem(DRAFT_KEY));
    if (draft) {
      textInput.value = draft.text || "";
      usedOCR = !!draft.usedOCR;
    }
  } catch (err) {
    // 読み込めない場合は空欄から始める
  }
}

textInput.addEventListener("input", () => {
  // 全部消したら、画像の表示もリセットする
  if (!textInput.value && !isReading) {
    usedOCR = false;
    previewImg.src = "";
    previewWrapper.style.display = "none";
    ocrStatus.className = "";
    ocrStatus.textContent = "";
  }
  updateWordCount();
});
if (hasQuestion) {
  [questionInput, sourceInput].forEach(el => {
    el.addEventListener("input", updateWordCount);
    el.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        submitBtn.click();
      }
    });
  });
  extra.querySelectorAll("input[data-target]").forEach(input => input.addEventListener("change", (e) => {
    readIntoField(e.target.files[0], document.getElementById(input.dataset.target));
    e.target.value = "";
  }));
  extra.querySelectorAll("[data-task]").forEach(b => b.addEventListener("click", () => {
    setTask(b.dataset.task);
    updateWordCount();
  }));
}
loadExtra();
loadDraft();
updateWordCount();
// 「戻る」で表示したときも最新の下書きにする
window.addEventListener("pageshow", (e) => {
  if (e.persisted) {
    loadDraft();
    updateWordCount();
  }
});

function getClientInfo() {
  return {
    ip: clientIP,
    userAgent: navigator.userAgent,
    language: navigator.language,
    screen: `${window.screen.width}x${window.screen.height}`,
    referrer: document.referrer || "direct"
  };
}

function scrollToResult() {
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  resultCard.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
}

function renderMarkdown(markdownText) {
  const rawHtml = marked.parse(markdownText);
  return DOMPurify.sanitize(rawHtml);
}

// 結果の「直すところ」を読み取り、元の英文の中の位置を探す
function findFixes(reply, answer) {
  const found = [];
  const pattern = /^\d+\. (.+?) → \*\*(.+?)\*\*[ \t]*\n\n[ \t]+(.+)$/gm;
  for (const [, original, corrected, reason] of reply.matchAll(pattern)) {
    const start = answer.indexOf(original);
    const end = start + original.length;
    if (start < 0 || found.some(f => start < f.end && end > f.start)) continue;
    found.push({ start, end, original, corrected, reason });
  }
  return found.sort((a, b) => a.start - b.start);
}

// 元の英文に直しを重ねて、結果の先頭に表示する
function showMarkedAnswer(reply, answer) {
  const fixes = findFixes(reply, answer);
  if (!fixes.length) return;
  const box = document.createElement("div");
  box.className = "marked-answer";
  const note = document.createElement("p");
  note.className = "fix-note";
  note.setAttribute("aria-live", "polite");
  note.textContent = "色の付いた部分を押すと、理由が表示されます。";
  const body = document.createElement("p");
  body.className = "marked-text";
  let pos = 0;
  for (const fix of fixes) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "fix";
    const del = document.createElement("del");
    del.textContent = fix.original;
    const ins = document.createElement("ins");
    ins.textContent = fix.corrected;
    button.append(del, " ", ins);
    button.addEventListener("click", () => { note.textContent = fix.reason; });
    body.append(answer.slice(pos, fix.start), button);
    pos = fix.end;
  }
  body.append(answer.slice(pos));
  box.append(body, note);
  resultContent.prepend(box);
}

async function runOCR(file) {
  if (!file || !file.type.startsWith("image/")) return;

  previewImg.src = URL.createObjectURL(file);
  previewWrapper.style.display = "block";
  ocrStatus.className = "";
  ocrStatus.textContent = "画像を読み込んでいます...";
  isReading = true;
  updateWordCount();

  try {
    const result = await Tesseract.recognize(file, "eng", {
      logger: (m) => {
        if (m.status === "recognizing text") {
          const pct = Math.round(m.progress * 100);
          ocrStatus.textContent = `文字を読み取り中... ${pct}%`;
        } else {
          ocrStatus.textContent = "読み取りの準備をしています...";
        }
      }
    });

    const extracted = result.data.text.trim();
    if (extracted) {
      usedOCR = true;
      textInput.value = textInput.value ? textInput.value + "\n" + extracted : extracted;
      updateWordCount();
      ocrStatus.textContent = "読み取りが終わりました。間違いがあれば、入力欄で直してください。";
    } else {
      ocrStatus.textContent = "文字が見つかりませんでした。文字がはっきり写った画像でお試しください。";
    }
  } catch (err) {
    ocrStatus.className = "error";
    console.error(err);
    ocrStatus.textContent = "画像を読み取れませんでした。もう一度お試しください。";
  } finally {
    isReading = false;
    updateWordCount();
  }
}

imageInput.addEventListener("change", (e) => {
  if (e.target.files[0]) runOCR(e.target.files[0]);
  e.target.value = "";
});

if (cameraInput) {
  cameraInput.addEventListener("change", (e) => {
    if (e.target.files[0]) runOCR(e.target.files[0]);
  e.target.value = "";
  });
}

dropzone.addEventListener("dragover", (e) => {
  e.preventDefault();
  dropzone.classList.add("dragover");
});

dropzone.addEventListener("dragleave", () => {
  dropzone.classList.remove("dragover");
});

dropzone.addEventListener("drop", (e) => {
  e.preventDefault();
  dropzone.classList.remove("dragover");
  const file = e.dataTransfer?.files?.[0];
  if (file) runOCR(file);
});

window.addEventListener("paste", (e) => {
  const items = e.clipboardData?.items;
  // Wordなどから文章をコピーすると画像も一緒に入るので、文字があるときは通常の貼り付けにする
  if (!items || e.clipboardData.getData("text/plain").trim()) return;
  for (const item of items) {
    if (item.type.startsWith("image/")) {
      const active = document.activeElement;
      if (hasQuestion && (active === questionInput || active === sourceInput)) {
        readIntoField(item.getAsFile(), active);
      } else {
        runOCR(item.getAsFile());
      }
      break;
    }
  }
});

textInput.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
    e.preventDefault();
    submitBtn.click();
  }
});

copyBtn.addEventListener("click", async () => {
  if (!lastRawReply) return;
  try {
    await navigator.clipboard.writeText(lastRawReply);
    const originalText = copyBtn.textContent;
    copyBtn.textContent = "コピーしました";
    setTimeout(() => { copyBtn.textContent = originalText; }, 1500);
  } catch (err) {
    alert("コピーに失敗しました。");
  }
});

submitBtn.addEventListener("click", async () => {
  const text = textInput.value.trim();
  if (JAPANESE.test(text) || extraProblem() || countWords(text) < minWords || sentLog.some(item => item.key === sentKey()) || extraReading > 0 || isReading || isSending) return;

  const key = sentKey();
  isSending = true;
  submitBtn.disabled = true;
  submitBtn.textContent = "チェック中...";
  copyBtn.style.display = "none";
  resultCard.style.display = "block";
  resultContent.innerHTML = `<div class="loading-state"><div class="spinner"></div><span>AIが添削しています...</span></div>`;
  scrollToResult();

  // 応答がないまま待ち続けないようにする
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 90000);

  try {
    const res = await fetch(GAS_URL, {
      method: "POST",
      signal: controller.signal,
      body: JSON.stringify({
        text: buildText(text),
        task: task,
        mode: currentMode,
        sourceType: usedOCR ? "ocr" : "text",
        client: getClientInfo()
      })
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (!data.reply) throw Object.assign(new Error(data.error || "empty reply"), { userMessage: data.error });
    lastRawReply = data.reply;
    sentLog = [{ key, reply: data.reply }, ...sentLog].slice(0, 20);
    try {
      localStorage.setItem(SENT_KEY, JSON.stringify(sentLog));
    } catch (err) {
      // 保存できなくても結果は表示する
    }
    resultContent.innerHTML = renderMarkdown(lastRawReply);
    showMarkedAnswer(lastRawReply, text);
    copyBtn.style.display = "inline-block";
    scrollToResult();
  } catch (err) {
    console.error(err);
    lastRawReply = "";
    const reason = err.name === "AbortError"
      ? "時間内に返事がありませんでした。少し待ってから、もう一度お試しください。"
      : err.userMessage || "チェックできませんでした。インターネット接続を確認して、もう一度お試しください。";
    resultContent.innerHTML = `<p class="error-message"></p>`;
    resultContent.firstChild.textContent = reason;
  } finally {
    clearTimeout(timer);
    isSending = false;
    submitBtn.textContent = "チェックする";
    updateWordCount();
  }
});

// 自分の英文だけを消す（問題文は残す）
document.getElementById("clear-btn").addEventListener("click", () => {
  if (!textInput.value || isReading || !confirm("入力した英文を消しますか？")) return;
  textInput.value = "";
  textInput.dispatchEvent(new Event("input"));
  textInput.focus();
});
