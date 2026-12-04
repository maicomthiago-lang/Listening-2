import {historyStorageReady} from "./history-storage.js";

const $ = (selector) => document.querySelector(selector);
const isNativeApp = Boolean(window.Capacitor?.isNativePlatform?.());
const NATIVE_API_BASE = "https://listening-2.vercel.app";
const API_BASE = isNativeApp ? (window.LISTEN_API_BASE || NATIVE_API_BASE) : "";
const DOWNLOAD_API_BASE = window.LISTEN_DOWNLOAD_API_BASE || API_BASE;
const apiUrl = path => new URL(path, API_BASE || location.origin).toString();
const downloadApiUrl = (source, kind, quality) => {
  const url = new URL("/api/download", DOWNLOAD_API_BASE || location.origin);
  if (typeof source === "string") {
    url.searchParams.set("url", source);
  } else {
    url.searchParams.set("title", source.title || "");
    url.searchParams.set("artist", source.artist || "");
  }
  url.searchParams.set("kind", kind);
  url.searchParams.set("quality", String(quality));
  return url.toString();
};

const CAPTURE_DURATION_MS = 10000;
const CONTINUOUS_DELAY_MS = 2500;
const TARGET_SAMPLE_RATE = 16000;
const SILENCE_RMS_THRESHOLD = 0.002;
const HISTORY_STORAGE_KEY = "listen.history.v1";
const PRESET_STORAGE_KEY = "listen.preset.v1";
const SESSION_TOKEN_KEY = "listen.audd_token.v1";
const MAX_HISTORY_ITEMS = 25;

const QUALITY_OPTIONS = {
  audio: ["128 kbps", "192 kbps", "320 kbps", "Lossless"],
  video: ["720p", "1080p", "1440p", "2160p (4K)"],
  both: ["720p + Áudio", "1080p + Áudio", "1440p + Áudio", "2160p (4K) + Áudio"],
};

const DEFAULT_PRESET = {
  folder: "Listen",
  layout: "separate", // separate | list
  kind: "audio", // audio | video | both
  quality: "320 kbps",
  autoCreate: true,
  openYoutube: false,
  ytPlaylist: "Listen — Offline",
  autoYoutubePlaylist: false,
};

const elements = {
  dot: $("#dot"),
  status: $("#status"),
  menuListen: $("#menuListen"),
  menuDownloads: $("#menuDownloads"),
  menuSettings: $("#menuSettings"),
  listenPanel: $("#listenPanel"),
  settingsPanel: $("#settingsPanel"),
  downloadsPanel: $("#downloadsPanel"),
  resultsPanel: $("#resultsPanel"),
  downloadForm: $("#downloadForm"),
  downloadUrl: $("#downloadUrl"),
  downloadKind: $("#downloadKind"),
  downloadQualityWrap: $("#downloadQualityWrap"),
  downloadQuality: $("#downloadQuality"),
  downloadSubmit: $("#downloadSubmit"),
  banner: $("#banner"),
  bannerText: $("#bannerText"),
  tokenSetup: $("#tokenSetup"),
  tokenInput: $("#tokenInput"),
  saveTokenBtn: $("#saveTokenBtn"),
  demoTokenBtn: $("#demoTokenBtn"),
  listen: $("#listen"),
  youtubeCaptureBtn: $("#youtubeCaptureBtn"),
  cancel: $("#cancel"),
  uploadBtn: $("#uploadBtn"),
  audioFile: $("#audioFile"),
  micPickerWrap: $("#micPickerWrap"),
  micSelect: $("#micSelect"),
  once: $("#once"),
  continuous: $("#continuous"),
  meterWrap: $("#meterWrap"),
  meterLabel: $("#meterLabel"),
  meterCountdown: $("#meterCountdown"),
  meterBars: $("#meterBars"),
  progressFill: $("#progressFill"),
  empty: $("#empty"),
  result: $("#result"),
  cover: $("#cover"),
  title: $("#title"),
  artist: $("#artist"),
  album: $("#album"),
  releaseDate: $("#releaseDate"),
  previewWrap: $("#previewWrap"),
  previewAudio: $("#previewAudio"),
  addToYtPlaylistBtn: $("#addToYtPlaylistBtn"),
  applyPresetNow: $("#applyPresetNow"),
  save: $("#save"),
  copy: $("#copy"),
  youtubeLink: $("#youtubeLink"),
  official: $("#official"),
  spotifyLink: $("#spotifyLink"),
  appleLink: $("#appleLink"),
  auddLink: $("#auddLink"),
  pickBaseDir: $("#pickBaseDir"),
  clearBaseDir: $("#clearBaseDir"),
  openFolderSettings: $("#openFolderSettings"),
  openFolderDownloads: $("#openFolderDownloads"),
  openFolderHistory: $("#openFolderHistory"),
  presetFolder: $("#presetFolder"),
  presetLayout: $("#presetLayout"),
  presetKind: $("#presetKind"),
  presetQuality: $("#presetQuality"),
  presetAutoCreate: $("#presetAutoCreate"),
  presetOpenYoutube: $("#presetOpenYoutube"),
  presetYtPlaylist: $("#presetYtPlaylist"),
  presetAutoYoutubePlaylist: $("#presetAutoYoutubePlaylist"),
  ytStatus: $("#ytStatus"),
  ytConnectBtn: $("#ytConnectBtn"),
  ytDisconnectBtn: $("#ytDisconnectBtn"),
  ytPlaylistLinks: $("#ytPlaylistLinks"),
  openYtPlaylist: $("#openYtPlaylist"),
  openYtMusicPlaylist: $("#openYtMusicPlaylist"),
  baseDirStatus: $("#baseDirStatus"),
  saveForm: $("#saveform"),
  kind: $("#kind"),
  qualityWrap: $("#qualitywrap"),
  quality: $("#quality"),
  folder: $("#folder"),
  source: $("#source"),
  saveNotes: $("#saveNotes"),
  saveSubmit: $("#saveSubmit"),
  history: $("#history"),
  downloadHistory: $("#downloadHistory"),
  clearHistory: $("#clearHistory"),
  toast: $("#toast"),
};

const state = {
  mode: "once",
  phase: "idle", // idle | listening | recognizing
  sessionId: 0,
  stream: null,
  recorder: null,
  chunks: [],
  captureTimer: null,
  continuousTimer: null,
  meterRaf: null,
  captureStartedAt: 0,
  abortController: null,
  toastTimer: null,
  currentSong: null,
  history: [],
  preset: { ...DEFAULT_PRESET },
  baseDirHandle: null,
  nativeBaseDirLabel: "",
  youtubeConfigured: false,
  youtubeConnected: false,
  selectedMicId: "",
};

function toast(message) {
  elements.toast.textContent = message;
  elements.toast.classList.remove("hidden");
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => {
    elements.toast.classList.add("hidden");
  }, 3800);
}

function setStatus(text, tone = "idle") {
  elements.status.textContent = text;
  elements.dot.classList.remove("on", "busy", "error");
  if (tone === "listening") elements.dot.classList.add("on");
  if (tone === "busy") elements.dot.classList.add("busy");
  if (tone === "error") elements.dot.classList.add("error");
}

function getSessionToken() {
  try {
    return (sessionStorage.getItem(SESSION_TOKEN_KEY) || "").trim();
  } catch {
    return "";
  }
}

function setSessionToken(token) {
  try {
    const clean = token.trim();
    if (clean) {
      sessionStorage.setItem(SESSION_TOKEN_KEY, clean);
    } else {
      sessionStorage.removeItem(SESSION_TOKEN_KEY);
    }
  } catch {
    // Ignore storage errors.
  }
}

function showBanner(message, tone = "", showSetup = false) {
  if (!message) {
    elements.banner.classList.add("hidden");
    elements.tokenSetup.classList.add("hidden");
    return;
  }
  elements.bannerText.textContent = message;
  elements.banner.className = `banner${tone ? ` ${tone}` : ""}`;
  elements.tokenSetup.classList.toggle("hidden", !showSetup);
}

function updateControls() {
  const isListening = state.phase === "listening";
  const isRecognizing = state.phase === "recognizing";
  const isBusy = isListening || isRecognizing;

  elements.listen.disabled = isBusy;
  elements.youtubeCaptureBtn.disabled = isBusy;
  elements.uploadBtn.disabled = isBusy;
  elements.cancel.classList.toggle("hidden", !isBusy);
  elements.meterWrap.classList.toggle("hidden", !isListening);

  if (isListening) {
    elements.listen.textContent = "◉  Ouvindo…";
  } else if (isRecognizing) {
    elements.listen.textContent = "◌  Identificando…";
  } else {
    elements.listen.textContent = "◉  Ouvir agora";
  }
}

function setMode(nextMode) {
  state.mode = nextMode;
  elements.once.classList.toggle("active", nextMode === "once");
  elements.continuous.classList.toggle("active", nextMode === "continuous");
  elements.once.setAttribute("aria-pressed", String(nextMode === "once"));
  elements.continuous.setAttribute("aria-pressed", String(nextMode === "continuous"));

  if (nextMode === "continuous") {
    toast("Escuta contínua ativa. Deixe esta aba aberta.");
    if (state.phase === "idle") {
      startCapture();
    }
  } else {
    cancelActiveWork("Pronto para ouvir");
  }
}

