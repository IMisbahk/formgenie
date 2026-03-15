# Contributing

## Workflow

This project is a plain Chrome extension with no build pipeline. Edit the source files directly and reload the unpacked extension in Chrome to test changes.

## Recommended Process

1. Create a branch

```bash
git checkout -b your-branch-name
```

2. Make your changes
3. Run basic syntax checks

```bash
node --check background.js
node --check content.js
node --check popup.js
```

4. Reload the extension in `chrome://extensions`
5. Test:
   - manual fill
   - autofill
   - learned memory
   - fill history
   - provider settings
6. Commit with a clear message

## Code Guidelines

- Keep the extension Manifest V3-compatible
- Use `chrome.storage.local` for extension data
- Do not introduce `executeScript`
- Preserve the current dark visual style unless intentionally redesigning
- Prefer simple browser-native code over adding a build tool

## Areas That Need Care

- Field indexing between scan and apply must stay stable
- Prompt changes should preserve strict JSON output
- Storage schema changes should remain backward-compatible when possible
- Content-script UI should avoid clashing with page CSS

## Pull Request Notes

When opening a PR, include:

- what changed
- why it changed
- how it was tested
- any storage schema or permission changes
