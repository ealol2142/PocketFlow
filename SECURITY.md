# Security and privacy

PocketFlow for PocketBook is designed for short sessions on a trusted private network. Its HTTP and WebDAV endpoints do not require authentication. The QR code contains the server address. It is not a secret or an access token.

Anyone with network access to the server can read or modify the exposed storage and stop sharing. Do not forward the port or expose it to the internet. Stop the server on the device or from the Device tab after transferring files. Back up important books before editing.

The web app runs PDF processing and OCR in the browser. Catalog searches send the supplied search terms to the selected provider through the reader. The language preference is stored in the browser.

## Reporting a problem

Report a suspected vulnerability privately to the repository owner. Use GitHub’s private vulnerability reporting option when available. Include the version, firmware and a minimal reproduction using synthetic files. Remove book contents, credentials, network addresses and device identifiers. Avoid disclosing vulnerabilities in public issues.
