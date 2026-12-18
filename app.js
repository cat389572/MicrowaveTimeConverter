"use strict";

const VERSION_CHECK_INTERVAL_MS = 5 * 60 * 1000;
const RELOAD_DELAY_MS = 1500;

const state = {
  config: null,
  sourceWatt: null,
  targetWatt: null,
  minutesText: "",
  secondsText: "",
  currentVersion: null,
  hasUnsavedInput: false,
  isGuardHistoryPushed: false,
  errorMessage: "",
  statusMessage: ""
};

const elements = {};

document.addEventListener("DOMContentLoaded", () => {
  cacheElements();
  bindEvents();
  initializeApp();
});

function cacheElements() {
  elements.statusBanner = document.getElementById("status-banner");
  elements.errorBanner = document.getElementById("error-banner");
  elements.sourcePrimaryButtons = document.getElementById("source-primary-buttons");
  elements.sourcePresetButtons = document.getElementById("source-preset-buttons");
  elements.sourceWattInput = document.getElementById("source-watt-input");
  elements.sourceMinutesInput = document.getElementById("source-minutes-input");
  elements.sourceSecondsInput = document.getElementById("source-seconds-input");
  elements.sourceTimePresets = document.getElementById("source-time-presets");
  elements.sourceTimeAdjustments = document.getElementById("source-time-adjustments");
  elements.targetPrimaryButtons = document.getElementById("target-primary-buttons");
  elements.targetPresetButtons = document.getElementById("target-preset-buttons");
  elements.targetWattInput = document.getElementById("target-watt-input");
  elements.resultMain = document.getElementById("result-main");
  elements.resultDetail = document.getElementById("result-detail");
  elements.resetButton = document.getElementById("reset-button");
  elements.appVersion = document.getElementById("app-version");
}

function bindEvents() {
  elements.sourceWattInput.addEventListener("input", (event) => {
    handleWattInput("source", event.target.value);
  });

  elements.targetWattInput.addEventListener("input", (event) => {
    handleWattInput("target", event.target.value);
  });

  elements.sourceMinutesInput.addEventListener("input", (event) => {
    state.minutesText = event.target.value.trim();
    updateAppState();
  });

  elements.sourceSecondsInput.addEventListener("input", (event) => {
    state.secondsText = event.target.value.trim();
    updateAppState();
  });

  elements.resetButton.addEventListener("click", handleReset);

  window.addEventListener("beforeunload", handleBeforeUnload);
  window.addEventListener("popstate", handlePopState);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      checkForVersionUpdate();
    }
  });
}

async function initializeApp() {
  registerServiceWorker();

  try {
    const config = await fetchAndValidateConfig();
    state.config = config;
    state.sourceWatt = config.defaultSourceWatt;
    state.targetWatt = config.defaultTargetWatt;

    renderWattButtons("source");
    renderWattButtons("target");
    renderTimeButtons();
    syncInputsFromState();
    updateAppState();
  } catch (error) {
    showFatalError(`設定の読み込みに失敗しました: ${error.message}`);
  }

  await initializeVersionCheck();
}

async function fetchAndValidateConfig() {
  const response = await fetch("./config.json", { cache: "no-store" });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }

  const data = await response.json();
  const requiredNumbers = [
    "defaultSourceWatt",
    "defaultTargetWatt",
    "minWatt",
    "maxWatt",
    "maxMinutes",
    "maxSeconds",
    "roundStepSeconds"
  ];

  for (const key of requiredNumbers) {
    if (typeof data[key] !== "number" || !Number.isFinite(data[key])) {
      throw new Error(`config.json の ${key} が不正です`);
    }
  }

  if (!Array.isArray(data.primaryWatts) || !Array.isArray(data.presetWatts)) {
    throw new Error("config.json のワット数一覧が不正です");
  }

  if (!Array.isArray(data.presetTimesSeconds) || !Array.isArray(data.timeAdjustmentsSeconds)) {
    throw new Error("config.json の時間ボタン設定が不正です");
  }

  return data;
}