function releaseAudioResources() {
  clearTimeout(state.captureTimer);
  state.captureTimer = null;

  if (state.meterRaf) {
    cancelAnimationFrame(state.meterRaf);
    state.meterRaf = null;
  }

  if (state.recorder) {
    const rec = state.recorder;
    rec.state = "inactive";
    try {
      if (rec.mediaRecorder && rec.mediaRecorder.state !== "inactive") {
        rec.mediaRecorder.ondataavailable = null;
        rec.mediaRecorder.onstop = null;
        rec.mediaRecorder.stop();
      }
    } catch {
      // Ignore MediaRecorder stop errors.
    }
    try {
      rec.processor?.disconnect();
      rec.source?.disconnect();
      rec.analyser?.disconnect();
      if (rec.context && rec.context.state !== "closed") {
        rec.context.close();
      }
    } catch {
      // Ignore cleanup errors on already-closed nodes.
    }
    state.recorder = null;
  }

  if (state.stream) {
    state.stream.getTracks().forEach((track) => track.stop());
    state.stream = null;
  }
}

function cancelActiveWork(statusText = "Captura cancelada") {
  state.sessionId += 1;
  clearTimeout(state.continuousTimer);
  state.continuousTimer = null;

  if (state.abortController) {
    state.abortController.abort();
    state.abortController = null;
  }

  releaseAudioResources();
  state.chunks = [];
  state.phase = "idle";
  updateControls();
  setStatus(statusText, "idle");
}

function buildMeterBars() {
  const fragment = document.createDocumentFragment();
  for (let i = 0; i < 16; i += 1) {
    fragment.appendChild(document.createElement("span"));
  }
  elements.meterBars.replaceChildren(fragment);
}

function pickRecorderMimeType() {
  if (typeof window.MediaRecorder !== "function") return null;
  const candidates = [
    { mimeType: "audio/webm;codecs=opus", ext: "webm" },
    { mimeType: "audio/webm", ext: "webm" },
    { mimeType: "audio/mp4", ext: "m4a" },
    { mimeType: "audio/ogg;codecs=opus", ext: "ogg" },
  ];
  if (typeof MediaRecorder.isTypeSupported === "function") {
    for (const candidate of candidates) {
      if (MediaRecorder.isTypeSupported(candidate.mimeType)) {
        return candidate;
      }
    }
  }
  return { mimeType: "", ext: "webm" };
}

async function refreshMicrophoneList(activeDeviceId = "") {
  if (!navigator.mediaDevices?.enumerateDevices) return;
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const mics = devices.filter((d) => d.kind === "audioinput");
    if (!mics.length) {
      elements.micPickerWrap.classList.add("hidden");
      return;
    }
    const hasLabels = mics.some((d) => d.label);
    if (!hasLabels && mics.length <= 1) {
      elements.micPickerWrap.classList.add("hidden");
      return;
    }

    const preferred = activeDeviceId || state.selectedMicId || "";
    const fragment = document.createDocumentFragment();
    const defaultOpt = document.createElement("option");
    defaultOpt.value = "";
    defaultOpt.textContent = "Padrão do sistema";
    fragment.appendChild(defaultOpt);

    mics.forEach((mic, index) => {
      if (!mic.deviceId || mic.deviceId === "default") return;
      const opt = document.createElement("option");
      opt.value = mic.deviceId;
      opt.textContent = mic.label || `Microfone ${index + 1}`;
      fragment.appendChild(opt);
    });

    elements.micSelect.replaceChildren(fragment);
    if (preferred && Array.from(elements.micSelect.options).some((o) => o.value === preferred)) {
      elements.micSelect.value = preferred;
      state.selectedMicId = preferred;
    } else {
      elements.micSelect.value = "";
    }
    elements.micPickerWrap.classList.remove("hidden");
  } catch {
    // Ignore device enumeration errors.
  }
}

function animateMeter() {
  if (state.phase !== "listening" || !state.recorder) return;

  const { analyser, freqData } = state.recorder;
  const bars = elements.meterBars.children;
  if (analyser && freqData) {
    analyser.getByteFrequencyData(freqData);
    const step = Math.max(1, Math.floor(freqData.length / bars.length));
    for (let i = 0; i < bars.length; i += 1) {
      const value = freqData[i * step] || 0;
      const height = Math.max(4, Math.round((value / 255) * 28));
      bars[i].style.height = `${height}px`;
    }
  } else {
    const pulse = (Date.now() % 1000) / 1000;
    for (let i = 0; i < bars.length; i += 1) {
      const wave = Math.abs(Math.sin((pulse + i * 0.08) * Math.PI));
      bars[i].style.height = `${Math.max(4, Math.round(wave * 18))}px`;
    }
  }

  const elapsed = Date.now() - state.captureStartedAt;
  const remainingSec = Math.max(0, (CAPTURE_DURATION_MS - elapsed) / 1000);
  const progress = Math.min(100, (elapsed / CAPTURE_DURATION_MS) * 100);
  elements.meterCountdown.textContent = `${remainingSec.toFixed(1)}s`;
  elements.progressFill.style.width = `${progress}%`;

  state.meterRaf = requestAnimationFrame(animateMeter);
}

