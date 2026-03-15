// Tab switching
document.querySelectorAll('.tab').forEach(tab => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
    document.querySelectorAll('.panel').forEach(p => p.classList.remove('active'));
    tab.classList.add('active');
    document.getElementById('tab-' + tab.dataset.tab).classList.add('active');
  });
});

const profileFields = ['firstName', 'lastName', 'email', 'phone', 'address', 'city', 'zip', 'state', 'country', 'company', 'website', 'bio'];

const providerSelect = document.getElementById('provider');
const baseUrlGroup = document.getElementById('baseUrlGroup');
const modelInput = document.getElementById('modelName');
const autofillToggle = document.getElementById('autofillToggle');

providerSelect.addEventListener('change', () => {
  baseUrlGroup.style.display = providerSelect.value === 'openai_compat' ? 'block' : 'none';
});

chrome.storage.local.get(['profile', 'apiKey', 'provider', 'baseUrl', 'modelName', 'autofill'], (data) => {
  if (data.profile) {
    profileFields.forEach(f => {
      if (data.profile[f]) document.getElementById(f).value = data.profile[f];
    });
  }
  if (data.apiKey) document.getElementById('apiKey').value = data.apiKey;
  if (data.provider) {
    providerSelect.value = data.provider;
    baseUrlGroup.style.display = data.provider === 'openai_compat' ? 'block' : 'none';
  }
  if (data.baseUrl) document.getElementById('baseUrl').value = data.baseUrl;
  if (data.modelName) modelInput.value = data.modelName;
  autofillToggle.checked = Boolean(data.autofill);
});

autofillToggle.addEventListener('change', () => {
  chrome.storage.local.set({ autofill: autofillToggle.checked }, () => showSavedBadge());
});

document.getElementById('saveProfile').addEventListener('click', () => {
  const profile = {};
  profileFields.forEach(f => { profile[f] = document.getElementById(f).value.trim(); });
  chrome.storage.local.set({ profile }, () => showSavedBadge());
});

document.getElementById('saveSettings').addEventListener('click', () => {
  const settings = {
    apiKey: document.getElementById('apiKey').value.trim(),
    provider: document.getElementById('provider').value,
    baseUrl: document.getElementById('baseUrl').value.trim().replace(/\/$/, ''),
    modelName: document.getElementById('modelName').value.trim(),
  };
  chrome.storage.local.set(settings, () => showSavedBadge());
});

document.getElementById('clearAll').addEventListener('click', () => {
  if (confirm('Clear all saved data?')) {
    chrome.storage.local.clear(() => {
      profileFields.forEach(f => document.getElementById(f).value = '');
      ['apiKey', 'baseUrl', 'modelName'].forEach(id => document.getElementById(id).value = '');
      showSavedBadge();
    });
  }
});

function showSavedBadge() {
  const badge = document.getElementById('savedBadge');
  badge.classList.add('show');
  setTimeout(() => badge.classList.remove('show'), 2000);
}

document.getElementById('fillBtn').addEventListener('click', async () => {
  chrome.storage.local.get(['profile', 'apiKey', 'provider', 'baseUrl', 'modelName'], async (data) => {
    runManualFill(data);
  });
});

document.getElementById('clearBtn').addEventListener('click', async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  chrome.tabs.sendMessage(tab.id, { type: 'CLEAR_FILLS' }, () => setStatus('', 'Fields cleared.'));
});

function setStatus(type, html) {
  const box = document.getElementById('statusBox');
  box.className = 'status-box' + (type ? ' ' + type : '');
  box.innerHTML = html;
}

async function runManualFill(data) {
  if (!data.apiKey) { setStatus('error', 'No API key. Go to Settings.'); return; }
  if (!data.modelName) { setStatus('error', 'No model name. Go to Settings.'); return; }

  const profile = data.profile || {};
  if (!Object.values(profile).some(v => v && v.trim())) {
    setStatus('error', 'Profile empty. Go to Profile tab and fill your info.');
    return;
  }

  setStatus('loading', '<span class="spinner"></span> Scanning page for forms...');

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

  chrome.tabs.sendMessage(tab.id, { type: 'SCAN_FORMS' }, (response) => {
    if (chrome.runtime.lastError) { setStatus('error', 'Could not scan page. Try refreshing.'); return; }
    if (!response || !response.fields || response.fields.length === 0) {
      setStatus('error', 'No fillable fields found on this page.');
      return;
    }

    setStatus('loading', `<span class="spinner"></span> Found ${response.fields.length} fields. Asking AI...`);

    chrome.runtime.sendMessage({
      type: 'FILL_FORMS',
      fields: response.fields,
      profile,
      apiKey: data.apiKey,
      provider: data.provider || 'anthropic',
      baseUrl: data.baseUrl || '',
      modelName: data.modelName,
    }, (result) => {
      if (chrome.runtime.lastError || !result) { setStatus('error', 'API call failed.'); return; }
      if (result.error) { setStatus('error', 'API error: ' + result.error); return; }

      chrome.tabs.sendMessage(tab.id, { type: 'APPLY_FILL', mappings: result.mappings }, (res) => {
        if (res && res.filled > 0) {
          setStatus('success', `✓ Filled ${res.filled} field${res.filled > 1 ? 's' : ''} successfully.`);
        } else {
          setStatus('error', 'Nothing filled. Fields may have unusual structure.');
        }
      });
    });
  });
}
