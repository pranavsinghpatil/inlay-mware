# macOS installation

Inlay has no runtime dependencies, so it runs on macOS without cloning the
repository or running `npm install`. Node.js 22.15 or newer is required
(`brew install node`).

```sh
curl -fsSL https://raw.githubusercontent.com/pranavsinghpatil/inlay-mware/main/scripts/install-macos.sh | sh
```

The installer:

1. Downloads the source snapshot of `main` (or `INLAY_REF=<tag or branch>`) and
   copies only `src/`, `assets/` and `package.json` to `~/.inlay/app/<timestamp>`,
   linked as `~/.inlay/app/current`.
2. Registers a LaunchAgent (`~/Library/LaunchAgents/dev.inlay.proxy.plist`) that
   starts Inlay at login on `127.0.0.1:8787` and restarts it if it exits. History
   is kept in `~/.inlay/history`; process output goes to `~/.inlay/logs/inlay.log`.
3. Routes Codex (`~/.codex/config.toml`, provider `inlay`) and Claude Code
   (`~/.claude/settings.json`, `env.ANTHROPIC_BASE_URL`) through Inlay, saving the
   previous file as `<file>.inlay-backup`. Set `INLAY_SKIP_CODEX=1` or
   `INLAY_SKIP_CLAUDE=1` to leave either untouched.

4. If a Google Drive folder is present (`~/Library/CloudStorage/GoogleDrive-*/My Drive`)
   or `INLAY_SYNC_DIR` is set, schedules an hourly content-free sync to
   `<folder>/Inlay/mac` (`INLAY_MACHINE` changes the label): a copy of the history
   archive (lock files excluded) and, once a day, the counts-only output of
   `scripts/token-profile/` over `~/.codex/sessions`. Raw session logs are never
   copied. `INLAY_SKIP_SYNC=1` disables it; output goes to `~/.inlay/logs/sync.log`.

Running the installer again updates Inlay to the latest snapshot.

While routed, Codex and Claude Code cannot reach their providers if Inlay is not
running. Check `http://127.0.0.1:8787/health`. To remove the service:

```sh
curl -fsSL https://raw.githubusercontent.com/pranavsinghpatil/inlay-mware/main/scripts/install-macos.sh | sh -s -- --uninstall
```

Then restore the `.inlay-backup` files if you no longer want the agents routed.

Limitations: the snapshot download is verified by HTTPS only, not by a published
checksum. The installer has been syntax-checked and its configuration edits and
file layout tested on other platforms; it has not yet been run end to end on macOS.