async function startCapture(sourceType = "microphone") {
  if (state.phase !== "idle") return;

  const captureYoutubeTab = sourceType === "youtube-tab";
  if (!captureYoutubeTab && !window.isSecureContext) {
    setStatus("Conexão insegura para o microfone", "error");
    toast("O navegador só libera o microfone em HTTPS ou em localhost. Abra o PWA pelo endereço seguro.");
    return;
  }

  const captureAvailable = captureYoutubeTab
    ? navigator.mediaDevices?.getDisplayMedia
    : navigator.mediaDevices?.getUserMedia;
  if (!navigator.mediaDevices || !captureAvailable) {
    setStatus(captureYoutubeTab ? "Captura de aba não suportada" : "Microfone não suportado", "error");
    toast(
      captureYoutubeTab
        ? "Este navegador não oferece captura de áudio de abas. Use Chrome ou Edge atualizado."
        : "Este navegador não oferece suporte à captura de microfone. Use “Enviar áudio”."
    );
    return;
  }

  if (captureYoutubeTab && state.mode !== "once") {
    setMode("once");
  }

  clearTimeout(state.continuousTimer);
  state.continuousTimer = null;

  const currentSession = ++state.sessionId;
  state.phase = "listening";
  updateControls();
  setStatus(captureYoutubeTab ? "Selecione a aba do YouTube…" : "Solicitando microfone…", "listening");

  let context = null;
  try {
    let stream;
    if (captureYoutubeTab) {
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: true,
        preferCurrentTab: false,
        systemAudio: "include",
      });
    } else {
      const audioConstraints = {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      };
      if (state.selectedMicId) {
        audioConstraints.deviceId = { exact: state.selectedMicId };
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints });
      } catch (constraintErr) {
        if (
          constraintErr?.name === "OverconstrainedError" ||
          constraintErr?.name === "NotSupportedError" ||
          constraintErr?.name === "TypeError" ||
          constraintErr?.name === "NotFoundError"
        ) {
          state.selectedMicId = "";
          stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        } else {
          throw constraintErr;
        }
      }
    }

    const audioTracks = stream.getAudioTracks();
    if (audioTracks.length === 0) {
      stream.getTracks().forEach((track) => track.stop());
      const error = new Error(
        captureYoutubeTab
          ? "A captura veio sem áudio. Selecione a aba do YouTube e marque “Compartilhar áudio da aba”."
          : "Nenhuma faixa de áudio foi recebida do microfone selecionado."
      );
      error.name = "NoSharedAudioError";
      throw error;
    }

    if (currentSession !== state.sessionId) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }

    state.stream = stream;

    if (!captureYoutubeTab && !isNativeApp) {
      const activeId = audioTracks[0].getSettings?.().deviceId || "";
      refreshMicrophoneList(activeId);
    }

    const audioOnlyStream = new MediaStream(audioTracks);
    const recorderSpec = pickRecorderMimeType();
    let mediaRecorder = null;
    const mediaChunks = [];

    if (recorderSpec) {
      try {
        mediaRecorder = recorderSpec.mimeType
          ? new MediaRecorder(audioOnlyStream, { mimeType: recorderSpec.mimeType })
          : new MediaRecorder(audioOnlyStream);
        mediaRecorder.ondataavailable = (event) => {
          if (event.data && event.data.size > 0) {
            mediaChunks.push(event.data);
          }
        };
        mediaRecorder.start(250);
      } catch {
        mediaRecorder = null;
      }
    }

    // Visual meter via Web Audio (optional when MediaRecorder is active;
    // skip AudioContext on Android native app when MediaRecorder works so we
    // never request playback AudioFocus and pause music playing in other apps).
    let source = null;
    let analyser = null;
    let processor = null;
    let freqData = null;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    const shouldCreateAudioContext = Boolean(AudioCtx) && !(isNativeApp && mediaRecorder);

    if (shouldCreateAudioContext) {
      try {
        context = new AudioCtx();
        await context.resume().catch(() => {});
        source = context.createMediaStreamSource(audioOnlyStream);
        analyser = context.createAnalyser();
        analyser.fftSize = 64;
        freqData = new Uint8Array(analyser.frequencyBinCount);
        source.connect(analyser);

        if (!mediaRecorder) {
          const inputChannels = Math.max(1, Math.min(2, source.channelCount || 1));
          processor = context.createScriptProcessor(4096, inputChannels, 1);
          state.chunks = [];
          processor.onaudioprocess = (event) => {
            if (state.recorder?.state === "recording") {
              const channels = event.inputBuffer.numberOfChannels;
              const length = event.inputBuffer.length;
              if (channels <= 1) {
                state.chunks.push(new Float32Array(event.inputBuffer.getChannelData(0)));
              } else {
                const mixed = new Float32Array(length);
                for (let c = 0; c < channels; c += 1) {
                  const channelData = event.inputBuffer.getChannelData(c);
                  for (let i = 0; i < length; i += 1) {
                    mixed[i] += channelData[i] / channels;
                  }
                }
                state.chunks.push(mixed);
              }
            }
            event.outputBuffer.getChannelData(0).fill(0);
          };
          analyser.connect(processor);
          processor.connect(context.destination);
        }
      } catch {
        if (!mediaRecorder) {
          throw new Error("Este navegador não oferece suporte ao processamento de áudio.");
        }
      }
    } else if (!mediaRecorder) {
      throw new Error("Este navegador não oferece suporte à gravação de áudio.");
    }

    state.captureStartedAt = Date.now();
    state.recorder = {
      state: "recording",
      context,
      source,
      analyser,
      processor,
      mediaRecorder,
      mediaChunks,
      mimeType: mediaRecorder?.mimeType || recorderSpec?.mimeType || "audio/webm",
      ext: recorderSpec?.ext || "webm",
      sampleRate: context?.sampleRate || 48000,
      sourceType,
      freqData,
    };

    const activeMicLabel = !captureYoutubeTab ? audioTracks[0].label : "";
    setStatus(captureYoutubeTab ? "Captando áudio do YouTube…" : "Ouvindo pelo microfone…", "listening");
    elements.meterLabel.textContent = captureYoutubeTab
      ? "Captando áudio da aba compartilhada"
      : activeMicLabel
        ? `Ouvindo: ${activeMicLabel}`
        : "Captando áudio ambiente";
    elements.progressFill.style.width = "0%";
    animateMeter();

    if (captureYoutubeTab) {
      for (const track of stream.getTracks()) {
        track.addEventListener(
          "ended",
          () => {
            if (currentSession === state.sessionId && state.recorder?.state === "recording") {
              finishCapture(currentSession);
            }
          },
          { once: true }
        );
      }
    }

    state.captureTimer = setTimeout(() => finishCapture(currentSession), CAPTURE_DURATION_MS);
  } catch (err) {
    releaseAudioResources();
    if (context && context.state !== "closed") {
      await context.close().catch(() => {});
    }
    state.phase = "idle";
    updateControls();
    setStatus(captureYoutubeTab ? "Captura da aba indisponível" : "Microfone indisponível", "error");
    const denied = err && (err.name === "NotAllowedError" || err.name === "PermissionDeniedError");
    const captureError = err?.name === "NotFoundError" || err?.name === "DevicesNotFoundError"
      ? "Nenhum microfone foi encontrado. Conecte um microfone e tente novamente."
      : err?.name === "NotReadableError" || err?.name === "TrackStartError"
        ? "O microfone está ocupado por outro aplicativo ou não pôde ser iniciado. Feche outros apps que o usam e tente novamente."
        : err?.name === "NotSupportedError"
          ? "Este navegador ou dispositivo não conseguiu iniciar a captura de áudio. Tente Chrome ou Edge atualizado."
          : err?.name === "SecurityError"
            ? "O acesso ao microfone foi bloqueado pelas configurações de segurança do navegador."
            : null;
    toast(
      err?.name === "NoSharedAudioError"
        ? err.message
        : denied
          ? captureYoutubeTab
            ? "Permita o compartilhamento da aba e do áudio no navegador."
            : "Permita o acesso ao microfone no navegador para identificar músicas."
          : captureError || (captureYoutubeTab
            ? "Não foi possível compartilhar essa aba. Tente no Chrome ou Edge com HTTPS."
            : "Não foi possível acessar o microfone. Verifique o dispositivo ou envie um arquivo de áudio.")
    );
    if (state.mode === "continuous") {
      setMode("once");
    }
  }
}

function mergeAndDownsample(parts, sourceRate, targetRate) {
  const totalLength = parts.reduce((acc, chunk) => acc + chunk.length, 0);
  const merged = new Float32Array(totalLength);
  let offset = 0;
  for (const part of parts) {
    merged.set(part, offset);
    offset += part.length;
  }

  if (sourceRate <= targetRate) {
    return { samples: merged, sampleRate: sourceRate };
  }

  const ratio = sourceRate / targetRate;
  const newLength = Math.round(totalLength / ratio);
  const downsampled = new Float32Array(newLength);

  for (let i = 0; i < newLength; i += 1) {
    const start = Math.floor(i * ratio);
    const end = Math.min(totalLength, Math.floor((i + 1) * ratio));
    let sum = 0;
    let count = 0;
    for (let j = start; j < end; j += 1) {
      sum += merged[j];
      count += 1;
    }
    downsampled[i] = count > 0 ? sum / count : 0;
  }

  return { samples: downsampled, sampleRate: targetRate };
}

function computeRms(samples) {
  if (!samples.length) return 0;
  let sumSq = 0;
  for (let i = 0; i < samples.length; i += 1) {
    sumSq += samples[i] * samples[i];
  }
  return Math.sqrt(sumSq / samples.length);
}

function normalizeSamples(samples, targetPeak = 0.85, maxGain = 15) {
  let peak = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const abs = Math.abs(samples[i]);
    if (abs > peak) peak = abs;
  }
  if (peak <= 0 || peak >= targetPeak) return samples;
  const gain = Math.min(maxGain, targetPeak / peak);
  const normalized = new Float32Array(samples.length);
  for (let i = 0; i < samples.length; i += 1) {
    normalized[i] = Math.max(-1, Math.min(1, samples[i] * gain));
  }
  return normalized;
}

function encodeWav(samples, sampleRate) {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const writeString = (offset, value) => {
    for (let i = 0; i < value.length; i += 1) {
      view.setUint8(offset + i, value.charCodeAt(i));
    }
  };

  writeString(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  writeString(8, "WAVE");
  writeString(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeString(36, "data");
  view.setUint32(40, samples.length * 2, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, clamped < 0 ? clamped * 32768 : clamped * 32767, true);
    offset += 2;
  }

  return new Blob([buffer], { type: "audio/wav" });
}

async function finishCapture(expectedSession) {
  if (expectedSession !== state.sessionId || !state.recorder) return;

  const rec = state.recorder;
  const sourceRate = rec.sampleRate;
  const sourceType = rec.sourceType;
  const mediaRecorder = rec.mediaRecorder;
  const mediaChunks = rec.mediaChunks;
  const mimeType = rec.mimeType;
  const ext = rec.ext || "webm";

  if (mediaRecorder) {
    rec.state = "stopping";
    await new Promise((resolve) => {
      if (mediaRecorder.state === "inactive") {
        resolve();
        return;
      }
      const timeoutId = setTimeout(resolve, 1500);
      mediaRecorder.addEventListener(
        "stop",
        () => {
          clearTimeout(timeoutId);
          resolve();
        },
        { once: true }
      );
      try {
        mediaRecorder.stop();
      } catch {
        clearTimeout(timeoutId);
        resolve();
      }
    });

    releaseAudioResources();
    if (expectedSession !== state.sessionId) return;

    const blob = new Blob(mediaChunks, { type: mimeType || "audio/webm" });
    if (!blob.size) {
      state.phase = "idle";
      updateControls();
      setStatus("Nenhum áudio captado", "error");
      toast(
        sourceType === "youtube-tab"
          ? "Nenhum áudio recebido da aba. Confira se o YouTube está tocando e se o áudio foi compartilhado."
          : "O microfone não enviou dados de áudio. Troque o microfone selecionado ou verifique as permissões do sistema."
      );
      scheduleContinuousIfNeeded(expectedSession);
      return;
    }

    await recognizeAudio(blob, `sample.${ext}`, expectedSession);
    return;
  }

  const recordedChunks = state.chunks;
  state.chunks = [];
  releaseAudioResources();

  const { samples, sampleRate } = mergeAndDownsample(recordedChunks, sourceRate, TARGET_SAMPLE_RATE);
  const rms = computeRms(samples);

  if (!samples.length) {
    state.phase = "idle";
    updateControls();
    setStatus("Nenhum áudio captado", "error");
    toast("O dispositivo não enviou amostras de áudio. Verifique o microfone selecionado no sistema.");
    scheduleContinuousIfNeeded(expectedSession);
    return;
  }

  if (rms < SILENCE_RMS_THRESHOLD) {
    state.phase = "idle";
    updateControls();
    setStatus("Nenhum som detectado", "idle");
    toast(
      sourceType === "youtube-tab"
        ? "Nenhum áudio recebido da aba. Confira se o YouTube está tocando e se o áudio foi compartilhado."
        : "O microfone captou apenas silêncio. Aproxime a fonte sonora e tente novamente."
    );
    scheduleContinuousIfNeeded(expectedSession);
    return;
  }

  const normalized = normalizeSamples(samples);
  const wavBlob = encodeWav(normalized, sampleRate);
  await recognizeAudio(wavBlob, "sample.wav", expectedSession);
}

function scheduleContinuousIfNeeded(expectedSession) {
  if (state.mode === "continuous" && expectedSession === state.sessionId) {
    clearTimeout(state.continuousTimer);
    state.continuousTimer = setTimeout(() => {
      if (state.mode === "continuous" && state.phase === "idle") {
        startCapture();
      }
    }, CONTINUOUS_DELAY_MS);
  }
}

async function recognizeAudio(blob, filename, expectedSession) {
  if (expectedSession !== state.sessionId) return;

  state.phase = "recognizing";
  state.abortController = new AbortController();
  updateControls();
  setStatus("Identificando faixa…", "busy");

  try {
    const formData = new FormData();
    formData.append("audio", blob, filename);

    const headers = {};
    const sessionToken = getSessionToken();
    if (sessionToken) {
      headers["X-AudD-Token"] = sessionToken;
    }

    const response = await fetch(apiUrl("/api/recognize"), {
      method: "POST",
      headers,
      body: formData,
      signal: state.abortController.signal,
    });
    const payload = await response.json().catch(() => ({}));

    if (expectedSession !== state.sessionId) return;

    if (!response.ok) {
      const errorMsg =
        payload.error ||
        (response.status === 503
          ? "Configure AUDD_API_TOKEN no servidor."
          : "Não foi possível reconhecer o áudio.");
      if (payload.code === "provider_error" || response.status === 503) {
        showBanner(
          `AudD retornou erro (${errorMsg}). Cole seu token AudD abaixo para usar nesta sessão:`,
          "error",
          true
        );
      }
      throw new Error(errorMsg);
    }

    if (!payload.title) {
      setStatus("Nenhuma faixa encontrada", "idle");
      toast("Não encontramos uma música reconhecível neste trecho.");
      return;
    }

    const songRecord = {
      ...payload,
      detectedAt: new Date().toISOString(),
    };
    await addToHistory(songRecord);
    renderSong(songRecord);
    setStatus("Música identificada", "listening");
    await handleAutoActions(songRecord);
  } catch (err) {
    if (err && err.name === "AbortError") {
      return;
    }
    setStatus("Reconhecimento indisponível", "error");
    const message = err?.message || "Erro ao reconhecer áudio.";
    toast(
      message.includes("Failed to fetch")
        ? "Inicie o servidor local (python server.py) para reconhecer músicas."
        : message
    );
  } finally {
    if (expectedSession === state.sessionId) {
      state.abortController = null;
      state.phase = "idle";
      updateControls();
      scheduleContinuousIfNeeded(expectedSession);
    }
  }
}

function formatDate(isoOrDate) {
  if (!isoOrDate) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(isoOrDate)) {
    const [year, month, day] = isoOrDate.split("-");
    return `${day}/${month}/${year}`;
  }
  return isoOrDate;
}

