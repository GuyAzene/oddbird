# Reporting a security issue

Use GitHub’s **Security → Report a vulnerability** for [Oddbird](https://github.com/GuyAzene/oddbird/security/advisories/new). Keep sensitive details out of public issues and pull requests.

Include the affected feature, the version or commit if known, the impact and a minimal reproduction using a local room with invented data. Remove credentials, cookies, account emails, sign-in links, room codes and real puzzle photos from logs and screenshots.

For local work, use `vp run start` with its anonymous Convex backend. Keep API keys in the appropriate [deployment settings](docs/deployment.md#deployment-boundaries). If a key is exposed, revoke it at the provider and replace it in the affected deployment.