function renderWattButtons(role) {
  const primaryContainer =
    role === "source" ? elements.sourcePrimaryButtons : elements.targetPrimaryButtons;
  const presetContainer =
    role === "source" ? elements.sourcePresetButtons : elements.targetPresetButtons;

  primaryContainer.replaceChildren();
  presetContainer.replaceChildren();

  const primarySet = new Set(state.config.primaryWatts);

  for (const watt of state.config.primaryWatts) {
    primaryContainer.appendChild(createWattButton(role, watt));
  }

  for (const watt of state.config.presetWatts) {
    if (!primarySet.has(watt)) {
      presetContainer.appendChild(createWattButton(role, watt));
    }
  }
}

function createWattButton(role, watt) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "watt-button";
  button.dataset.role = role;
  button.dataset.watt = String(watt);
  button.textContent = `${watt}W`;
  button.addEventListener("click", () => {
    if (role === "source") {
      state.sourceWatt = watt;
    } else {
      state.targetWatt = watt;
    }
    syncInputsFromState();
    updateAppState();
  });
  return button;
}

function renderTimeButtons() {
  elements.sourceTimePresets.replaceChildren();
  elements.sourceTimeAdjustments.replaceChildren();

  for (const totalSeconds of state.config.presetTimesSeconds) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "time-button time-preset-button";
    button.dataset.seconds = String(totalSeconds);
    button.textContent = formatTimeLabel(totalSeconds);
    button.addEventListener("click", () => {
      setTotalSourceSeconds(totalSeconds);
    });
    elements.sourceTimePresets.appendChild(button);
  }

  for (const deltaSeconds of state.config.timeAdjustmentsSeconds) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "time-button time-button-adjust";
    button.textContent = formatAdjustmentLabel(deltaSeconds);
    button.addEventListener("click", () => {
      adjustSourceSeconds(deltaSeconds);
    });
    elements.sourceTimeAdjustments.appendChild(button);
  }
}

function formatTimeLabel(totalSeconds) {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes > 0 && seconds > 0) {
    return `${minutes}分${seconds}秒`;
  }
  if (minutes > 0) {
    return `${minutes}分`;
  }
  return `${seconds}秒`;
}

function formatAdjustmentLabel(deltaSeconds) {
  const sign = deltaSeconds > 0 ? "+" : "-";
  return `${sign}${formatTimeLabel(Math.abs(deltaSeconds))}`;
}

function setTotalSourceSeconds(totalSeconds) {
  const maxTotalSeconds = state.config.maxMinutes * 60 + state.config.maxSeconds;
  const clamped = Math.max(0, Math.min(maxTotalSeconds, totalSeconds));
  const minutes = Math.floor(clamped / 60);
  const seconds = clamped % 60;

  state.minutesText = clamped === 0 ? "" : String(minutes);
  state.secondsText = clamped === 0 ? "" : String(seconds);
  syncInputsFromState();
  updateAppState();
}

function adjustSourceSeconds(deltaSeconds) {
  const currentMinutes = /^\d+$/.test(state.minutesText) ? Number(state.minutesText) : 0;
  const currentSeconds = /^\d+$/.test(state.secondsText) ? Number(state.secondsText) : 0;
  const currentTotal = currentMinutes * 60 + currentSeconds;
  setTotalSourceSeconds(currentTotal + deltaSeconds);
}

function handleWattInput(role, rawValue) {
  const trimmed = rawValue.trim();
  const parsed = trimmed === "" ? NaN : Number(trimmed);

  if (role === "source") {
    state.sourceWatt = Number.isFinite(parsed) ? parsed : null;
  } else {
    state.targetWatt = Number.isFinite(parsed) ? parsed : null;
  }

  updateAppState({ skipInputSync: true });
}

function syncInputsFromState() {
  elements.sourceWattInput.value = state.sourceWatt === null ? "" : String(state.sourceWatt);
  elements.targetWattInput.value = state.targetWatt === null ? "" : String(state.targetWatt);
  elements.sourceMinutesInput.value = state.minutesText;
  elements.sourceSecondsInput.value = state.secondsText;
}

function updateAppState(options = {}) {
  if (!state.config) {
    return;
  }

  updateButtonSelection();
  updateUnsavedGuard();

  const validation = validateInputs();
  if (!validation.valid) {
    state.errorMessage = validation.message;
    renderResult(null);
    renderBanners();
    return;
  }

  state.errorMessage = "";
  if (validation.totalSourceSeconds === 0) {
    renderResult(null);
    renderBanners();
    return;
  }

  const calculation = calculateConvertedTime(
    validation.sourceWatt,
    validation.targetWatt,
    validation.totalSourceSeconds,
    state.config.roundStepSeconds
  );

  renderResult(calculation);
  renderBanners();

  if (!options.skipInputSync) {
    syncInputsFromState();
  }
}