function formatTime(isoString) {
  try {
    return new Intl.DateTimeFormat("pt-BR", {
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(isoString));
  } catch {
    return "";
  }
}

function sanitizeFolderName(name) {
  const cleaned = name
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")
    .replace(/\.+$/g, "")
    .trim();
  if (!cleaned || cleaned === "." || cleaned === "..") {
    return "Musica_Identificada";
  }
  return cleaned;
}

function isSafeHttpUrl(rawUrl) {
  if (!rawUrl) return false;
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

function isYoutubeVideoUrl(rawUrl) {
  try {
    const url = new URL(rawUrl);
    const host = url.hostname.toLowerCase();
    return url.protocol === "https:" && ["youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be"].includes(host);
  } catch {
    return false;
  }
}

function youtubeDownloadQuality() {
  const match = elements.quality.value.match(/\d+/);
  return Number(match?.[0] || 1080);
}

function extractDownloadFilename(response, fallbackName) {
  const header = response.headers.get("Content-Disposition") || "";
  const utf8Match = header.match(/filename\*=UTF-8''([^;]+)/i);
  if (utf8Match?.[1]) {
    try {
      return decodeURIComponent(utf8Match[1]);
    } catch {
      // Fallback below.
    }
  }
  const plainMatch = header.match(/filename="?([^";]+)"?/i);
  return plainMatch?.[1] || fallbackName;
}

async function startBrowserMediaDownload(
  sourceUrl,
  folderName,
  kind = elements.kind.value,
  quality = youtubeDownloadQuality()
) {
  const url = downloadApiUrl(sourceUrl, kind, quality);
  const response = await fetch(url);
  const contentType = (response.headers.get("Content-Type") || "").toLowerCase();
  if (!response.ok || contentType.includes("application/json")) {
    const payload = await response.json().catch(() => ({}));
    throw new Error(payload.error || "Não foi possível baixar o arquivo do servidor.");
  }

  const blob = await response.blob();
  const fallbackName = `${folderName}.${kind === "audio" ? "mp3" : "mp4"}`;
  const filename = extractDownloadFilename(response, fallbackName);
  const blobUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = blobUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
}

async function downloadMediaToAndroid(
  sourceUrl,
  folderName,
  kind = elements.kind.value,
  quality = youtubeDownloadQuality(),
  song = state.currentSong
) {
  const localPlugin = window.Capacitor?.Plugins?.LocalMediaDownloader;
  if (localPlugin && typeof localPlugin.download === "function") {
    const payload = {
      url: typeof sourceUrl === "string" ? sourceUrl : "",
      title: typeof sourceUrl === "string" ? (song?.title || "") : (sourceUrl?.title || song?.title || ""),
      artist: typeof sourceUrl === "string" ? (song?.artist || "") : (sourceUrl?.artist || song?.artist || ""),
      kind,
      quality: Number(quality) || 2160,
      folder: sanitizeFolderName(folderName || "Downloads"),
    };
    let listener = null;
    try {
      if (typeof localPlugin.addListener === "function") {
        listener = await localPlugin.addListener("downloadProgress", ({ percent }) => {
          if (typeof percent === "number") {
            toast(`Baixando no aparelho: ${percent}%`);
          }
        });
      }
      const result = await localPlugin.download(payload);
      return result?.path || `Downloads/Listen/${payload.folder}`;
    } finally {
      if (listener && typeof listener.remove === "function") {
        await listener.remove().catch(() => {});
      }
    }
  }

  const [{ Filesystem, Directory }, { FileTransfer }] = await Promise.all([
    import("@capacitor/filesystem"),
    import("@capacitor/file-transfer"),
  ]);
  const ext = kind === "audio" ? "mp3" : "mp4";
  const artist = sanitizeFolderName(song?.artist || "Listen");
  const title = sanitizeFolderName(song?.title || "YouTube");
  const fileName = `${artist} - ${title}.${ext}`;
  const relativePath = `Listen/${folderName}/${fileName}`;

  const permission = await Filesystem.requestPermissions();
  if (permission.publicStorage === "denied") throw new Error("Permissao de armazenamento negada");
  const folderPath = `Listen/${folderName}`;
  try {
    await Filesystem.stat({ directory: Directory.Documents, path: folderPath });
  } catch {
    await Filesystem.mkdir({ directory: Directory.Documents, path: folderPath, recursive: true });
  }
  const target = await Filesystem.getUri({ directory: Directory.Documents, path: relativePath });
  let lastProgress = -10;
  const progressListener = await FileTransfer.addListener("progress", ({ bytes, contentLength }) => {
    const percent = contentLength ? Math.floor((bytes / contentLength) * 100) : null;
    if (percent === null || percent >= lastProgress + 10) {
      if (percent !== null) lastProgress = percent;
      toast(percent === null ? `Baixando: ${Math.round(bytes / 1048576)} MB` : `Baixando: ${percent}%`);
    }
  });
  try {
    await FileTransfer.downloadFile({
      url: downloadApiUrl(sourceUrl, kind, quality),
      path: target.uri,
      progress: true,
      readTimeout: 300000,
      connectTimeout: 60000,
    });
  } finally {
    await progressListener.remove();
  }
  return relativePath;
}

function configureExternalLink(anchor, url) {
  if (isSafeHttpUrl(url)) {
    anchor.href = url;
    anchor.classList.remove("hidden");
  } else {
    anchor.removeAttribute("href");
    anchor.classList.add("hidden");
  }
}

function formatKindLabel(kind, quality) {
  if (kind === "both") return `Ambos — Áudio + Vídeo (${quality})`;
  if (kind === "video") return `Vídeo (${quality})`;
  return `Áudio (${quality})`;
}

function buildYoutubeSearchUrl(song, preset = state.preset) {
  const baseTerms = `${song.artist || ""} ${song.title || ""}`.trim();
  let extra = "official audio";
  if (preset.kind === "video") extra = `official video ${preset.quality || ""}`.trim();
  if (preset.kind === "both") extra = "official";
  return `https://www.youtube.com/results?search_query=${encodeURIComponent(`${baseTerms} ${extra}`.trim())}`;
}

function populatePresetQuality(kind, selectedValue) {
  const options = QUALITY_OPTIONS[kind] || QUALITY_OPTIONS.audio;
  const fragment = document.createDocumentFragment();
  for (const label of options) {
    const opt = document.createElement("option");
    opt.value = label;
    opt.textContent = label;
    fragment.appendChild(opt);
  }
  elements.presetQuality.replaceChildren(fragment);
  elements.presetQuality.value = options.includes(selectedValue)
    ? selectedValue
    : kind === "video" || kind === "both"
      ? options[options.length - 1]
      : options[0];
}

function loadPreset() {
  try {
    const raw = localStorage.getItem(PRESET_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    state.preset = { ...DEFAULT_PRESET, ...(parsed && typeof parsed === "object" ? parsed : {}) };
  } catch {
    state.preset = { ...DEFAULT_PRESET };
  }

  elements.presetFolder.value = state.preset.folder;
  elements.presetLayout.value = state.preset.layout;
  elements.presetKind.value = state.preset.kind;
  populatePresetQuality(state.preset.kind, state.preset.quality);
  state.preset.quality = elements.presetQuality.value;
  elements.presetAutoCreate.checked = Boolean(state.preset.autoCreate);
  elements.presetOpenYoutube.checked = Boolean(state.preset.openYoutube);
  elements.presetYtPlaylist.value = state.preset.ytPlaylist || DEFAULT_PRESET.ytPlaylist;
  elements.presetAutoYoutubePlaylist.checked = Boolean(state.preset.autoYoutubePlaylist);
  syncManualFormFromPreset();
  updateBaseDirStatus();
}

function savePresetFromUi() {
  const selectedKind = ["audio", "video", "both"].includes(elements.presetKind.value)
    ? elements.presetKind.value
    : "audio";
  state.preset = {
    folder: elements.presetFolder.value.trim() || DEFAULT_PRESET.folder,
    layout: elements.presetLayout.value === "list" ? "list" : "separate",
    kind: selectedKind,
    quality: elements.presetQuality.value,
    autoCreate: elements.presetAutoCreate.checked,
    openYoutube: elements.presetOpenYoutube.checked,
    ytPlaylist: elements.presetYtPlaylist.value.trim() || DEFAULT_PRESET.ytPlaylist,
    autoYoutubePlaylist: elements.presetAutoYoutubePlaylist.checked,
  };
  try {
    localStorage.setItem(PRESET_STORAGE_KEY, JSON.stringify(state.preset));
  } catch {
    // Ignore storage quota errors.
  }
  syncManualFormFromPreset();
  if (state.currentSong) {
    elements.youtubeLink.href = isYoutubeVideoUrl(state.currentSong.youtube_url)
      ? state.currentSong.youtube_url
      : buildYoutubeSearchUrl(state.currentSong, state.preset);
  }
  renderHistory();
}

function syncManualFormFromPreset() {
  const manualKind = state.preset.kind === "audio" ? "audio" : "video";
  elements.kind.value = manualKind;
  elements.qualityWrap.classList.toggle("hidden", manualKind !== "video");
  if (manualKind === "video" && QUALITY_OPTIONS.video.includes(state.preset.quality)) {
    elements.quality.value = state.preset.quality;
  }
}

function getLocalDownloaderPlugin() {
  return window.Capacitor?.Plugins?.LocalMediaDownloader || null;
}

async function loadNativeBaseDir() {
  const localPlugin = getLocalDownloaderPlugin();
  if (!localPlugin || typeof localPlugin.getBaseDirectory !== "function") return;
  try {
    const info = await localPlugin.getBaseDirectory();
    state.nativeBaseDirLabel = info?.configured && info?.label ? info.label : "";
  } catch {
    state.nativeBaseDirLabel = "";
  }
  updateBaseDirStatus();
}

async function openDownloadedFolder() {
  const localPlugin = getLocalDownloaderPlugin();
  if (localPlugin && typeof localPlugin.openFolder === "function") {
    try {
      const result = await localPlugin.openFolder();
      toast(`Abrindo pasta: ${result?.label || "Downloads/Listen"}`);
    } catch (error) {
      toast(error?.message || "Não foi possível abrir a pasta de downloads.");
    }
    return;
  }
  if (state.baseDirHandle) {
    toast(`Os arquivos estão sendo salvos na pasta selecionada: “${state.baseDirHandle.name}”.`);
  } else {
    toast("No navegador, os arquivos ficam na sua pasta padrão de Downloads.");
  }
}

function updateBaseDirStatus() {
  const localPlugin = getLocalDownloaderPlugin();
  if (localPlugin && typeof localPlugin.pickBaseDirectory === "function") {
    elements.pickBaseDir.classList.remove("hidden");
    if (state.nativeBaseDirLabel) {
      elements.baseDirStatus.textContent = `Pasta base ativa: ${state.nativeBaseDirLabel}`;
      elements.baseDirStatus.classList.add("ready");
      elements.pickBaseDir.textContent = "Trocar pasta base…";
      elements.clearBaseDir.classList.remove("hidden");
    } else {
      elements.baseDirStatus.textContent = "Pasta padrão ativa: Downloads/Listen (opcional escolher outra)";
      elements.baseDirStatus.classList.remove("ready");
      elements.pickBaseDir.textContent = "Escolher pasta base…";
      elements.clearBaseDir.classList.add("hidden");
    }
    return;
  }

  if (typeof window.showDirectoryPicker !== "function") {
    elements.baseDirStatus.textContent = "Navegador sem acesso direto a pastas (usará download .txt)";
    elements.baseDirStatus.classList.remove("ready");
    elements.pickBaseDir.classList.add("hidden");
    elements.clearBaseDir.classList.add("hidden");
    return;
  }

  elements.pickBaseDir.classList.remove("hidden");
  if (state.baseDirHandle) {
    elements.baseDirStatus.textContent = `Pasta base ativa: ${state.baseDirHandle.name}`;
    elements.baseDirStatus.classList.add("ready");
    elements.pickBaseDir.textContent = "Trocar pasta base…";
    elements.clearBaseDir.classList.remove("hidden");
  } else {
    elements.baseDirStatus.textContent = "Escolha uma pasta base para criação automática (opcional)";
    elements.baseDirStatus.classList.remove("ready");
    elements.pickBaseDir.textContent = "Escolher pasta base…";
    elements.clearBaseDir.classList.add("hidden");
  }
}

async function ensureBaseDirectory(promptIfMissing = true) {
  if (typeof window.showDirectoryPicker !== "function") return null;
  if (state.baseDirHandle) return state.baseDirHandle;
  if (!promptIfMissing) return null;

  const picked = await window.showDirectoryPicker({ mode: "readwrite" }).catch(() => null);
  if (picked) {
    state.baseDirHandle = picked;
    updateBaseDirStatus();
  }
  return state.baseDirHandle;
}

async function appendLineToFile(dirHandle, filename, line) {
  const fileHandle = await dirHandle.getFileHandle(filename, { create: true });
  const existingFile = await fileHandle.getFile();
  const existingText = await existingFile.text();
  const writable = await fileHandle.createWritable();
  const prefix = existingText && !existingText.endsWith("\n") ? "\n" : "";
  await writable.write(`${existingText}${prefix}${line}\n`);
  await writable.close();
}

async function organizeSongWithPreset(song, { promptDir = false } = {}) {
  const preset = state.preset;
  const rootFolderName = sanitizeFolderName(preset.folder || DEFAULT_PRESET.folder);
  const trackFolderName = sanitizeFolderName(`${song.artist || "Artista"} - ${song.title || "Faixa"}`);
  const ytUrl = buildYoutubeSearchUrl(song, preset);
  const summaryText = buildMetadataText(song, preset.layout === "list" ? rootFolderName : `${rootFolderName}/${trackFolderName}`, {
    kind: preset.kind,
    quality: preset.quality,
    layout: preset.layout,
    youtubeUrl: ytUrl,
  });

  const localPlugin = getLocalDownloaderPlugin();
  if (localPlugin && typeof localPlugin.saveTextFile === "function") {
    try {
      const subfolder = preset.layout === "list" ? "" : trackFolderName;
      const fileName = preset.layout === "list" ? "lista.txt" : "detalhes.txt";
      const saved = await localPlugin.saveTextFile({
        fileName,
        content: summaryText,
        folder: subfolder,
      });
      toast(`Salvo em: ${saved?.path || fileName}`);
      return true;
    } catch (error) {
      toast(error?.message || "Não foi possível salvar detalhes no aparelho.");
      return false;
    }
  }

  if (typeof window.showDirectoryPicker !== "function") {
    downloadTextFallback(`${trackFolderName}.txt`, summaryText);
    toast(`Resumo “${trackFolderName}.txt” baixado (seu navegador não cria pastas diretamente).`);
    return true;
  }

  const baseDir = await ensureBaseDirectory(promptDir);
  if (!baseDir) {
    toast("Selecione uma “Pasta base” na Pré-configuração para criar pastas automaticamente.");
    return false;
  }

  try {
    const rootDir = await baseDir.getDirectoryHandle(rootFolderName, { create: true });
    const listEntry = `[${new Date(song.detectedAt || Date.now()).toLocaleString("pt-BR")}] ${song.artist || "Artista"} - ${song.title || "Faixa"} | ${preset.kind === "video" ? `Vídeo (${preset.quality})` : `Áudio (${preset.quality})`} | YouTube: ${ytUrl}`;

    if (preset.layout === "list") {
      await appendLineToFile(rootDir, "lista.txt", listEntry);
      toast(`Adicionada à lista em “${rootFolderName}/lista.txt”.`);
    } else {
      const songDir = await rootDir.getDirectoryHandle(trackFolderName, { create: true });
      const fileHandle = await songDir.getFileHandle("detalhes.txt", { create: true });
      const writable = await fileHandle.createWritable();
      await writable.write(summaryText);
      await writable.close();
      await appendLineToFile(rootDir, "lista.txt", listEntry);
      toast(`Pasta “${rootFolderName}/${trackFolderName}” criada automaticamente.`);
    }
    return true;
  } catch {
    toast("Não foi possível gravar na pasta base. Clique em “Trocar pasta base…” para conceder permissão.");
    return false;
  }
}

function updateYoutubeStatusUi() {
  if (!state.youtubeConfigured) {
    elements.ytStatus.textContent = "Configure GOOGLE_CLIENT_ID no servidor";
    elements.ytStatus.classList.remove("ready");
    elements.ytConnectBtn.classList.remove("hidden");
    elements.ytDisconnectBtn.classList.add("hidden");
  } else if (state.youtubeConnected) {
    elements.ytStatus.textContent = "YouTube conectado";
    elements.ytStatus.classList.add("ready");
    elements.ytConnectBtn.classList.add("hidden");
    elements.ytDisconnectBtn.classList.remove("hidden");
  } else {
    elements.ytStatus.textContent = "YouTube desconectado";
    elements.ytStatus.classList.remove("ready");
    elements.ytConnectBtn.classList.remove("hidden");
    elements.ytDisconnectBtn.classList.add("hidden");
  }
}

async function addSongToYoutubePlaylist(song) {
  if (!state.youtubeConnected) {
    toast(
      state.youtubeConfigured
        ? "Clique em “Conectar YouTube” na Pré-configuração para adicionar à playlist."
        : "Configure GOOGLE_CLIENT_ID e GOOGLE_CLIENT_SECRET no servidor/.env para usar a playlist do YouTube."
    );
    return false;
  }

  try {
    const response = await fetch(apiUrl("/api/youtube/add"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: song.title,
        artist: song.artist,
        playlist_name: state.preset.ytPlaylist || DEFAULT_PRESET.ytPlaylist,
        kind: state.preset.kind,
      }),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (response.status === 401) {
        state.youtubeConnected = false;
        updateYoutubeStatusUi();
      }
      toast(payload.error || "Não foi possível adicionar à playlist do YouTube.");
      return false;
    }

    if (isSafeHttpUrl(payload.playlist_url)) {
      elements.openYtPlaylist.href = payload.playlist_url;
      elements.openYtMusicPlaylist.href = payload.music_playlist_url || payload.playlist_url;
      elements.ytPlaylistLinks.classList.remove("hidden");
    }

    const count = Array.isArray(payload.added) ? payload.added.length : 1;
    toast(
      `${count} item(ns) adicionado(s) à playlist “${payload.playlist_name}”. Ative Download offline no YouTube/YT Music.`
    );
    return true;
  } catch {
    toast("Falha ao comunicar com o servidor para atualizar a playlist do YouTube.");
    return false;
  }
}

async function handleAutoActions(song) {
  if (state.preset.autoCreate) {
    await organizeSongWithPreset(song, { promptDir: false });
  }
  if (state.preset.autoYoutubePlaylist) {
    await addSongToYoutubePlaylist(song);
  }
  if (state.preset.openYoutube) {
    window.open(buildYoutubeSearchUrl(song, state.preset), "_blank", "noopener,noreferrer");
  }
}

function renderSong(song) {
  state.currentSong = song;
  elements.empty.classList.add("hidden");
  elements.result.classList.remove("hidden");

  elements.title.textContent = song.title || "Faixa sem título";
  elements.artist.textContent = song.artist || "Artista desconhecido";
  elements.album.textContent = song.album || "";
  elements.releaseDate.textContent = song.release_date ? `Lançamento: ${formatDate(song.release_date)}` : "";

  elements.cover.replaceChildren();
  if (isSafeHttpUrl(song.cover_url)) {
    const img = document.createElement("img");
    img.src = song.cover_url;
    img.alt = `Capa de ${song.title || "faixa"}`;
    img.onerror = () => {
      elements.cover.textContent = "♫";
    };
    elements.cover.appendChild(img);
  } else {
    elements.cover.textContent = "♫";
  }

  if (isSafeHttpUrl(song.preview_url)) {
    elements.previewAudio.src = song.preview_url;
    elements.previewWrap.classList.remove("hidden");
  } else {
    elements.previewAudio.pause();
    elements.previewAudio.removeAttribute("src");
    elements.previewWrap.classList.add("hidden");
  }

  const query = encodeURIComponent(`${song.title || ""} ${song.artist || ""} official`.trim());
  elements.official.href = `https://www.google.com/search?q=${query}`;
  const directYoutubeUrl = isYoutubeVideoUrl(song.youtube_url) ? song.youtube_url : "";
  elements.youtubeLink.href = directYoutubeUrl || buildYoutubeSearchUrl(song, state.preset);
  configureExternalLink(elements.spotifyLink, song.spotify_url);
  configureExternalLink(elements.appleLink, song.apple_music_url);
  configureExternalLink(elements.auddLink, song.links);

  elements.folder.value = `${song.artist || "Artista"} - ${song.title || "Faixa"}`;
  elements.source.value = directYoutubeUrl;
  if (directYoutubeUrl && !elements.downloadUrl.value.trim()) {
    elements.downloadUrl.value = directYoutubeUrl;
  }
  renderHistory();
}

async function loadHistory() {
  try {
    const storage = await historyStorageReady;
    const stored = await storage.load();
    if (stored.length) {
      state.history = stored.slice(0, MAX_HISTORY_ITEMS);
    } else {
      const raw = localStorage.getItem(HISTORY_STORAGE_KEY);
      const legacy = raw ? JSON.parse(raw) : [];
      state.history = Array.isArray(legacy) ? legacy.slice(0, MAX_HISTORY_ITEMS) : [];
      if (state.history.length) await storage.saveAll(state.history);
    }
  } catch {
    state.history = [];
  }
  renderHistory();
}

async function persistHistory() {
  try {
    localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(state.history));
  } catch {}
  try { await (await historyStorageReady).saveAll(state.history); }
  catch (error) { toast("Falha ao salvar histórico local: " + error.message); }
}

