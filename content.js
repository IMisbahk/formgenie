// content.js — runs on every page

const FILL_ATTR = 'data-formgenie-filled';
const FIELD_SELECTOR = 'input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="reset"]):not([type="file"]):not([type="image"]):not([type="checkbox"]):not([type="radio"]), textarea, select';
const AUTO_FILL_DEBOUNCE_MS = 800;
const TOAST_HOST_ID = 'formgenie-toast-host';

let autofillTimer = null;
let autofillInFlight = false;
let lastAutofillSignature = '';

const learnedFieldState = new WeakMap();

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initFormGenie, { once: true });
} else {
  initFormGenie();
}

function initFormGenie() {
  scheduleAutofillCheck();
  observeDynamicForms();
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'SCAN_FORMS') {
    sendResponse({ fields: scanFields() });
    return true;
  }

  if (msg.type === 'APPLY_FILL') {
    const filled = applyMappings(msg.mappings);
    if (msg.showToast && filled > 0) {
      showToast(`FormGenie filled ${filled} field${filled === 1 ? '' : 's'}`);
    }
    sendResponse({ filled });
    return true;
  }

  if (msg.type === 'CLEAR_FILLS') {
    clearFills();
    sendResponse({ ok: true });
    return true;
  }

  return true;
});

function scanFields() {
  const inputs = Array.from(document.querySelectorAll(FIELD_SELECTOR)).filter(isVisible);

  return inputs.map((el, index) => ({
    index,
    id: el.id || el.name || `field_${index}`,
    label: getLabel(el),
    placeholder: el.placeholder || '',
    type: el.type || el.tagName.toLowerCase(),
    name: el.name || '',
    tagName: el.tagName.toLowerCase(),
    options: el.tagName === 'SELECT'
      ? Array.from(el.options).map((option) => option.text).slice(0, 20)
      : []
  }));
}

function getLabel(el) {
  if (el.id) {
    const label = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
    if (label) return label.innerText.trim();
  }

  const parentLabel = el.closest('label');
  if (parentLabel) return parentLabel.innerText.trim();

  const ariaLabel = el.getAttribute('aria-label');
  if (ariaLabel) return ariaLabel.trim();

  const prev = el.previousElementSibling;
  if (prev && ['LABEL', 'SPAN', 'DIV', 'P'].includes(prev.tagName)) {
    return prev.innerText.trim();
  }

  return '';
}

function isVisible(el) {
  const style = window.getComputedStyle(el);
  return style.display !== 'none' && style.visibility !== 'hidden' && el.offsetParent !== null;
}

function applyMappings(mappings) {
  const inputs = Array.from(document.querySelectorAll(FIELD_SELECTOR)).filter(isVisible);
  let filled = 0;

  (mappings || []).forEach(({ index, value }) => {
    if (value === null || value === undefined) return;

    const normalizedValue = String(value).trim();
    if (!normalizedValue || normalizedValue.toLowerCase() === 'null') return;

    const el = inputs[index];
    if (!el) return;

    const didFill = fillElement(el, normalizedValue);
    if (!didFill) return;

    el.setAttribute(FILL_ATTR, 'true');
    triggerEvents(el);
    attachLearnListeners(el);
    filled += 1;
  });

  return filled;
}

function fillElement(el, value) {
  if (el.tagName === 'SELECT') {
    const options = Array.from(el.options);
    const match = options.find((option) => {
      const optionText = option.text.toLowerCase();
      const optionValue = String(option.value || '').toLowerCase();
      const candidate = value.toLowerCase();
      return optionText.includes(candidate) || optionValue === candidate;
    });

    if (!match) return false;
    el.value = match.value;
    return true;
  }

  el.value = value;
  return true;
}

function triggerEvents(el) {
  if (el.tagName === 'INPUT') {
    const descriptor = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value');
    descriptor?.set?.call(el, el.value);
  }

  if (el.tagName === 'TEXTAREA') {
    const descriptor = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value');
    descriptor?.set?.call(el, el.value);
  }

  ['input', 'change', 'blur'].forEach((eventName) => {
    el.dispatchEvent(new Event(eventName, { bubbles: true }));
  });
}

function attachLearnListeners(el) {
  const existing = learnedFieldState.get(el);
  if (!existing) {
    const state = {
      initialValue: getElementValue(el),
      lastLearnedValue: '',
      dirty: false
    };

    el.addEventListener('change', () => {
      const currentValue = getElementValue(el);
      const currentState = learnedFieldState.get(el);
      if (!currentState) return;
      currentState.dirty = currentValue !== currentState.initialValue;
    });

    el.addEventListener('blur', () => {
      const currentState = learnedFieldState.get(el);
      if (!currentState || !currentState.dirty) return;

      const currentValue = getElementValue(el).trim();
      if (!currentValue || currentValue === currentState.initialValue || currentValue === currentState.lastLearnedValue) {
        currentState.dirty = false;
        return;
      }

      chrome.runtime.sendMessage({
        type: 'LEARN_FIELD',
        fieldLabel: getLabel(el),
        fieldName: el.name || '',
        fieldPlaceholder: el.placeholder || '',
        userValue: currentValue
      });

      currentState.initialValue = currentValue;
      currentState.lastLearnedValue = currentValue;
      currentState.dirty = false;
    });

    learnedFieldState.set(el, state);
    return;
  }

  existing.initialValue = getElementValue(el);
  existing.dirty = false;
}

