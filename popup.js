const profileFields = [
  'firstName',
  'lastName',
  'email',
  'phone',
  'address',
  'city',
  'zip',
  'state',
  'country',
  'company',
  'website',
  'linkedin',
  'github',
  'twitter',
  'bio'
];

const providerSelect = document.getElementById('provider');
const baseUrlGroup = document.getElementById('baseUrlGroup');
const modelInput = document.getElementById('modelName');
const autofillToggle = document.getElementById('autofillToggle');
const profileCompletenessText = document.getElementById('profileCompletenessText');
const profileCompletenessBar = document.getElementById('profileCompletenessBar');
const memoryList = document.getElementById('memoryList');
const historyList = document.getElementById('historyList');

document.querySelectorAll('.tab').forEach((tab) => {
  tab.addEventListener('click', () => switchTab(tab.dataset.tab));
});

providerSelect.addEventListener('change', () => {
  baseUrlGroup.style.display = providerSelect.value === 'openai_compat' ? 'block' : 'none';
});

profileFields.forEach((fieldId) => {
  const input = document.getElementById(fieldId);
  input.addEventListener('input', updateProfileCompleteness);
});

chrome.storage.local.get(
  ['profile', 'apiKey', 'provider', 'baseUrl', 'modelName', 'autofill'],
  (data) => {
    const profile = ensureProfileShape(data.profile || {});

    profileFields.forEach((fieldId) => {
      document.getElementById(fieldId).value = profile[fieldId] || '';
    });

    if (data.apiKey) document.getElementById('apiKey').value = data.apiKey;
    if (data.provider) providerSelect.value = data.provider;
    baseUrlGroup.style.display = providerSelect.value === 'openai_compat' ? 'block' : 'none';
    if (data.baseUrl) document.getElementById('baseUrl').value = data.baseUrl;
    if (data.modelName) modelInput.value = data.modelName;
    autofillToggle.checked = Boolean(data.autofill);

    updateProfileCompleteness();
  }
);

autofillToggle.addEventListener('change', () => {
  chrome.storage.local.set({ autofill: autofillToggle.checked }, () => showSavedBadge());
});

document.getElementById('saveProfile').addEventListener('click', () => {
  const profile = getProfileFromForm();
  chrome.storage.local.set({ profile }, () => {
    updateProfileCompleteness();
    showSavedBadge();
  });
});

document.getElementById('saveSettings').addEventListener('click', () => {
  const settings = {
    apiKey: document.getElementById('apiKey').value.trim(),
    provider: providerSelect.value,
    baseUrl: document.getElementById('baseUrl').value.trim().replace(/\/$/, ''),
    modelName: modelInput.value.trim()
  };

  chrome.storage.local.set(settings, () => showSavedBadge());
});

document.getElementById('clearAll').addEventListener('click', () => {
  if (!confirm('Clear all saved data?')) return;

  chrome.storage.local.clear(() => {
    profileFields.forEach((fieldId) => {
      document.getElementById(fieldId).value = '';
    });
    ['apiKey', 'baseUrl', 'modelName'].forEach((id) => {
      document.getElementById(id).value = '';
    });
    providerSelect.value = 'anthropic';
    baseUrlGroup.style.display = 'none';
    autofillToggle.checked = false;
    setStatus('', 'Ready to fill. Click the button below to detect and fill forms on this page.');
    updateProfileCompleteness();
    renderMemory({});
    renderHistory([]);
    showSavedBadge();
  });
});

document.getElementById('clearMemory').addEventListener('click', () => {
  if (!confirm('Clear all learned field memory?')) return;

  chrome.storage.local.set({ learnedFields: {} }, () => {
    renderMemory({});
    showSavedBadge();
  });
});

memoryList.addEventListener('click', (event) => {
  const button = event.target.closest('[data-memory-key]');
  if (!button) return;

  const key = button.dataset.memoryKey;
  chrome.storage.local.get(['learnedFields'], (data) => {
    const learnedFields = { ...(data.learnedFields || {}) };
    delete learnedFields[key];
    chrome.storage.local.set({ learnedFields }, () => {
      renderMemory(learnedFields);
      showSavedBadge();
    });
  });
});

document.getElementById('fillBtn').addEventListener('click', async () => {
  chrome.storage.local.get(['profile', 'apiKey', 'provider', 'baseUrl', 'modelName'], async (data) => {
    runManualFill(data);
  });
});

document.getElementById('clearBtn').addEventListener('click', async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  chrome.tabs.sendMessage(tab.id, { type: 'CLEAR_FILLS' }, () => setStatus('', 'Fields cleared.'));
});

function switchTab(tabName) {
  document.querySelectorAll('.tab').forEach((tab) => {
    tab.classList.toggle('active', tab.dataset.tab === tabName);
  });
  document.querySelectorAll('.panel').forEach((panel) => {
    panel.classList.toggle('active', panel.id === `tab-${tabName}`);
  });

  if (tabName === 'memory') {
    loadMemoryPanel();
  }
}

function loadMemoryPanel() {
  chrome.storage.local.get(['learnedFields', 'fillHistory'], (data) => {
    renderMemory(data.learnedFields || {});
    renderHistory(data.fillHistory || []);
  });
}

