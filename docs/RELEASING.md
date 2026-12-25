# Releasing Motion Studio

`.github/workflows/release-desktop.yml` builds signed installers on macOS (Apple silicon), Windows
(x64) and Linux (x64), writes the updater manifest `latest.json`, and publishes a GitHub Release.

The workflow runs on GitHub Actions only, so the source has to be in a GitHub repository. It does
not run from a repository hosted elsewhere.

## One-time setup

### 1. Two repositories

- **Source**: this code, on GitHub. It can stay private.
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

In the source repository, under **Settings, Secrets and variables, Actions**:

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
export `TAURI_SIGNING_PRIVATE_KEY`, save the public key in `tauri.updater.json` as
`{ "plugins": { "updater": { "pubkey": "...", "endpoints": [] } } }`, and run:

```sh
npx tauri build --config src-tauri/tauri.conf.release.json --config tauri.updater.json
```

## In-app updates (not wired up yet)

Releases carry signatures and `latest.json`, but the app does not check for updates. To add that:

1. `cargo add tauri-plugin-updater -p motion-studio` and `npm install @tauri-apps/plugin-updater`.
2. Register it in `src-tauri/src/main.rs`:
   `.plugin(tauri_plugin_updater::Builder::new().build())`
3. Add `"updater:default"` to `src-tauri/capabilities/default.json`.
4. Add the public key and endpoint to `src-tauri/tauri.conf.json`:

   ```json
   "plugins": {
     "updater": {
       "pubkey": "<contents of motion-studio.key.pub>",
       "endpoints": [
         "https://github.com/<owner>/<releases-repo>/releases/latest/download/latest.json"
       ]
     }
   }
   ```

   The workflow still overrides both from `TAURI_UPDATER_PUBLIC_KEY` and `RELEASES_REPO`.
5. Call `check()` from `@tauri-apps/plugin-updater`, then `downloadAndInstall()` once the user
   agrees.

`latest.json` offers Linux users the AppImage. A `.deb` install is updated by hand.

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
