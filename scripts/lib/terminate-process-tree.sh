#!/usr/bin/env bash
# Stop an owned process before enumerating children, so it cannot spawn a new orphan while its
# descendants are being terminated. The caller must establish ownership of the root PID.
terminate_process_tree() {
  local pid="$1" child
  [[ "$pid" =~ ^[0-9]+$ ]] || return 0
  kill -STOP "$pid" 2>/dev/null || return 0
  while IFS= read -r child; do
    [ -n "$child" ] && terminate_process_tree "$child"
  done < <(
    if command -v pgrep >/dev/null 2>&1; then
      pgrep -P "$pid" 2>/dev/null || true
    else
      ps -A -o pid= -o ppid= | awk -v parent="$pid" '$2 == parent { print $1 }'
    fi
  )
  kill -TERM "$pid" 2>/dev/null || true
  kill -CONT "$pid" 2>/dev/null || true
}