function getProfileFromForm() {
  const profile = ensureProfileShape({});
  profileFields.forEach((fieldId) => {
    profile[fieldId] = document.getElementById(fieldId).value.trim();
  });
  return profile;
}

function ensureProfileShape(profile) {
  const normalized = { ...profile };
  ['linkedin', 'github', 'twitter'].forEach((fieldId) => {
    if (typeof normalized[fieldId] !== 'string') {
      normalized[fieldId] = '';
    }
  });
  return normalized;
}

function updateProfileCompleteness() {
  const completed = profileFields.filter((fieldId) => {
    const value = document.getElementById(fieldId).value.trim();
    return Boolean(value);
  }).length;
  const total = profileFields.length;
  const percentage = total === 0 ? 0 : (completed / total) * 100;

  profileCompletenessText.textContent = `Profile ${completed}/${total} complete`;
  profileCompletenessBar.style.width = `${percentage}%`;
}

function renderMemory(learnedFields) {
  const entries = Object.entries(learnedFields).sort((a, b) => {
    return (b[1]?.updatedAt || 0) - (a[1]?.updatedAt || 0);
  });

  if (entries.length === 0) {
    memoryList.innerHTML = '<div class="memory-empty">No learned field memory yet. Manual edits on filled forms will appear here.</div>';
    return;
  }

  memoryList.innerHTML = entries.map(([key, entry]) => {
    const value = escapeHtml(entry?.value || '');
    return `
      <div class="memory-item">
        <div>
          <div class="memory-key">${escapeHtml(key)}</div>
          <div class="memory-value">${value || '<span style="color:#777">Empty value</span>'}</div>
        </div>
        <button class="memory-delete" data-memory-key="${escapeAttribute(key)}" title="Delete memory">&times;</button>
      </div>
    `;
  }).join('');
}

function renderHistory(fillHistory) {
  const recentHistory = fillHistory.slice(0, 5);

  if (recentHistory.length === 0) {
    historyList.innerHTML = '<div class="history-empty">No fill history yet.</div>';
    return;
  }

  historyList.innerHTML = recentHistory.map((entry) => {
    const domain = escapeHtml(getDomainFromUrl(entry.url));
    const count = Number(entry.fieldsCount) || 0;
    const ago = escapeHtml(formatTimeAgo(entry.timestamp));
    return `
      <div class="history-item">
        <div class="history-domain">${domain}</div>
        <div class="history-meta">${count} field${count === 1 ? '' : 's'} filled  •  ${ago}</div>
      </div>
    `;
  }).join('');
}

function getDomainFromUrl(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch (error) {
    return url || 'Unknown page';
  }
}

function formatTimeAgo(timestamp) {
  const elapsedMs = Date.now() - (Number(timestamp) || 0);
  if (elapsedMs < 60 * 1000) return 'just now';

  const units = [
    { label: 'day', value: 24 * 60 * 60 * 1000 },
    { label: 'hour', value: 60 * 60 * 1000 },
    { label: 'minute', value: 60 * 1000 }
  ];

  for (const unit of units) {
    const amount = Math.floor(elapsedMs / unit.value);
    if (amount >= 1) {
      return `${amount} ${unit.label}${amount === 1 ? '' : 's'} ago`;
    }
  }

  return 'just now';
}

function setStatus(type, html) {
  const box = document.getElementById('statusBox');
  box.className = `status-box${type ? ` ${type}` : ''}`;
  box.innerHTML = html;
}

async function runManualFill(data) {
  if (!data.apiKey) {
    setStatus('error', 'No API key. Go to Settings.');
    return;
  }
  if (!data.modelName) {
    setStatus('error', 'No model name. Go to Settings.');
    return;
  }

  const profile = ensureProfileShape(data.profile || {});
  if (!Object.values(profile).some((value) => value && value.trim())) {
    setStatus('error', 'Profile empty. Go to Profile tab and fill your info.');
    return;
  }

  setStatus('loading', '<span class="spinner"></span> Scanning page for forms...');

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

  chrome.tabs.sendMessage(tab.id, { type: 'SCAN_FORMS' }, (response) => {
    if (chrome.runtime.lastError) {
      setStatus('error', 'Could not scan page. Try refreshing.');
      return;
    }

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
      pageUrl: tab.url || ''
    }, (result) => {
      if (chrome.runtime.lastError || !result) {
        setStatus('error', 'API call failed.');
        return;
      }
      if (result.error) {
        setStatus('error', 'API error: ' + result.error);
        return;
      }

      chrome.tabs.sendMessage(tab.id, { type: 'APPLY_FILL', mappings: result.mappings }, (res) => {
        const filled = res?.filled || 0;

        if (filled > 0) {
          chrome.runtime.sendMessage({
            type: 'TRACK_FILL_RESULT',
            url: tab.url || '',
            fieldsCount: filled
          });
          setStatus('success', `✓ Filled ${filled} field${filled > 1 ? 's' : ''} successfully.`);
          return;
        }

        setStatus('error', 'Nothing filled. Fields may have unusual structure.');
      });
    });
  });
}

function showSavedBadge() {
  const badge = document.getElementById('savedBadge');
  badge.classList.add('show');
  window.setTimeout(() => badge.classList.remove('show'), 2000);
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeAttribute(value) {
  return escapeHtml(value);
}
