// content.js — runs on every page

const FILL_ATTR = 'data-formgenie-filled';
const FIELD_SELECTOR = 'input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="reset"]):not([type="file"]):not([type="image"]):not([type="checkbox"]):not([type="radio"]), textarea, select';
const AUTO_FILL_DEBOUNCE_MS = 800;

let autofillTimer = null;
let autofillInFlight = false;
let lastAutofillSignature = '';

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initAutofillWatcher, { once: true });
} else {
  initAutofillWatcher();
}

function initAutofillWatcher() {
  scheduleAutofillCheck();
  observeDynamicForms();
}

// Listen for messages from popup
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'SCAN_FORMS') {
    const fields = scanFields();
    sendResponse({ fields });
  }

  if (msg.type === 'APPLY_FILL') {
    const filled = applyMappings(msg.mappings);
    if (msg.showToast && filled > 0) {
      showToast(`FormGenie filled ${filled} field${filled === 1 ? '' : 's'}`);
    }
    sendResponse({ filled });
  }

  if (msg.type === 'CLEAR_FILLS') {
    clearFills();
    sendResponse({ ok: true });
  }

  return true; // keep channel open for async
});

function scanFields() {
  const inputs = document.querySelectorAll(FIELD_SELECTOR);

  const fields = [];

  inputs.forEach((el, i) => {
    if (!isVisible(el)) return;

    const id = el.id || el.name || `field_${i}`;
    const label = getLabel(el);
    const placeholder = el.placeholder || '';
    const type = el.type || el.tagName.toLowerCase();
    const name = el.name || '';

    fields.push({
      index: i,
      id,
      label,
      placeholder,
      type,
      name,
      tagName: el.tagName.toLowerCase(),
      // For selects, include options
      options: el.tagName === 'SELECT'
        ? Array.from(el.options).map(o => o.text).slice(0, 20)
        : []
    });
  });

  return fields;
}

function getLabel(el) {
  // Try for= label
  if (el.id) {
    const label = document.querySelector(`label[for="${el.id}"]`);
    if (label) return label.innerText.trim();
  }

  // Try parent label
  const parentLabel = el.closest('label');
  if (parentLabel) return parentLabel.innerText.trim();

  // Try aria-label
  if (el.getAttribute('aria-label')) return el.getAttribute('aria-label');

  // Try preceding sibling text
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
  // mappings: [{ index, value }]
  const inputs = document.querySelectorAll(FIELD_SELECTOR);

  let filled = 0;

  mappings.forEach(({ index, value }) => {
    if (!value || value === 'null' || value === '') return;

    const visibleInputs = Array.from(inputs).filter(isVisible);
    const el = visibleInputs[index];
    if (!el) return;

    if (el.tagName === 'SELECT') {
      // Find best matching option
      const opts = Array.from(el.options);
      const match = opts.find(o => o.text.toLowerCase().includes(value.toLowerCase()) || o.value.toLowerCase() === value.toLowerCase());
      if (match) {
        el.value = match.value;
        el.setAttribute(FILL_ATTR, 'true');
        triggerEvents(el);
        filled++;
      }
    } else {
      el.value = value;
      el.setAttribute(FILL_ATTR, 'true');
      triggerEvents(el);
      filled++;
    }
  });

  return filled;
}

function triggerEvents(el) {
  // Trigger React/Vue/Angular change detection
  const nativeInputValueSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value');
  if (nativeInputValueSetter && el.tagName === 'INPUT') {
    nativeInputValueSetter.set.call(el, el.value);
  }
  ['input', 'change', 'blur'].forEach(evt => {
    el.dispatchEvent(new Event(evt, { bubbles: true }));
  });
}

function clearFills() {
  document.querySelectorAll(`[${FILL_ATTR}]`).forEach(el => {
    el.value = '';
    el.removeAttribute(FILL_ATTR);
    triggerEvents(el);
  });

  lastAutofillSignature = '';
}

function observeDynamicForms() {
  const observer = new MutationObserver(mutations => {
    const hasRelevantChange = mutations.some(mutation => {
      if (mutation.type !== 'childList') return false;

      return Array.from(mutation.addedNodes).some(node => {
        if (!(node instanceof Element)) return false;
        return node.matches?.(FIELD_SELECTOR) || node.querySelector?.(FIELD_SELECTOR);
      });
    });

    if (hasRelevantChange) {
      scheduleAutofillCheck();
    }
  });

  observer.observe(document.documentElement, { childList: true, subtree: true });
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
    if (!data.autofill) return;
    if (!data.apiKey || !data.modelName) return;

    const profile = data.profile || {};
    if (!Object.values(profile).some(v => typeof v === 'string' && v.trim())) return;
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
      autoApply: true
    }, (result) => {
      autofillInFlight = false;

      if (chrome.runtime.lastError) {
        lastAutofillSignature = '';
        return;
      }

      if (result?.error || !result?.filled) {
        lastAutofillSignature = '';
      }
    });
  });
}

function hasAutofilledFields() {
  return Array.from(document.querySelectorAll(FIELD_SELECTOR))
    .filter(isVisible)
    .some(el => el.hasAttribute(FILL_ATTR));
}

function getFieldSignature(fields) {
  return fields
    .map(field => [field.id, field.name, field.label, field.type, field.tagName].join('|'))
    .join('||');
}

function showToast(message) {
  const existing = document.getElementById('formgenie-toast');
  if (existing) {
    existing.remove();
  }

  const toast = document.createElement('div');
  toast.id = 'formgenie-toast';
  toast.textContent = message;
  Object.assign(toast.style, {
    position: 'fixed',
    right: '20px',
    bottom: '20px',
    zIndex: '2147483647',
    background: 'rgba(14, 14, 14, 0.96)',
    color: '#c8f04a',
    border: '1px solid rgba(200, 240, 74, 0.35)',
    borderRadius: '10px',
    padding: '10px 14px',
    fontFamily: 'system-ui, sans-serif',
    fontSize: '13px',
    boxShadow: '0 10px 24px rgba(0, 0, 0, 0.24)',
    opacity: '0',
    transform: 'translateY(8px)',
    transition: 'opacity 0.25s ease, transform 0.25s ease',
    pointerEvents: 'none'
  });

  document.body.appendChild(toast);

  requestAnimationFrame(() => {
    toast.style.opacity = '1';
    toast.style.transform = 'translateY(0)';
  });

  window.setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateY(8px)';
    window.setTimeout(() => toast.remove(), 250);
  }, 3000);
}
