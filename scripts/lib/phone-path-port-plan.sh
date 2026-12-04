#!/usr/bin/env bash
# Shared phone-path port calculation for test:all and its preflight.
phone_path_validate_plan() {
  local base="$1" shards="$2"
  [[ "$base" =~ ^[0-9]{1,5}$ && "$shards" =~ ^[0-9]{1,2}$ ]] || return 1
  base=$((10#$base)); shards=$((10#$shards))
  (( shards >= 1 && shards <= 64 && 18199 + base + (shards - 1) * 20 <= 65535 ))
}

phone_path_shard_offset() {
  local base="$1" shard="$2"
  printf '%s\n' "$((10#$base + (10#$shard - 1) * 20))"
}

phone_path_list_ports() {
  local base="$1" shards="$2" shard offset relative
  for (( shard=1; shard<=10#$shards; shard++ )); do
    offset=$(phone_path_shard_offset "$base" "$shard")
    # Hub, two default nodes and the explicitly reserved per-spec node/dead-hub ports.
    for relative in 0 8 9 10 11 12 13 14 15 16 17 18 19; do
      printf '%s\n' "$((18180 + offset + relative))"
    done
  done
}
