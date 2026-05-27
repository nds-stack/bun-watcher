# Changelog

## [0.1.0-alpha.0] — 2026-05-27

### Added
- Initial release
- `watch()` factory function — chokidar-compatible API
- Native OS file watching via `fs.watch()` (kqueue/inotify/ReadDirectoryChangesW)
- Initial file discovery via `Bun.Glob().scanSync()` — one-time scan at startup
- Debounce with configurable `delay` option
- Glob filtering with `ignored` patterns (string & RegExp)
- `ignoreInitial` option to skip existing files
- `ignoreBinary` option to skip binary file extensions
- `recursive` option for subdirectory watching
- `maxDepth` option to limit recursion depth
- Event emitter: `add`, `change`, `unlink`, `ready`, `error`, `all`, `close`
- `close()` cleanup — clears all watchers, timers, and listeners
- Zero npm dependencies — pure Bun built-in APIs
