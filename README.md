# Rustbuff — a free Rust Freebuff alternative

Rustbuff is a free, open-source Rust client for [Freebuff](https://freebuff.com). It has two apps:

- **Rustbuff** (desktop shell): a small Tauri window that opens `https://freebuff.com/app`.
- **Rustbuff CLI**: a native desktop client that runs the official `freebuff` command-line tool in a terminal and shows the chat transcript, history, and notifications.

Rustbuff is not affiliated with Freebuff or Codebuff. It uses the official Freebuff CLI and website.

## Requirements

### For all users

- A Freebuff account.
- **Node.js 18 or newer** and **npm**.
- The official Freebuff CLI, installed globally:

  ```sh
  npm install -g freebuff
  freebuff --version
  ```

  If `freebuff` is not on your `PATH`, set the `FREEBUFF_BIN` environment variable to the full path of the `freebuff` launcher.

  When Rustbuff CLI is opened from the macOS or Linux app icon, it also looks for `freebuff` and `node` in common npm, Homebrew, Volta, nvm, and `/usr/local/bin` folders. It passes those folders to the child process in `PATH`.

Rustbuff CLI opens a **Setup helper** on first run when Node.js, npm, or `freebuff` is missing. The helper guides you through installing Node.js 18 or newer, opens the Node.js download page, and can run `npm install -g freebuff` in the Terminal view. It then runs `node --version`, `npm --version`, and `freebuff --version` to verify the tools. If a check fails, press **Retry** after fixing the problem. Use **Setup** and **Diagnostics** in the toolbar to open these windows later. The Diagnostics window shows the paths Rustbuff found and can copy a report for a bug report.

### Windows 10 / 11

- **WebView2 Runtime** for the desktop shell. It is included in Windows 11 and most Windows 10 systems. If it is missing, install it from Microsoft.
- The `-setup.exe` installer installs both Rustbuff and Rustbuff CLI with Start Menu shortcuts and an uninstall option. The zip is a portable package with no installer.
- For the release packages: no Rust toolchain is needed.
- Release packages are available for **x64** and **ARM64** PCs.
- For building from source:
  - Rust stable **1.85 or newer** (the project uses Rust edition 2024). Install it from <https://rustup.rs>.
  - Visual Studio Build Tools with the **Desktop development with C++** workload (the MSVC linker).
  - Git (optional, for cloning).

### macOS 11 or newer

- For the release DMG: no Rust toolchain is needed.
- Release DMGs are available for **Apple Silicon (arm64)** and **Intel (x64)** Macs.
- Open the DMG, then drag **Rustbuff** and **Rustbuff CLI** to Applications.
- The apps are not notarized with an Apple Developer certificate. If macOS blocks an app, right-click it and choose **Open**.
- For building from source:
  - Xcode Command Line Tools: `xcode-select --install`
  - Rust stable **1.85 or newer** from <https://rustup.rs>.
  - Git (optional).

### Linux

- For the release packages, install the WebKitGTK 4.1 and GTK 3 runtime libraries. On Ubuntu / Debian:

  ```sh
  sudo apt install libwebkit2gtk-4.1-0 libgtk-3-0 librsvg2-2
  ```

- Use the `.deb` (Debian / Ubuntu) or `.rpm` (Fedora / RHEL) package to install both apps with menu entries:

  ```sh
  sudo apt install ./rustbuff-linux-x64.deb
  # or
  sudo dnf install ./rustbuff-linux-x64.rpm
  ```

- Or use the `.AppImage` to open the desktop shell without installing. You may need to allow it to run as a program in your file manager.

- For building from source:
  - Rust stable **1.85 or newer** from <https://rustup.rs>.
  - Git (optional).
  - Build packages on Ubuntu / Debian:

    ```sh
    sudo apt update
    sudo apt install build-essential curl wget file libssl-dev libgtk-3-dev \
      libwebkit2gtk-4.1-dev libsoup-3.0-dev libjavascriptcoregtk-4.1-dev \
      librsvg2-dev libxdo-dev libayatana-appindicator3-dev patchelf \
      libxkbcommon-dev libx11-dev libxcursor-dev libxrandr-dev libxi-dev \
      libgl1-mesa-dev libwayland-dev libxcb1-dev libxcb-render0-dev \
      libxcb-shape0-dev libxcb-xfixes0-dev libdbus-1-dev
    ```

  - On Fedora, install the matching `webkit2gtk4.1-devel`, `gtk3-devel`, `libsoup3-devel`, and `librsvg2-devel` packages.

## Build from source

```sh
git clone https://github.com/WinterWonder-Debug/rustbuff.git
cd rustbuff

# Build the CLI client: target/release/rustbuff-cli (or rustbuff-cli.exe)
cargo build --release

# Build the desktop shell: rustbuff/target/release/rustbuff (or rustbuff.exe)
cd rustbuff
cargo build --release
```

## Run

- **CLI client:**
  - Windows: `target\release\rustbuff-cli.exe` (or `rustbuff-cli-launcher.exe` to start without a console window)
  - macOS / Linux: `./target/release/rustbuff-cli`
- **Desktop shell:**
  - Windows: `rustbuff\target\release\rustbuff.exe`
  - macOS / Linux: `./rustbuff/target/release/rustbuff`

### Windows shortcuts

To add Desktop and Start Menu shortcuts for both apps:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\install-shortcuts.ps1
```

To remove them:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\install-shortcuts.ps1 -Remove
```

## Releases

The latest release page has prebuilt packages for Windows, macOS, and Linux:

- `rustbuff-windows-x64-setup.exe` / `rustbuff-windows-arm64-setup.exe` — Windows installer for both apps with Start Menu shortcuts and uninstall
- `rustbuff-windows-x64.zip` — `rustbuff.exe`, `rustbuff-cli.exe`, and `rustbuff-cli-launcher.exe` (starts Rustbuff CLI without a console window) for x64 Windows
- `rustbuff-windows-arm64.zip` — `rustbuff.exe`, `rustbuff-cli.exe`, and `rustbuff-cli-launcher.exe` (starts Rustbuff CLI without a console window) for ARM64 Windows
- `rustbuff-macos-arm64.dmg` — `Rustbuff.app` and `Rustbuff CLI.app` for Apple Silicon
- `rustbuff-macos-intel.dmg` — `Rustbuff.app` and `Rustbuff CLI.app` for Intel Macs
- `rustbuff-macos-arm64.tar.gz` / `rustbuff-macos-intel.tar.gz` — raw binaries for macOS
- `rustbuff-linux-x64.deb` — Debian / Ubuntu package with both apps and menu entries
- `rustbuff-linux-x64.rpm` — Fedora / RHEL package with both apps and menu entries
- `rustbuff-linux-x64.AppImage` — portable desktop shell
- `rustbuff-linux-x64.tar.gz` — raw binaries for Linux

Each release also has the raw executables as separate files: `rustbuff-<os>-<chip>` and `rustbuff-cli-<os>-<chip>`, such as `rustbuff-windows-x64.exe`, `rustbuff-windows-arm64.exe`, `rustbuff-cli-macos-arm64`, and `rustbuff-linux-x64`.

Each release includes `SHA256SUMS.txt` for checking downloads, plus `.sig` files and `latest.json` for automatic updates.

```sh
sha256sum -c SHA256SUMS.txt
```

### Automatic updates

The desktop shell checks for updates a few seconds after it starts. Use **Help → Check for Updates…** to check by hand. If a newer version is available, it shows a prompt to install it. Updates are verified with a signing key and then the app restarts.

The CLI client does not update itself. Download a new release to update it.

On macOS, the apps are not notarized. If Gatekeeper blocks one after you copy it to Applications, right-click the app and choose **Open**.

On Linux, the `.AppImage` may need execute permission before it opens:

```sh
chmod +x rustbuff-linux-x64.AppImage
```

## Sign-in notes

Google blocks its sign-in page inside embedded app windows. In the desktop shell, this can show as **Error 400** or "This browser or app may not be secure". The desktop shell shows a hint on the login page and on the blocked Google page. Use **GitHub** or **email** sign-in in the app, or choose **Open in browser** to use Freebuff in your normal browser.

The Rustbuff CLI uses the official `freebuff login` flow, which opens your normal browser. Google sign-in works there.

On Windows, if the old Freebuff desktop login profile exists and the Rustbuff profile does not, the desktop shell copies it once from `%LOCALAPPDATA%\com.freebuff.rust\EBWebView` to `%LOCALAPPDATA%\com.rustbuff.app\EBWebView`. App updates keep this profile, so you stay signed in.

## Settings and data

- **CLI client settings** (folder, font size, prompt history, recent files, window size):
  - Windows: `%APPDATA%\rustbuff\settings.json`
  - macOS / Linux: `~/.config/rustbuff/settings.json`
- **Desktop shell window state:**
  - Windows: `%APPDATA%\com.rustbuff.app\window-state.json`
  - macOS: `~/Library/Application Support/com.rustbuff.app/window-state.json`
  - Linux: `~/.config/com.rustbuff.app/window-state.json`
- **Chat transcripts** are read from the official Freebuff CLI data folder (`~/.config/manicode/projects/.../chats/`).

## Tests

```sh
cargo test
cd rustbuff && cargo test
```

Some live tests are ignored by default. Run them with `cargo test -- --ignored` when the official `freebuff` CLI is installed and signed in.
