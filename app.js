(() => {
  "use strict";

  const DEFAULT_CONFIG = Object.freeze({
    receivingEndpoint: "",
    allowHttpLocalhost: false,
    debugMockMode: false,
    geolocationTimeoutMs: 20000,
    requestTimeoutMs: 8000,
    maxNameLength: 60,
    senderSignOff: "Your Friend 🎅"
  });

  function normalizePositiveInt(value, fallback, min, max) {
    if (typeof value !== "number" || !Number.isFinite(value)) {
      return fallback;
    }

    const rounded = Math.trunc(value);
    if (rounded < min || rounded > max) {
      return fallback;
    }

    return rounded;
  }

  function normalizeConfig(rawConfig) {
    const raw =
      rawConfig && typeof rawConfig === "object" && !Array.isArray(rawConfig)
        ? rawConfig
        : {};

    const receivingEndpoint =
      typeof raw.receivingEndpoint === "string"
        ? raw.receivingEndpoint.trim()
        : DEFAULT_CONFIG.receivingEndpoint;

    const senderSignOff =
      typeof raw.senderSignOff === "string" && raw.senderSignOff.trim()
        ? raw.senderSignOff.trim().slice(0, 60)
        : DEFAULT_CONFIG.senderSignOff;

    return Object.freeze({
      receivingEndpoint,
      allowHttpLocalhost: raw.allowHttpLocalhost === true,
      debugMockMode: raw.debugMockMode === true,
      geolocationTimeoutMs: normalizePositiveInt(
        raw.geolocationTimeoutMs,
        DEFAULT_CONFIG.geolocationTimeoutMs,
        1000,
        120000
      ),
      requestTimeoutMs: normalizePositiveInt(
        raw.requestTimeoutMs,
        DEFAULT_CONFIG.requestTimeoutMs,
        1000,
        60000
      ),
      maxNameLength: normalizePositiveInt(
        raw.maxNameLength,
        DEFAULT_CONFIG.maxNameLength,
        1,
        200
      ),
      senderSignOff
    });
  }

  const config = normalizeConfig(window.CHRISTMAS_SURPRISE_CONFIG);

  const MESSAGES = Object.freeze({
    emptyName: "Please enter your name before continuing.",
    tooLongName: `Please keep your name to ${config.maxNameLength} characters or fewer.`,
    waitingPermission: "Waiting for browser permission…",
    sending: "Attempting to understand your response…",
    permissionDenied:
      "Oops! We couldn't access your location. If you would like to participate in the location-sharing experiment, please enable location permission in your browser settings.",
    timeout:
      "We couldn't get your location before the request timed out. No location was recorded, and your Christmas greeting is ready above.",
    unavailable:
      "Location information wasn't available on this device or browser. No location was recorded, and your Christmas greeting is ready above.",
    sent: "Thank you for participating! Your location and basic browser info were accepted by the receiving endpoint.",
    submittedUnconfirmed:
      "Your submission was attempted, but storage in Google Sheets cannot be confirmed from this browser due to cross-origin privacy limits (no-cors). Enjoy your Christmas greeting above!",
    notConfigured:
      "Location received locally. No receiving endpoint is configured yet, so nothing was transmitted.",
    endpointFailed:
      "We encountered a network or request error, so your response could not be submitted—but your Christmas greeting is right here!"
  });

  const state = {
    visitorName: "",
    hasStartedFlow: false,
    locationPrompted: false,
    submissionInFlight: false,
    submissionCompleted: false
  };

  const elements = {
    snowLayer: document.getElementById("snow-layer"),
    nameView: document.getElementById("name-view"),
    locationView: document.getElementById("location-view"),
    greetingView: document.getElementById("greeting-view"),
    nameForm: document.getElementById("name-form"),
    nameInput: document.getElementById("visitor-name"),
    nameHint: document.getElementById("name-hint"),
    charCount: document.getElementById("char-count"),
    nameError: document.getElementById("name-error"),
    continueBtn: document.getElementById("continue-btn"),
    locationStatus: document.getElementById("location-status"),
    greetingHeading: document.getElementById("greeting-heading"),
    senderSignOff: document.getElementById("sender-signoff"),
    outcomeNotice: document.getElementById("outcome-notice")
  };

  /**
   * Generates decorative falling snowflakes via safe DOM APIs.
   * Respects prefers-reduced-motion.
   */
  function initSnowfall() {
    if (!elements.snowLayer) {
      return;
    }

    const prefersReducedMotion =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (prefersReducedMotion) {
      return;
    }

    const count = window.innerWidth < 480 ? 22 : 36;
    const fragment = document.createDocumentFragment();

    for (let i = 0; i < count; i += 1) {
      const flake = document.createElement("span");
      const size = (Math.random() * 4 + 2.5).toFixed(2);
      const left = (Math.random() * 100).toFixed(2);
      const duration = (Math.random() * 9 + 7).toFixed(2);
      const delay = (Math.random() * -16).toFixed(2);
      const drift = `${(Math.random() * 40 - 20).toFixed(1)}px`;
      const opacity = (Math.random() * 0.55 + 0.35).toFixed(2);

      flake.className = "snowflake";
      flake.style.width = `${size}px`;
      flake.style.height = `${size}px`;
      flake.style.left = `${left}%`;
      flake.style.opacity = opacity;
      flake.style.animationDuration = `${duration}s`;
      flake.style.animationDelay = `${delay}s`;
      flake.style.setProperty("--drift", drift);
      fragment.appendChild(flake);
    }

    elements.snowLayer.appendChild(fragment);
  }

  function showView(activeView) {
    elements.nameView.hidden = activeView !== "name";
    elements.locationView.hidden = activeView !== "location";
    elements.greetingView.hidden = activeView !== "greeting";
  }

  function updateCharCount() {
    const length = elements.nameInput.value.length;
    elements.charCount.textContent = `${length} / ${config.maxNameLength}`;
  }

  function setNameError(message) {
    if (!message) {
      elements.nameError.textContent = "";
      elements.nameError.hidden = true;
      elements.nameInput.setAttribute("aria-invalid", "false");
      return;
    }

    elements.nameError.textContent = message;
    elements.nameError.hidden = false;
    elements.nameInput.setAttribute("aria-invalid", "true");
  }

  function validateVisitorName(rawValue) {
    const trimmed = typeof rawValue === "string" ? rawValue.trim() : "";

    if (!trimmed) {
      return { valid: false, error: MESSAGES.emptyName, value: "" };
    }

    if (trimmed.length > config.maxNameLength) {
      return { valid: false, error: MESSAGES.tooLongName, value: "" };
    }

    return { valid: true, error: "", value: trimmed };
  }

  function getBrowserPlatform() {
    if (
      navigator.userAgentData &&
      typeof navigator.userAgentData.platform === "string" &&
      navigator.userAgentData.platform.trim()
    ) {
      return navigator.userAgentData.platform;
    }

    return navigator.platform || "Unknown";
  }

  function getTimeZone() {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || "Unknown";
    } catch {
      return "Unknown";
    }
  }

  function detectDeviceCategory(userAgent, screenWidth) {
    const ua = (userAgent || "").toLowerCase();

    if (/ipad|tablet|playbook|silk|(android(?!.*mobile))/.test(ua)) {
      return "tablet";
    }

    if (/mobi|iphone|ipod|android|blackberry|iemobile|opera mini/.test(ua)) {
      return "mobile";
    }

    if (typeof screenWidth === "number" && screenWidth > 0 && screenWidth <= 600) {
      return "mobile";
    }

    if (typeof screenWidth === "number" && screenWidth > 600 && screenWidth <= 1024) {
      if (navigator.maxTouchPoints && navigator.maxTouchPoints > 1) {
        return "tablet";
      }
    }

    return "desktop";
  }

  /**
   * Collects strictly the disclosed browser/device information.
   */
  function collectDeviceInfo() {
    const userAgent = navigator.userAgent || "Unknown";
    const screenWidth = window.screen ? window.screen.width : 0;
    const screenHeight = window.screen ? window.screen.height : 0;

    return {
      userAgent,
      platform: getBrowserPlatform(),
      language: navigator.language || "Unknown",
      screenResolution: `${screenWidth}x${screenHeight}`,
      timezone: getTimeZone(),
      deviceCategory: detectDeviceCategory(userAgent, screenWidth)
    };
  }

  /**
   * Formats a millisecond epoch timestamp safely to ISO-8601.
   * Returns null if missing, non-finite, or outside the valid Date range.
   */
  function formatIsoTimestamp(epochMs) {
    if (typeof epochMs !== "number" || !Number.isFinite(epochMs)) {
      return null;
    }

    const date = new Date(epochMs);
    const time = date.getTime();
    if (!Number.isFinite(time)) {
      return null;
    }

    try {
      return date.toISOString();
    } catch {
      return null;
    }
  }

  /**
   * Builds the structured JSON payload for a consented location grant.
   */
  function buildPayload(visitorName, position) {
    return {
      visitorName,
      location: {
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
        accuracy: position.coords.accuracy,
        timestamp: formatIsoTimestamp(position.timestamp)
      },
      device: collectDeviceInfo(),
      timestamp: formatIsoTimestamp(Date.now())
    };
  }

  function isLocalhostHost(hostname) {
    return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
  }

  function isDevelopmentDiagnosticsEnabled() {
    if (config.debugMockMode) {
      return true;
    }

    try {
      const hostname = window.location && typeof window.location.hostname === "string"
        ? window.location.hostname
        : "";
      return isLocalhostHost(hostname);
    } catch {
      return false;
    }
  }

  /**
   * Logs non-sensitive endpoint diagnostics only in development environments
   * (localhost or debugMockMode). Never exposes internals to the visitor UI.
   */
  function logDevDiagnostic(reason, details) {
    if (!isDevelopmentDiagnosticsEnabled()) {
      return;
    }

    if (typeof console === "undefined" || typeof console.warn !== "function") {
      return;
    }

    if (details && typeof details === "object") {
      console.warn(`[Christmas Surprise] Endpoint diagnostic: ${reason}`, details);
      return;
    }

    console.warn(`[Christmas Surprise] Endpoint diagnostic: ${reason}`);
  }

  function isAllowedEndpoint(rawEndpoint) {
    if (typeof rawEndpoint !== "string" || !rawEndpoint.trim()) {
      return false;
    }

    try {
      const parsed = new URL(rawEndpoint.trim());
      if (parsed.protocol === "https:") {
        return true;
      }

      if (
        config.allowHttpLocalhost &&
        parsed.protocol === "http:" &&
        isLocalhostHost(parsed.hostname)
      ) {
        return true;
      }

      return false;
    } catch {
      return false;
    }
  }

  async function submitConsentedRecord(payload) {
    if (state.submissionInFlight || state.submissionCompleted) {
      return { status: "duplicate_skipped" };
    }

    const endpoint =
      typeof config.receivingEndpoint === "string"
        ? config.receivingEndpoint.trim()
        : "";

    if (!endpoint) {
      state.submissionCompleted = true;
      if (config.debugMockMode) {
        console.info("[Christmas Surprise] Mock mode payload (not sent):", payload);
      }
      return { status: "not_configured" };
    }

    if (!isAllowedEndpoint(endpoint)) {
      state.submissionCompleted = true;
      logDevDiagnostic("invalid_endpoint", {
        reason: "Receiving endpoint must be a valid HTTPS URL (or HTTP localhost when explicitly enabled)."
      });
      return { status: "endpoint_failed" };
    }

    state.submissionInFlight = true;
    const controller = typeof AbortController === "function" ? new AbortController() : null;
    const timeoutId = controller
      ? window.setTimeout(() => controller.abort(), config.requestTimeoutMs)
      : null;

    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "text/plain;charset=UTF-8"
        },
        body: JSON.stringify(payload),
        mode: "no-cors",
        credentials: "omit",
        signal: controller ? controller.signal : undefined
      });

      state.submissionCompleted = true;

      // In no-cors mode, cross-origin responses are opaque (status 0, ok false).
      // Fetch resolving only means the browser attempted the POST — NOT that the
      // backend validated or stored the record.
      if (response && response.type === "opaque") {
        logDevDiagnostic("opaque_response_unconfirmed", {
          note: "Request dispatched in no-cors mode. Verify validation and storage in Google Sheets or Apps Script Executions."
        });
        return { status: "submitted_unconfirmed" };
      }

      if (!response || !response.ok) {
        logDevDiagnostic("http_error", {
          httpStatus: response && typeof response.status === "number" ? response.status : null
        });
        return {
          status: "endpoint_failed",
          httpStatus: response && typeof response.status === "number" ? response.status : null
        };
      }

      return { status: "sent", httpStatus: response.status };
    } catch (error) {
      state.submissionCompleted = true;
      const errorName = error && typeof error.name === "string" ? error.name : "Error";
      const reason = errorName === "AbortError" ? "request_timeout" : "network_or_cors_error";
      logDevDiagnostic(reason, { errorName });
      return { status: "endpoint_failed" };
    } finally {
      state.submissionInFlight = false;
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
      }
    }
  }

  function renderGreeting(noticeMessage) {
    // Always populate dynamic text safely via textContent (never innerHTML).
    elements.greetingHeading.textContent = `Merry Christmas, ${state.visitorName}! 🎄❤️`;
    elements.senderSignOff.textContent = config.senderSignOff;

    if (noticeMessage && typeof console !== "undefined" && typeof console.log === "function") {
      console.log(`[Christmas Surprise] ${noticeMessage}`);
    }

    if (elements.outcomeNotice) {
      elements.outcomeNotice.classList.remove("is-success");
      elements.outcomeNotice.textContent = "";
      elements.outcomeNotice.hidden = true;
    }

    showView("greeting");
  }

  async function handleLocationSuccess(position) {
    elements.locationStatus.textContent = MESSAGES.sending;
    const payload = buildPayload(state.visitorName, position);
    const result = await submitConsentedRecord(payload);

    if (result.status === "sent") {
      renderGreeting(MESSAGES.sent);
    } else if (result.status === "submitted_unconfirmed") {
      renderGreeting(MESSAGES.submittedUnconfirmed);
    } else if (result.status === "not_configured") {
      renderGreeting(MESSAGES.notConfigured);
    } else {
      renderGreeting(MESSAGES.endpointFailed);
    }
  }

  function handleLocationError(error) {
    // Do NOT transmit any data, do NOT fabricate coordinates, and do NOT re-prompt.
    if (error && error.code === 1) {
      renderGreeting(MESSAGES.permissionDenied);
      return;
    }

    if (error && error.code === 3) {
      renderGreeting(MESSAGES.timeout);
      return;
    }

    renderGreeting(MESSAGES.unavailable);
  }

  function startLocationFlow() {
    if (state.locationPrompted) {
      return;
    }
    state.locationPrompted = true;

    elements.locationStatus.textContent = MESSAGES.waitingPermission;
    showView("location");

    if (!navigator.geolocation || typeof navigator.geolocation.getCurrentPosition !== "function") {
      handleLocationError({ code: 2 });
      return;
    }

    navigator.geolocation.getCurrentPosition(
      handleLocationSuccess,
      handleLocationError,
      {
        enableHighAccuracy: true,
        timeout: config.geolocationTimeoutMs,
        maximumAge: 0
      }
    );
  }

  function handleNameSubmit(event) {
    event.preventDefault();

    if (state.hasStartedFlow) {
      return;
    }

    const validation = validateVisitorName(elements.nameInput.value);
    if (!validation.valid) {
      setNameError(validation.error);
      elements.nameInput.focus();
      return;
    }

    setNameError("");
    state.visitorName = validation.value;
    state.hasStartedFlow = true;
    elements.nameInput.blur();
    elements.continueBtn.disabled = true;
    elements.nameInput.disabled = true;

    startLocationFlow();
  }

  function init() {
    elements.nameInput.maxLength = config.maxNameLength;
    if (elements.nameHint) {
      elements.nameHint.textContent = `Up to ${config.maxNameLength} characters`;
    }
    updateCharCount();
    initSnowfall();

    elements.nameInput.addEventListener("input", () => {
      updateCharCount();
      if (!elements.nameError.hidden) {
        setNameError("");
      }
    });

    elements.nameForm.addEventListener("submit", handleNameSubmit);
    showView("name");
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
