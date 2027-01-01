# Releasing Motion Studio

[`.github/workflows/release-studio.yml`](../../../.github/workflows/release-studio.yml) at the
Motion SDK monorepo root builds signed installers on macOS (Apple silicon), Windows (x64) and
Linux (x64), writes the updater manifest `latest.json`, and publishes a GitHub Release.

The workflow runs on GitHub Actions only. Studio source lives in the public
[`brainfish-ai/motion`](https://github.com/brainfish-ai/motion) repository under `apps/studio`.

## One-time setup

### 1. Two repositories

- **Source**: `brainfish-ai/motion` (public). Studio is under `apps/studio`.
- **Releases**: public, and holds only installers and `latest.json`. The default is
  `brainfish-ai/motion-studio-releases`. It may be empty; the first publish adds a README.

To use another releases repository, set the `RELEASES_REPO` variable, or fill in the
`releases_repo` input for a single run.

### 2. Updater signing key

```sh
npx tauri signer generate -w ~/.tauri/motion-studio.key
```

Store the private key and its password in a password manager. If they are lost, apps already
installed with this public key can never accept another update.

In the `brainfish-ai/motion` repository, under **Settings, Secrets and variables, Actions**:

| Name | Kind | Value |
| --- | --- | --- |
| `TAURI_SIGNING_PRIVATE_KEY` | secret | contents of `~/.tauri/motion-studio.key` |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | secret | the key's password, if it has one |
| `TAURI_UPDATER_PUBLIC_KEY` | variable | contents of `~/.tauri/motion-studio.key.pub` |
| `RELEASES_REPO` | variable | optional `owner/name` |

A build fails if the private or public key is missing, or if the two do not match.

### 3. Publishing token

Add the secret `ORG_GIT_TOKEN`: a fine-grained personal access token limited to the releases
repository, with **Contents: read and write**. It is needed only when `publish` is on.

### 4. Apple signing and notarization

| Secret | Value |
| --- | --- |
| `APPLE_CERTIFICATE_BASE64` | Developer ID Application certificate and key, exported as `.p12`, then `base64 -i cert.p12` |
| `APPLE_CERTIFICATE_PASSWORD` | the `.p12` export password |
| `APPLE_SIGNING_IDENTITY` | `Developer ID Application: Name (TEAMID)` |
| `APPLE_ID` | Apple account used for notarization (a variable also works) |
| `APPLE_APP_SPECIFIC_PASSWORD` | app-specific password for that account |
| `APPLE_TEAM_ID` | ten-character team ID (a variable also works) |

What the macOS build does with them:

| Present | Result |
| --- | --- |
| No certificate | Unsigned build, with a warning. Gatekeeper blocks it on other Macs |
| Certificate, but notarization values incomplete | Signed, not notarized, with a warning |
| All of them | App and DMG signed, notarized, stapled and checked |

`src-tauri/Entitlements.plist` allows JIT and unsigned executable memory for the WebView, and
turns library validation off.

### Windows

Authenticode signing is not configured, so SmartScreen warns when the installer is run. The
`.sig` file beside it is the updater signature only.

## Make a release

1. Set the same version in `package.json`, `src-tauri/tauri.conf.json` and `Cargo.toml`
   (`[workspace.package]`), then run `npm install` and `cargo check` to update both lock files.
   The workflow compares the first two.
2. Merge to the branch you will build.
3. Open **Actions, Release Desktop, Run workflow**.

| Input | Default | Meaning |
| --- | --- | --- |
| `ref` | `main` | branch, tag or commit to build |
| `publish` | on | off builds and attaches artifacts to the run only |
| `draft` | off | upload to a draft release and leave it unpublished |
| `releases_repo` | empty | overrides `RELEASES_REPO` for this run |

The tag is `v<version>`. A run stops early if that release is already published.

| Platform | Release assets |
| --- | --- |
| macOS | `.dmg`, `.app.tar.gz` and `.sig` |
| Windows | `-setup.exe` and `.sig` (installs WebView2 if it is missing) |
| Linux | `.AppImage` and `.sig`, `.deb` |

## Building locally

`npm run tauri build` needs no key and makes no updater files. To reproduce a release build,
export `TAURI_SIGNING_PRIVATE_KEY` (and its password, if it has one) and run:

```sh
npx tauri build --config src-tauri/tauri.conf.release.json
```

The key has to belong to the public key in `tauri.conf.json`. To sign with another key, save its
public key in `tauri.updater.json` as `{ "plugins": { "updater": { "pubkey": "..." } } }` and add
`--config tauri.updater.json`.

## In-app updates

The desktop app updates itself with the Tauri updater plugin, starting with 0.8.1. Copies of 0.8.0
have no updater, so their users install 0.8.1 by hand.

- A few seconds after launch the app checks `latest.json`. A failed check is silent.
- Settings (the gear on the launcher, or **Models, Permissions & MCP**) shows the version and has
  **Check for updates**.
- Nothing is downloaded or restarted until the user chooses **Update and restart**. The download is
  installed only if its signature matches the public key. On Windows the installer closes the app
  and opens the new one; macOS and the AppImage relaunch after installing.
- `latest.json` offers Linux users the AppImage. A `.deb` install is told it cannot update itself
  and is updated by hand.

`src-tauri/tauri.conf.json` holds the Motion Studio public key and the endpoint in
`brainfish-ai/motion-studio-releases`. A release build overrides both from
`TAURI_UPDATER_PUBLIC_KEY` and `RELEASES_REPO`. Keep the committed public key in step with the
variable, so that local builds trust the same releases. The private key never goes in the
repository.

### Before the first signed release

| Item | State |
| --- | --- |
| `brainfish-ai/motion-studio-releases` | configured |
| `TAURI_SIGNING_PRIVATE_KEY`, `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | configured |
| `TAURI_UPDATER_PUBLIC_KEY`, `RELEASES_REPO` | configured |
| `ORG_GIT_TOKEN` | still to be added |
| `APPLE_*` (section 4) | still to be added |

## Licences

- The Geist and JetBrains Mono UI fonts are OFL-1.1.
- The bundled 2D text fonts in `public/fonts/` (Inter, Space Grotesk, JetBrains Mono and Playfair
  Display) are OFL-1.1.
- Tauri requires five MPL-2.0 crates: `cssparser`, `cssparser-macros`, `dtoa-short`, `selectors`
  and `option-ext`.
- The AppImage is different from the other installers: it carries copies of system libraries.
  WebKitGTK, GTK and GStreamer are LGPL.
- To keep GPL libraries out of the AppImage, the workflow does not install `gstreamer1.0-libav`
  (FFmpeg with x264, x265 and libpostproc), and before building it deletes GStreamer's two
  text-mode video sinks (`libslang`, `libgpm`) and GTK's TIFF loader (`libjbig`) from the runner.
  The build fails if any of those six libraries appear.
- A build made this way on Ubuntu 24.04 had no GPL-only library, going by the packages' licence
  files. Some libraries in it are dual-licensed. Check again if the runner image or package list
  changes.
- A local Linux build copies whatever your system has, so publish only AppImages from the
  workflow.

`npm run licenses` covers npm and Cargo dependencies, not the system libraries in the AppImage.