function updateButtonSelection() {
  const buttons = document.querySelectorAll(".watt-button");
  for (const button of buttons) {
    const role = button.dataset.role;
    const watt = Number(button.dataset.watt);
    const activeWatt = role === "source" ? state.sourceWatt : state.targetWatt;
    button.classList.toggle("is-selected", watt === activeWatt);
  }

  const isMinutesValid = state.minutesText === "" || /^\d+$/.test(state.minutesText);
  const isSecondsValid = state.secondsText === "" || /^\d+$/.test(state.secondsText);
  const currentTotalSeconds =
    isMinutesValid && isSecondsValid
      ? (state.minutesText === "" ? 0 : Number(state.minutesText)) * 60 +
        (state.secondsText === "" ? 0 : Number(state.secondsText))
      : -1;

  const timeButtons = document.querySelectorAll(".time-preset-button");
  for (const button of timeButtons) {
    const presetSeconds = Number(button.dataset.seconds);
    button.classList.toggle("is-selected", presetSeconds === currentTotalSeconds && currentTotalSeconds > 0);
  }
}

function validateInputs() {
  const { minWatt, maxWatt, maxMinutes, maxSeconds } = state.config;

  if (state.sourceWatt === null || !Number.isInteger(state.sourceWatt)) {
    return { valid: false, message: "元のワット数は整数で入力してください。" };
  }
  if (state.sourceWatt < minWatt || state.sourceWatt > maxWatt) {
    return { valid: false, message: `元のワット数は ${minWatt}W から ${maxWatt}W の範囲で入力してください。` };
  }

  if (state.targetWatt === null || !Number.isInteger(state.targetWatt)) {
    return { valid: false, message: "変換先のワット数は整数で入力してください。" };
  }
  if (state.targetWatt < minWatt || state.targetWatt > maxWatt) {
    return { valid: false, message: `変換先のワット数は ${minWatt}W から ${maxWatt}W の範囲で入力してください。` };
  }

  const minutesResult = parseOptionalInteger(state.minutesText, 0, maxMinutes, "分");
  if (!minutesResult.valid) {
    return { valid: false, message: minutesResult.message };
  }

  const secondsResult = parseOptionalInteger(state.secondsText, 0, maxSeconds, "秒");
  if (!secondsResult.valid) {
    return { valid: false, message: secondsResult.message };
  }

  const totalSourceSeconds = minutesResult.value * 60 + secondsResult.value;
  return {
    valid: true,
    sourceWatt: state.sourceWatt,
    targetWatt: state.targetWatt,
    totalSourceSeconds
  };
}

function parseOptionalInteger(text, min, max, label) {
  if (text === "") {
    return { valid: true, value: 0 };
  }
  if (!/^\d+$/.test(text)) {
    return { valid: false, message: `${label}は0以上の整数で入力してください。` };
  }
  const value = Number(text);
  if (value < min || value > max) {
    return { valid: false, message: `${label}は ${min} から ${max} の範囲で入力してください。` };
  }
  return { valid: true, value };
}

function calculateConvertedTime(sourceWatt, targetWatt, totalSourceSeconds, roundStepSeconds) {
  const rawSeconds = (sourceWatt * totalSourceSeconds) / targetWatt;
  const roundedSeconds = Math.round(rawSeconds / roundStepSeconds) * roundStepSeconds;
  const minutes = Math.floor(roundedSeconds / 60);
  const seconds = roundedSeconds % 60;

  return {
    rawSeconds,
    roundedSeconds,
    minutes,
    seconds
  };
}

function renderResult(calculation) {
  if (!calculation) {
    elements.resultMain.textContent = "時間を入力してください";
    elements.resultDetail.textContent = "";
    return;
  }

  const { minutes, seconds, roundedSeconds, rawSeconds } = calculation;
  if (minutes > 0) {
    elements.resultMain.textContent = `${minutes}分 ${seconds}秒`;
  } else {
    elements.resultMain.textContent = `${seconds}秒`;
  }

  const formattedRaw = Math.round(rawSeconds * 10) / 10;
  elements.resultDetail.textContent = `合計 ${roundedSeconds}秒 (計算値: 約${formattedRaw}秒)`;
}

