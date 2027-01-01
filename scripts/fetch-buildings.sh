#!/usr/bin/env bash
# Download the two building models used in corpus/buildings (about 15 MB) into data/buildings.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p data/buildings
base='https://media.githubusercontent.com/media/buildingsmart-community/Community-Sample-Test-Files/main/IFC%202.3.0.1%20(IFC%202x3)'
curl -fsSL "$base/Duplex%20Apartment/Duplex_A_20110907.ifc" -o data/buildings/duplex.ifc
curl -fsSL "$base/Medical-Dental%20Clinic/Clinic_Architectural.ifc" -o data/buildings/clinic.ifc
sha256sum -c - <<'SUMS'
b347a2c8aa8fff6db896a4417a9c50c22ac0ccd7c5cfc22b99b8d29336c606ed  data/buildings/duplex.ifc
2ac970ce065ecac4e0c9e5f453a257169e90d0067f419b7e33533a64ef837880  data/buildings/clinic.ifc
SUMS
