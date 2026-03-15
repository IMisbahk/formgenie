# Installation Guide

## 1. Get the Source

```bash
git clone https:/www.github.com/imisbahk/formgenie
cd formgenie
```

If you already have the folder locally, you can skip cloning.

## 2. Load the Extension in Chrome

1. Open `chrome://extensions`
2. Turn on `Developer mode`
3. Click `Load unpacked`
4. Choose the `formgenie` folder

Chrome should load the extension immediately and show the FormGenie icon.

## 3. Configure the Extension

Open the popup and complete these tabs:

### Settings

Fill in:

- `Provider`
- `Base URL` if using `OpenAI-compatible`
- `Model Name`
- `API Key`

Examples:

- Anthropic
  - Provider: `Anthropic (Claude)`
  - Model: `claude-sonnet-4-20250514`
- Groq
  - Provider: `OpenAI-compatible`
  - Base URL: `https://api.groq.com/openai/v1`

## 4. Add Your Profile

Open the `Profile` tab and fill any fields you want the extension to use, such as:

- Name
- Email
- Phone
- Address
- Website
- LinkedIn
- GitHub
- Twitter/X
- Bio

Click `Save Profile`.

## 5. Use Manual Fill

1. Visit a page with a form
2. Open the FormGenie popup
3. Click `Fill This Page`

If field mapping succeeds, the extension fills the detected fields.

## 6. Use Autofill

1. Open the popup
2. In the `Fill` tab, enable `Autofill on page load`

After that, FormGenie will:

- check pages after load
- wait about 800ms before running
- watch for SPA-style input changes
- auto-fill newly loaded forms when possible

## 7. Learned Memory

If FormGenie fills a field and you manually correct it:

1. edit the field
2. move focus away from the field

FormGenie stores that value as learned memory and can reuse it for similar fields later.

You can inspect and delete memory entries from the `Memory` tab.

## 8. Recent Fill History

The `Memory` tab also shows recent fills, including:

- domain
- field count
- how long ago the fill happened

## 9. Updating During Development

After editing source files:

1. return to `chrome://extensions`
2. click `Reload` on FormGenie
3. retest the target page

## Troubleshooting

### No fields found

- Refresh the page
- Make sure the form fields are visible
- Retry from the popup

### API error

- Confirm your API key is valid
- Confirm the base URL is correct
- Confirm the model exists on the selected provider

### Nothing gets filled

- Some custom UI frameworks use unusual DOM structures
- The LLM may return `null` for ambiguous fields
- Improve your saved profile data and retry

### Autofill does not run

- Confirm `Autofill on page load` is enabled
- Confirm profile, API key, and model are saved
- Reload the extension after code changes