function renderBanners() {
  if (state.errorMessage) {
    elements.errorBanner.textContent = state.errorMessage;
    elements.errorBanner.hidden = false;
  } else {
    elements.errorBanner.textContent = "";
    elements.errorBanner.hidden = true;
  }

  if (state.statusMessage) {
    elements.statusBanner.textContent = state.statusMessage;
    elements.statusBanner.hidden = false;
  } else {
    elements.statusBanner.textContent = "";
    elements.statusBanner.hidden = true;
  }
}

function showFatalError(message) {
  state.errorMessage = message;
  renderBanners();
}

function handleReset() {
  if (!state.config) {
    return;
  }
  state.sourceWatt = state.config.defaultSourceWatt;
  state.targetWatt = state.config.defaultTargetWatt;
  state.minutesText = "";
  state.secondsText = "";
  state.errorMessage = "";
  syncInputsFromState();
  updateAppState();
}

function updateUnsavedGuard() {
  if (!state.config) {
    state.hasUnsavedInput = false;
    return;
  }

  const hasTimeInput = state.minutesText !== "" || state.secondsText !== "";
  const isWattChanged =
    state.sourceWatt !== state.config.defaultSourceWatt ||
    state.targetWatt !== state.config.defaultTargetWatt;

  state.hasUnsavedInput = hasTimeInput || isWattChanged;

  // 入力中のみ履歴を1段積んで、意図しない「戻る」操作を検知できるようにする
  if (state.hasUnsavedInput && !state.isGuardHistoryPushed) {
    history.pushState({ guard: true }, "");
    state.isGuardHistoryPushed = true;
  }
}

function handleBeforeUnload(event) {
  if (!state.hasUnsavedInput) {
    return;
  }
  event.preventDefault();
  event.returnValue = "";
}

function handlePopState() {
  if (!state.hasUnsavedInput) {
    state.isGuardHistoryPushed = false;
    return;
  }

  const shouldLeave = window.confirm("入力中の内容があります。ページを離れますか？");
  if (shouldLeave) {
    state.hasUnsavedInput = false;
    state.isGuardHistoryPushed = false;
    history.back();
  } else {
    history.pushState({ guard: true }, "");
    state.isGuardHistoryPushed = true;
  }
}

async function initializeVersionCheck() {
  try {
    const version = await fetchVersion();
    state.currentVersion = version;
    elements.appVersion.textContent = `バージョン: ${version}`;
    window.setInterval(checkForVersionUpdate, VERSION_CHECK_INTERVAL_MS);
  } catch (error) {
    elements.appVersion.textContent = "バージョン: 取得失敗";
  }
}

async function fetchVersion() {
  const response = await fetch("./version.json", { cache: "no-store" });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  const data = await response.json();
  if (typeof data.version !== "string" || data.version.trim() === "") {
    throw new Error("version.json の形式が不正です");
  }
  return data.version.trim();
}

async function checkForVersionUpdate() {
  if (!state.currentVersion) {
    return;
  }

  try {
    const latestVersion = await fetchVersion();
    if (latestVersion !== state.currentVersion) {
      state.statusMessage = `新しいバージョン (${latestVersion}) が公開されました。ページを再読み込みします。`;
      renderBanners();
      // 更新による自動リロード時は誤操作防止ダイアログを出さない
      state.hasUnsavedInput = false;
      await clearAppCachesAndUpdateWorker();
      window.setTimeout(() => {
        window.location.reload();
      }, RELOAD_DELAY_MS);
    }
  } catch (error) {
    // ネットワーク一時断などでは既存画面の操作を継続する
  }
}

async function clearAppCachesAndUpdateWorker() {
  if ("caches" in window) {
    const keys = await caches.keys();
    await Promise.all(keys.map((key) => caches.delete(key)));
  }

  if ("serviceWorker" in navigator) {
    const registration = await navigator.serviceWorker.getRegistration();
    if (registration) {
      await registration.update();
    }
  }
}

function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) {
    return;
  }
  navigator.serviceWorker.register("./sw.js").catch(() => {
    // オフライン環境や非HTTPS環境での登録失敗時は通常動作を継続する
  });
}
