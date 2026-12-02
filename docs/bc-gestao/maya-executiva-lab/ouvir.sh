#!/usr/bin/env bash
set -euo pipefail
laboratorio="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
: "${WEB_HOST:?Abra este comando no Cloud Shell da conta BC.}"
export MAYA_LAB_VOICE_MODEL="${MAYA_LAB_VOICE_MODEL:-base}"
python3 "$laboratorio/voice-assets/prepare.py" --model "$MAYA_LAB_VOICE_MODEL"
export MAYA_LAB_PREVIEW_ORIGIN="https://8080-${WEB_HOST}"
# This session is dedicated to local voice, including when the shell has provider settings.
export BC_BRIDGE_LIVE=OFF
exec node "$laboratorio/server.mjs"
