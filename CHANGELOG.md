# Changelog

## [0.1.0] — 2026-05-27

### Added
- `watch()` factory function — chokidar-compatible API
- Native OS file watching via `fs.watch()` (kqueue/inotify/ReadDirectoryChangesW)
- Initial file discovery via `Bun.Glob().scanSync()` — one-time scan at startup
- Debounce with configurable `delay` option
- Glob filtering with `ignored` patterns (string & RegExp)
- `ignoreInitial` option to skip existing files
- `ignoreBinary` option to skip binary file extensions
- `followSymlinks` option to follow symbolic links
- `alwaysStat` option to include `{ size, mtime }` in events
- `awaitWriteFinish` option to wait for file writes to settle
- `recursive` option for subdirectory watching
- `maxDepth` option to limit recursion depth
- Event emitter: `add`, `change`, `unlink`, `ready`, `error`, `all`, `close`
- `close()` cleanup — clears all watchers, timers, and listeners
- Zero npm dependencies — pure Bun built-in APIs
