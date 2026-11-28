# Third-party notices

Tripwire QA is MIT licensed, copyright 2026 AR Designs (see `LICENSE`). It is built on the open-source
projects below. Each one stays under its own licence, and its licence text ships inside its package
in `node_modules`. This repository does not contain or modify their source.

This file is generated. Do not edit it by hand: change `scripts/third-party-notices.mjs` and run
`node scripts/third-party-notices.mjs`.

## Key components

| Component | Package | Version | Licence | Used for |
|---|---|---|---|---|
| [REA](https://github.com/morluto/rea) | `rea-agents` | 6.8.0 | MIT | Recon. Used as an installed npm package, never vendored. |
| [Playwright](https://github.com/microsoft/playwright) | `playwright` | 1.65.0 | Apache-2.0 | Drives the browser in App mode. |
| [Selenium WebDriver](https://github.com/SeleniumHQ/selenium) | `selenium-webdriver` | 4.52.0 | Apache-2.0 | The second engine: replays key results in a separate browser driver. |
| [Playwright MCP](https://github.com/microsoft/playwright-mcp) | `@playwright/mcp` | 0.0.84 | Apache-2.0 | Drives the browser in Claude Code mode. |
| [axe-core](https://github.com/dequelabs/axe-core) | `axe-core` | 4.14.0, 4.14.1 | MPL-2.0 | Accessibility scans. Used unmodified. |
| [Lighthouse](https://github.com/GoogleChrome/lighthouse) | `lighthouse` | 13.6.0 | Apache-2.0 | Performance audits. |
| [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk) | `@modelcontextprotocol/sdk` | 1.32.2 | MIT | Client for REA and for ticket and chat servers. |
| [Next.js](https://github.com/vercel/next.js) | `next` | 16.4.6 | MIT | Dashboard. |
| [React](https://github.com/facebook/react) | `react` | 19.3.1 | MIT | Dashboard. |
| [Framer Motion](https://github.com/motiondivision/motion) | `framer-motion` | 14.14.0 | MIT | Dashboard animation. |
| [Prisma](https://github.com/prisma/prisma) | `@prisma/client` | 7.10.1 | Apache-2.0 | Dashboard database access. |
| [libSQL client](https://github.com/tursodatabase/libsql-client-ts) | `@libsql/client` | 0.17.4 | MIT | Local SQLite file for the dashboard. |
| [Zod](https://github.com/colinhacks/zod) | `zod` | 4.6.7 | MIT | Schemas for tool input and agent output. |
| [Radix UI](https://github.com/radix-ui/primitives) | `radix-ui` | 1.8.1 | MIT | Dashboard UI primitives. |
| [Lucide](https://github.com/lucide-icons/lucide) | `lucide-react` | 1.77.0 | ISC | Icons. |
| [Tailwind CSS](https://github.com/tailwindlabs/tailwindcss) | `tailwindcss` | 4.3.5 | MIT | Dashboard styles, at build time. |

## Fonts

The reports, the dashboard and the site embed latin subsets of four fonts, unmodified, under the
SIL Open Font License, Version 1.1. The licence text is in `packages/core/assets/fonts/OFL.txt`.

- Poppins. Copyright 2020 The Poppins Project Authors (https://github.com/itfoundry/Poppins)
- Figtree. Copyright 2022 The Figtree Project Authors (https://github.com/erikdkennedy/figtree)
- Outfit. Copyright 2021 The Outfit Project Authors (https://github.com/Outfitio/Outfit-Fonts)
- JetBrains Mono. Copyright 2020 The JetBrains Mono Project Authors (https://github.com/JetBrains/JetBrainsMono)

## Referenced, not included

- REST Assured (Apache-2.0, https://github.com/rest-assured/rest-assured). Tripwire writes test files that use it. Its code is not in this repository; Maven fetches it when those tests run. Apache Maven (Apache-2.0) and a Java kit are tools you install yourself; Tripwire only starts them.
- CodeGraph (MIT, https://github.com/colbymchenry/codegraph). An optional code map you install yourself; Tripwire runs its `sync` command and reads the map it keeps in a project's `.codegraph/` folder. None of its code is in this repository.
- 0security (MIT or Apache-2.0, https://github.com/0sec-labs/0security). An optional security engine you install yourself; Tripwire finds it and starts it for `tripwire security`. None of its code is in this repository, and its source-available `enterprise/` folder is not used. Its list of risks in AI tool settings files inspired the rules of Tripwire's own check, which were written separately.

## Design inspiration

Visual inspiration only. No code or art from these projects is in this repository.

- https://github.com/Olivia295/grokbot-team-monitor-UI
- https://github.com/finktheartist/sakuga-vfx

## Ideas

Ideas from these projects are discussed in `docs/design`. No code was copied.

- https://github.com/666ghj/MiroFish
- https://github.com/Jakeschincariol/arena-skill

## Licences to review

These production dependencies are not under one of the common permissive licences (MIT, ISC, BSD,
Apache-2.0, MPL-2.0, 0BSD, BlueOak, CC0, Unlicense, Python-2.0, OFL). Each arrives through another
package and is used as installed.

- pako 1.0.11: (MIT AND Zlib)
- jszip 3.10.2: (MIT OR GPL-3.0-or-later)
- @img/sharp-win32-x64 0.35.5: Apache-2.0 AND LGPL-3.0-or-later
- caniuse-lite 1.0.30001826: CC-BY-4.0
- elkjs 0.11.1: EPL-2.0
- sentry 0.49.0: FSL-1.1-Apache-2.0

## All production dependencies

495 packages, direct and transitive, as reported by `pnpm licenses list --prod`, grouped by licence.
Optional packages built for one operating system (for example the `@img/sharp-*` binaries) are listed
for the platform this file was generated on.

### (MIT AND Zlib) (1)

- pako 1.0.11

### (MIT OR CC0-1.0) (1)

- type-fest 5.10.0

### (MIT OR GPL-3.0-or-later) (1)

- jszip 3.10.2

### 0BSD (1)

- tslib 2.9.1

### Apache-2.0 (48)

- @anthropic-ai/sdk 1.11.0
- @bazel/runfiles 6.5.0
- @electric-sql/pglite 0.4.3
- @electric-sql/pglite-socket 0.1.3
- @electric-sql/pglite-tools 0.3.3
- @google/genai 3.6.1
- @opentelemetry/api 1.10.0
- @prisma/adapter-libsql 7.10.1
- @prisma/client 7.10.1
- @prisma/client-runtime-utils 7.10.1
- @prisma/config 7.10.1
- @prisma/debug 7.2.0, 7.10.1
- @prisma/driver-adapter-utils 7.10.1
- @prisma/engines 7.10.1
- @prisma/engines-version 8.1.0-1.d1b3f377ca835d73fd50954a5e22128b9ebdd6b8
- @prisma/fetch-engine 7.10.1
- @prisma/get-platform 7.2.0, 7.10.1
- @prisma/query-plan-executor 7.2.0
- @prisma/streams-local 0.1.11
- @prisma/studio-core 0.33.0
- @puppeteer/browsers 3.2.7
- @swc/helpers 0.5.23
- baseline-browser-mapping 2.11.39
- chrome-launcher 1.2.3
- chromium-bidi 157.0.8090-0
- class-variance-authority 0.7.1
- csp_evaluator 1.1.8
- detect-libc 2.0.2, 2.1.2
- ecdsa-sig-formatter 1.0.11
- expect-type 1.4.0
- gaxios 7.3.1
- gcp-metadata 8.1.2
- google-auth-library 10.9.1
- google-logging-utils 1.1.3
- lighthouse 13.6.0
- lighthouse-logger 2.0.2
- lighthouse-stack-packs 1.12.3
- long 5.3.2
- marky 1.3.0
- openai 7.62.0
- playwright 1.65.0
- playwright-core 1.65.0
- prisma 7.10.1
- puppeteer-core 25.18.1
- selenium-webdriver 4.52.0
- sharp 0.35.5
- typescript 5.9.3
- webdriver-bidi-protocol 1.0.2

### Apache-2.0 AND LGPL-3.0-or-later (1)

- @img/sharp-win32-x64 0.35.5

### BSD-2-Clause (3)

- configstore 8.0.0
- dotenv 17.4.2
- json-schema-typed 8.0.2

### BSD-3-Clause (20)

- @paulirish/trace_engine 0.0.67
- @protobufjs/aspromise 1.1.2
- @protobufjs/base64 1.1.2
- @protobufjs/codegen 2.0.5
- @protobufjs/eventemitter 1.1.1
- @protobufjs/fetch 1.1.1
- @protobufjs/float 1.0.2
- @protobufjs/path 1.1.2
- @protobufjs/pool 1.1.0
- @protobufjs/utf8 1.1.2
- buffer-equal-constant-time 1.0.1
- deepmerge-ts 8.0.2
- devtools-protocol 0.0.1717327, 0.0.1727723
- fast-uri 3.1.9
- intl-messageformat 10.7.18
- jpeg-js 0.4.4
- js-base64 3.9.7
- protobufjs 7.6.6
- qs 6.17.1
- source-map-js 1.2.4

### BlueOak-1.0.0 (7)

- @isaacs/nonrecursive-glob-match 1.1.0
- glob 14.0.6
- graceful-fs 4.2.12
- lru-cache 11.5.3
- minimatch 11.0.9
- minipass 7.1.3
- path-scurry 3.0.0

### CC-BY-4.0 (1)

- caniuse-lite 1.0.30001826

### EPL-2.0 (1)

- elkjs 0.11.1

### FSL-1.1-Apache-2.0 (1)

- sentry 0.49.0

### ISC (32)

- @prisma/dev 0.24.17
- cliui 9.0.1
- d3-array 3.2.1, 3.2.4
- d3-color 3.1.0
- d3-delaunay 6.0.2
- d3-format 3.1.0
- d3-geo 3.1.0
- d3-interpolate 3.0.1
- d3-path 3.1.0, 3.1.1
- d3-scale 4.0.2
- d3-shape 3.2.0
- d3-time 3.1.0
- d3-time-format 4.1.0
- delaunator 5.1.0
- foreground-child 3.3.1
- get-caller-file 2.0.5
- inherits 2.0.4
- internmap 2.0.3
- isexe 2.0.0
- lucide-react 1.77.0
- once 1.4.0
- picocolors 1.1.1
- promise-limit 2.7.0
- semver 7.8.6
- setprototypeof 1.2.0
- signal-exit 3.0.7, 4.1.0
- which 2.0.2
- wrappy 1.0.2
- y18n 5.0.8
- yaml 2.9.0
- yargs-parser 22.0.0
- zod-to-json-schema 3.25.2

### MIT (369)

- @babel/runtime 7.29.14
- @cfworker/json-schema 4.1.6
- @floating-ui/core 1.8.0
- @floating-ui/dom 1.8.0
- @floating-ui/react-dom 2.1.9
- @floating-ui/utils 0.2.12
- @formatjs/ecma402-abstract 2.3.6
- @formatjs/fast-memoize 2.2.7
- @formatjs/icu-messageformat-parser 2.11.4
- @formatjs/icu-skeleton-parser 1.8.16
- @formatjs/intl-localematcher 0.6.2
- @hono/node-server 2.1.11
- @img/colour 1.1.0
- @jridgewell/resolve-uri 3.1.3
- @jridgewell/sourcemap-codec 1.6.0
- @jridgewell/trace-mapping 0.3.31
- @libsql/client 0.17.4
- @libsql/core 0.17.4
- @libsql/hrana-client 0.10.0
- @libsql/isomorphic-ws 0.1.5
- @libsql/win32-x64-msvc 0.5.29
- @modelcontextprotocol/sdk 1.32.2
- @neon-rs/load 0.0.4
- @next/env 16.4.6
- @next/swc-win32-x64-msvc 16.4.6
- @oxc-parser/binding-win32-x64-msvc 0.152.0
- @oxc-project/types 0.152.0, 0.156.0
- @radix-ui/number 1.1.3
- @radix-ui/primitive 1.1.3, 1.2.0
- @radix-ui/react-accessible-icon 1.2.0
- @radix-ui/react-accordion 1.3.1
- @radix-ui/react-alert-dialog 1.2.1
- @radix-ui/react-arrow 1.1.17
- @radix-ui/react-aspect-ratio 1.2.0
- @radix-ui/react-avatar 1.3.1
- @radix-ui/react-checkbox 1.4.1
- @radix-ui/react-collapsible 1.2.1
- @radix-ui/react-collection 1.2.0
- @radix-ui/react-compose-refs 1.1.2, 1.1.5
- @radix-ui/react-context 1.3.0
- @radix-ui/react-context-menu 2.4.1
- @radix-ui/react-dialog 1.3.1
- @radix-ui/react-direction 1.2.0
- @radix-ui/react-dismissable-layer 1.2.1
- @radix-ui/react-dropdown-menu 2.2.1
- @radix-ui/react-focus-guards 1.2.0
- @radix-ui/react-focus-scope 1.3.1
- @radix-ui/react-form 0.3.0
- @radix-ui/react-hover-card 1.2.1
- @radix-ui/react-id 1.1.4
- @radix-ui/react-label 2.1.17
- @radix-ui/react-menu 2.2.1
- @radix-ui/react-menubar 1.2.1
- @radix-ui/react-navigation-menu 1.4.1
- @radix-ui/react-one-time-password-field 0.2.1
- @radix-ui/react-password-toggle-field 0.2.1
- @radix-ui/react-popover 1.3.1
- @radix-ui/react-popper 1.4.0
- @radix-ui/react-portal 1.2.0
- @radix-ui/react-presence 1.1.11
- @radix-ui/react-primitive 2.1.3, 2.2.0
- @radix-ui/react-progress 1.2.1
- @radix-ui/react-radio-group 1.5.1
- @radix-ui/react-roving-focus 1.2.1
- @radix-ui/react-scroll-area 1.4.0
- @radix-ui/react-select 2.4.1
- @radix-ui/react-separator 1.2.0
- @radix-ui/react-slider 1.6.1
- @radix-ui/react-slot 1.2.3, 1.5.0
- @radix-ui/react-switch 1.4.1
- @radix-ui/react-tabs 1.2.1
- @radix-ui/react-toast 1.3.1
- @radix-ui/react-toggle 1.1.10, 1.2.1
- @radix-ui/react-toggle-group 1.2.1
- @radix-ui/react-toolbar 1.2.1
- @radix-ui/react-tooltip 1.4.1
- @radix-ui/react-use-callback-ref 1.1.5
- @radix-ui/react-use-controllable-state 1.2.2, 1.3.0
- @radix-ui/react-use-effect-event 0.0.2, 0.0.5
- @radix-ui/react-use-escape-keydown 1.1.6
- @radix-ui/react-use-is-hydrated 0.1.3
- @radix-ui/react-use-layout-effect 1.1.1, 1.1.4
- @radix-ui/react-use-previous 1.1.4
- @radix-ui/react-use-rect 1.1.4
- @radix-ui/react-use-size 1.1.5
- @radix-ui/react-visually-hidden 1.2.13
- @radix-ui/rect 1.1.3
- @rolldown/binding-win32-x64-msvc 1.2.19
- @rolldown/pluginutils 1.1.1
- @sentry/bundler-plugins 11.15.0
- @sentry/conventions 0.33.0
- @sentry/core 11.15.0
- @sentry/node 11.15.0
- @sentry/opentelemetry 11.15.0
- @sentry/server-runtime-injection 11.15.0
- @sentry/server-utils 11.15.0
- @stablelib/base64 1.0.1
- @standard-schema/spec 1.1.0
- @types/chai 5.2.3
- @types/d3-array 3.0.3
- @types/d3-color 3.1.0
- @types/d3-delaunay 6.0.1
- @types/d3-format 3.0.1
- @types/d3-geo 3.1.0
- @types/d3-interpolate 3.0.1
- @types/d3-path 3.1.1
- @types/d3-scale 4.0.2
- @types/d3-shape 3.1.7
- @types/d3-time 3.0.0
- @types/d3-time-format 2.1.0
- @types/deep-eql 4.0.2
- @types/estree 1.0.10
- @types/geojson 7946.0.16
- @types/lodash 4.17.27
- @types/node 24.19.2
- @types/react 19.3.0
- @types/react-dom 19.3.0
- @types/retry 0.12.0
- @types/ws 8.18.2
- @visx/curve 4.0.1-alpha.0
- @visx/event 4.0.1-alpha.0
- @visx/grid 4.0.1-alpha.0
- @visx/group 4.0.1-alpha.0
- @visx/point 4.0.1-alpha.0
- @visx/responsive 4.0.1-alpha.0
- @visx/scale 4.0.1-alpha.0
- @visx/shape 4.0.1-alpha.0
- @vitest/mocker 5.1.0
- @vitest/spy 5.1.0
- accepts 2.0.0
- agent-base 7.1.4
- ajv 8.20.0
- ajv-formats 3.0.1
- ansi-colors 4.1.3
- ansi-regex 5.0.1, 6.6.0
- ansi-styles 6.2.3
- aria-hidden 1.2.6
- assertion-error 2.0.1
- async-mutex 0.5.0
- atomically 2.1.1
- aws-ssl-profiles 1.1.2
- balanced-match 4.0.4
- base64-js 1.5.1
- better-result 2.10.0
- bignumber.js 9.3.1
- body-parser 2.4.0
- brace-expansion 5.0.13
- bundle-name 4.1.1
- bytes 3.1.2
- c12 3.3.4
- call-bind-apply-helpers 1.0.2
- call-bound 1.0.4
- chai 6.3.0
- chokidar 5.0.0
- classnames 2.5.1
- client-only 0.0.1
- clsx 2.1.1
- confbox 0.2.4, 0.3.2
- content-disposition 2.0.1
- content-type 1.0.5, 2.1.0
- cookie 0.7.2
- cookie-signature 1.2.2
- core-util-is 1.0.3
- cors 2.8.6
- cross-spawn 7.0.6
- csstype 3.2.4
- data-uri-to-buffer 4.0.1
- debug 4.4.3
- decimal.js 10.6.0
- default-browser 5.5.1
- default-browser-id 5.0.1
- define-lazy-prop 3.0.0
- defu 6.1.7
- depd 2.0.0
- destr 2.0.5
- detect-node-es 1.1.0
- dot-prop 10.2.0
- dunder-proto 1.0.1
- ee-first 1.1.1
- effect 3.22.4
- emoji-regex 10.6.0
- empathic 2.0.0
- encodeurl 2.0.3
- enquirer 2.4.1
- env-paths 3.0.0
- es-define-property 1.0.1
- es-errors 1.3.0
- es-module-lexer 2.3.2
- es-object-atoms 1.1.2
- escalade 3.2.0
- escape-html 1.0.3
- escape-string-regexp 4.0.0
- estree-walker 3.0.3
- etag 1.8.1
- eventsource 3.0.7
- eventsource-parser 3.1.1
- express 5.3.0
- express-rate-limit 8.7.5
- exsolve 1.2.0
- extend 3.0.2
- fast-check 3.23.2
- fast-decode-uri-component 1.0.1
- fast-deep-equal 3.1.3
- fast-querystring 1.1.2
- fdir 6.5.0
- fetch-blob 3.2.0
- finalhandler 2.1.1
- find-my-way 9.7.0
- formdata-polyfill 4.0.10
- forwarded 0.2.0
- framer-motion 14.14.0
- fresh 2.0.0
- function-bind 1.1.2
- generate-function 2.3.1
- get-east-asian-width 1.7.0
- get-intrinsic 1.3.0
- get-nonce 1.0.1
- get-port-please 3.2.0
- get-proto 1.0.1
- giget 3.3.1
- gopd 1.2.0
- grammex 3.1.13
- graphmatch 1.1.1
- has-symbols 1.1.0
- hasown 2.0.4
- hono 4.13.19
- http-errors 2.0.1
- http-link-header 1.1.4
- https-proxy-agent 7.0.6
- iconv-lite 0.7.3
- image-ssim 0.2.0
- immediate 3.0.6
- ip-address 10.7.6
- ipaddr.js 1.9.1
- is-docker 2.2.1, 3.0.0
- is-in-ssh 1.0.0
- is-inside-container 1.0.0
- is-promise 4.0.0
- is-property 1.0.2
- is-safe-filename 0.1.1
- is-wsl 2.2.0, 3.1.1
- isarray 1.0.0
- jiti 2.7.0
- jose 6.2.18
- js-library-detector 6.7.0
- json-bigint 1.0.0
- json-schema-to-ts 3.1.1
- json-schema-traverse 1.0.0
- jwa 2.0.1
- jws 4.0.1
- libsql 0.5.29
- lie 3.3.0
- lodash 4.18.1
- lru.min 1.1.5
- magic-string 1.4.5
- math-intrinsics 1.1.0
- media-typer 1.1.1
- merge-descriptors 2.0.0
- mime-db 1.54.0
- mime-types 3.0.2
- mitt 3.0.1
- modern-tar 0.8.6
- motion-dom 14.14.0
- motion-utils 14.7.0
- ms 2.1.3
- mysql2 3.24.4
- named-placeholders 1.1.6
- nanoid 3.3.20
- negotiator 1.1.0
- next 16.4.6
- node-domexception 1.0.0
- node-fetch 3.3.2
- object-assign 4.1.1
- object-inspect 1.14.0
- obug 3.0.0
- ohash 2.0.12
- on-finished 2.4.2
- open 11.0.4
- oxc-parser 0.152.0
- p-retry 4.6.2
- parseurl 1.3.3
- path-key 3.1.1
- path-to-regexp 8.4.2
- pathe 2.0.3
- perfect-debounce 2.1.0
- picomatch 4.0.7
- pkce-challenge 5.0.1
- pkg-types 2.4.0
- postcss 8.5.23, 8.5.33
- powershell-utils 0.2.1
- process-nextick-args 2.0.1
- proper-lockfile 4.1.2
- proxy-addr 2.0.8
- pure-rand 6.1.0
- radix-ui 1.8.1
- range-parser 1.3.0
- raw-body 3.0.2
- rc9 3.1.0
- react 19.3.1
- react-dom 19.3.1
- react-remove-scroll 2.7.2
- react-remove-scroll-bar 2.3.8
- react-style-singleton 2.2.3
- readable-stream 2.3.8
- readdirp 5.1.1
- remeda 2.33.4
- require-from-string 2.0.2
- ret 0.5.1
- retry 0.12.0, 0.13.1
- robots-parser 3.0.1
- rolldown 1.2.19
- router 2.3.0
- run-applescript 7.1.0
- safe-buffer 5.1.2, 5.2.1
- safe-regex2 5.1.2
- safer-buffer 2.1.2
- scheduler 0.28.0
- send 1.2.1
- serve-static 2.2.1
- setimmediate 1.0.5
- shebang-command 2.0.0
- shebang-regex 3.0.0
- side-channel 1.1.1
- side-channel-list 1.0.1
- side-channel-map 1.0.1
- side-channel-weakmap 1.0.2
- speedline-core 1.4.3
- sql-escaper 1.9.1
- standardwebhooks 1.3.0
- statuses 2.0.2
- std-env 3.10.0, 4.3.0
- string-width 7.2.0, 8.3.0
- string_decoder 1.1.1
- strip-ansi 6.0.1, 7.2.0
- stubborn-fs 2.0.0
- stubborn-utils 1.0.2
- styled-jsx 5.1.6
- tagged-tag 1.0.0
- tailwind-merge 3.7.1
- third-party-web 0.30.0
- tinybench 6.2.5
- tinyexec 1.3.1
- tinyglobby 0.2.17
- tldts-core 7.5.5
- tldts-icann 7.5.5
- tmp 0.2.7
- toidentifier 1.0.1
- ts-algebra 2.0.0
- type-is 2.1.0
- typed-query-selector 2.12.4
- undici-types 7.24.6
- unpipe 1.0.0
- use-callback-ref 1.3.3
- use-sidecar 1.1.3
- util-deprecate 1.0.2
- valibot 1.4.2
- vary 1.1.2
- vite 8.3.8
- vitest 5.1.0
- web-streams-polyfill 3.3.3
- when-exit 2.1.5
- why-is-node-running 3.2.1
- wrap-ansi 9.0.2
- ws 8.23.0
- wsl-utils 1.0.1
- xdg-basedir 5.1.0
- yargs 18.2.0
- zeptomatch 2.1.0
- zod 4.6.7

### MIT and ISC (1)

- @visx/vendor 4.0.0-alpha.0

### MPL-2.0 (4)

- @axe-core/playwright 4.14.0
- axe-core 4.14.0, 4.14.1
- lightningcss 1.33.0
- lightningcss-win32-x64-msvc 1.33.0

### Unlicense (3)

- fast-sha256 1.3.0
- postgres 3.4.7
- robust-predicates 3.0.3
