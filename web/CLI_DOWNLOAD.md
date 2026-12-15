# Authenticated client CLI downloads

A signed-in client can download a versioned source archive from the portal's **AI provider** page. The package is assembled from the checked-out VEYRA CLI source in this deployment; it does not clone GitHub. It contains the CLI source, skills, lockfile and an installer for macOS/Linux. The installer installs Node dependencies from the npm registry, installs under `~/.local/share/veyra-client` and creates the `veyra-client` command under `~/.local/bin` by default.

## Provider-key handling

The client must configure a **client-owned** provider key first. Administrator-provided organization keys are deliberately not exportable to an individual machine. The portal requires the client to acknowledge the export and re-enter their current password. Each successful export is audited with the account, provider, model and CLI version; the key is never written to audit data or returned as JSON.

The downloaded `.env` includes a base64-encoded copy of the provider key so the CLI can initialize without an interactive provider setup. Base64 is not encryption. Anyone with the archive or installed `.env` can recover and use the key. The browser downloads the archive only after the user confirms, the installed `.env` is restricted to mode `0600`, and the installer will not overwrite an existing installation. The website password, session token, engagement records and portal database credentials are not included.

Keep the archive and installed key private; remove the downloaded archive after installation. Later disconnecting or replacing the portal setting does not erase copies already downloaded or revoke the old key. Revoke an exposed or retired key at the provider, remove it from local `.env` files, then configure a replacement in the portal. Provider usage is billed/limited by the provider account. The CLI keeps its own local engagement and audit files and does not sync them to the portal.

## Installation and use

1. In the authenticated portal, open **AI provider**.
2. If the key is administrator-provided, configure a key you control in **Use your own provider** first.
3. Enter your current password, acknowledge the key-export warning, then choose **Download configured CLI**.
4. Extract the `.tar.gz` archive and run `./install.sh` from its `veyra-cli` directory.
5. Run `veyra-client doctor` and `veyra-client`.

The package carries the checked-out CLI version and pinned npm dependency lockfile. Installing does not authorize or start a scan. The CLI still requires a local engagement and per-action approvals; its scope checks are not network isolation. Only assess targets for which you have explicit authorization.