async function addToHistory(song) {
  const first = state.history[0];
  if (
    first &&
    (first.title || "").toLowerCase() === (song.title || "").toLowerCase() &&
    (first.artist || "").toLowerCase() === (song.artist || "").toLowerCase()
  ) {
    state.history[0] = song;
  } else {
    state.history.unshift(song);
    if (state.history.length > MAX_HISTORY_ITEMS) {
      state.history.length = MAX_HISTORY_ITEMS;
    }
  }
  await persistHistory();
  renderHistory();
}

function presetDownloadKinds() {
  if (state.preset.kind === "audio") return ["audio"];
  if (state.preset.kind === "both") return ["video", "audio"];
  return ["video"];
}

function historyDownloadButtonLabel() {
  if (state.preset.kind === "audio") return "⬇ Baixar áudio";
  if (state.preset.kind === "both") return "⬇ Baixar ambos";
  return "⬇ Baixar vídeo";
}

async function downloadHistoryItem(item, triggerButton = null) {
  const trackName = sanitizeFolderName(`${item.artist || "Artista"} - ${item.title || "Faixa"}`);
  const savedQuality = Number((state.preset.quality || "").match(/\d+/)?.[0]);
  const quality = [720, 1080, 1440, 2160].includes(savedQuality) ? savedQuality : 2160;
  const source = isYoutubeVideoUrl(item.youtube_url)
    ? item.youtube_url
    : { title: item.title || "", artist: item.artist || "" };
  const kinds = presetDownloadKinds();

  const originalLabel = triggerButton?.textContent;
  if (triggerButton) {
    triggerButton.disabled = true;
    triggerButton.textContent = "⏳ Baixando…";
  }

  try {
    for (const kind of kinds) {
      const kindLabel = kind === "audio" ? "áudio" : "vídeo";
      if (isNativeApp) {
        const savedPath = await downloadMediaToAndroid(source, "Downloads", kind, quality, item);
        toast(`Download de ${kindLabel} salvo em: ${savedPath}`);
      } else {
        toast(`Preparando ${kindLabel} de “${trackName}”…`);
        await startBrowserMediaDownload(source, trackName, kind, quality);
        toast(`Download do ${kindLabel} de “${trackName}” concluído.`);
      }
    }
  } catch (error) {
    console.error("Falha ao baixar mídia da identificação", error);
    toast(error?.message || "Não foi possível baixar. Verifique a conexão e tente novamente.");
  } finally {
    if (triggerButton) {
      triggerButton.disabled = false;
      triggerButton.textContent = originalLabel || historyDownloadButtonLabel();
    }
  }
}

