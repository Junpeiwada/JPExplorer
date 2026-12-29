#!/bin/sh
# Finder のアイコンとサムネイルを PNG に書き出す補助プログラムを、Apple Silicon / Intel 両対応で作る
set -e
cd "$(dirname "$0")/.."
if [ "$(uname)" != "Darwin" ]; then echo "macOS 以外では補助プログラムを作りません"; exit 0; fi
mkdir -p bin
for arch in arm64 x86_64; do
  swiftc -O -target "$arch-apple-macosx12.0" helper/main.swift -o "bin/iconhelper-$arch"
done
lipo -create bin/iconhelper-arm64 bin/iconhelper-x86_64 -output bin/iconhelper
rm bin/iconhelper-arm64 bin/iconhelper-x86_64
codesign --force --sign - bin/iconhelper
