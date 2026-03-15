// background.js — service worker

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'FILL_FORMS') {
    handleFillRequest(msg, sender)
      .then(sendResponse)
      .catch((error) => sendResponse({ error: error.message }));
    return true;
  }

  if (msg.type === 'LEARN_FIELD') {
    handleLearnField(msg)
      .then(() => sendResponse({ ok: true }))
      .catch((error) => sendResponse({ error: error.message }));
    return true;
  }

  if (msg.type === 'TRACK_FILL_RESULT') {
    trackFillHistory({
      url: msg.url || sender.tab?.url || '',
      fieldsCount: msg.fieldsCount || 0
    })
      .then(() => sendResponse({ ok: true }))
      .catch((error) => sendResponse({ error: error.message }));
    return true;
  }
});

async function handleFillRequest(msg, sender) {
  const result = await handleFill(msg);

  if (msg.autoApply && sender.tab?.id) {
    const applyResult = await chrome.tabs.sendMessage(sender.tab.id, {
      type: 'APPLY_FILL',
      mappings: result.mappings,
      showToast: true
    });

    const filled = applyResult?.filled || 0;
    if (filled > 0) {
      await trackFillHistory({
        url: msg.pageUrl || sender.tab.url || '',
        fieldsCount: filled
      });
    }

    return { ...result, applied: true, filled };
  }

  return result;
}

async function handleFill({ fields, profile, apiKey, provider, baseUrl, modelName }) {
  const normalizedProfile = normalizeProfile(profile || {});
  const learnedFields = await getStorageValue('learnedFields', {});
  const profileStr = JSON.stringify(normalizedProfile, null, 2);
  const fieldsStr = JSON.stringify(fields, null, 2);
  const learnedFieldsStr = JSON.stringify(learnedFields, null, 2);

  const prompt = `You are a form-filling assistant. Given a user's profile and a list of form fields extracted from a webpage, return a JSON array mapping each field to the correct value from the profile or learned memory.

USER PROFILE:
${profileStr}

PREVIOUSLY LEARNED VALUES (user has manually entered these for similar fields before — strongly prefer these over profile data if the field matches):
${learnedFieldsStr}

FORM FIELDS:
${fieldsStr}

INSTRUCTIONS:
- For each field, determine the best matching value.
- Use learned values first when the field signature is a clear match.
- If no value fits, use null.
- Return ONLY a raw JSON array (no markdown, no explanation) in this format:
[
  { "index": 0, "value": "value here or null" },
  { "index": 1, "value": "value here or null" }
]

FIELD MATCHING RULES:
- Match common variations intelligently: "given name" -> firstName, "surname" -> lastName, "mobile" -> phone.
- For biography/about/message/cover-letter style fields, use bio unless a learned value is a better field match.
- Treat URL fields as distinct and do not mix them up:
  - website / portfolio / personal site -> website
  - linkedin -> linkedin only if the profile value is a linkedin.com URL
  - github -> github only if the profile value is a github.com URL
  - twitter / x -> twitter only if the profile value is an x.com or twitter.com URL
- Never fill linkedin with a generic website URL.
- Never fill github with a personal website or LinkedIn URL.
- Never fill twitter/x with a non-twitter URL.
- If a distinct URL field is requested and the corresponding profile field is missing or the URL does not match the required domain, return null.
- For selects, return the text value that best matches one of the available options.
- Only return the JSON array, nothing else.`;

  const responseText = provider === 'anthropic'
    ? await callAnthropic({ apiKey, modelName, prompt })
    : await callOpenAiCompatible({ apiKey, modelName, baseUrl, prompt });

  const clean = responseText.replace(/```json|```/g, '').trim();
  const mappings = JSON.parse(clean);

  return { mappings };
}

async function callAnthropic({ apiKey, modelName, prompt }) {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true'
    },
    body: JSON.stringify({
      model: modelName,
      max_tokens: 1200,
      messages: [{ role: 'user', content: prompt }]
    })
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error?.message || `HTTP ${res.status}`);
  }

  const data = await res.json();
  return data.content?.[0]?.text || '';
}

async function callOpenAiCompatible({ apiKey, modelName, baseUrl, prompt }) {
  const endpoint = `${baseUrl}/chat/completions`;
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model: modelName,
      max_tokens: 1200,
      messages: [{ role: 'user', content: prompt }]
    })
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error?.message || `HTTP ${res.status}`);
  }

  const data = await res.json();
  return data.choices?.[0]?.message?.content || '';
}

async function handleLearnField({ fieldLabel, fieldName, fieldPlaceholder, userValue }) {
  const trimmedValue = typeof userValue === 'string' ? userValue.trim() : '';
  if (!trimmedValue) return;

  const signatureKey = buildLearnedFieldKey({
    fieldLabel,
    fieldName,
    fieldPlaceholder
  });
  if (!signatureKey) return;

  const learnedFields = await getStorageValue('learnedFields', {});
  learnedFields[signatureKey] = {
    value: trimmedValue,
    updatedAt: Date.now()
  };

  await chrome.storage.local.set({ learnedFields });
}

async function trackFillHistory({ url, fieldsCount }) {
  const normalizedCount = Number(fieldsCount) || 0;
  if (!url || normalizedCount <= 0) return;

  const fillHistory = await getStorageValue('fillHistory', []);
  const nextHistory = [
    {
      url,
      fieldsCount: normalizedCount,
      timestamp: Date.now()
    },
    ...fillHistory
  ].slice(0, 20);

  await chrome.storage.local.set({ fillHistory: nextHistory });
}

function normalizeProfile(profile) {
  const normalized = { ...profile };
  ['linkedin', 'github', 'twitter'].forEach((field) => {
    if (typeof normalized[field] !== 'string') {
      normalized[field] = '';
    }
  });
  return normalized;
}

function buildLearnedFieldKey({ fieldLabel, fieldName, fieldPlaceholder }) {
  const rawLabel = normalizeRawSignaturePart(fieldLabel);
  const rawName = normalizeRawSignaturePart(fieldName);
  const rawPlaceholder = normalizeRawSignaturePart(fieldPlaceholder);
  const label = normalizeSignaturePart(fieldLabel);
  const name = normalizeSignaturePart(fieldName);
  const placeholder = normalizeSignaturePart(fieldPlaceholder);
  const rawSignature = [rawLabel, rawName, rawPlaceholder].join('|');

  if (!rawSignature.replace(/\|/g, '')) return '';

  return `label:${label || 'empty'}|name:${name || 'empty'}|placeholder:${placeholder || 'empty'}|sig:${hashSignature(rawSignature)}`;
}

function normalizeRawSignaturePart(value) {
  return String(value || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

function normalizeSignaturePart(value) {
  return String(value || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function hashSignature(value) {
  let hash = 2166136261;

  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }

  return (hash >>> 0).toString(16);
}

function getStorageValue(key, fallbackValue) {
  return new Promise((resolve) => {
    chrome.storage.local.get([key], (result) => {
      if (chrome.runtime.lastError) {
        resolve(fallbackValue);
        return;
      }
      resolve(result[key] ?? fallbackValue);
    });
  });
}
