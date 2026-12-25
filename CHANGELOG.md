# Changelog

All notable changes to **SKP FormForge** are documented in this file.

## [Unreleased]

Available on `main`; not included in the `v1.7.0` downloads.

### Changed
- **Codex replies above the 96-part limit are kept**: small parts with the same colour and material are joined locally instead of discarding the whole model, without sending another request. Repeated parts are joined first in equal runs, then small neighbouring parts. The chat lists what was joined; joined parts can no longer be edited one by one. Replies above 500 parts, or above 60,000 vertices / 100,000 triangles, are still refused.

## [1.7.0] - 2026-12-25 (Pre-release)

First public pre-release of **SKP FormForge** for Windows x64 / SketchUp 2025, consolidating the visual furniture modeling canvas, local editing workshop, and optional Codex & Tripo3D V3 integrations.

### Added
- **Multi-card reference canvas**: One card per reference photo (up to 4 cards) with context-menu creation, drag/paste auto-placement, view tagging, and resizable cards saved in `.autosad.json`.
- **Tripo3D V3 integration**: Migrated cloud 3D native part-generation to `openapi.tripo3d.ai/v3` (`v3.1-20260211 detailed`), with structured Traditional Chinese error reporting and pending-task recovery (`tripo-pending.json`).
- **Codex build timeout & elapsed tracking**: Extended total Codex build limit to 30 minutes (preserving the 5-minute stall cutoff) and recorded optional per-version `elapsed` seconds in canvas history.
- **Local furniture workshop & editing suite**:
  - Automatic cleanup (orientation matching, lossless fragment merging, four-leg/runner floor leveling, material slot suggestions) and multi-axis quality auditing.
  - Shape-preserving dimensioning, 7-parameter linked seat & armrest sizing with frame-section preservation, usable seat-surface estimation, and local Traditional Chinese text dimension commands.
  - Bentwood workshop: backrest rails, continuous dual side-frame bending, exposed hardware separation, and bundled wood/fabric/braided-cord finishes with part-following UVs.
  - Tube-and-rope workflow: cushion splitting, tube centerline tracing, photo-guided calibration, rope/strap generation, and boxed/pillow cushion reshaping.
  - Local furniture asset library & material presets with portable `.autosad-asset.json` exchange and lossless v2 packed canvas storage.
- **Standalone offline HTML**: Zero-dependency single-file canvas with bundled sample chair, parametric models, and full local editing tools.

### Fixed
- Yield Ruby GIL briefly during SketchUp `tick` loops while cloud background jobs are active, preventing TLS handshakes from stalling into `Net::OpenTimeout`.
- Clear auto-filled sample-chair dimensions and demo brief when attaching photos or launching a cloud build while preserving user-entered dimensions.

### Validation
- Full local development suite (with local benchmark fixtures): **417 Node tests passed (0 failed, 0 skipped)** and **204 Ruby tests / 16,377 assertions passed (0 failed, 0 skipped)**.
- Isolated clean public repository snapshot: all non-fixture Node & Ruby tests pass with **0 failures** (local private-fixture regression cases auto-skip cleanly).
- Verified in SketchUp 2025 (isolated blank document) for RBZ loading, reference cards, elapsed-time history display, preview, accept, and SKP save/reopen.
