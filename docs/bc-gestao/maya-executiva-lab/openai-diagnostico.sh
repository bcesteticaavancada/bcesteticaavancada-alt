#!/usr/bin/env bash
# Source this file in the staging shell to retain the verified key for its child server only.
# The standalone form performs the same read-only diagnostic and exits.
case $- in *x*) bc_maya_restore_xtrace=1; set +x ;; *) bc_maya_restore_xtrace=0 ;; esac
bc_maya_verify_existing() {
  local candidate
  candidate=${OPENAI_API_KEY:-}
  if [[ -z "$candidate" ]]; then
    if [[ ! -t 0 ]]; then
      echo 'Abra o terminal privado da homologação ou injete OPENAI_API_KEY pelo cofre do servidor.' >&2
      return 2
    fi
    IFS= read -r -s -p 'Chave OpenAI da BC (entrada oculta): ' candidate || return 2
    printf '\n' >&2
  fi
  if OPENAI_API_KEY="$candidate" node "$(dirname "${BASH_SOURCE[0]}")/openai-diagnostico.mjs"; then
    export OPENAI_API_KEY="$candidate"
  else
    return 1
  fi
}
if bc_maya_verify_existing; then bc_maya_result=0; else bc_maya_result=$?; fi
unset -f bc_maya_verify_existing
if [[ $bc_maya_restore_xtrace == 1 ]]; then set -x; fi
unset bc_maya_restore_xtrace
if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then exit "$bc_maya_result"; else return "$bc_maya_result"; fi
