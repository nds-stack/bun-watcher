# Changelog

## [0.1.0-alpha.0] — 2026-05-27

### Added
- Initial release
- `watch()` factory function — chokidar-compatible API
- Polling-based recursive directory watching via `Bun.Glob()`
- Mtime-based change detection
- Debounce with configurable `delay` option
- Glob filtering with `ignored` patterns (string & RegExp)
- `ignoreInitial` option to skip existing files
- `ignoreBinary` option to skip binary file extensions
- `recursive` option for subdirectory watching
- `maxDepth` option to limit recursion depth
- Event emitter: `add`, `change`, `unlink`, `ready`, `error`, `all`
- `close()` cleanup — clears all timers and listeners
- Zero npm dependencies — pure Bun built-in APIs
