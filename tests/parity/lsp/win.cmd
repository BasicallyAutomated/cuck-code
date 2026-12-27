@echo off
rem Lane cc76 (A5.4): the Rust tool host on Windows: clippy with warnings as errors, then its tests.
cd /d %~dp0\..\..\..\src-tauri
cargo clippy --locked -p app-tool-host --all-targets -- -D warnings || exit /b 1
cargo test --locked -p app-tool-host || exit /b 1
echo win: ok
