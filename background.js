// background.js — service worker

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'FILL_FORMS') {
    handleFillRequest(msg, sender).then(sendResponse).catch(err => sendResponse({ error: err.message }));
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

    return { ...result, applied: true, filled: applyResult?.filled || 0 };
  }

  return result;
}

async function handleFill({ fields, profile, apiKey, provider, baseUrl, modelName }) {
  const profileStr = JSON.stringify(profile, null, 2);
  const fieldsStr = JSON.stringify(fields, null, 2);

  const prompt = `You are a form-filling assistant. Given a user's profile and a list of form fields extracted from a webpage, return a JSON array mapping each field to the correct value from the profile.

USER PROFILE:
${profileStr}

FORM FIELDS:
${fieldsStr}

INSTRUCTIONS:
- For each field, determine the best matching value from the profile.
- If no value fits, use null.
- Return ONLY a raw JSON array (no markdown, no explanation) in this format:
[
  { "index": 0, "value": "value here or null" },
  { "index": 1, "value": "value here or null" },
  ...
]

Match smartly: "given name" → firstName, "surname" → lastName, "mobile" → phone, etc.
For selects, return the text value that best matches (e.g. country name).
For bio/about/message/description fields, use the bio from profile.
Only return the JSON array, nothing else.`;

  let responseText;

  if (provider === 'anthropic') {
    // Anthropic Messages API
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
        max_tokens: 1000,
        messages: [{ role: 'user', content: prompt }]
      })
    });

    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error?.message || `HTTP ${res.status}`);
    }

    const data = await res.json();
    responseText = data.content?.[0]?.text || '';

  } else {
    // OpenAI-compatible API (Groq, NVIDIA NIM, Together, Ollama, etc.)
    const endpoint = `${baseUrl}/chat/completions`;

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model: modelName,
        max_tokens: 1000,
        messages: [{ role: 'user', content: prompt }]
      })
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error?.message || `HTTP ${res.status}`);
    }

    const data = await res.json();
    responseText = data.choices?.[0]?.message?.content || '';
  }

  // Strip markdown fences if any and parse JSON
  const clean = responseText.replace(/```json|```/g, '').trim();
  const mappings = JSON.parse(clean);

  return { mappings };
}
