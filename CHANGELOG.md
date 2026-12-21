# [1.4.0](https://github.com/SourceRegistry/node-librados/compare/v1.3.0...v1.4.0) (2026-12-21)


### Features

* **rbd:** list trashed images and groups ([#17](https://github.com/SourceRegistry/node-librados/issues/17)) ([1e9256a](https://github.com/SourceRegistry/node-librados/commit/1e9256a89bb4c144af5d63f0a2563f2c60ddfe26))

# [1.3.0](https://github.com/SourceRegistry/node-librados/compare/v1.2.3...v1.3.0) (2026-12-21)


### Features

* **rbd:** support Ceph Umbrella and bind the newest librbd functions ([#16](https://github.com/SourceRegistry/node-librados/issues/16)) ([5dde7f8](https://github.com/SourceRegistry/node-librados/commit/5dde7f839d1c2189f4add7e2bf2386d66c9feed3))

## [1.2.3](https://github.com/SourceRegistry/node-librados/compare/v1.2.2...v1.2.3) (2026-11-21)


### Bug Fixes

* explain why the native addon failed to load ([#14](https://github.com/SourceRegistry/node-librados/issues/14)) ([e80d2f3](https://github.com/SourceRegistry/node-librados/commit/e80d2f3fd2a12cd1b5a755ac25caaae0f46d6758))

## [1.2.2](https://github.com/SourceRegistry/node-librados/compare/v1.2.1...v1.2.2) (2026-11-21)


### Bug Fixes

* empty Buffer for 0-byte reads, real CephError from normalize() ([#13](https://github.com/SourceRegistry/node-librados/issues/13)) ([c1895fb](https://github.com/SourceRegistry/node-librados/commit/c1895fb7922395d7be944c1ef1ed70f1e18eca1b)), closes [#8](https://github.com/SourceRegistry/node-librados/issues/8) [#9](https://github.com/SourceRegistry/node-librados/issues/9)

## [1.2.1](https://github.com/SourceRegistry/node-librados/compare/v1.2.0...v1.2.1) (2026-11-21)


### Bug Fixes

* **native:** throw instead of aborting on calls to a closed handle ([#10](https://github.com/SourceRegistry/node-librados/issues/10)) ([0ac40c9](https://github.com/SourceRegistry/node-librados/commit/0ac40c9f2db315abaceb8ac70081da3b84544a9e)), closes [#7](https://github.com/SourceRegistry/node-librados/issues/7)

# [1.2.0](https://github.com/SourceRegistry/node-librados/compare/v1.1.2...v1.2.0) (2026-11-21)


### Features

* **rados:** compound write operations ([#4](https://github.com/SourceRegistry/node-librados/issues/4)) ([e16926b](https://github.com/SourceRegistry/node-librados/commit/e16926b454be2bd5125e21870464586823f3ca4a))

## [1.1.2](https://github.com/SourceRegistry/node-librados/compare/v1.1.1...v1.1.2) (2026-11-21)


### Performance Improvements

* write and read object data without copying it on the main thread ([#3](https://github.com/SourceRegistry/node-librados/issues/3)) ([729de71](https://github.com/SourceRegistry/node-librados/commit/729de71f88eee93bf6c5b0be508a38ba2f8957b6))

## [1.1.1](https://github.com/SourceRegistry/node-librados/compare/v1.1.0...v1.1.1) (2026-11-21)


### Bug Fixes

* **rados:** list objects a page at a time ([#6](https://github.com/SourceRegistry/node-librados/issues/6)) ([61d68c9](https://github.com/SourceRegistry/node-librados/commit/61d68c9ae78f311ca3dd39803a94c4f65f70ac2b))

# [1.1.0](https://github.com/SourceRegistry/node-librados/compare/v1.0.3...v1.1.0) (2026-11-21)


### Bug Fixes

* **build:** include <stdexcept> for std::runtime_error ([#1](https://github.com/SourceRegistry/node-librados/issues/1)) ([0d44095](https://github.com/SourceRegistry/node-librados/commit/0d4409513d258608a3cab739cf07c95db4a5d06f))
* **rados:** refuse io context setting changes while operations are in flight ([#2](https://github.com/SourceRegistry/node-librados/issues/2)) ([dd3f83b](https://github.com/SourceRegistry/node-librados/commit/dd3f83b59c3741a1a7bcc54c97f6da892a6736fd))


### Features

* name the errno of a CephError in codeName ([#5](https://github.com/SourceRegistry/node-librados/issues/5)) ([ff3568d](https://github.com/SourceRegistry/node-librados/commit/ff3568d7c2e499bec6ffee7e0e0eb9128ad1d70f))

## [1.0.3](https://github.com/SourceRegistry/node-librados/compare/v1.0.2...v1.0.3) (2026-09-06)


### Bug Fixes

* **rbd:** trim null padding from rbd_metadata_get result ([1aae63e](https://github.com/SourceRegistry/node-librados/commit/1aae63eeab260fae80b513858a6c4e2db5ed6df8))

## [1.0.2](https://github.com/SourceRegistry/node-librados/compare/v1.0.1...v1.0.2) (2026-09-06)


### Bug Fixes

* **ci:** write microceph config/keyring via tee, not snap -o path ([cb77ee4](https://github.com/SourceRegistry/node-librados/commit/cb77ee4da2034cbebc79b973c1c6260aa62188f4))

## [1.0.1](https://github.com/SourceRegistry/node-librados/compare/v1.0.0...v1.0.1) (2026-09-05)


### Bug Fixes

* **LICENSE:** LICENSE ([98d288d](https://github.com/SourceRegistry/node-librados/commit/98d288d1b6247b8f6a5a36ad31870165043e2937))

# 1.0.0 (2026-09-05)


### Bug Fixes

* fall back to NPM_TOKEN when OIDC trusted publishing unavailable ([2d1ae4f](https://github.com/SourceRegistry/node-librados/commit/2d1ae4fd9fcd926e2c6e2c8df553e0c136b2de10))
* package-lock.json ([13e68fd](https://github.com/SourceRegistry/node-librados/commit/13e68fd423a1100a3a5aed8869ff64e1257a08cd))
* run node-gyp configure before build in build:native script ([ab57abc](https://github.com/SourceRegistry/node-librados/commit/ab57abcbc740ea824f4aaef07826fdce0f8a4c66))


### Features

* add librados and librbd bindings ([b6059e4](https://github.com/SourceRegistry/node-librados/commit/b6059e485d6a7c5375b9f983d3060653e86bb3a2))
* add semantic-release for automated npm/GitHub releases ([0a08a3f](https://github.com/SourceRegistry/node-librados/commit/0a08a3f5d2f5c334788efdab7364746cf300b655))
* switch npm publish to OIDC trusted publishing ([63bbab5](https://github.com/SourceRegistry/node-librados/commit/63bbab5e4e09321d9be2c71d11c20d1e273a294f))