function getElementValue(el) {
  return String(el.value || '');
}

function clearFills() {
  document.querySelectorAll(`[${FILL_ATTR}]`).forEach((el) => {
    el.value = '';
    el.removeAttribute(FILL_ATTR);
    triggerEvents(el);
  });

  lastAutofillSignature = '';
}

function observeDynamicForms() {
  if (!document.body) return;

  const observer = new MutationObserver((mutations) => {
    const hasRelevantChange = mutations.some((mutation) => {
      if (mutation.type !== 'childList') return false;

      return Array.from(mutation.addedNodes).some((node) => {
        if (!(node instanceof Element)) return false;
        return node.matches?.(FIELD_SELECTOR) || Boolean(node.querySelector?.(FIELD_SELECTOR));
      });
    });

    if (hasRelevantChange) {
      scheduleAutofillCheck();
    }
  });

  observer.observe(document.body, { childList: true, subtree: true });
}

function scheduleAutofillCheck() {
  window.clearTimeout(autofillTimer);
  autofillTimer = window.setTimeout(() => {
    maybeAutofill();
  }, AUTO_FILL_DEBOUNCE_MS);
}

function maybeAutofill() {
  if (autofillInFlight) return;

  chrome.storage.local.get(['autofill', 'profile', 'apiKey', 'provider', 'baseUrl', 'modelName'], (data) => {
    if (chrome.runtime.lastError) return;
    if (!data.autofill || !data.apiKey || !data.modelName) return;

    const profile = data.profile || {};
    if (!Object.values(profile).some((value) => typeof value === 'string' && value.trim())) return;
    if (hasAutofilledFields()) return;

    const fields = scanFields();
    if (fields.length === 0) return;

    const signature = getFieldSignature(fields);
    if (!signature || signature === lastAutofillSignature) return;

    autofillInFlight = true;
    lastAutofillSignature = signature;

    chrome.runtime.sendMessage({
      type: 'FILL_FORMS',
      fields,
      profile,
      apiKey: data.apiKey,
      provider: data.provider || 'anthropic',
      baseUrl: data.baseUrl || '',
      modelName: data.modelName,
      pageUrl: window.location.href
    }, (result) => {
      autofillInFlight = false;

      if (chrome.runtime.lastError || !result || result.error) {
        lastAutofillSignature = '';
        return;
      }

      const filled = applyMappings(result.mappings);
      if (filled > 0) {
        chrome.runtime.sendMessage({
          type: 'TRACK_FILL_RESULT',
          url: window.location.href,
          fieldsCount: filled
        });
        showToast(`FormGenie filled ${filled} field${filled === 1 ? '' : 's'}`);
        return;
      }

      lastAutofillSignature = '';
    });
  });
}

function hasAutofilledFields() {
  return Array.from(document.querySelectorAll(FIELD_SELECTOR))
    .filter(isVisible)
    .some((el) => el.hasAttribute(FILL_ATTR));
}

function getFieldSignature(fields) {
  return fields
    .map((field) => [field.id, field.name, field.label, field.placeholder, field.type, field.tagName].join('|'))
    .join('||');
}

function showToast(message) {
  const existingHost = document.getElementById(TOAST_HOST_ID);
  if (existingHost) {
    existingHost.remove();
  }

  const host = document.createElement('div');
  host.id = TOAST_HOST_ID;
  host.style.all = 'initial';
  host.style.position = 'fixed';
  host.style.right = '20px';
  host.style.bottom = '20px';
  host.style.zIndex = '999999';

  const shadowRoot = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = `
    .toast {
      position: fixed;
      right: 20px;
      bottom: 20px;
      z-index: 999999;
      background: #0e0e0e;
      color: #c8f04a;
      border: 1px solid rgba(200, 240, 74, 0.35);
      border-radius: 8px;
      padding: 10px 16px;
      font-family: "SFMono-Regular", Consolas, "Liberation Mono", Menlo, monospace;
      font-size: 13px;
      line-height: 1.4;
      box-shadow: 0 12px 30px rgba(0, 0, 0, 0.28);
      opacity: 0;
      transform: translateY(8px);
      transition: opacity 0.25s ease, transform 0.25s ease;
      pointer-events: none;
    }

    .toast.visible {
      opacity: 1;
      transform: translateY(0);
    }
  `;

  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.textContent = message;

  shadowRoot.append(style, toast);
  document.documentElement.appendChild(host);

  requestAnimationFrame(() => {
    toast.classList.add('visible');
  });

  window.setTimeout(() => {
    toast.classList.remove('visible');
    window.setTimeout(() => host.remove(), 250);
  }, 3000);
}
