# Agent maintenance entry point

This fork extends upstream Chat Dinger. Read [maintenance/README.md](maintenance/README.md) before changing detection, selector configuration, or troubleshooting. Follow the evidence-first workflow, keep local selectors independent of the remote cache, avoid changing unrelated audio/metrics/navigation behavior, and run `npm ci` then `npm run check`. Use a feature branch; distinguish automated tests from real Chrome validation. Do not copy prompts, assistant content, chat URLs, cookies, tokens or personal data into diagnostics or issues.
