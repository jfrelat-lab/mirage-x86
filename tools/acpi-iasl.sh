#!/bin/sh
# acpi-iasl.sh — Intel's ACPI compiler/disassembler (Debian's acpica-tools) in Docker, for the ACPI
# tables MIRAGE builds (src/acpi.js) and the ones QEMU presents (tools/acpidump.asm).
#
#   sh tools/acpi-iasl.sh --build            make the image `mirage-iasl` (debian:bookworm-slim + acpica-tools)
#   sh tools/acpi-iasl.sh <dir>              iasl -d every <dir>/*.dat (from acpi-compare.mjs --out) to .dsl
#
# tools/test-acpi.mjs uses the image when it exists and skips the check otherwise.
set -e
if [ "$1" = "--build" ]; then
  printf 'FROM debian:bookworm-slim\nRUN apt-get update && apt-get install -y --no-install-recommends acpica-tools && rm -rf /var/lib/apt/lists/*\nWORKDIR /w\n' |
    docker build -t mirage-iasl -
  exit 0
fi
dir=$(cd "${1:?usage: acpi-iasl.sh --build | <dir of .dat tables>}" && pwd)
docker run --rm -v "$dir:/w" mirage-iasl sh -c 'iasl -d *.dat'