async function downloadAllHistory() {
  if (!state.history.length) return;
  const blocks = state.history.map((item) => {
    const title = item.title || "Faixa sem título";
    const artist = item.artist || "Artista desconhecido";
    const time = formatTime(item.detectedAt);
    return time ? `${title}\n${artist} — ${time}` : `${title}\n${artist}`;
  });
  const content = blocks.join("\n\n") + "\n";

  const localPlugin = getLocalDownloaderPlugin();
  if (localPlugin && typeof localPlugin.saveTextFile === "function") {
    try {
      const saved = await localPlugin.saveTextFile({
        fileName: "lista_identificacoes.txt",
        content,
        folder: "",
      });
      toast(`Lista salva (${state.history.length} faixa(s)): ${saved?.path || "Downloads/Listen/lista_identificacoes.txt"}`);
    } catch (error) {
      toast(error?.message || "Não foi possível salvar a lista no aparelho.");
    }
    return;
  }

  downloadTextFallback("lista_identificacoes.txt", content);
  toast(`Lista baixada com ${state.history.length} faixa(s) em Downloads.`);
}

function renderHistory() {
  const isEmpty = state.history.length === 0;
  elements.clearHistory.classList.toggle("hidden", isEmpty);
  elements.downloadHistory.classList.toggle("hidden", isEmpty);

  if (isEmpty) {
    elements.history.innerHTML = '<div class="empty" style="height:120px">Sua lista aparecerá aqui.</div>';
    return;
  }

  const fragment = document.createDocumentFragment();
  for (const item of state.history) {
    const row = document.createElement("div");
    row.className = "track";
    if (state.currentSong && state.currentSong.detectedAt === item.detectedAt) {
      row.classList.add("active");
    }

    const selectBtn = document.createElement("button");
    selectBtn.type = "button";
    selectBtn.className = "track-select";

    const main = document.createElement("div");
    main.className = "track-main";

    const title = document.createElement("span");
    title.className = "track-title";
    title.textContent = item.title || "Faixa sem título";

    const artist = document.createElement("small");
    artist.textContent = item.artist || "Artista desconhecido";

    main.append(title, artist);
    selectBtn.appendChild(main);
    selectBtn.addEventListener("click", () => renderSong(item));

    const side = document.createElement("div");
    side.className = "track-side";

    const time = document.createElement("time");
    time.dateTime = item.detectedAt || "";
    time.textContent = formatTime(item.detectedAt);

    const ytBtn = document.createElement("button");
    ytBtn.type = "button";
    ytBtn.className = "track-yt";
    ytBtn.textContent = "+ YT";
    ytBtn.title = "Adicionar esta faixa à playlist offline do YouTube";
    ytBtn.addEventListener("click", () => addSongToYoutubePlaylist(item));

    const downloadBtn = document.createElement("button");
    downloadBtn.type = "button";
    downloadBtn.className = "track-download";
    downloadBtn.textContent = historyDownloadButtonLabel();
    downloadBtn.title = `Baixar (${formatKindLabel(state.preset.kind, state.preset.quality)})`;
    downloadBtn.addEventListener("click", () => downloadHistoryItem(item, downloadBtn));

    side.append(time, ytBtn, downloadBtn);
    row.append(selectBtn, side);
    fragment.appendChild(row);
  }

  elements.history.replaceChildren(fragment);
}

