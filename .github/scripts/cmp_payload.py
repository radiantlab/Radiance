#!/usr/bin/env python3
"""Compare the pixel payload of two Radiance pictures.

The header is skipped deliberately: every tool records the program that wrote
the file, so a native run says "psign" where a wasm run says "psign.js". Those
bytes always differ and say nothing about correctness.

Exit 0 if the payloads are identical, 1 otherwise. Emits a GitHub Actions error
annotation on mismatch.
"""
import pathlib
import sys


def payload(path):
    data = pathlib.Path(path).read_bytes()
    end = data.index(b"\n\n") + 2          # header ends at the blank line
    end = data.index(b"\n", end) + 1       # then skip the resolution line
    return data[end:]


def main():
    if len(sys.argv) != 4:
        print("usage: cmp_payload.py <native.hdr> <wasm.hdr> <label>", file=sys.stderr)
        return 2

    native_path, wasm_path, label = sys.argv[1:4]
    a, b = payload(native_path), payload(wasm_path)

    if a == b:
        print(f"  {label:<16} IDENTICAL  {len(a):,} bytes of pixel data")
        return 0

    if len(a) != len(b):
        detail = f"payload size differs: native {len(a):,} vs wasm {len(b):,}"
    else:
        n = sum(x != y for x, y in zip(a, b))
        detail = f"{n:,} of {len(a):,} payload bytes differ ({100 * n / len(a):.4f}%)"

    print(f"::error::{label} DIFFERS -- {detail}")
    return 1


if __name__ == "__main__":
    sys.exit(main())
