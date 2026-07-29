# radiantlab/Radiance

A fork of [LBNL-ETA/Radiance](https://github.com/LBNL-ETA/Radiance) carrying the
changes needed to build Radiance's command-line tools for **WebAssembly**.

It exists to serve [radiantlab/HDRICalibrationTool#229](https://github.com/radiantlab/HDRICalibrationTool/issues/229),
which ports that app's image pipeline off locally-installed binaries so it can
run fully client-side in a browser with no install and no dependency setup.

## Why a fork

Upstream's sources are already Emscripten-clean. `rtrad` — including
`unix_process.c` and `getpath.c` — compiles and links under Emscripten as part of
the [radiantlab/hdrgen](https://github.com/radiantlab/hdrgen) build. What was not
Emscripten-clean is the **build system**, and those are the changes kept here.

Forking rather than enumerating sources in a downstream `CMakeLists.txt` means
upstream's own target definitions do the work. Adding another Radiance tool to
the wasm build is one entry in `RADIANCE_WASM_TOOLS`; the target already exists.

## Branches

**`main` only.** Upstream's working branch is `master` and its default branch is
`cvsimport` (import tooling, no source); this fork keeps neither. Everything
lands on `main`, including any CI workflows.

When syncing, the remote branch to fetch is still upstream's `master`:

```sh
git remote add upstream https://github.com/LBNL-ETA/Radiance.git   # once
git fetch upstream master
git merge upstream/master        # then work through the checklist below
```

## Upstream sync checklist

Upstream tags **every commit** as a release and marks them all prerelease, so
there is no stable semver target and `latest` was never safe. The pin here is
the whole point: one deliberate bump, validated, rather than drifting.

After each sync from upstream:

1. **Diff `src/common/CMakeLists.txt`'s source list against
   [`panlib/cmake/rtrad.cmake`](https://github.com/radiantlab/panlib/blob/main/cmake/rtrad.cmake).**
   panlib maintains its own hand-written copy of that list. Radiance's updates
   automatically on a sync and panlib's does not, so a file added to or removed
   from `src/common` silently leaves panlib stale or broken. This is the one
   coupling the fork introduces, and the only step that is easy to forget.
2. Re-run the wasm build and the per-tool comparison against native.
3. Bump `radiantlab/panlib`'s submodule, then `radiantlab/hdrgen`'s panlib
   submodule. Confirm hdrgen output is unchanged before accepting the bump.

## Building for WebAssembly

Requires Emscripten. Validated with the `emscripten/emsdk` docker image.

```sh
# Node build -- real filesystem via NODERAWFS. Same argv and same paths as the
# native binary, which makes native-vs-wasm a direct A/B. Validate against this.
emcmake cmake -S . -B build-wasm -DBUILD_HEADLESS=ON -DBUILD_QT=OFF -DCMAKE_BUILD_TYPE=Release
cmake --build build-wasm --target evalglare getinfo pcomb pcompos pfilt psign ra_xyze -j8

# Browser build -- ES modules, virtual filesystem, FS and callMain exported.
emcmake cmake -S . -B build-web -DBUILD_HEADLESS=ON -DBUILD_QT=OFF -DCMAKE_BUILD_TYPE=Release \
  -DRADIANCE_WASM_NODERAWFS=OFF
cmake --build build-web --target evalglare getinfo pcomb pcompos pfilt psign ra_xyze -j8
```

`BUILD_HEADLESS=ON` is not strictly required — the X11 and TIFF targets sit
behind `if(X11_FOUND)` / `if(TIFF_FOUND)` and drop out on their own under
Emscripten — but it states the intent.

## The changes

### `CMakeLists.txt` — drop the x86 SIMD flags under Emscripten

Upstream added `add_compile_options(-mavx2 -mfma)` for every non-Apple UNIX
build. Emscripten sets `UNIX` and not `APPLE`, so it lands there, and emcc
rejects the flags outright:

```
emcc: error: passing any of -msse ... -mavx2, -mfma ... also requires
passing -msimd128 (or -mrelaxed-simd)!
```

Nothing in the wasm tool set needs vectorising, so they are simply dropped.

Worth noting the asymmetry: `src/util/CMakeLists.txt:25-34` does this the
careful way, gating on `check_c_compiler_flag` and applying the flags to
`mmavx2.c` alone. The root applies them globally and unconditionally, which is
what makes them a problem. That check correctly reports
`COMPILER_SUPPORTS_FMA - Failed` under Emscripten; the global flags just do not
consult it.

### `src/CMakeLists.txt` — libm guard

Emscripten sets `UNIX` but folds libm into libc, so `find_library(LIB_M m)`
finds nothing and the `FATAL_ERROR` stopped the configure dead. Leaving `LIB_M`
empty is correct there; the math symbols resolve anyway.

Along with the SIMD flags above, this is one of only two changes to a shared
code path, and both are `if(EMSCRIPTEN)` guards rather than behaviour changes.

### `CMakeLists.txt` — `if(EMSCRIPTEN)` link block

Applied to the seven tools in `RADIANCE_WASM_TOOLS`:

- **`-sALLOW_MEMORY_GROWTH=1`** — without it the heap stays at the 16 MB default
  and `evalglare` aborts with `Aborted(OOM)` before reading a single pixel.
- **`-sMAXIMUM_MEMORY=4GB`** — the wasm32 ceiling. hdrgen measured a ~1.6 GB
  floor that scales with frame *area* on the reference bracket, so this is real
  headroom rather than slack.
- **`-sSTACK_SIZE=5MB`** — the 64 KB default is too small for the recursive
  image ops these share with panlib, and is the usual cause of an unexplained
  early abort.
- **`-sEXIT_RUNTIME=1`** — propagates the process exit code. The pipeline checks
  it, and `pcomb` returning 1 on a missing `.cal` file depends on it.

### psign's font

`psign.c` calls `getfont("helvet.fnt")`, which resolves through the `RAYPATH`
library search (`getpath`/`getrlibpath`, defaulting to `/usr/local/lib/ray`).
Under a virtual filesystem there is no library path unless one is created.

The browser build embeds `resources/fonts/helvet.fnt` at that default path, so
the lookup succeeds with no caller involvement. Unlike `pcomb`'s `-f *.cal`
files, the font is never user-supplied, so embedding it is safe.

The NODERAWFS build does **not** embed it: `--embed-file` is rejected outright
under NODERAWFS, and there psign finds the font on the real filesystem exactly
as the native binary does. Set `RAYPATH` when running that build.

`pcomb -f <file>.cal` uses the same `getpath` mechanism and remains
caller-supplied, since those files come from the user.

## Status

All seven tools build and run for both targets, and the **wasm build is
numerically exact**.

### Validation against native, same commit

The whole HDRICalibrationTool pipeline was run twice over both reference
brackets -- once with a native build of this tree, once with the wasm build --
chaining the stages so accumulating divergence would show up, and comparing the
pixel payload at every stage.

| Bracket | Base image | Stages compared |
|---|---|---|
| JPEG | 18 frames merged to 5616x3744 | `ra_xyze` -> `pcompos` -> `pfilt` -> `pcomb` x4 -> `getinfo` -> `evalglare`, plus `psign` |
| CR2 | 10 frames via `dcraw_emu` merged to 5796x3870 | same |

Against a **stock native build** roughly 0.005% of channels differ, unbiased
(mean value ratio 1.0000002), with `evalglare -V` agreeing to about 1e-7
relative. Divergence does not accumulate across stages; it decreases.

Against a native build with **`-ffp-contract=off`**, every stage of both
brackets is **byte-identical**, including `evalglare`'s reported vertical
illuminance:

```
01_nullify     IDENTICAL   70,241,885 bytes of pixel data  -Y 3870 +X 5796
02_crop        IDENTICAL   42,574,047 bytes
03_resize      IDENTICAL    3,222,351 bytes
04_projection  IDENTICAL    2,545,386 bytes
05_vignetting  IDENTICAL    2,554,180 bytes
06_nd          IDENTICAL    2,554,180 bytes
07_photometric IDENTICAL    2,554,466 bytes
08_header      IDENTICAL    2,554,466 bytes
10_psign       IDENTICAL        8,404 bytes
evalglare -V   IDENTICAL   19.663551
```

**So the entire difference is arm64 FMA contraction, not a wasm defect.**
arm64 fuses `a*b+c` into a single instruction with one rounding step; wasm MVP
has no FMA and must round twice. Confirmed by the control: native-default
vs native-`-ffp-contract=off` reproduces exactly the same 2,158-channel
difference that native-default vs wasm shows.

If anything the wasm build is the more portable one -- an x86 native build
without FMA enabled would agree with it too.

### Comparing against an installed Radiance

Build native from **this tree** rather than using an installed Radiance. A
stock macOS install reports `RADIANCE 6.0a 2024-04-21 (6.0.3be7601c69)`, which
is over two years behind `main`, so a comparison against it confounds version
drift with wasm effects. (In this case both gave the same answer, but that was
luck, not method.)

### Not yet done

Browser-tab execution. The `build-web` variant links and its embedding
mechanism is verified under node -- `FS` stays usable after `callMain` returns
despite `EXIT_RUNTIME=1`, and the `FS.close`/`FS.open` fd-reuse trick redirects
stdio correctly -- but it has never been instantiated in a browser. Tracked in
[HDRICalibrationTool#234](https://github.com/radiantlab/HDRICalibrationTool/issues/234).
