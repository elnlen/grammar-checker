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

// 送信に必要な最低語数
const MIN_WORDS = {
  general: 5,
  eiken_1: 200,
  eiken_pre1: 120,
  eiken_2: 80,
  eiken_pre2: 50,
  eiken_3: 25,
  ielts: 150,
  toefl: 100,
  business_email: 20
};
const minWords = MIN_WORDS[currentMode] || MIN_WORDS.general;

// 目安の上限語数（超えても送信できます）
const MAX_WORDS = { eiken_1: 240, eiken_pre1: 150, eiken_2: 100, eiken_pre2: 60, eiken_3: 35 };
const maxWords = MAX_WORDS[currentMode];

// 入力中の英文は、このブラウザに保存します（全モード共通）
const DRAFT_KEY = "grammar-check-draft";
const inputMessage = document.getElementById("input-message");

// ひらがな・カタカナ・漢字・全角文字
const JAPANESE = /[\u3000-\u30ff\u3400-\u9fff\uf900-\ufaff\uff00-\uffef]/;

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

function updateWordCount() {
  const words = countWords(textInput.value);
  const hasJapanese = JAPANESE.test(textInput.value);
  const ready = !hasJapanese && words >= minWords;

  wordCountEl.textContent = words < minWords ? `${words} / ${minWords}語` : `${words}語`;

  if (hasJapanese) {
    inputMessage.textContent = "日本語や全角文字は使えません。半角の英語で入力してください。";
  } else if (ready) {
    inputMessage.textContent = maxWords && words > maxWords
      ? `目安の上限（${maxWords}語）を超えています。このままでもチェックできます。`
      : "チェックできます。";
  } else if (words === 0) {
    inputMessage.textContent = `英語で${minWords}語以上入力すると、チェックできます。`;
  } else {
    inputMessage.textContent = `あと${minWords - words}語でチェックできます。`;
  }
  inputMessage.classList.toggle("error", hasJapanese);
  submitBtn.disabled = !ready || isReading || isSending;
  saveDraft();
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
  if (!items) return;
  for (const item of items) {
    if (item.type.startsWith("image/")) {
      runOCR(item.getAsFile());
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
  if (JAPANESE.test(text) || countWords(text) < minWords || isReading || isSending) return;

  isSending = true;
  submitBtn.disabled = true;
  submitBtn.textContent = "チェック中...";
  copyBtn.style.display = "none";
  resultCard.style.display = "block";
  resultContent.innerHTML = `<div class="loading-state"><div class="spinner"></div><span>AIが添削しています...</span></div>`;
  scrollToResult();

  try {
    const res = await fetch(GAS_URL, {
      method: "POST",
      body: JSON.stringify({
        text: text,
        mode: currentMode,
        sourceType: usedOCR ? "ocr" : "text",
        client: getClientInfo()
      })
    });
    const data = await res.json();
    lastRawReply = data.reply || "";
    resultContent.innerHTML = renderMarkdown(lastRawReply);
    copyBtn.style.display = "inline-block";
    scrollToResult();
  } catch (err) {
    console.error(err);
    resultContent.innerHTML = `<p class="error-message">チェックできませんでした。インターネット接続を確認して、もう一度お試しください。</p>`;
  } finally {
    isSending = false;
    submitBtn.textContent = "チェックする";
    updateWordCount();
  }
});
