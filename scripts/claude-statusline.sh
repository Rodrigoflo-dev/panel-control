#!/bin/bash
# Barra de estado de Claude Code que, además, guarda los límites del plan
# (ventana de 5 h y semanal) para que el panel los muestre.
# Documentado en https://code.claude.com/docs/en/statusline (rate_limits).
# Solo escribe en ~/.claude/panel-plan-usage.json; no envía nada a ningún sitio.
input=$(cat)
out="$HOME/.claude/panel-plan-usage.json"
tmp="$out.tmp.$$"

echo "$input" | /usr/bin/jq -c --argjson now "$(date +%s)" '
  select(.rate_limits != null and (.rate_limits | length) > 0) |
  {captured_at: $now, rate_limits: .rate_limits}
' > "$tmp" 2>/dev/null && [ -s "$tmp" ] && mv "$tmp" "$out" || rm -f "$tmp"

# Texto de la barra: modelo · % de 5 h · % semanal
echo "$input" | /usr/bin/jq -r '
  [ (.model.display_name // "Claude"),
    (if .rate_limits.five_hour then "5h \(.rate_limits.five_hour.used_percentage | floor)%" else empty end),
    (if .rate_limits.seven_day then "sem \(.rate_limits.seven_day.used_percentage | floor)%" else empty end)
  ] | join(" · ")' 2>/dev/null || echo "Claude"
