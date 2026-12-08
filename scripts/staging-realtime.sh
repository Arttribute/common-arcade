#!/usr/bin/env bash
set -euo pipefail

stack=CommonArcade-staging-RealtimePilot
region=eu-west-1
parameter=StagingRealtimeEnabled

stack_value() {
  aws cloudformation describe-stacks --region "$region" --stack-name "$stack" \
    --query "$1" --output text
}

runtime_enabled() {
  stack_value "Stacks[0].Parameters[?ParameterKey=='$parameter'].ParameterValue | [0]"
}

request_runtime() {
  local enabled="$1" keys
  local -a parameters=()
  keys=$(stack_value 'Stacks[0].Parameters[].ParameterKey')
  for key in $keys; do
    if [[ "$key" == "$parameter" ]]; then
      parameters+=("ParameterKey=$key,ParameterValue=$enabled")
    else
      parameters+=("ParameterKey=$key,UsePreviousValue=true")
    fi
  done
  aws cloudformation update-stack --region "$region" --stack-name "$stack" \
    --use-previous-template --capabilities CAPABILITY_IAM CAPABILITY_NAMED_IAM \
    --parameters "${parameters[@]}" --query StackId --output text
}

wait_for_update() {
  aws cloudformation wait stack-update-complete --region "$region" --stack-name "$stack"
}

wait_for_health() {
  local base_url attempt
  base_url=$(stack_value "Stacks[0].Outputs[?OutputKey=='PublicApiUrl'].OutputValue | [0]")
  for ((attempt = 0; attempt < 20; attempt++)); do
    if curl --silent --fail --max-time 8 "$base_url/healthz" >/dev/null; then
      printf '%s\n' "$base_url"
      return
    fi
    sleep 6
  done
  printf 'Staging realtime did not become healthy at %s\n' "$base_url" >&2
  return 1
}

stop_runtime() {
  local current
  current=$(runtime_enabled) || return
  if [[ "$current" == true ]]; then
    request_runtime false && wait_for_update
  fi
}

cleanup() {
  local result=$?
  trap - EXIT
  if ! wait_for_update || ! stop_runtime; then
    printf 'Automatic shutdown failed. Check stack status, then run %s sleep.\n' "$0" >&2
    if [[ "$result" == 0 ]]; then result=1; fi
  fi
  exit "$result"
}

action="${1:-}"
if [[ "$action" == run ]]; then
  if [[ "${2:-}" != -- || "$#" -lt 3 ]]; then
    printf 'Usage: %s run -- command [args ...]\n' "$0" >&2
    exit 2
  fi
elif [[ "$action" != wake && "$action" != sleep && "$action" != status ]]; then
  printf 'Usage: %s {wake|sleep|status|run -- command [args ...]}\n' "$0" >&2
  exit 2
fi

current=$(runtime_enabled)
if [[ "$current" != true && "$current" != false ]]; then
  printf 'Deploy the staging on-demand stack before using this script.\n' >&2
  exit 1
fi

case "$action" in
  status)
    printf 'Staging realtime enabled: %s\n' "$current"
    stack_value 'Stacks[0].StackStatus'
    ;;
  wake)
    if [[ "$current" == false ]]; then
      request_runtime true
      wait_for_update
    fi
    wait_for_health
    ;;
  sleep)
    stop_runtime
    ;;
  run)
    if [[ "$current" == true ]]; then
      printf 'Staging realtime is already enabled. Coordinate with the active tester.\n' >&2
      exit 1
    fi
    request_runtime true
    trap cleanup EXIT
    trap 'exit 130' INT
    trap 'exit 143' TERM
    wait_for_update
    export ARCADE_STAGING_URL
    ARCADE_STAGING_URL=$(wait_for_health)
    shift 2
    "$@"
    ;;
esac
