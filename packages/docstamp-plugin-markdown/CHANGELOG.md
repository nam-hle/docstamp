# Changelog

## [0.2.0](https://github.com/nam-hle/docstamp/compare/docstamp-plugin-markdown-v0.1.0...docstamp-plugin-markdown-v0.2.0) (2026-12-26)


### ⚠ BREAKING CHANGES

* stamp one section of a doc through a Part Key ([#186](https://github.com/nam-hle/docstamp/issues/186))

### Features

* show an object-form selected dependency as its Shorthand in text reports ([#191](https://github.com/nam-hle/docstamp/issues/191)) ([83db7f2](https://github.com/nam-hle/docstamp/commit/83db7f217d0f1886c71ae36fe211f1caf4ca458a))
* stamp one section of a doc through a Part Key ([#186](https://github.com/nam-hle/docstamp/issues/186)) ([13a524f](https://github.com/nam-hle/docstamp/commit/13a524fea585f23760e5a57d6e69988448ccf2fc))


### Bug Fixes

* **plugin-markdown:** read a `#` that a non-breaking space follows as text, not as a heading ([59ee91e](https://github.com/nam-hle/docstamp/commit/59ee91e7ec8022bb5c9efad3568dcd25e956d8c7))


### Internal

* Bump the npm group across 1 directory with 7 updates ([#159](https://github.com/nam-hle/docstamp/issues/159)) ([3877bed](https://github.com/nam-hle/docstamp/commit/3877bed19639967ef93a1a79e6ea84d59db21b98))
* Bump the npm group across 1 directory with 9 updates ([59ee91e](https://github.com/nam-hle/docstamp/commit/59ee91e7ec8022bb5c9efad3568dcd25e956d8c7))

## 0.1.0 (2026-10-14)


### ⚠ BREAKING CHANGES

* a dependency string is now split at its first unescaped `:` into a file path and a selector, so a dependency written as a file name that contains a colon (for example `notes:2024.md`) no longer names that file. Write the colon as `\:` (`notes\:2024.md`). This ships with Lockfile version 4.
* replace --root with --cwd ([#99](https://github.com/nam-hle/docstamp/issues/99))

### Features

* a plugin returns parts and diagnostics ([#95](https://github.com/nam-hle/docstamp/issues/95)) ([2c9341e](https://github.com/nam-hle/docstamp/commit/2c9341e4c451eecada7e1697f58c36149769ed95))
* add docstamp-plugin-markdown, a plugin that selects a section by its heading ([#77](https://github.com/nam-hle/docstamp/issues/77)) ([e05d3a5](https://github.com/nam-hle/docstamp/commit/e05d3a5f899828c78a2c0826338e68185cd0067c))
* let a plugin say what a part is and where it is ([#86](https://github.com/nam-hle/docstamp/issues/86)) ([0ba965e](https://github.com/nam-hle/docstamp/commit/0ba965e826e395e137f511d69cccfb36bae79ba4))
* plugin validateSelect and stable diagnostic codes ([#115](https://github.com/nam-hle/docstamp/issues/115)) ([09dc38f](https://github.com/nam-hle/docstamp/commit/09dc38fa4157ce4ac571d2355ffb32771c239ef0))
* plugins define their select format, core validates meta.schema ([#118](https://github.com/nam-hle/docstamp/issues/118)) ([dc64255](https://github.com/nam-hle/docstamp/commit/dc6425530edcf84ba23888d568e0fd4c97752f4e))
* plugins suggest what exists when a selector finds nothing ([#124](https://github.com/nam-hle/docstamp/issues/124)) ([ccfa7c1](https://github.com/nam-hle/docstamp/commit/ccfa7c12237cfaba386045d55804c4912237bd12))
* print a selected dependency as written in text output ([#140](https://github.com/nam-hle/docstamp/issues/140)) ([6b5ac6f](https://github.com/nam-hle/docstamp/commit/6b5ac6f92db7677e75d93903233878dea20cb5fa))
* replace --root with --cwd ([#99](https://github.com/nam-hle/docstamp/issues/99)) ([09f0698](https://github.com/nam-hle/docstamp/commit/09f06981fd1581304e5bdfc87ca669987ee72032))
* select a part of a file with path:selector shorthand ([#117](https://github.com/nam-hle/docstamp/issues/117)) ([ceab8b1](https://github.com/nam-hle/docstamp/commit/ceab8b1c62b500d01bafd4deb4e4b5095d83a473))


### Bug Fixes

* trim selector blanks in linear time ([#116](https://github.com/nam-hle/docstamp/issues/116)) ([ca2e024](https://github.com/nam-hle/docstamp/commit/ca2e024f957992a374db84ae474bff020af2831c))


### Documentation

* split the spec into one file per section ([#98](https://github.com/nam-hle/docstamp/issues/98)) ([b0a0114](https://github.com/nam-hle/docstamp/commit/b0a0114b1bd68927911dc5e5ea792b346d30754d))
* version the plugin contract, plugins need a script config ([#112](https://github.com/nam-hle/docstamp/issues/112)) ([1099646](https://github.com/nam-hle/docstamp/commit/1099646eef7f3d062de139fc2a54d5829a65592d))


### Internal

* remove match from selected dependencies ([#94](https://github.com/nam-hle/docstamp/issues/94)) ([80adf3b](https://github.com/nam-hle/docstamp/commit/80adf3b9e9224de2721a9a594d4131a5aa5e8d5e))
