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

### Windows 10 / 11

- **WebView2 Runtime** for the desktop shell. It is included in Windows 11 and most Windows 10 systems. If it is missing, install it from Microsoft.
- For the release zip: no Rust toolchain is needed.
- For building from source:
  - Rust stable **1.85 or newer** (the project uses Rust edition 2024). Install it from <https://rustup.rs>.
  - Visual Studio Build Tools with the **Desktop development with C++** workload (the MSVC linker).
  - Git (optional, for cloning).

### macOS 11 or newer

- For the release archive: no Rust toolchain is needed.
- For building from source:
  - Xcode Command Line Tools: `xcode-select --install`
  - Rust stable **1.85 or newer** from <https://rustup.rs>.
  - Git (optional).

The release archive is built for Apple Silicon (arm64). Intel Macs can build from source with `cargo build --release`.

### Linux

- For the release archive, install the WebKitGTK 4.1 and GTK 3 runtime libraries. On Ubuntu / Debian:

  ```sh
  sudo apt install libwebkit2gtk-4.1-0 libgtk-3-0 librsvg2-2
  ```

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
  - Windows: `target\release\rustbuff-cli.exe`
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

The **v0.1A** release page has prebuilt binaries for Windows, macOS, and Linux:

- `rustbuff-windows-x64.zip` — `rustbuff.exe` and `rustbuff-cli.exe`
- `rustbuff-macos-arm64.tar.gz` — `rustbuff` and `rustbuff-cli`
- `rustbuff-linux-x64.tar.gz` — `rustbuff` and `rustbuff-cli`

On macOS and Linux, make the files executable after extracting:

```sh
chmod +x rustbuff rustbuff-cli
```

On macOS, unsigned binaries may be blocked by Gatekeeper. Right-click the file and choose **Open**, or run:

```sh
xattr -dr com.apple.quarantine rustbuff
xattr -dr com.apple.quarantine rustbuff-cli
```

## Sign-in notes

Google blocks its sign-in page inside embedded app windows. In the desktop shell, this can show as **Error 400** or "This browser or app may not be secure". Use **GitHub** or **email** sign-in on the Freebuff login page instead.

The Rustbuff CLI uses the official `freebuff login` flow, which opens your normal browser. Google sign-in works there.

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