function buildMetadataText(song, folderName, options = {}) {
  const kind = options.kind || elements.kind.value;
  const quality = options.quality || (kind === "video" ? elements.quality.value : state.preset.quality);
  const layoutLabel =
    options.layout === "list"
      ? "Lista única (mesma pasta)"
      : options.layout === "separate"
      ? "Pasta separada por música"
      : null;
  const youtubeUrl = options.youtubeUrl || buildYoutubeSearchUrl(song, state.preset);

  const lines = [
    `Faixa: ${song.title || "Desconhecida"}`,
    `Artista: ${song.artist || "Desconhecido"}`,
    song.album ? `Álbum: ${song.album}` : null,
    song.release_date ? `Lançamento: ${formatDate(song.release_date)}` : null,
    `Pasta: ${folderName}`,
    layoutLabel ? `Organização: ${layoutLabel}` : null,
    `Formato preferido: ${formatKindLabel(kind, quality)}`,
    `Busca no YouTube: ${youtubeUrl}`,
    song.links ? `Link AudD: ${song.links}` : null,
    song.spotify_url ? `Spotify: ${song.spotify_url}` : null,
    song.apple_music_url ? `Apple Music: ${song.apple_music_url}` : null,
    elements.source.value.trim() ? `Link oficial informado: ${elements.source.value.trim()}` : null,
    `Identificado em: ${new Date(song.detectedAt || Date.now()).toLocaleString("pt-BR")}`,
  ];
  return lines.filter(Boolean).join("\n") + "\n";
}

function downloadTextFallback(filename, content) {
  const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

async function checkServerStatus() {
  if (isNativeApp && !API_BASE) {
    showBanner("Configure a URL HTTPS do backend em NATIVE_API_BASE no arquivo static/app.js antes de gerar o APK.", "error", false);
    return;
  }
  try {
    const response = await fetch(apiUrl("/api/status"));
    if (!response.ok) return;
    const info = await response.json();
    state.youtubeConfigured = Boolean(info.youtube_configured);
    state.youtubeConnected = Boolean(info.youtube_connected);
    updateYoutubeStatusUi();

    const sessionToken = getSessionToken();

    if (!info.configured) {
      if (sessionToken) {
        showBanner(
          sessionToken === "test"
            ? "Modo de demonstração ativo nesta sessão (token público test, limite de 10 chamadas/dia)."
            : "Token AudD configurado apenas para esta sessão.",
          "warn",
          false
        );
      } else {
        showBanner(
          "AUDD_API_TOKEN não está configurado no servidor (Vercel/ambiente). Configure a variável de ambiente ou ative um token abaixo para esta sessão:",
          "error",
          true
        );
      }
    } else if (info.demo_mode) {
      if (sessionToken && sessionToken !== "test") {
        showBanner("Token AudD personalizado ativo para esta sessão.", "", false);
      } else {
        showBanner(
          "Modo de demonstração ativo (AUDD_API_TOKEN=test, limite compartilhado de 10 chamadas/dia). Cole seu token AudD abaixo se atingir o limite:",
          "warn",
          true
        );
      }
    } else {
      showBanner("");
    }
  } catch {
    showBanner("Não foi possível conectar ao servidor local. Inicie com `python server.py`.", "error", false);
  }
}

function bindEvents() {
  elements.menuListen.addEventListener("click", () => setMainView("listen"));
  elements.menuDownloads.addEventListener("click", () => setMainView("downloads"));
  elements.menuSettings.addEventListener("click", () => setMainView("settings"));

  elements.downloadKind.addEventListener("change", () => {
    const isVideo = elements.downloadKind.value === "video";
    elements.downloadQualityWrap.classList.toggle("hidden", !isVideo);
    elements.downloadSubmit.textContent = isVideo ? "Baixar vídeo" : "Baixar áudio";
  });

  elements.downloadForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const sourceUrl = elements.downloadUrl.value.trim();
    if (!isYoutubeVideoUrl(sourceUrl)) {
      toast("Cole uma URL https válida de vídeo do YouTube.");
      elements.downloadUrl.focus();
      return;
    }

    const kind = elements.downloadKind.value;
    const quality = Number(elements.downloadQuality.value) || 2160;
    elements.downloadSubmit.disabled = true;
    const originalText = elements.downloadSubmit.textContent;
    elements.downloadSubmit.textContent = "⏳ Baixando…";
    try {
      if (isNativeApp) {
        const savedPath = await downloadMediaToAndroid(sourceUrl, "Downloads", kind, quality, null);
        toast(`Download concluído: Documentos/${savedPath}`);
      } else {
        toast("Preparando download no servidor…");
        await startBrowserMediaDownload(sourceUrl, "YouTube", kind, quality);
        toast("Download concluído pelo navegador.");
      }
    } catch (error) {
      console.error("Falha ao baixar mídia do YouTube", error);
      toast(error?.message || "Não foi possível baixar. Verifique a conexão e tente novamente.");
    } finally {
      elements.downloadSubmit.disabled = false;
      elements.downloadSubmit.textContent = originalText;
    }
  });

  elements.saveTokenBtn.addEventListener("click", () => {
    const token = elements.tokenInput.value.trim();
    if (!token) {
      toast("Informe um token válido do AudD.");
      return;
    }
    setSessionToken(token);
    elements.tokenInput.value = "";
    toast("Token salvo para esta sessão.");
    checkServerStatus();
  });

  elements.demoTokenBtn.addEventListener("click", () => {
    setSessionToken("test");
    toast("Modo demonstração ativado para esta sessão.");
    checkServerStatus();
  });

  elements.once.addEventListener("click", () => setMode("once"));
  elements.continuous.addEventListener("click", () => setMode("continuous"));
  elements.listen.addEventListener("click", () => startCapture());
  elements.youtubeCaptureBtn.addEventListener("click", () => startCapture("youtube-tab"));
  elements.micSelect.addEventListener("change", () => {
    state.selectedMicId = elements.micSelect.value || "";
    const label = elements.micSelect.selectedOptions?.[0]?.textContent || "Padrão do sistema";
    toast(`Microfone selecionado: ${label}`);
  });
  elements.cancel.addEventListener("click", () => {
    if (state.mode === "continuous") {
      setMode("once");
    } else {
      cancelActiveWork("Captura cancelada");
    }
  });

  elements.uploadBtn.addEventListener("click", () => elements.audioFile.click());
  elements.audioFile.addEventListener("change", async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) {
      toast("O arquivo excede o limite de 10 MB.");
      return;
    }
    const session = ++state.sessionId;
    await recognizeAudio(file, file.name || "audio.wav", session);
  });

  elements.pickBaseDir.addEventListener("click", async () => {
    const localPlugin = getLocalDownloaderPlugin();
    if (localPlugin && typeof localPlugin.pickBaseDirectory === "function") {
      try {
        const picked = await localPlugin.pickBaseDirectory();
        if (!picked || picked.canceled) {
          toast("Seleção de pasta base cancelada.");
          return;
        }
        state.nativeBaseDirLabel = picked.label || "Pasta selecionada";
        updateBaseDirStatus();
        toast(`Pasta base “${state.nativeBaseDirLabel}” configurada para salvar downloads e listas.`);
      } catch (error) {
        toast(error?.message || "Não foi possível selecionar a pasta base.");
      }
      return;
    }

    if (typeof window.showDirectoryPicker !== "function") {
      toast("Este navegador não suporta seleção direta de pastas.");
      return;
    }
    const dir = await window.showDirectoryPicker({ mode: "readwrite" }).catch(() => null);
    if (!dir) {
      toast("Seleção de pasta base cancelada.");
      return;
    }
    state.baseDirHandle = dir;
    updateBaseDirStatus();
    toast(`Pasta base “${dir.name}” configurada para criação automática.`);
  });

  elements.clearBaseDir.addEventListener("click", async () => {
    const localPlugin = getLocalDownloaderPlugin();
    if (localPlugin && typeof localPlugin.clearBaseDirectory === "function") {
      await localPlugin.clearBaseDirectory().catch(() => {});
      state.nativeBaseDirLabel = "";
      updateBaseDirStatus();
      toast("Voltou para a pasta padrão: Downloads/Listen.");
      return;
    }
    state.baseDirHandle = null;
    updateBaseDirStatus();
    toast("Voltou para o modo padrão do navegador.");
  });

  for (const btn of [
    elements.openFolderSettings,
    elements.openFolderDownloads,
    elements.openFolderHistory,
  ]) {
    if (btn) btn.addEventListener("click", openDownloadedFolder);
  }

  elements.presetFolder.addEventListener("input", savePresetFromUi);
  elements.presetLayout.addEventListener("change", savePresetFromUi);
  elements.presetKind.addEventListener("change", () => {
    populatePresetQuality(elements.presetKind.value, state.preset.quality);
    savePresetFromUi();
  });
  elements.presetQuality.addEventListener("change", savePresetFromUi);
  elements.presetAutoCreate.addEventListener("change", savePresetFromUi);
  elements.presetOpenYoutube.addEventListener("change", savePresetFromUi);
  elements.presetYtPlaylist.addEventListener("input", savePresetFromUi);
  elements.presetAutoYoutubePlaylist.addEventListener("change", savePresetFromUi);

  elements.ytConnectBtn.addEventListener("click", () => {
    if (!state.youtubeConfigured) {
      toast("Configure GOOGLE_CLIENT_ID e GOOGLE_CLIENT_SECRET no servidor/.env primeiro.");
      return;
    }
    window.location.href = apiUrl("/api/youtube/auth");
  });

  elements.ytDisconnectBtn.addEventListener("click", async () => {
    await fetch(apiUrl("/api/youtube/logout"), { method: "POST" }).catch(() => null);
    state.youtubeConnected = false;
    updateYoutubeStatusUi();
    toast("Conta do YouTube desconectada.");
  });

  elements.addToYtPlaylistBtn.addEventListener("click", async () => {
    if (!state.currentSong) return;
    await addSongToYoutubePlaylist(state.currentSong);
  });

  elements.applyPresetNow.addEventListener("click", async () => {
    if (!state.currentSong) return;
    await organizeSongWithPreset(state.currentSong, { promptDir: true });
  });

  elements.save.addEventListener("click", () => {
    elements.saveForm.classList.toggle("hidden");
  });

  elements.copy.addEventListener("click", async () => {
    if (!state.currentSong) return;
    const text = `${state.currentSong.artist || "Artista"} - ${state.currentSong.title || "Faixa"}`;
    try {
      await navigator.clipboard.writeText(text);
      toast(`Copiado: ${text}`);
    } catch {
      toast("Não foi possível copiar para a área de transferência.");
    }
  });

  elements.kind.addEventListener("change", () => {
    elements.qualityWrap.classList.toggle("hidden", elements.kind.value !== "video");
  });

  elements.downloadHistory.addEventListener("click", downloadAllHistory);

  elements.clearHistory.addEventListener("click", async () => {
    state.history = [];
    await persistHistory();
    renderHistory();
    toast("Histórico limpo.");
  });

  elements.saveForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!state.currentSong) return;

    const safeName = sanitizeFolderName(elements.folder.value);
    const sourceUrl = elements.source.value.trim();

    if (sourceUrl && !isYoutubeVideoUrl(sourceUrl)) {
      toast("Cole uma URL https válida do YouTube ou deixe em branco para buscar automaticamente.");
      elements.source.focus();
      return;
    }

    const downloadSource = sourceUrl || {
      title: state.currentSong.title || "",
      artist: state.currentSong.artist || "",
    };
    const summaryText = buildMetadataText(state.currentSong, safeName);

    elements.saveSubmit.disabled = true;
    const originalSaveText = elements.saveSubmit.textContent;
    elements.saveSubmit.textContent = "⏳ Baixando…";

    try {
      if (isNativeApp) {
        const savedPath = await downloadMediaToAndroid(downloadSource, safeName);
        if (elements.saveNotes.checked) {
          const { Filesystem, Directory, Encoding } = await import("@capacitor/filesystem");
          await Filesystem.writeFile({
            directory: Directory.Documents,
            path: `Listen/${safeName}/detalhes.txt`,
            data: summaryText,
            encoding: Encoding.UTF8,
            recursive: true,
          });
        }
        toast(`Download concluido: Documentos/${savedPath}`);
        elements.saveForm.classList.add("hidden");
      } else if (typeof window.showDirectoryPicker === "function") {
        const dir = await window.showDirectoryPicker({ mode: "readwrite" }).catch(() => null);
        if (!dir) {
          toast("Seleção de pasta cancelada.");
          return;
        }
        const subDir = await dir.getDirectoryHandle(safeName, { create: true });
        if (elements.saveNotes.checked) {
          const fileHandle = await subDir.getFileHandle("detalhes.txt", { create: true });
          const writable = await fileHandle.createWritable();
          await writable.write(summaryText);
          await writable.close();
        }
        toast(`Pasta ${safeName} criada; preparando download…`);
        await startBrowserMediaDownload(downloadSource, safeName);
        toast(`Download concluído para ${safeName}.`);
        elements.saveForm.classList.add("hidden");
      } else {
        if (elements.saveNotes.checked) downloadTextFallback(`${safeName}.txt`, summaryText);
        toast(`Preparando download de “${safeName}”…`);
        await startBrowserMediaDownload(downloadSource, safeName);
        toast(`Download de “${safeName}” concluído.`);
        elements.saveForm.classList.add("hidden");
      }
    } catch (error) {
      console.error("Falha ao baixar mídia", error);
      toast(error?.message || "Não foi possível baixar. Verifique a conexão e o servidor.");
    } finally {
      elements.saveSubmit.disabled = false;
      elements.saveSubmit.textContent = originalSaveText;
    }
  });

  document.addEventListener("keydown", (event) => {
    const tag = event.target?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    if (event.code === "Space" && !event.repeat) {
      event.preventDefault();
      if (state.phase === "idle") {
        startCapture();
      } else {
        cancelActiveWork("Captura cancelada");
      }
    }
  });
}

function handleYoutubeRedirectFeedback() {
  const params = new URLSearchParams(window.location.search);
  const yt = params.get("youtube");
  if (!yt) return;
  if (yt === "connected") {
    toast("Conta do YouTube conectada! Agora você pode adicionar faixas à sua playlist offline.");
  } else if (yt === "denied") {
    toast("Autorização do YouTube cancelada.");
  } else {
    toast("Não foi possível concluir a conexão com o YouTube.");
  }
  params.delete("youtube");
  const cleanUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ""}`;
  window.history.replaceState({}, "", cleanUrl);
}

function setMainView(view) {
  const isListen = view === "listen";
  const isDownloads = view === "downloads";
  const isSettings = view === "settings";

  elements.listenPanel.classList.toggle("hidden", !isListen);
  elements.resultsPanel.classList.toggle("hidden", !isListen);
  elements.downloadsPanel.classList.toggle("hidden", !isDownloads);
  elements.settingsPanel.classList.toggle("hidden", !isSettings);

  for (const [button, active] of [
    [elements.menuListen, isListen],
    [elements.menuDownloads, isDownloads],
    [elements.menuSettings, isSettings],
  ]) {
    button.classList.toggle("active", active);
    if (active) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  }
}

async function init() {
  buildMeterBars();
  elements.saveSubmit.textContent = isNativeApp ? "Baixar no Android" : "Baixar audio/video";
  loadPreset();
  await loadNativeBaseDir();
  bindEvents();
  await loadHistory();
  updateControls();
  handleYoutubeRedirectFeedback();
  checkServerStatus();
  if (!isNativeApp) {
    refreshMicrophoneList();
    if (navigator.mediaDevices?.addEventListener) {
      navigator.mediaDevices.addEventListener("devicechange", () => refreshMicrophoneList());
    }
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }
  }
}

init();
